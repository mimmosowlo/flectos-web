import { finalizeEvent, generateSecretKey, getEventHash, verifyEvent } from 'nostr-tools'
import type { Event } from 'nostr-tools'
import { getConversationKey, encrypt } from 'nostr-tools/nip44'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { schnorr } from '@noble/curves/secp256k1.js'
import { getCryptoWorker } from '../crypto/workerClient'
import { getSigner, isRemoteLogin, getFreshNip46Signer, type NostrSigner } from './remoteSigner'
import { normalizeAttachmentMime, sanitizeAttachmentName } from '../media/mediaCrypto'
import type { LoginMethod } from '../../store/authStore'

const HEX64 = /^[0-9a-f]{64}$/
const HEX128 = /^[0-9a-f]{128}$/

// TODO: rimuovere dopo migrazione tester (compatibilità stretta per vecchi seal
// Android serializzati con Gson HTML-escaping su '=' nel ciphertext base64 NIP-44).
function getLegacyGsonEqEventHash(seal: Pick<Event, 'pubkey' | 'created_at' | 'kind' | 'tags' | 'content'>): string {
  const serial = JSON.stringify([0, seal.pubkey, seal.created_at, seal.kind, seal.tags, seal.content])
    .replace(/=/g, '\\u003d')
  return bytesToHex(sha256(new TextEncoder().encode(serial)))
}

// SEC-02: verifica struttura, binding dell'id canonico NIP-01 (più il solo fallback
// stretto per '=' -> '\u003d' di vecchi seal Android Gson) e firma Schnorr BIP340.
function verifySealSchnorr(seal: Event): boolean {
  if (!seal || typeof seal !== 'object') return false
  if (seal.kind !== 13) return false
  if (typeof seal.content !== 'string') return false
  if (!Number.isSafeInteger(seal.created_at) || seal.created_at < 0) return false
  if (!Array.isArray(seal.tags) || !seal.tags.every((t) => Array.isArray(t) && t.every((v) => typeof v === 'string'))) {
    return false
  }
  if (!HEX64.test(seal.id ?? '') || !HEX64.test(seal.pubkey ?? '') || !HEX128.test(seal.sig ?? '')) return false
  const canonicalId = getEventHash(seal)
  const hashMatches =
    seal.id === canonicalId ||
    (seal.tags.length === 0 && seal.content.includes('=') && seal.id === getLegacyGsonEqEventHash(seal))
  if (!hashMatches) return false
  try {
    return schnorr.verify(hexToBytes(seal.sig), hexToBytes(seal.id), hexToBytes(seal.pubkey))
  } catch {
    return false
  }
}

// ── Media E2EE (NIP-17 kind:15) ───────────────────────────────────────────────
// Metadati di un file cifrato, trasportati nei TAG DEL RUMOR (cifrato NIP-44):
// la chiave e il nonce non toccano mai i tag pubblici del kind:1059.
// Spec NIP-17 kind:15: file-type, encryption-algorithm (aes-gcm),
// decryption-key, decryption-nonce, x (SHA-256 hex del file caricato = ciphertext).
export interface FileMeta {
  fileType: string          // MIME del file ORIGINALE (prima della cifratura)
  fileName?: string         // Nome file sanitizzato (estensione Flectos, solo nel rumor cifrato)
  encryptionAlgorithm: 'aes-gcm'
  decryptionKey: string     // 32 byte hex
  decryptionNonce: string   // 12 byte hex
  hash: string              // SHA-256 hex del ciphertext caricato (tag "x")
  // Tag opzionali NIP-17 kind:15: non segreti, aiutano il rendering PRIMA del
  // download/decrypt (niente layout shift) e danno all'utente il peso del file.
  size?: number             // dimensione del file ORIGINALE in byte (tag "size")
  dim?: string              // "<w>x<h>" per immagini/video (tag "dim")
}

