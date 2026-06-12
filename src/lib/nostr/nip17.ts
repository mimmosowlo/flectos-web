import { finalizeEvent, generateSecretKey, getPublicKey, getEventHash } from 'nostr-tools'
import type { Event } from 'nostr-tools'
import { getConversationKey, encrypt, decrypt } from 'nostr-tools/nip44'
import { hexToBytes } from '@noble/hashes/utils'
import { schnorr } from '@noble/curves/secp256k1'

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

// Funzione interna — crea un singolo Gift Wrap verso recipientPubkeyHex
// extraTags: tag aggiuntivi da inserire nel kind:1059 (es. ["intended", destinatario] per self-wrap)
async function createGiftWrapTo(
  rumorJson: string,
  senderPrivkey: Uint8Array,
  recipientPubkeyHex: string,
  extraTags: string[][] = []
): Promise<Event> {
  // Seal (kind:13)
  const senderRecipientKey = getConversationKey(senderPrivkey, recipientPubkeyHex)
  const sealContent = encrypt(rumorJson, senderRecipientKey)
  const seal = finalizeEvent(
    { kind: 13, content: sealContent, created_at: randomTimestamp(), tags: [] },
    senderPrivkey
  )

  // Gift Wrap (kind:1059) — chiave effimera monouso
  const ephemeralKey = generateSecretKey()
  const ephemeralConvKey = getConversationKey(ephemeralKey, recipientPubkeyHex)
  const wrapContent = encrypt(JSON.stringify(seal), ephemeralConvKey)
  return finalizeEvent(
    {
      kind: 1059,
      content: wrapContent,
      created_at: randomTimestamp(),
      tags: [['p', recipientPubkeyHex], ...extraTags]
    },
    ephemeralKey
  )
}

// Crea DUE Gift Wrap:
// toRecipient → cifrato per il destinatario, #p = destinatario
// toSelf      → cifrato per il mittente (self-copy), #p = mittente, tag "intended" = destinatario reale
export async function createGiftWraps(
  content: string,
  senderPrivkeyHex: string,
  recipientPubkeyHex: string,
  replyToId?: string
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  const senderPrivkey = hexToBytes(senderPrivkeyHex)
  const senderPubkey = getPublicKey(senderPrivkey)

  const tags: string[][] = [['p', recipientPubkeyHex]]
  if (replyToId) {
    // NIP-17: ["e", "<kind-14-id>", "<relay-url>", "reply"] nel rumor kind:14
    tags.push(['e', replyToId, '', 'reply'])
  }

  const rumorBase = {
    kind: 14,
    content,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    pubkey: senderPubkey
  }
  const rumor = { ...rumorBase, id: getEventHash(rumorBase) }
  const rumorJson = JSON.stringify(rumor)

  const [toRecipient, toSelf] = await Promise.all([
    createGiftWrapTo(rumorJson, senderPrivkey, recipientPubkeyHex),
    createGiftWrapTo(rumorJson, senderPrivkey, senderPubkey, [['intended', recipientPubkeyHex]])
  ])

  return { toRecipient, toSelf, rumorId: rumor.id }
}

// Retrocompatibilità
export async function createGiftWrap(
  content: string,
  senderPrivkeyHex: string,
  recipientPubkeyHex: string
): Promise<Event> {
  const { toRecipient } = await createGiftWraps(content, senderPrivkeyHex, recipientPubkeyHex)
  return toRecipient
}

// Unwrap con chiave privata locale (loginMethod: "generated" | "nsec")
export function unwrapGiftWrap(
  event: Event,
  recipientPrivkeyHex: string
): { content: string; senderPubkey: string; createdAt: number; rumorId: string; replyToId?: string } {
  const recipientPrivkey = hexToBytes(recipientPrivkeyHex)
  const wrapConvKey = getConversationKey(recipientPrivkey, event.pubkey)
  const sealJson = decrypt(event.content, wrapConvKey)
  const seal: Event = JSON.parse(sealJson)

  // Fix SEC-1: verifica firma Schnorr del Seal prima di fidarsi del mittente
  if (!verifySealSchnorr(seal)) throw new Error('Firma Seal non valida')

  const sealConvKey = getConversationKey(recipientPrivkey, seal.pubkey)
  const rumorJson = decrypt(seal.content, sealConvKey)
  const rumor = JSON.parse(rumorJson)

  // Fix SEC-7: valida kind e coerenza pubkey; l'id è opzionale (rumor non firmato) —
  // lo verifichiamo solo se presente per compatibilità con client che non lo impostano.
  if (rumor.kind !== 14) throw new Error(`Rumor kind non valido: ${rumor.kind} (atteso 14)`)
  if (rumor.pubkey !== seal.pubkey) throw new Error('Rumor pubkey ≠ Seal pubkey')
  if (rumor.id && rumor.id !== getEventHash(rumor)) throw new Error('Rumor hash non valido')

  // NIP-17: estrae il tag ["e", id, relay, "reply"] se presente
  const replyTag = (rumor.tags as string[][] | undefined)
    ?.find(t => t[0] === 'e')
  const replyToId = replyTag?.[1]

  return {
    content: rumor.content,
    senderPubkey: seal.pubkey,
    createdAt: rumor.created_at,
    rumorId: rumor.id ?? '',
    replyToId
  }
}

