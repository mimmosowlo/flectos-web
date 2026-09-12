// Validazione local-part e lista nomi riservati per il servizio NIP-05 @flectos.com.
// Spec: "Sito web/PROGETTO-NIP05-FLECTOS.md" §2, §6.
//
// Charset deciso dal progetto: a-z, 0-9, _, - (sottoinsieme stretto di quanto
// ammesso da NIP-05, che includerebbe anche il punto). Restringere riduce
// l'ambiguità visiva e gli omoglifi sfruttabili per impersonazione.

// Lunghezze: min 2 evita nomi-lettera contesi e indistinguibili; max 30 è un
// cap di sanità (i local-part lunghi non servono a nessuno e gonfiano il JSON).
export const NAME_MIN_LENGTH = 2
export const NAME_MAX_LENGTH = 30

// Charset consentito. NB: nessuna maiuscola — i nomi sono normalizzati a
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

export type NameValidation =
  | { ok: true; name: string }
  | { ok: false; code: 'empty' | 'too_short' | 'too_long' | 'charset' | 'reserved'; message: string }

/**
 * Normalizza una local-part: trim + lowercase. Non valida — usare insieme a
 * validateName(). Separata così il chiamante può normalizzare prima del lookup.
 */
export function normalizeName(raw: string): string {
  return raw.trim().toLowerCase()
}

/**
 * Valida una local-part secondo la policy del servizio. Assume input già
 * normalizzato (lowercase/trim) — chiama normalizeName() a monte.
 *
 * Ritorna { ok: true, name } oppure { ok: false, code, message } con un codice
 * stabile (mappabile su status HTTP/i18n) e un messaggio leggibile.
 */
export function validateName(name: string): NameValidation {
  if (name.length === 0) {
    return { ok: false, code: 'empty', message: 'Il nome non può essere vuoto.' }
  }
  if (name.length < NAME_MIN_LENGTH) {
    return { ok: false, code: 'too_short', message: `Il nome deve avere almeno ${NAME_MIN_LENGTH} caratteri.` }
  }
  if (name.length > NAME_MAX_LENGTH) {
    return { ok: false, code: 'too_long', message: `Il nome può avere al massimo ${NAME_MAX_LENGTH} caratteri.` }
  }
  if (!NAME_CHARSET_REGEX.test(name)) {
    return { ok: false, code: 'charset', message: 'Ammessi solo lettere minuscole, cifre, trattino e underscore.' }
  }
  if (isReserved(name)) {
    return { ok: false, code: 'reserved', message: 'Questo nome è riservato e non può essere registrato.' }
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