// Esportate per nip17Group.ts (Tipo A riusa lo stesso schema di tag nel rumor).
export function fileMetaToTags(meta: FileMeta): string[][] {
  const tags: string[][] = [
    ['file-type', meta.fileType],
    ['encryption-algorithm', meta.encryptionAlgorithm],
    ['decryption-key', meta.decryptionKey],
    ['decryption-nonce', meta.decryptionNonce],
    ['x', meta.hash],
  ]
  if (meta.fileName) tags.push(['file-name', meta.fileName])
  if (meta.size != null) tags.push(['size', String(meta.size)])
  if (meta.dim) tags.push(['dim', meta.dim])
  return tags
}

export function tagsToFileMeta(tags: string[][] | undefined): FileMeta | undefined {
  if (!tags) return undefined
  const t = (name: string) => tags.find(x => x[0] === name)?.[1]
  const key = t('decryption-key')
  const nonce = t('decryption-nonce')
  if (!key || !nonce) return undefined
  const fileType = normalizeAttachmentMime(t('file-type'))
  const rawName = t('file-name')
  const rawSize = t('size')
  const size = rawSize != null && rawSize !== '' ? Number(rawSize) : NaN
  return {
    fileType,
    fileName: rawName?.trim() ? sanitizeAttachmentName(rawName, fileType) : undefined,
    encryptionAlgorithm: 'aes-gcm',
    decryptionKey: key,
    decryptionNonce: nonce,
    hash: t('x') ?? '',
    size: Number.isFinite(size) && size >= 0 ? size : undefined,
    dim: t('dim') || undefined,
  }
}

// Risultato unificato dell'unwrap. kind:14 testo, kind:15 file, kind:7 reazione
// (NIP-25), kind:5 delete (NIP-09). Vedi docs/wire-format.md.
export interface UnwrappedMessage {
  /** kind del rumor interno: 14 | 15 | 7 | 5. */
  kind: number
  content: string
  senderPubkey: string
  createdAt: number
  rumorId: string
  replyToId?: string
  groupId?: string
  /** Tutti i tag del rumor (per reazioni/delete: l'"e" target è già in replyToId). */
  tags: string[][]
  /** Primo tag "p" del rumor: il destinatario reale. Serve alle self-copy per
   *  risalire alla conversazione SENZA metadata in chiaro sul wrap esterno. */
  recipientPubkey?: string
  /** Presente solo per i rumor kind:15 (file cifrato). */
  file?: FileMeta
}

// #17: il created_at del rumor lo sceglie il mittente. Un valore nel FUTURO
// manderebbe il messaggio in cima alla conversazione (che ordina per timestamp).
// Oltre una tolleranza di clock lo riportiamo a "ora"; un ts non numerico o
// negativo → "ora". Il passato resta valido (messaggi storici legittimi).
// Esportata per i test.
export const RUMOR_FUTURE_TOLERANCE_SEC = 15 * 60
export function clampRumorCreatedAt(ts: number, nowSec: number = Math.floor(Date.now() / 1000)): number {
  if (!Number.isFinite(ts) || ts <= 0) return nowSec
  if (ts > nowSec + RUMOR_FUTURE_TOLERANCE_SEC) return nowSec
  return ts
}

// Costruisce un rumor di kind arbitrario con id calcolato.
function buildRumorRaw(
  kind: number, content: string, senderPubkey: string, tags: string[][],
  createdAt = Math.floor(Date.now() / 1000),
) {
  const rumorBase = {
    kind,
    content,
    created_at: clampRumorCreatedAt(createdAt),
    tags,
    pubkey: senderPubkey,
  }
  return { ...rumorBase, id: getEventHash(rumorBase) }
}

