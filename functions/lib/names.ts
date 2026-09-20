// Validazione local-part e lista nomi riservati per il servizio NIP-05 @flectos.com.
// Spec: "Sito web/PROGETTO-NIP05-FLECTOS.md" §2, §6.
//
// Charset deciso dal progetto: a-z, 0-9, _, - (sottoinsieme stretto di quanto
// ammesso da NIP-05, che includerebbe anche il punto). Restringere riduce
// l'ambiguità visiva e gli omoglifi sfruttabili per impersonazione.

import { CODICI } from './codici'

// Lunghezze: min 2 evita nomi-lettera contesi e indistinguibili; max 30 è un
// cap di sanità (i local-part lunghi non servono a nessuno e gonfiano il JSON).
export const NAME_MIN_LENGTH = 2
export const NAME_MAX_LENGTH = 30

// Charset consentito. NB: nessuna maiuscola, i nomi sono normalizzati a
// lowercase per evitare squatting tra varianti case (mario vs Mario).
const NAME_CHARSET_REGEX = /^[a-z0-9_-]+$/

// pubkey Nostr: hex lowercase, esattamente 64 caratteri (mai npub lato server).
const PUBKEY_HEX_REGEX = /^[0-9a-f]{64}$/

// Nomi riservati: account di servizio, ruoli, e termini che presterebbero
// reputazione a terzi (§9). Lista versionata e code-reviewed invece che in
// tabella DB: è policy, deve passare da una PR, non da una INSERT.
// `_` è il root identifier NIP-05 (flectos.com nudo): mai assegnabile.
export const RESERVED_NAMES: ReadonlySet<string> = new Set([
  '_',
  // identità del servizio
  'flectos', 'flecto', 'team', 'official', 'staff', 'owner',
  // assegnato alla chiave di firma B via migrations/0015_service_name.sql
  'servizio',
  // ruoli / contatti
  'admin', 'administrator', 'root', 'mod', 'moderator', 'support', 'help',
  'info', 'contact', 'abuse', 'security', 'privacy', 'legal', 'billing',
  'payments', 'donate', 'noreply', 'no-reply', 'postmaster', 'webmaster',
  // superfici tecniche / rotte
  'api', 'app', 'www', 'mail', 'status', 'relay', 'relays', 'well-known',
  'nostr', 'pay', 'invoice', 'register', 'login', 'auth',
])

/**
 * Esito della validazione.
 *
 * `code` è un codice stabile di `codici.ts` (niente frase: la frase sta nel
 * dizionario del client), `dettaglio` è la soglia da interpolare quando la
 * frase ne ha una (`NIP05_NAME_TOO_SHORT` → «almeno {min} caratteri»).
 */
export type NameValidation =
  | { ok: true; name: string }
  | { ok: false; code: Nip05NameErrorCode; dettaglio?: string }

/** I codici che questa validazione può produrre. */
export type Nip05NameErrorCode =
  | typeof CODICI.NIP05_NAME_EMPTY
  | typeof CODICI.NIP05_NAME_TOO_SHORT
  | typeof CODICI.NIP05_NAME_TOO_LONG
  | typeof CODICI.NIP05_NAME_CHARSET
  | typeof CODICI.NIP05_NAME_RESERVED

/**
 * Normalizza una local-part: trim + lowercase. Non valida, usare insieme a
 * validateName(). Separata così il chiamante può normalizzare prima del lookup.
 */
export function normalizeName(raw: string): string {
  return raw.trim().toLowerCase()
}

/**
 * Valida una local-part secondo la policy del servizio. Assume input già
 * normalizzato (lowercase/trim), chiama normalizeName() a monte.
 *
 * Ritorna { ok: true, name } oppure { ok: false, code, dettaglio? } con un
 * codice stabile di `codici.ts` (mappabile su status HTTP e su una voce di
 * dizionario lato client) e, quando serve, il valore da interpolare.
 */
export function validateName(name: string): NameValidation {
  if (name.length === 0) {
    return { ok: false, code: CODICI.NIP05_NAME_EMPTY }
  }
  if (name.length < NAME_MIN_LENGTH) {
    return { ok: false, code: CODICI.NIP05_NAME_TOO_SHORT, dettaglio: String(NAME_MIN_LENGTH) }
  }
  if (name.length > NAME_MAX_LENGTH) {
    return { ok: false, code: CODICI.NIP05_NAME_TOO_LONG, dettaglio: String(NAME_MAX_LENGTH) }
  }
  if (!NAME_CHARSET_REGEX.test(name)) {
    return { ok: false, code: CODICI.NIP05_NAME_CHARSET }
  }
  if (isReserved(name)) {
    return { ok: false, code: CODICI.NIP05_NAME_RESERVED }
  }
  return { ok: true, name }
}

/** True se il nome (già normalizzato) è nella lista riservati. */
export function isReserved(name: string): boolean {
  return RESERVED_NAMES.has(name)
}

/** True se la stringa è una pubkey hex lowercase valida (64 char). */
export function isValidPubkeyHex(pubkey: string): boolean {
  return PUBKEY_HEX_REGEX.test(pubkey)
}
