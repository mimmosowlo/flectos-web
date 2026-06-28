// Costruzione di un DM privato NIP-17 (gift wrap NIP-59) lato server, per i
// reminder di scadenza inviati dall'account di servizio Flectos.
//
// Struttura (rispecchia src/lib/nostr/nip17.ts del client):
//   rumor (kind:14, non firmato)  -> il messaggio in chiaro
//   seal  (kind:13, NIP-44)       -> cifrato per il destinatario, FIRMATO dal servizio
//   wrap  (kind:1059, NIP-44)     -> cifrato per il destinatario, firmato da una
//                                    chiave EFFIMERA monouso (nasconde il mittente)
// Qui firmiamo direttamente con la nsec del servizio (in env), niente Worker.

import { finalizeEvent, generateSecretKey, getEventHash, type Event } from 'nostr-tools'
import { getConversationKey, encrypt } from 'nostr-tools/nip44'

// NIP-59: created_at del seal/wrap offuscato fino a ~2 giorni nel passato, per
// non rivelare il timing reale dell'invio.
function randomTimestamp(): number {
  return Math.floor(Date.now() / 1000) - Math.floor(Math.random() * 2 * 24 * 60 * 60)
}

/**
 * Crea il gift wrap (kind:1059) di un messaggio NIP-17 dal servizio verso
 * `recipientHex`. Da pubblicare sui relay del destinatario.
 */
export function buildGiftWrap(params: {
  serviceSk: Uint8Array
  servicePk: string
  recipientHex: string
  message: string
}): Event {
  const { serviceSk, servicePk, recipientHex, message } = params

  // Rumor kind:14 — non firmato (la prova di autenticità è la firma del seal).
  const rumor = {
    kind: 14,
    pubkey: servicePk,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['p', recipientHex]] as string[][],
    content: message,
  }
  const rumorWithId = { ...rumor, id: getEventHash(rumor) }

  // Seal kind:13 — cifrato per il destinatario e firmato dal servizio.
  const sealContent = encrypt(JSON.stringify(rumorWithId), getConversationKey(serviceSk, recipientHex))
  const seal = finalizeEvent({ kind: 13, content: sealContent, created_at: randomTimestamp(), tags: [] }, serviceSk)

  // Gift wrap kind:1059 — chiave effimera (non è l'identità del servizio).
  const ephemeral = generateSecretKey()
  const wrapContent = encrypt(JSON.stringify(seal), getConversationKey(ephemeral, recipientHex))
  return finalizeEvent(
    { kind: 1059, content: wrapContent, created_at: randomTimestamp(), tags: [['p', recipientHex]] },
    ephemeral,
  )
}