// Costruisce il rumor messaggio (kind:14 testo o kind:15 file) con id calcolato.
function buildRumor(
  content: string,
  senderPubkey: string,
  recipientPubkeyHex: string,
  replyToId?: string,
  file?: FileMeta,
  createdAt?: number,
) {
  const tags: string[][] = [['p', recipientPubkeyHex]]
  if (replyToId) {
    // NIP-17: ["e", "<kind-14-id>", "<relay-url>", "reply"] nel rumor
    tags.push(['e', replyToId, '', 'reply'])
  }
  if (file) tags.push(...fileMetaToTags(file))
  return buildRumorRaw(file ? 15 : 14, content, senderPubkey, tags, createdAt)
}

// Tag NIP-40 da apporre sui gift wrap esterni per i messaggi effimeri (undefined
// se la conversazione non ha timer). Esposto per il chiamante che calcola la scadenza.
export function expirationWrapTags(expiration?: number): string[][] {
  return expiration && expiration > 0 ? [['expiration', String(Math.floor(expiration))]] : []
}

// Crea un singolo Gift Wrap verso recipientPubkeyHex usando il Worker (login nsec/generated).
// Esportato per l'uso in nip17Group.ts (messaggi di gruppo Tipo A multi-recipient).
//
// PRIVACY: i tag del kind:1059 contengono SOLO ["p", destinatario-del-wrap], come da
// NIP-59. Il vecchio tag ["intended", ...] sulle self-copy esponeva in chiaro sui relay
// il destinatario reale della conversazione (grafo sociale queryabile con #p), rimosso.
// L'informazione vive già nel tag "p" del rumor, che è cifrato.
export async function createSingleGiftWrapWorker(
  rumorJson: string,
  recipientPubkeyHex: string,
  wrapTags: string[][] = []
): Promise<Event> {
  // Seal (kind:13), cifra e firma tramite Worker (la privkey non lascia mai il Worker)
  const sealContent = await getCryptoWorker().nip44Encrypt(rumorJson, recipientPubkeyHex)
  const seal = await getCryptoWorker().signEvent(
    { kind: 13, content: sealContent, created_at: randomTimestamp(), tags: [] }
  )

  // Gift Wrap (kind:1059), chiave effimera monouso (non è l'identità dell'utente).
  // wrapTags: tag NIP-40 ["expiration", ...] per i messaggi effimeri (visibili al
  // relay, ma non rivelano nulla di sensibile, solo che il wrap scade).
  const ephemeralKey = generateSecretKey()
  const ephemeralConvKey = getConversationKey(ephemeralKey, recipientPubkeyHex)
  const wrapContent = encrypt(JSON.stringify(seal), ephemeralConvKey)
  return finalizeEvent(
    {
      kind: 1059,
      content: wrapContent,
      created_at: randomTimestamp(),
      tags: [['p', recipientPubkeyHex], ...wrapTags]
    },
    ephemeralKey
  )
}

// Crea DUE Gift Wrap:
// toRecipient → cifrato per il destinatario, #p = destinatario
// toSelf      → cifrato per il mittente (self-copy), #p = mittente.
// Il destinatario reale è ricavabile SOLO decifrando il rumor (tag "p" interno).
export async function createGiftWraps(
  content: string,
  senderPubkey: string,
  recipientPubkeyHex: string,
  replyToId?: string,
  file?: FileMeta,
  expiration?: number,
  rumorCreatedAt?: number,
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  const rumor = buildRumor(content, senderPubkey, recipientPubkeyHex, replyToId, file, rumorCreatedAt)
  const rumorJson = JSON.stringify(rumor)
  const wrapTags = expirationWrapTags(expiration)

  if (recipientPubkeyHex === senderPubkey) {
    // Messaggi salvati (self-DM): un solo gift wrap verso sé stessi, niente doppione.
    const toSelf = await createSingleGiftWrapWorker(rumorJson, senderPubkey, wrapTags)
    return { toRecipient: toSelf, toSelf, rumorId: rumor.id }
  }

  const [toRecipient, toSelf] = await Promise.all([
    createSingleGiftWrapWorker(rumorJson, recipientPubkeyHex, wrapTags),
    createSingleGiftWrapWorker(rumorJson, senderPubkey, wrapTags)
  ])

  return { toRecipient, toSelf, rumorId: rumor.id }
}

