// Ritrasmissione dei propri messaggi diretti rimasti "non inviati" (outbox).
//
// Un solo posto per il "Riprova" della bolla (ChatWindow) e per il reinvio
// automatico di TUTTE le conversazioni (ChatLayout). Prima il reinvio automatico
// stava in ChatWindow e copriva solo la chat aperta: un messaggio fallito in
// un'altra conversazione restava fermo finche' l'utente non la riapriva.
//
// I gift wrap si rifanno da capo (nuove chiavi effimere, nuovo id): la copia
// 'failed' viene sostituita da quella inviata. Per questo due ritrasmissioni
// dello stesso messaggio in parallelo creerebbero un DOPPIONE dal lato del
// destinatario: `inVolo` lo impedisce.

import type { Event } from 'nostr-tools'
import type { DecryptedMessage } from '../../types/nostr'
import { createGiftWrapsAny, type FileMeta } from '../nostr/nip17'
import type { LoginMethod } from '../nostr/nip17Group'

export interface ContestoRitrasmissione {
  publicKey: string
  loginMethod: LoginMethod
  publishDmPair: (toRecipient: Event, toSelf: Event, recipientPubkey: string) => Promise<void>
  /**
   * Scadenza NIP-40 da usare. Se la chiave c'e' vale anche `undefined` (timer
   * effimero spento nel frattempo: nessuna scadenza); se manca del tutto si
   * tiene quella originale del messaggio (reinvio automatico).
   */
  expiresAt?: number | undefined
}

const inVolo = new Set<string>()

/** FileMeta ricostruito dai campi salvati: niente nuovo upload, il ciphertext e' gia' online. */
export function fileMetaDi(msg: DecryptedMessage): FileMeta | undefined {
  return msg.mediaUrl && msg.mediaKey && msg.mediaNonce && msg.mediaHash
    ? {
        fileType: msg.mediaMime ?? 'application/octet-stream',
        encryptionAlgorithm: 'aes-gcm',
        decryptionKey: msg.mediaKey,
        decryptionNonce: msg.mediaNonce,
        hash: msg.mediaHash,
        ...(msg.mediaName != null ? { fileName: msg.mediaName } : {}),
        ...(msg.mediaSize != null ? { size: msg.mediaSize } : {}),
      }
    : undefined
}

/**
 * Ripubblica un messaggio 'failed'. Ritorna la nuova copia da salvare al posto
 * della vecchia, oppure null se era gia' in volo (nessuna azione da fare).
 * Rilancia l'errore se la pubblicazione fallisce di nuovo: la copia 'failed'
 * resta dov'e'.
 */
export async function ritrasmetti(msg: DecryptedMessage, ctx: ContestoRitrasmissione): Promise<DecryptedMessage | null> {
  if (inVolo.has(msg.id)) return null
  inVolo.add(msg.id)
  try {
    // `in`, non `??`: "Riprova" con il timer ormai spento passa undefined di
    // proposito, e ricadere sulla scadenza vecchia (gia' nel passato) faceva
    // partire un evento che i relay NIP-40 scartano.
    const expiresAt = 'expiresAt' in ctx ? ctx.expiresAt : msg.expiresAt
    const { toRecipient, toSelf, rumorId } = await createGiftWrapsAny(
      msg.mediaUrl ?? msg.content, ctx.publicKey, msg.conversationId, ctx.loginMethod,
      msg.replyToId, fileMetaDi(msg), expiresAt,
    )
    await ctx.publishDmPair(toRecipient, toSelf, msg.conversationId)
    return {
      ...msg,
      id: toSelf.id,
      rumorId,
      createdAt: Math.floor(Date.now() / 1000),
      expiresAt,
      sendState: undefined,
    }
  } finally {
    inVolo.delete(msg.id)
  }
}

/** Un messaggio effimero gia' scaduto non va rimandato. */
export function daRitrasmettere(msg: DecryptedMessage, nowSec: number): boolean {
  return msg.isOwn && msg.sendState === 'failed' && !(msg.expiresAt !== undefined && msg.expiresAt <= nowSec)
}

/** Solo per i test. */
export function _resetInVolo(): void { inVolo.clear() }
