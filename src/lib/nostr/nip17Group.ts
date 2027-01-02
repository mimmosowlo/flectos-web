import { getEventHash } from 'nostr-tools'
import type { Event, EventTemplate } from 'nostr-tools'
import { encrypt, decrypt } from 'nostr-tools/nip44'
import { createSingleGiftWrapWorker, createSingleGiftWrapNip07, fileMetaToTags } from './nip17'
import type { FileMeta } from './nip17'
import { getCryptoWorker } from '../crypto/workerClient'
import { getSigner, getFreshNip46Signer, isRemoteLogin } from './remoteSigner'
import { requireGroupSignerTimestamp } from './groupSigning'
import { normalizeAttachmentMime, sanitizeAttachmentName } from '../media/mediaCrypto'

export type LoginMethod = 'generated' | 'nsec' | 'nip07' | 'nip46'

// ── Tipo A: piccoli gruppi (NIP-17 multi-recipient) ───────────────────────────

/**
 * Crea N gift wrap, uno per ogni membro in memberPubkeys (incluso il mittente).
 * Il rumor kind:14 (testo) o kind:15 (file cifrato) ha tag ["g", groupId] +
 * ["p", pubkey] per ogni membro. Media E2EE: come nei DM, il file è cifrato
 * AES-GCM e la chiave/nonce/hash viaggiano nei tag del rumor (cifrato per ogni
 * membro), mai in chiaro. Il ciphertext su NIP-96 è unico e condiviso.
 * Usa gli helper di singolo gift wrap di nip17.ts, nessun nuovo primitivo.
 */
export async function createGroupGiftWraps(
  content: string,
  groupId: string,
  memberPubkeys: string[],    // tutti i membri incluso il mittente
  senderPubkey: string,
  loginMethod: LoginMethod,
  replyToId?: string,
  file?: FileMeta,
  expiration?: number      // NIP-40: scadenza sui gift wrap esterni (effimeri)
): Promise<{ wraps: Event[]; rumorId: string }> {
  const tags: string[][] = [
    ['g', groupId],
    ...memberPubkeys.map(pk => ['p', pk])
  ]
  if (replyToId) tags.push(['e', replyToId, '', 'reply'])
  if (file) tags.push(...fileMetaToTags(file))

  const rumorBase = {
    kind: file ? 15 : 14,
    content,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    pubkey: senderPubkey
  }
  const rumor = { ...rumorBase, id: getEventHash(rumorBase) }
  const rumorJson = JSON.stringify(rumor)

  const wrapTags: string[][] = expiration && expiration > 0 ? [['expiration', String(Math.floor(expiration))]] : []
  let wraps: Event[]
  if (loginMethod === 'nip46') {
    wraps = []
    for (const pk of memberPubkeys) {
      wraps.push(await createSingleGiftWrapNip07(rumorJson, pk, await getFreshNip46Signer(), wrapTags))
    }
  } else {
    const createWrap = isRemoteLogin(loginMethod)
      ? (rj: string, pk: string) => createSingleGiftWrapNip07(rj, pk, getSigner(loginMethod), wrapTags)
      : (rj: string, pk: string) => createSingleGiftWrapWorker(rj, pk, wrapTags)
    wraps = await Promise.all(memberPubkeys.map(pk => createWrap(rumorJson, pk)))
  }

  return { wraps, rumorId: rumor.id }
}

/**
 * Rumor di CONTROLLO di gruppo Tipo A (kind:7 reazione, kind:5 delete) wrappato a
 * tutti i membri. tag ["g", groupId] + ["p", membro]* + extraTags (es. ["e", target]).
 * In ricezione è gestito dal dispatch kind:7/5 di ChatLayout (per rumorId). Vedi
 * docs/wire-format.md. Solo Tipo A (i gruppi Tipo B usano kind:1060, non wrap NIP-59).
 */
export async function createGroupControlGiftWraps(
  kind: number,
  content: string,
  groupId: string,
  memberPubkeys: string[],
  senderPubkey: string,
  loginMethod: LoginMethod,
  extraTags: string[][],
  createdAt: number = Math.floor(Date.now() / 1000)
): Promise<{ wraps: Event[]; rumorId: string }> {
  const tags: string[][] = [
    ['g', groupId],
    ...memberPubkeys.map(pk => ['p', pk]),
    ...extraTags,
  ]
  const rumorBase = { kind, content, created_at: createdAt, tags, pubkey: senderPubkey }
  const rumor = { ...rumorBase, id: getEventHash(rumorBase) }
  const rumorJson = JSON.stringify(rumor)

  let wraps: Event[]
  if (loginMethod === 'nip46') {
    wraps = []
    for (const pk of memberPubkeys) {
      wraps.push(await createSingleGiftWrapNip07(rumorJson, pk, await getFreshNip46Signer()))
    }
  } else {
    const createWrap = isRemoteLogin(loginMethod)
      ? (rj: string, pk: string) => createSingleGiftWrapNip07(rj, pk, getSigner(loginMethod))
      : createSingleGiftWrapWorker
    wraps = await Promise.all(memberPubkeys.map(pk => createWrap(rumorJson, pk)))
  }
  return { wraps, rumorId: rumor.id }
}