// Retrocompatibilità
export async function createGiftWrap(
  content: string,
  senderPubkey: string,
  recipientPubkeyHex: string
): Promise<Event> {
  const { toRecipient } = await createGiftWraps(content, senderPubkey, recipientPubkeyHex)
  return toRecipient
}

// Validazione + parsing condiviso del rumor decifrato (kind:14 testo, kind:15 file).
function parseRumor(seal: Event, rumorJson: string): UnwrappedMessage {
  const rumor = JSON.parse(rumorJson)

  // Fix SEC-7: valida kind e coerenza pubkey; l'id è opzionale (rumor non firmato) - 
  // lo verifichiamo solo se presente per compatibilità con client che non lo impostano.
  // 14 testo, 15 file, 7 reazione (NIP-25), 5 delete (NIP-09), 25056 traccia chiamata persa. Vedi docs/wire-format.md.
  if (rumor.kind !== 14 && rumor.kind !== 15 && rumor.kind !== 7 && rumor.kind !== 5 && rumor.kind !== 25056) {
    throw new Error(`Rumor kind non valido: ${rumor.kind} (atteso 14, 15, 7, 5 o 25056)`)
  }
  if (rumor.pubkey !== seal.pubkey) throw new Error('Rumor pubkey ≠ Seal pubkey')
  // NIP-59 plausible deniability: rumors MUST remain unsigned.
  if (typeof rumor.sig === 'string' && rumor.sig.length > 0) {
    throw new Error('Rumor must not be signed')
  }
  // Tipi (audit 2026-12-05, W-SEC-10): il rumor arriva da chiunque possa
  // scriverci. Un content non stringa o tag non fatti di stringhe arrivavano
  // tali e quali a chi li usa come testo (render, ricerca, anteprime).
  if (typeof rumor.content !== 'string') throw new Error('Rumor content is not a string')
  if (rumor.tags !== undefined && !(Array.isArray(rumor.tags) &&
      rumor.tags.every((t: unknown) => Array.isArray(t) && t.every(v => typeof v === 'string')))) {
    throw new Error('Rumor tags are malformed')
  }
  if (rumor.id && rumor.id !== getEventHash(rumor)) throw new Error('Rumor hash non valido')

  const tags = rumor.tags as string[][] | undefined
  const computedRumorId =
    typeof rumor.id === 'string' && rumor.id.length > 0
      ? rumor.id
      : getEventHash({
          kind: rumor.kind,
          pubkey: rumor.pubkey,
          created_at: rumor.created_at,
          tags: tags ?? [],
          content: rumor.content,
        })
  // NIP-17: prefer explicit "reply" marker, falling back to first "e" tag.
  const replyToId =
    tags?.find(t => t[0] === 'e' && t[3] === 'reply')?.[1] ??
    tags?.find(t => t[0] === 'e')?.[1]
  const groupId = tags?.find(t => t[0] === 'g')?.[1]
  // Destinatario reale = primo tag "p" del rumor (presente da sempre nei rumor
  // Flectos, quindi funziona anche sugli eventi storici senza tag "intended").
  const recipientPubkey = tags?.find(t => t[0] === 'p')?.[1]
  const file = rumor.kind === 15 ? tagsToFileMeta(tags) : undefined

  return {
    kind: rumor.kind,
    content: rumor.content,
    senderPubkey: seal.pubkey,
    createdAt: clampRumorCreatedAt(rumor.created_at),
    rumorId: computedRumorId,
    replyToId,
    groupId,
    tags: tags ?? [],
    recipientPubkey,
    file
  }
}

function verifyFreshEvent(ev: Event): boolean {
  return verifyEvent({
    id: ev.id,
    pubkey: ev.pubkey,
    created_at: ev.created_at,
    kind: ev.kind,
    tags: ev.tags,
    content: ev.content,
    sig: ev.sig,
  })
}

