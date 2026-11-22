// Helper per le donazioni in sats (Lightning Address + zap NIP-57).
//
// Architettura:
//  - GET /.well-known/lnurlp/<name>  → prima risposta LNURL-pay (LUD-16/LUD-06)
//  - GET /api/lnurlp/callback        → callback: crea l'invoice via phoenixd
//  - POST /api/lnurlp/settled        → webhook phoenixd: pubblica la zap receipt
//
// Lo stesso indirizzo Lightning serve sia i pagamenti "nudi" da qualsiasi wallet
// sia gli zap Nostr: se il wallet passa il parametro `nostr` (un zap request
// kind:9734), l'invoice viene ancorata all'hash di quel request e, al pagamento,
// il servizio firma e pubblica una zap receipt (kind:9735). Vedi NIP-57.

import { finalizeEvent, verifyEvent, type Event, type EventTemplate } from 'nostr-tools'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { ServiceKey } from './serviceKey'

// Limiti dell'importo (in millisat). 1 sat minimo, 1M sat massimo: una donazione,
// non un canale di pagamento. minSendable === maxSendable NON è imposto.
export const DONATION_MIN_MSAT = 1_000
export const DONATION_MAX_MSAT = 1_000_000_000
export const DONATION_COMMENT_MAX = 255

// Local-part di default dell'indirizzo Lightning per le donazioni. Sovrascrivibile
// via env (DONATION_LN_NAME) senza toccare il codice. Va tenuta allineata a
// src/lib/config/donation.ts sul frontend.
export const DEFAULT_DONATION_NAME = 'donazioni'

export function donationName(env: { DONATION_LN_NAME?: string }): string {
  return (env.DONATION_LN_NAME || DEFAULT_DONATION_NAME).toLowerCase()
}

// Metadata LUD-06. DEVE essere byte-per-byte identico tra la prima risposta e il
// callback: il wallet verifica che descriptionHash dell'invoice sia sha256 di
// QUESTA stringa. Per questo la centralizziamo qui.
export function buildMetadata(lnAddress: string): string {
  return JSON.stringify([
    ['text/plain', `Donazione a Flectos (${lnAddress})`],
    ['text/identifier', lnAddress],
  ])
}

export function sha256Hex(s: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(s)))
}

export interface ParsedZap {
  event: Event
  raw: string
  relays: string[]
}

/**
 * Valida un zap request (NIP-57 Appendix D) ricevuto sul callback.
 * `raw` è il valore del parametro `nostr` già URL-decodificato (la stringa JSON
 * esatta su cui il wallet calcola l'hash): va conservata e riusata tale e quale.
 */
export function parseZapRequest(
  raw: string,
  expectedAmountMsat: number,
  // pubkey (hex) del servizio: se passata, il tag `p` del request DEVE puntare
  // a noi. Difesa in profondità: evita di firmare receipt per destinatari terzi.
  expectedRecipient?: string,
): { ok: true; zap: ParsedZap } | { ok: false; error: string } {
  let ev: Event
  try {
    ev = JSON.parse(raw) as Event
  } catch {
    return { ok: false, error: 'json non valido' }
  }
  if (!ev || ev.kind !== 9734) return { ok: false, error: 'kind non è 9734' }
  try {
    if (!verifyEvent(ev)) return { ok: false, error: 'firma non valida' }
  } catch {
    return { ok: false, error: 'firma non valida' }
  }
  const tags = Array.isArray(ev.tags) ? ev.tags : []
  const pTags = tags.filter((t) => t[0] === 'p')
  if (pTags.length !== 1 || !/^[0-9a-f]{64}$/i.test(pTags[0][1] || '')) {
    return { ok: false, error: 'tag p mancante o non valido' }
  }
  if (expectedRecipient && pTags[0][1].toLowerCase() !== expectedRecipient.toLowerCase()) {
    return { ok: false, error: 'destinatario non è il servizio' }
  }
  const eTags = tags.filter((t) => t[0] === 'e')
  if (eTags.length > 1) return { ok: false, error: 'troppi tag e' }
  // NIP-57 Appendix D: 0 o 1 tag `P` (pubkey mittente).
  if (tags.filter((t) => t[0] === 'P').length > 1) return { ok: false, error: 'troppi tag P' }

  // Se il zap request dichiara un `amount`, deve combaciare con l'importo chiesto.
  const amountTag = tags.find((t) => t[0] === 'amount')
  if (amountTag) {
    const declared = Number(amountTag[1])
    if (!Number.isFinite(declared) || declared !== expectedAmountMsat) {
      return { ok: false, error: 'amount incoerente' }
    }
  }

  const relaysTag = tags.find((t) => t[0] === 'relays')
  const relays = relaysTag
    ? relaysTag.slice(1).filter((r) => typeof r === 'string' && r.startsWith('wss://'))
    : []

  return { ok: true, zap: { event: ev, raw, relays } }
}

/**
 * Costruisce e firma la zap receipt (kind:9735) col servizio come mittente.
 * `zapRaw` è la stringa JSON esatta del zap request (finisce nel tag description).
 */
export function buildZapReceipt(
  service: ServiceKey,
  zapRaw: string,
  zapEvent: Event,
  bolt11: string,
  paidAtSec: number,
  preimage?: string,
): Event {
  const tags: string[][] = []
  const p = zapEvent.tags.find((t) => t[0] === 'p')
  if (p) tags.push(['p', p[1]])
  const e = zapEvent.tags.find((t) => t[0] === 'e')
  if (e) tags.push(['e', e[1]])
  const a = zapEvent.tags.find((t) => t[0] === 'a')
  if (a) tags.push(['a', a[1]])
  // `P` = pubkey di chi ha zappato (mittente del request), opzionale ma utile.
  tags.push(['P', zapEvent.pubkey])
  tags.push(['bolt11', bolt11])
  tags.push(['description', zapRaw])
  if (preimage) tags.push(['preimage', preimage])

  const tmpl: EventTemplate = {
    kind: 9735,
    created_at: paidAtSec,
    // NIP-57: il content della receipt SHOULD essere vuoto. Il commento del
    // donatore resta nel zap request (tag `description`), non va duplicato qui.
    content: '',
    tags,
  }
  return finalizeEvent(tmpl, service.sk)
}

/**
 * Relay del zap request su cui pubblicare la receipt, oltre a quelli Flectos.
 * NIP-57 non fissa un tetto e i client reali ne mandano 3-8: senza limite, uno
 * zap da 1 sat con centinaia di URL faceva aprire al Worker centinaia di
 * WebSocket verso host scelti da chi paga (lo scudo SSRF ferma le reti
 * interne, non il volume).
 */
export const MAX_REQUESTED_RELAYS = 10

/** Relay richiesti: solo wss://, senza doppioni, al massimo MAX_REQUESTED_RELAYS. */
export function requestedRelays(zap: { tags?: string[][] }): string[] {
  const tag = (zap.tags || []).find((t) => t[0] === 'relays')
  const urls = tag ? tag.slice(1).filter((r) => typeof r === 'string' && r.startsWith('wss://')) : []
  return [...new Set(urls)].slice(0, MAX_REQUESTED_RELAYS)
}