// ── Tipo B: gruppi grandi (chiave simmetrica NIP-44) ─────────────────────────

/** Genera una group key a 32 byte. */
export function generateGroupKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('')
}

function _hexToConvKey(groupKeyHex: string): Uint8Array {
  // La group key viene passata direttamente come conversation key NIP-44,
  // bypassando lo step ECDH (design scelto: group key = shared conversation key).
  //
  // FL-63 (audit 2026-09-21): la chiave va VALIDATA qui. Su un valore corrotto
  // (chiave ripristinata da un backup, payload di un client vecchio) `match`
  // restituisce `null` e il `!` fa esplodere un TypeError opaco; su un hex di
  // lunghezza sbagliata si otterrebbero byte di lunghezza sbagliata, e NIP-44
  // fallirebbe più avanti con un errore che non dice niente su CHI ERA il
  // colpevole. Il tipo di errore deve nominare il dato, non il parser.
  if (!/^[0-9a-f]{64}$/i.test(groupKeyHex)) {
    throw new Error('Chiave di gruppo non valida: attesi 64 caratteri esadecimali')
  }
  return new Uint8Array(groupKeyHex.match(/.{2}/g)!.map(h => parseInt(h, 16)))
}

export function encryptGroupMessage(content: string, groupKeyHex: string): string {
  return encrypt(content, _hexToConvKey(groupKeyHex))
}

// ── Media E2EE Tipo B: envelope dentro il content cifrato del kind:1060 ────────
// I tag del kind:1060 sono PUBBLICI (evento firmato), quindi la chiave del file
// NON può stare nei tag come nel Tipo A. Va invece nel content, che è già cifrato
// con la group key. Envelope = JSON { __flectosFile, url, file } cifrato insieme
// al resto. Il testo normale resta una stringa grezza → retrocompat totale con i
// messaggi storici (un messaggio di testo non è mai il nostro envelope).

interface GroupFileEnvelope { __flectosFile: 1; url: string; file: FileMeta }

/** Serializza un messaggio-file di gruppo Tipo B (poi passato a encryptGroupMessage). */
export function encodeGroupFileContent(url: string, file: FileMeta): string {
  return JSON.stringify({ __flectosFile: 1, url, file } satisfies GroupFileEnvelope)
}

/** Interpreta il content decifrato di un kind:1060: testo semplice oppure media. */
export function parseGroupContent(plaintext: string): { text: string; url?: string; file?: FileMeta } {
  // Fast-path: solo se sembra il nostro envelope tentiamo il parse (il testo
  // normale non inizia con '{' + marker, quindi niente costo per i messaggi comuni).
  if (plaintext.charCodeAt(0) === 123 /* { */ && plaintext.includes('"__flectosFile"')) {
    try {
      const p = JSON.parse(plaintext) as Partial<GroupFileEnvelope>
      if (p.__flectosFile === 1 && p.url && p.file?.decryptionKey && p.file?.decryptionNonce) {
        const fileType = normalizeAttachmentMime(p.file.fileType)
        const rawName = typeof p.file.fileName === 'string' && p.file.fileName.trim() ? p.file.fileName : undefined
        const rawSize = p.file.size
        return {
          text: '',
          url: p.url,
          file: {
            ...p.file,
            fileType,
            encryptionAlgorithm: 'aes-gcm',
            fileName: rawName ? sanitizeAttachmentName(rawName, fileType) : undefined,
            size: typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : undefined,
          },
        }
      }
    } catch { /* non è il nostro envelope: cade nel path testo */ }
  }
  return { text: plaintext }
}

// ── Controllo Tipo B: reazioni/delete dentro il content cifrato del kind:1060 ──
// I gruppi Tipo B non usano gift wrap NIP-59, quindi reazioni (kind:7) ed
// elimina-per-tutti (kind:5) del Tipo A qui non si applicano. Le veicoliamo come
// un kind:1060 il cui content cifrato (con la group key) è un envelope di
// controllo { __flectosCtrl, ctrl, target, emoji }. Il target è l'id del
// messaggio kind:1060 bersaglio (i messaggi Tipo B si salvano con id=event.id,
// senza rumorId). In ricezione ChatLayout lo intercetta PRIMA di trattarlo come
// messaggio. Vedi docs/wire-format.md.

