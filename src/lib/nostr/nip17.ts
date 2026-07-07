import { finalizeEvent, generateSecretKey, getEventHash } from 'nostr-tools'
import type { Event } from 'nostr-tools'
import { getConversationKey, encrypt } from 'nostr-tools/nip44'
import { hexToBytes } from '@noble/hashes/utils'
import { schnorr } from '@noble/curves/secp256k1'
import { getCryptoWorker } from '../crypto/workerClient'
import { getSigner, isRemoteLogin, getFreshNip46Signer, type NostrSigner } from './remoteSigner'
import type { LoginMethod } from '../../store/authStore'

// Fix SEC-1 (compat): verifica solo la firma Schnorr BIP340 sul seal.id dichiarato,
// senza ricalcolare l'id localmente. verifyEvent() di nostr-tools ricalcola
// getEventHash(seal) e fallisce se il mittente usava serializzazione diversa
// (es. Gson con HTML-escaping del '=' base64 → id divergente). La firma Schnorr
// su seal.id è prova crittograficamente sufficiente di autenticità.
function verifySealSchnorr(seal: Event): boolean {
  if (seal.id.length !== 64 || seal.sig.length !== 128 || seal.pubkey.length !== 64) return false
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
  const size = Number(t('size'))
  return {
    fileType: t('file-type') ?? 'application/octet-stream',
    encryptionAlgorithm: 'aes-gcm',
    decryptionKey: key,
    decryptionNonce: nonce,
    hash: t('x') ?? '',
    size: Number.isFinite(size) && size > 0 ? size : undefined,
    dim: t('dim') || undefined,
  }
}

// Risultato unificato dell'unwrap (kind:14 testo, kind:15 file).
export interface UnwrappedMessage {
  content: string
  senderPubkey: string
  createdAt: number
  rumorId: string
  replyToId?: string
  groupId?: string
  /** Primo tag "p" del rumor: il destinatario reale. Serve alle self-copy per
   *  risalire alla conversazione SENZA metadata in chiaro sul wrap esterno. */
  recipientPubkey?: string
  /** Presente solo per i rumor kind:15 (file cifrato). */
  file?: FileMeta
}

// Costruisce il rumor (kind:14 testo o kind:15 file) con id calcolato.
function buildRumor(
  content: string,
  senderPubkey: string,
  recipientPubkeyHex: string,
  replyToId?: string,
  file?: FileMeta
) {
  const tags: string[][] = [['p', recipientPubkeyHex]]
  if (replyToId) {
    // NIP-17: ["e", "<kind-14-id>", "<relay-url>", "reply"] nel rumor
    tags.push(['e', replyToId, '', 'reply'])
  }
  if (file) tags.push(...fileMetaToTags(file))
  const rumorBase = {
    kind: file ? 15 : 14,
    content,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    pubkey: senderPubkey
  }
  return { ...rumorBase, id: getEventHash(rumorBase) }
}

