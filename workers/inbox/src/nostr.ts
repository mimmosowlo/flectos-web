// Helper Nostr PURI per il relay inbox (NIP-01): id/verifica evento e matching
// dei filtri. Nessuna dipendenza da WebSocket/DO → testabili in isolamento.

// Specifier con estensione e @noble 2.x, come il resto del progetto: questo
// Worker vive dentro il repo del sito (bundla anche functions/lib/pay/services)
// e Cloudflare Workers Builds installa le dipendenze SOLO alla radice, quindi
// esbuild risolve @noble dal node_modules del progetto padre e non da quello
// del Worker. Restando sulla 1.x con i vecchi specifier senza estensione il
// bundle non si costruiva affatto:
//   ✘ [ERROR] Could not resolve "@noble/curves/secp256k1"
//   The path "./secp256k1" is not exported by package "@noble/curves"
// F-23 voleva una sola implementazione di secp256k1 e SHA-256 in tutto il
// progetto: il Worker era l'ultimo pezzo rimasto indietro.
import { schnorr } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

export interface NostrEvent {
  id: string
  pubkey: string
  created_at: number
  kind: number
  tags: string[][]
  content: string
  sig: string
}

export interface Filter {
  ids?: string[]
  authors?: string[]
  kinds?: number[]
  since?: number
  until?: number
  limit?: number
  [tag: `#${string}`]: string[] | undefined
}

const HEX64 = /^[0-9a-f]{64}$/
const HEX128 = /^[0-9a-f]{128}$/

/** Finestre di validità temporale per i kind dell'inbox (CF-02). */
export const GIFT_WRAP_MAX_PAST_SEC = 7 * 86400
export const MAX_FUTURE_SEC = 600
export const CALL_SIGNAL_MAX_SKEW_SEC = 120

/** id NIP-01 = sha256 della serializzazione canonica [0,pubkey,created_at,kind,tags,content]. */
export function getEventId(e: Pick<NostrEvent, 'pubkey' | 'created_at' | 'kind' | 'tags' | 'content'>): string {
  const serial = JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])
  return bytesToHex(sha256(new TextEncoder().encode(serial)))
}

/** Valida la sola struttura economica (senza hash/Schnorr), usata prima del rate-limit. */
export function hasValidEventShape(e: unknown): e is NostrEvent {
  if (!e || typeof e !== 'object') return false
  const ev = e as NostrEvent
  if (!HEX64.test(ev.id ?? '') || !HEX64.test(ev.pubkey ?? '') || typeof ev.sig !== 'string' || !HEX128.test(ev.sig)) {
    return false
  }
  if (!Number.isSafeInteger(ev.kind) || ev.kind < 0 || ev.kind > 65535) return false
  if (!Number.isSafeInteger(ev.created_at) || ev.created_at < 0) return false
  if (typeof ev.content !== 'string') return false
  if (!Array.isArray(ev.tags) || !ev.tags.every((t) => Array.isArray(t) && t.every((x) => typeof x === 'string'))) {
    return false
  }
  return true
}

/** Valida created_at con finestra generosa (~7gg) per gift wrap NIP-59 e stretta per 21059. */
export function isValidCreatedAt(e: Pick<NostrEvent, 'kind' | 'created_at'>, now: number): boolean {
  if (!Number.isSafeInteger(e.created_at) || e.created_at < 0) return false
  if (e.kind === 1059) {
    return e.created_at >= now - GIFT_WRAP_MAX_PAST_SEC && e.created_at <= now + MAX_FUTURE_SEC
  }
  if (e.kind === CALL_SIGNAL_KIND) {
    return Math.abs(now - e.created_at) <= CALL_SIGNAL_MAX_SKEW_SEC
  }
  return e.created_at <= now + MAX_FUTURE_SEC
}

/** Valida struttura + id + firma Schnorr BIP340. Type guard. */
export function verifyEvent(e: unknown): e is NostrEvent {
  if (!hasValidEventShape(e)) return false
  if (e.id !== getEventId(e)) return false
  try {
    // @noble/curves 2.x vuole byte, non hex: la 1.x accettava le stringhe e le
    // convertiva da sé. Le tre stringhe sono già validate come hex dai test di
    // forma qui sopra, quindi hexToBytes non può fallire su input accettati.
    return schnorr.verify(hexToBytes(e.sig), hexToBytes(e.id), hexToBytes(e.pubkey))
  } catch {
    return false
  }
}