interface GroupControlEnvelope {
  __flectosCtrl: 1
  ctrl: 'reaction' | 'delete' | 'pin'
  target: string
  emoji?: string
  pinned?: boolean
}

export type GroupControl =
  | { ctrl: 'reaction'; target: string; emoji?: string }
  | { ctrl: 'delete'; target: string; emoji?: string }
  | { ctrl: 'pin'; target: string; pinned: boolean }

/** Serializza un envelope di controllo di gruppo Tipo B (poi cifrato con la group key). */
export function encodeGroupControl(ctrl: 'reaction' | 'delete', target: string, emoji?: string): string {
  return JSON.stringify({ __flectosCtrl: 1, ctrl, target, ...(emoji ? { emoji } : {}) } satisfies GroupControlEnvelope)
}

/** Serializza un envelope di controllo pin/unpin (DM, gruppi Tipo A e gruppi Tipo B). */
export function encodePinControl(target: string, pinned: boolean): string {
  return JSON.stringify({ __flectosCtrl: 1, ctrl: 'pin', target, pinned } satisfies GroupControlEnvelope)
}

/** Interpreta il content decifrato come envelope di controllo Flectos o null (messaggio normale). */
export function parseGroupControl(plaintext: string): GroupControl | null {
  if (plaintext.charCodeAt(0) === 123 /* { */ && plaintext.includes('"__flectosCtrl"')) {
    try {
      const p = JSON.parse(plaintext) as Partial<GroupControlEnvelope>
      if (p.__flectosCtrl !== 1 || typeof p.target !== 'string') return null
      if (p.ctrl === 'reaction' || p.ctrl === 'delete') {
        return { ctrl: p.ctrl, target: p.target, emoji: typeof p.emoji === 'string' ? p.emoji : undefined }
      }
      if (p.ctrl === 'pin' && typeof p.pinned === 'boolean') {
        const cleanTarget = p.target.trim()
        if (cleanTarget.length > 0 && cleanTarget.length <= 128) {
          return { ctrl: 'pin', target: cleanTarget, pinned: p.pinned }
        }
      }
    } catch { /* non è un envelope di controllo: messaggio normale */ }
  }
  return null
}

export function decryptGroupMessage(ciphertext: string, groupKeyHex: string): string {
  return decrypt(ciphertext, _hexToConvKey(groupKeyHex))
}

/**
 * Costruisce un evento kind:1060 non firmato (EventTemplate).
 * La firma avviene in groupService.ts tramite Worker o NIP-07.
 */
export function buildGroupEventTemplate(
  content: string,
  groupId: string,
  groupKeyHex: string,
  keyVersion?: number,
  expiration?: number,     // NIP-40: scadenza dell'evento kind:1060 (effimeri Tipo B)
  createdAt: number = Math.floor(Date.now() / 1000),
): EventTemplate {
  const tags: string[][] = [['g', groupId]]
  // Tag versione di chiave: permette al destinatario di scegliere subito la
  // chiave giusta dopo una rotazione, invece di provarle tutte a tentativi.
  if (keyVersion != null) tags.push(['v', String(keyVersion)])
  if (expiration != null && expiration > 0) tags.push(['expiration', String(Math.floor(expiration))])
  return {
    kind: 1060,
    content: encryptGroupMessage(content, groupKeyHex),
    created_at: createdAt,
    tags
  }
}

/** Cifra il content con la group key, firma l'evento kind:1060 tramite Worker o NIP-07. */
export async function buildAndPublishGroupEvent(
  content: string,
  groupId: string,
  groupKeyHex: string,
  loginMethod: LoginMethod,
  keyVersion?: number,
  expiration?: number,
  createdAt?: number,
): Promise<Event> {
  const template = buildGroupEventTemplate(content, groupId, groupKeyHex, keyVersion, expiration, createdAt)
  if (isRemoteLogin(loginMethod)) {
    return getSigner(loginMethod).signEvent(template)
  }
  return getCryptoWorker().signEvent(template)
}

// ── Firma generica, usata da groupService per kind:39100/39101 ───────────────

export async function signEventTemplate(
  template: EventTemplate,
  loginMethod: LoginMethod
): Promise<Event> {
  // Snapshot before awaiting the signer: an extension may mutate its input.
  const kind = template.kind
  const createdAt = template.created_at
  const event = isRemoteLogin(loginMethod)
    ? await getSigner(loginMethod).signEvent(template)
    : await getCryptoWorker().signEvent(template)
  requireGroupSignerTimestamp(kind, createdAt, event.created_at)
  return event
}