// Crea un singolo Gift Wrap verso recipientPubkeyHex usando il Worker (login nsec/generated).
// Esportato per l'uso in nip17Group.ts (messaggi di gruppo Tipo A multi-recipient).
//
// PRIVACY: i tag del kind:1059 contengono SOLO ["p", destinatario-del-wrap], come da
// NIP-59. Il vecchio tag ["intended", ...] sulle self-copy esponeva in chiaro sui relay
// il destinatario reale della conversazione (grafo sociale queryabile con #p) — rimosso.
// L'informazione vive già nel tag "p" del rumor, che è cifrato.
export async function createSingleGiftWrapWorker(
  rumorJson: string,
  recipientPubkeyHex: string
): Promise<Event> {
  // Seal (kind:13) — cifra e firma tramite Worker (la privkey non lascia mai il Worker)
  const sealContent = await getCryptoWorker().nip44Encrypt(rumorJson, recipientPubkeyHex)
  const seal = await getCryptoWorker().signEvent(
    { kind: 13, content: sealContent, created_at: randomTimestamp(), tags: [] }
  )

  // Gift Wrap (kind:1059) — chiave effimera monouso (non è l'identità dell'utente)
  const ephemeralKey = generateSecretKey()
  const ephemeralConvKey = getConversationKey(ephemeralKey, recipientPubkeyHex)
  const wrapContent = encrypt(JSON.stringify(seal), ephemeralConvKey)
  return finalizeEvent(
    {
      kind: 1059,
      content: wrapContent,
      created_at: randomTimestamp(),
      tags: [['p', recipientPubkeyHex]]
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
  file?: FileMeta
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  const rumor = buildRumor(content, senderPubkey, recipientPubkeyHex, replyToId, file)
  const rumorJson = JSON.stringify(rumor)

  const [toRecipient, toSelf] = await Promise.all([
    createSingleGiftWrapWorker(rumorJson, recipientPubkeyHex),
    createSingleGiftWrapWorker(rumorJson, senderPubkey)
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

  // Fix SEC-7: valida kind e coerenza pubkey; l'id è opzionale (rumor non firmato) —
  // lo verifichiamo solo se presente per compatibilità con client che non lo impostano.
  if (rumor.kind !== 14 && rumor.kind !== 15) {
    throw new Error(`Rumor kind non valido: ${rumor.kind} (atteso 14 o 15)`)
  }
  if (rumor.pubkey !== seal.pubkey) throw new Error('Rumor pubkey ≠ Seal pubkey')
  if (rumor.id && rumor.id !== getEventHash(rumor)) throw new Error('Rumor hash non valido')

  const tags = rumor.tags as string[][] | undefined
  // NIP-17: estrae il tag ["e", id, relay, "reply"] se presente
  const replyToId = tags?.find(t => t[0] === 'e')?.[1]
  const groupId = tags?.find(t => t[0] === 'g')?.[1]
  // Destinatario reale = primo tag "p" del rumor (presente da sempre nei rumor
  // Flectos, quindi funziona anche sugli eventi storici senza tag "intended").
  const recipientPubkey = tags?.find(t => t[0] === 'p')?.[1]
  const file = rumor.kind === 15 ? tagsToFileMeta(tags) : undefined

  return {
    content: rumor.content,
    senderPubkey: seal.pubkey,
    createdAt: rumor.created_at,
    rumorId: rumor.id ?? '',
    replyToId,
    groupId,
    recipientPubkey,
    file
  }
}

// Unwrap con Worker (loginMethod: "generated" | "nsec")
export async function unwrapGiftWrap(event: Event): Promise<UnwrappedMessage> {
  // Outer layer: cifrato con chiave effimera → event.pubkey è la pubkey effimera
  const sealJson = await getCryptoWorker().nip44Decrypt(event.content, event.pubkey)
  const seal: Event = JSON.parse(sealJson)

  // Fix SEC-1: verifica firma Schnorr del Seal prima di fidarsi del mittente
  if (!verifySealSchnorr(seal)) throw new Error('Firma Seal non valida')

  // Inner layer: cifrato con seal.pubkey (pubkey reale del mittente)
  const rumorJson = await getCryptoWorker().nip44Decrypt(seal.content, seal.pubkey)
  return parseRumor(seal, rumorJson)
}

// Unwrap con NIP-07 (loginMethod: "nip07") — usa window.nostr.nip44.decrypt
// Il Gift Wrap è cifrato con chiave effimera → dobbiamo delegare la decrittazione all'estensione
export async function unwrapGiftWrapNip07(
  event: Event,
  signer: NostrSigner
): Promise<UnwrappedMessage> {
  // Step 1: decifra il Gift Wrap (kind:1059) — chiave effimera come pubkey mittente
  const sealJson = await signer.nip44.decrypt(event.pubkey, event.content)
  const seal: Event = JSON.parse(sealJson)

  // Fix SEC-1: verifica firma Schnorr del Seal prima di fidarsi del mittente
  if (!verifySealSchnorr(seal)) throw new Error('Firma Seal non valida')

  // Step 2: decifra il Seal (kind:13) — pubkey del mittente reale
  const rumorJson = await signer.nip44.decrypt(seal.pubkey, seal.content)
  return parseRumor(seal, rumorJson)
}

// Crea un singolo Gift Wrap via NIP-07 (login nip07).
// Esportato per l'uso in nip17Group.ts (messaggi di gruppo Tipo A multi-recipient).
export async function createSingleGiftWrapNip07(
  rumorJson: string,
  recipientPubkeyHex: string,
  signer: NostrSigner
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
      tags: [['p', recipientPubkeyHex]]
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
  file?: FileMeta
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  const rumor = buildRumor(content, senderPubkey, recipientPubkeyHex, replyToId, file)
  const rumorJson = JSON.stringify(rumor)

  const [toRecipient, toSelf] = await Promise.all([
    createSingleGiftWrapNip07(rumorJson, recipientPubkeyHex, signer),
    createSingleGiftWrapNip07(rumorJson, senderPubkey, signer)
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
  file?: FileMeta
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  const rumor = buildRumor(content, senderPubkey, recipientPubkeyHex, replyToId, file)
  const rumorJson = JSON.stringify(rumor)

  const toRecipient = await createSingleGiftWrapNip07(rumorJson, recipientPubkeyHex, signer)
  const toSelf = await createSingleGiftWrapNip07(rumorJson, senderPubkey, signer)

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
  file?: FileMeta
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  if (isRemoteLogin(loginMethod)) {
    if (loginMethod === 'nip46') {
      return createGiftWrapsNip46(content, senderPubkey, recipientPubkeyHex, await getFreshNip46Signer(), replyToId, file)
    }
    return createGiftWrapsNip07(content, senderPubkey, recipientPubkeyHex, getSigner(loginMethod), replyToId, file)
  }
  return createGiftWraps(content, senderPubkey, recipientPubkeyHex, replyToId, file)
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