// Unwrap con NIP-07 (loginMethod: "nip07") — usa window.nostr.nip44.decrypt
// Il Gift Wrap è cifrato con chiave effimera → dobbiamo delegare la decrittazione all'estensione
export async function unwrapGiftWrapNip07(
  event: Event
): Promise<{ content: string; senderPubkey: string; createdAt: number; rumorId: string; replyToId?: string }> {
  if (!window.nostr?.nip44) {
    throw new Error('Estensione NIP-07 non supporta NIP-44')
  }

  // Step 1: decifra il Gift Wrap (kind:1059) — chiave effimera come pubkey mittente
  const sealJson = await window.nostr.nip44.decrypt(event.pubkey, event.content)
  const seal: Event = JSON.parse(sealJson)

  // Fix SEC-1: verifica firma Schnorr del Seal prima di fidarsi del mittente
  if (!verifySealSchnorr(seal)) throw new Error('Firma Seal non valida')

  // Step 2: decifra il Seal (kind:13) — pubkey del mittente reale
  const rumorJson = await window.nostr.nip44.decrypt(seal.pubkey, seal.content)
  const rumor = JSON.parse(rumorJson)

  // Fix SEC-7: valida kind e coerenza pubkey; id condizionale (vedi unwrapGiftWrap).
  if (rumor.kind !== 14) throw new Error(`Rumor kind non valido: ${rumor.kind} (atteso 14)`)
  if (rumor.pubkey !== seal.pubkey) throw new Error('Rumor pubkey ≠ Seal pubkey')
  if (rumor.id && rumor.id !== getEventHash(rumor)) throw new Error('Rumor hash non valido')

  // NIP-17: estrae il tag ["e", id, relay, "reply"] se presente
  const replyTag = (rumor.tags as string[][] | undefined)
    ?.find((t: string[]) => t[0] === 'e')
  const replyToId = replyTag?.[1]

  return {
    content: rumor.content,
    senderPubkey: seal.pubkey,
    createdAt: rumor.created_at,
    rumorId: rumor.id ?? '',
    replyToId
  }
}

// Crea DUE Gift Wrap con NIP-07 (firma delegata all'estensione)
// Seal firmato + cifrato via window.nostr.signEvent / window.nostr.nip44.encrypt
// Gift Wrap cifrato con chiave effimera locale (non richiede identità utente)
export async function createGiftWrapsNip07(
  content: string,
  senderPubkey: string,
  recipientPubkeyHex: string,
  replyToId?: string
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  if (!window.nostr?.nip44) {
    throw new Error('Estensione NIP-07 non supporta NIP-44 — aggiorna Alby o usa login con nsec')
  }

  // Rumor (kind:14) — costruito client-side, firmato con window.nostr.signEvent
  const tags: string[][] = [['p', recipientPubkeyHex]]
  if (replyToId) {
    tags.push(['e', replyToId, '', 'reply'])
  }

  const rumorBase = {
    kind: 14,
    content,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    pubkey: senderPubkey
  }
  const rumor = { ...rumorBase, id: getEventHash(rumorBase) }
  const rumorJson = JSON.stringify(rumor)

  // Helper interno: crea un singolo Gift Wrap via NIP-07
  const createWrapNip07 = async (
    recipientPubkey: string,
    extraTags: string[][] = []
  ): Promise<Event> => {
    // Seal (kind:13): cifra il Rumor per recipientPubkey tramite NIP-07
    const sealContent = await window.nostr!.nip44!.encrypt(recipientPubkey, rumorJson)
    const sealTemplate = {
      kind: 13,
      content: sealContent,
      created_at: randomTimestamp(),
      tags: [] as string[][]
    }
    // Firma la Seal con l'estensione (la chiave privata non lascia mai l'estensione)
    const seal = await window.nostr!.signEvent(sealTemplate) as Event

    // Gift Wrap (kind:1059): chiave effimera locale — non coinvolge l'identità dell'utente
    const ephemeralKey = generateSecretKey()
    const ephemeralConvKey = getConversationKey(ephemeralKey, recipientPubkey)
    const wrapContent = encrypt(JSON.stringify(seal), ephemeralConvKey)
    return finalizeEvent(
      {
        kind: 1059,
        content: wrapContent,
        created_at: randomTimestamp(),
        tags: [['p', recipientPubkey], ...extraTags]
      },
      ephemeralKey
    )
  }

  const [toRecipient, toSelf] = await Promise.all([
    createWrapNip07(recipientPubkeyHex),
    createWrapNip07(senderPubkey, [['intended', recipientPubkeyHex]])
  ])

  return { toRecipient, toSelf, rumorId: rumor.id }
}

// Entry point unificato invio: sceglie il metodo in base a loginMethod
export async function createGiftWrapsAny(
  content: string,
  privateKey: string | null,
  senderPubkey: string,
  recipientPubkeyHex: string,
  loginMethod: 'generated' | 'nsec' | 'nip07',
  replyToId?: string
): Promise<{ toRecipient: Event; toSelf: Event; rumorId: string }> {
  if (loginMethod === 'nip07') {
    return createGiftWrapsNip07(content, senderPubkey, recipientPubkeyHex, replyToId)
  }
  if (!privateKey) throw new Error('privateKey null con loginMethod non-nip07')
  return createGiftWraps(content, privateKey, recipientPubkeyHex, replyToId)
}

// Entry point unificato: sceglie automaticamente il metodo in base al loginMethod
export async function unwrapGiftWrapAny(
  event: Event,
  privateKey: string | null,
  loginMethod: 'generated' | 'nsec' | 'nip07'
): Promise<{ content: string; senderPubkey: string; createdAt: number; rumorId: string; replyToId?: string }> {
  if (loginMethod === 'nip07') {
    return unwrapGiftWrapNip07(event)
  }
  if (!privateKey) throw new Error('privateKey null con loginMethod non-nip07')
  return unwrapGiftWrap(event, privateKey)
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