// Unwrap con Worker (loginMethod: "generated" | "nsec")
export async function unwrapGiftWrap(event: Event): Promise<UnwrappedMessage> {
  if (event.kind !== 1059 || !verifyFreshEvent(event)) {
    throw new Error('Invalid gift wrap signature')
  }
  // Outer layer: cifrato con chiave effimera → event.pubkey è la pubkey effimera
  const sealJson = await getCryptoWorker().nip44Decrypt(event.content, event.pubkey)
  const seal: Event = JSON.parse(sealJson)

  // Fix SEC-1: verifica firma Schnorr del Seal prima di fidarsi del mittente
  if (!verifySealSchnorr(seal)) throw new Error('Firma Seal non valida')

  // Inner layer: cifrato con seal.pubkey (pubkey reale del mittente)
  const rumorJson = await getCryptoWorker().nip44Decrypt(seal.content, seal.pubkey)
  return parseRumor(seal, rumorJson)
}

// Unwrap con NIP-07 (loginMethod: "nip07"), usa window.nostr.nip44.decrypt
// Il Gift Wrap è cifrato con chiave effimera → dobbiamo delegare la decrittazione all'estensione
export async function unwrapGiftWrapNip07(
  event: Event,
  signer: NostrSigner
): Promise<UnwrappedMessage> {
  if (event.kind !== 1059 || !verifyFreshEvent(event)) {
    throw new Error('Invalid gift wrap signature')
  }
  // Step 1: decifra il Gift Wrap (kind:1059), chiave effimera come pubkey mittente
  const sealJson = await signer.nip44.decrypt(event.pubkey, event.content)
  const seal: Event = JSON.parse(sealJson)

  // Fix SEC-1: verifica firma Schnorr del Seal prima di fidarsi del mittente
  if (!verifySealSchnorr(seal)) throw new Error('Firma Seal non valida')

  // Step 2: decifra il Seal (kind:13), pubkey del mittente reale
  const rumorJson = await signer.nip44.decrypt(seal.pubkey, seal.content)
  return parseRumor(seal, rumorJson)
}

// Crea un singolo Gift Wrap via NIP-07 (login nip07).
// Esportato per l'uso in nip17Group.ts (messaggi di gruppo Tipo A multi-recipient).
export async function createSingleGiftWrapNip07(
  rumorJson: string,
  recipientPubkeyHex: string,
  signer: NostrSigner,
  wrapTags: string[][] = []
): Promise<Event> {
  const sealContent = await signer.nip44.encrypt(recipientPubkeyHex, rumorJson)
  const sealTemplate = {
    kind: 13,
    content: sealContent,
    created_at: randomTimestamp(),
    tags: [] as string[][]
  }
  const seal = await signer.signEvent(sealTemplate) as Event
  const ephemeralKey = generateSecretKey()
  const ephemeralConvKey = getConversationKey(ephemeralKey, recipientPubkeyHex)
  const wrapContent = encrypt(JSON.stringify(seal), ephemeralConvKey)
  return finalizeEvent(
    {
      kind: 1059,
      content: wrapContent,
      created_at: randomTimestamp(),
      tags: [['p', recipientPubkeyHex], ...wrapTags]
    },
    ephemeralKey
  )
}

// Crea DUE Gift Wrap con NIP-07 (firma delegata all'estensione)
// Seal firmato + cifrato via window.nostr.signEvent / window.nostr.nip44.encrypt
// Gift Wrap cifrato con chiave effimera locale (non richiede identità utente)
export async function createGiftWrapsNip07(
  content: string,
  senderPubkey: string,
  recipientPubkeyHex: string,
  signer: NostrSigner,
  replyToId?: string,
  file?: FileMeta,
  expiration?: number,
  rumorCreatedAt?: number,
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  const rumor = buildRumor(content, senderPubkey, recipientPubkeyHex, replyToId, file, rumorCreatedAt)
  const rumorJson = JSON.stringify(rumor)
  const wrapTags = expirationWrapTags(expiration)

  if (recipientPubkeyHex === senderPubkey) {
    const toSelf = await createSingleGiftWrapNip07(rumorJson, senderPubkey, signer, wrapTags)
    return { toRecipient: toSelf, toSelf, rumorId: rumor.id }
  }

  const [toRecipient, toSelf] = await Promise.all([
    createSingleGiftWrapNip07(rumorJson, recipientPubkeyHex, signer, wrapTags),
    createSingleGiftWrapNip07(rumorJson, senderPubkey, signer, wrapTags)
  ])

  return { toRecipient, toSelf, rumorId: rumor.id }
}