/** True se l'evento soddisfa il filtro (NIP-01: ids/authors/kinds/since/until/#tag). */
export function matchFilter(f: Filter, e: NostrEvent): boolean {
  if (f.ids && !f.ids.includes(e.id)) return false
  if (f.authors && !f.authors.includes(e.pubkey)) return false
  if (f.kinds && !f.kinds.includes(e.kind)) return false
  if (f.since != null && e.created_at < f.since) return false
  if (f.until != null && e.created_at > f.until) return false
  for (const key of Object.keys(f)) {
    if (key[0] !== '#') continue
    const wanted = (f as Record<string, string[] | undefined>)[key]
    if (!wanted) continue
    const name = key.slice(1)
    if (!e.tags.some((t) => t[0] === name && wanted.includes(t[1]))) return false
  }
  return true
}

export function matchFilters(filters: Filter[], e: NostrEvent): boolean {
  return filters.some((f) => matchFilter(f, e))
}

// Normalizza un URL di relay per il confronto NIP-42. Cloudflare consegna la
// richiesta di upgrade WS con scheme `https:`, mentre il client firma il tag
// `relay` con `wss:`, stesso relay: riduciamo la famiglia ws/http a
// secure|insecure (senza però far combaciare secure con insecure). Host in
// minuscolo, niente slash finale. null se non è un URL valido.
export function canonicalRelayUrl(u: string): string | null {
  try {
    const url = new URL(u.trim())
    const scheme =
      url.protocol === 'wss:' || url.protocol === 'https:' ? 'secure'
      : url.protocol === 'ws:' || url.protocol === 'http:' ? 'insecure'
      : null
    if (!scheme) return null
    const path = url.pathname.replace(/\/+$/, '')
    return `${scheme}://${url.host.toLowerCase()}${path}`
  } catch {
    return null
  }
}

/**
 * Verifica un evento di AUTH NIP-42 (kind:22242) contro la challenge di questa
 * connessione e l'URL di QUESTO relay. Ritorna la pubkey autenticata se valido,
 * altrimenti null.
 */
export function authedPubkey(event: unknown, challenge: string, now: number, expectedRelayUrl: string): string | null {
  if (!verifyEvent(event)) return null
  if (event.kind !== 22242) return null
  if (Math.abs(now - event.created_at) > 600) return null // freschezza ±10 min
  const ch = event.tags.find((t) => t[0] === 'challenge')?.[1]
  if (ch !== challenge) return null // la challenge unica per connessione impedisce il replay
  // NIP-42: il tag `relay` DEVE puntare a questo relay. Senza questo controllo un
  // relay malevolo può inoltrare la challenge di un ALTRO relay al client e
  // rigirare l'AUTH firmata lì (credential relaying), impersonificazione.
  const relayTag = event.tags.find((t) => t[0] === 'relay')?.[1]
  const want = canonicalRelayUrl(expectedRelayUrl)
  const got = relayTag ? canonicalRelayUrl(relayTag) : null
  if (!want || !got || want !== got) return null
  return event.pubkey
}

/**
 * Policy di accettazione dell'inbox: conserva SOLO eventi firmati dal titolare
 * (relay personale) o gift wrap kind:1059 indirizzati a lui (#p==owner). PURA.
 */
/** Wrap ephemeral del signaling chiamate (NIP-AC). */
export const CALL_SIGNAL_KIND = 21059

export function isAcceptable(e: NostrEvent, owner: string): boolean {
  // Never persist non-call ephemeral events (e.g. leaked NIP-42 kind:22242 or
  // NIP-98 kind:27235), even if signed by the owner.
  if (isEphemeralKind(e.kind) && e.kind !== CALL_SIGNAL_KIND) return false
  if (e.pubkey === owner) return true
  const perIlTitolare = e.tags.some((t) => t[0] === 'p' && t[1] === owner)
  if (e.kind === 1059 && perIlTitolare) return true
  // Signaling delle chiamate: stessa regola dei gift wrap (indirizzato al
  // titolare), ma conservato pochi secondi, vedi la retention in inbox.ts.
  if (e.kind === CALL_SIGNAL_KIND && perIlTitolare) return true
  return false
}

/**
 * Returns true when an event signed by the inbox owner must be rejected
 * because the WebSocket connection has not completed NIP-42 AUTH [SEC-21].
 * Gift wraps (kind:1059) and call signals (kind:21059) from other senders remain open.
 */
export function requiresOwnerAuth(e: NostrEvent, owner: string, authed: boolean): boolean {
  return e.pubkey === owner && !authed
}

// Semantica NIP-01 dei kind (per la retention del Pezzo 3).
export function isReplaceable(kind: number): boolean {
  return kind === 0 || kind === 3 || (kind >= 10000 && kind < 20000)
}
export function isAddressable(kind: number): boolean {
  return kind >= 30000 && kind < 40000
}
export function isEphemeralKind(kind: number): boolean {
  return kind >= 20000 && kind < 30000
}