// Variante NIP-46 di createGiftWrapsNip07: crea i due Gift Wrap in SEQUENZA
// (no Promise.all) per evitare conflitti sulla subscription del bunker relay.
// Con Promise.all vengono lanciati 4 sendRequest concorrenti: il relay può
// consegnare risposte fuori ordine o, se nel frattempo invia CLOSED, alcune
// risposte possono arrivare prima che la nuova subscription sia attiva → hang.
// Con l'approccio sequenziale c'è sempre un solo request in volo alla volta.
async function createGiftWrapsNip46(
  content: string,
  senderPubkey: string,
  recipientPubkeyHex: string,
  signer: NostrSigner,
  replyToId?: string,
  file?: FileMeta,
  expiration?: number,
  rumorCreatedAt?: number,
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  const rumor = buildRumor(content, senderPubkey, recipientPubkeyHex, replyToId, file, rumorCreatedAt)
  const rumorJson = JSON.stringify(rumor)
  const wrapTags = expirationWrapTags(expiration)

  if (recipientPubkeyHex === senderPubkey) {
    const toSelf = await createSingleGiftWrapNip07(rumorJson, senderPubkey, signer, wrapTags)
    return { toRecipient: toSelf, toSelf, rumorId: rumor.id }
  }

  const toRecipient = await createSingleGiftWrapNip07(rumorJson, recipientPubkeyHex, signer, wrapTags)
  const toSelf = await createSingleGiftWrapNip07(rumorJson, senderPubkey, signer, wrapTags)

  return { toRecipient, toSelf, rumorId: rumor.id }
}

// Entry point unificato invio: sceglie il metodo in base a loginMethod.
// `file` presente → rumor kind:15 (media E2EE); assente → kind:14 (testo).
export async function createGiftWrapsAny(
  content: string,
  senderPubkey: string,
  recipientPubkeyHex: string,
  loginMethod: LoginMethod,
  replyToId?: string,
  file?: FileMeta,
  expiration?: number,
  rumorCreatedAt?: number,
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  if (isRemoteLogin(loginMethod)) {
    if (loginMethod === 'nip46') {
      return createGiftWrapsNip46(content, senderPubkey, recipientPubkeyHex, await getFreshNip46Signer(), replyToId, file, expiration, rumorCreatedAt)
    }
    return createGiftWrapsNip07(content, senderPubkey, recipientPubkeyHex, getSigner(loginMethod), replyToId, file, expiration, rumorCreatedAt)
  }
  return createGiftWraps(content, senderPubkey, recipientPubkeyHex, replyToId, file, expiration, rumorCreatedAt)
}

// Entry point per i rumor di CONTROLLO (kind:7 reazione, kind:5 delete). Costruisce
// un rumor del kind dato con tag ["p", peer] + extraTags (es. ["e", targetRumorId]),
// lo cifra e crea i due gift wrap (peer + self). Vedi docs/wire-format.md.
export async function createControlGiftWrapsAny(params: {
  kind: number
  content: string
  extraTags: string[][]
  senderPubkey: string
  recipientPubkeyHex: string
  loginMethod: LoginMethod
}): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  const { kind, content, extraTags, senderPubkey, recipientPubkeyHex, loginMethod } = params
  const tags: string[][] = [['p', recipientPubkeyHex], ...extraTags]
  const rumor = buildRumorRaw(kind, content, senderPubkey, tags)
  const rumorJson = JSON.stringify(rumor)

  if (isRemoteLogin(loginMethod)) {
    const signer = loginMethod === 'nip46' ? await getFreshNip46Signer() : getSigner(loginMethod)
    if (recipientPubkeyHex === senderPubkey) {
      const toSelf = await createSingleGiftWrapNip07(rumorJson, senderPubkey, signer)
      return { toRecipient: toSelf, toSelf, rumorId: rumor.id }
    }
    // Sequenziale per NIP-46 (vedi nota in createGiftWrapsNip46); per NIP-07 va bene comunque.
    const toRecipient = await createSingleGiftWrapNip07(rumorJson, recipientPubkeyHex, signer)
    const toSelf = await createSingleGiftWrapNip07(rumorJson, senderPubkey, signer)
    return { toRecipient, toSelf, rumorId: rumor.id }
  }
  if (recipientPubkeyHex === senderPubkey) {
    const toSelf = await createSingleGiftWrapWorker(rumorJson, senderPubkey)
    return { toRecipient: toSelf, toSelf, rumorId: rumor.id }
  }
  const [toRecipient, toSelf] = await Promise.all([
    createSingleGiftWrapWorker(rumorJson, recipientPubkeyHex),
    createSingleGiftWrapWorker(rumorJson, senderPubkey),
  ])
  return { toRecipient, toSelf, rumorId: rumor.id }
}

/**
 * Crea un solo gift wrap verso `recipientPubkeyHex` (nessuna self-copy).
 * Usato per la traccia di chiamata persa offline (rumor `kind:25056`): il
 * chiamante sincronizza già la propria chiamata in uscita via NIP-78.
 */
export async function createRecipientOnlyGiftWrapAny(params: {
  kind: number
  content: string
  extraTags: string[][]
  senderPubkey: string
  recipientPubkeyHex: string
  loginMethod: LoginMethod
  rumorCreatedAt?: number
}): Promise<Event> {
  const { kind, content, extraTags, senderPubkey, recipientPubkeyHex, loginMethod, rumorCreatedAt } = params
  const tags: string[][] = [['p', recipientPubkeyHex], ...extraTags]
  const rumor = buildRumorRaw(kind, content, senderPubkey, tags, rumorCreatedAt)
  const rumorJson = JSON.stringify(rumor)
  if (isRemoteLogin(loginMethod)) {
    const signer = loginMethod === 'nip46' ? await getFreshNip46Signer() : getSigner(loginMethod)
    return createSingleGiftWrapNip07(rumorJson, recipientPubkeyHex, signer)
  }
  return createSingleGiftWrapWorker(rumorJson, recipientPubkeyHex)
}

// Entry point unificato: sceglie automaticamente il metodo in base al loginMethod
export async function unwrapGiftWrapAny(
  event: Event,
  loginMethod: LoginMethod
): Promise<UnwrappedMessage> {
  if (isRemoteLogin(loginMethod)) {
    return unwrapGiftWrapNip07(event, getSigner(loginMethod))
  }
  return unwrapGiftWrap(event)
}

// NIP-17 + NIP-59: solo nel passato (0 → -48h). Fix SEC-2: CSPRNG invece di Math.random()
// Rejection sampling per eliminare il bias modulare: Uint32 max (4294967295) non è
// divisibile per 172800 → i primi 65295 valori avrebbero probabilità leggermente maggiore
// senza questo filtro (~0.002%). Il ciclo termina in ≤ 2 iterazioni in media.
function randomTimestamp(): number {
  const now = Math.floor(Date.now() / 1000)
  const buf = new Uint32Array(1)
  const limit = 172800 * Math.floor(0xFFFFFFFF / 172800)
  do { crypto.getRandomValues(buf) } while (buf[0] >= limit)
  return now - (buf[0] % 172800)
}
