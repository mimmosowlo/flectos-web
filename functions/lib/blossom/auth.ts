// Verifica dell'auth event Blossom (kind:24242, BUD-01/02) lato server. Gemello
// di nip98.ts ma col contratto Blossom: la freschezza è il tag `expiration` (non
// created_at), e il tag `x` lega il token AL blob specifico (SHA-256).
// Contratto client: src/lib/nostr/blossom.ts (verb via tag `t`, x, expiration).
// Spec: design interno Fase 1 (Blossom server) §2.

import { verifyEvent } from 'nostr-tools'
import type { Event } from 'nostr-tools'

const BLOSSOM_AUTH_KIND = 24242

// I verbi Blossom (tag `t`): retrieval, upload, list, delete.
export type BlossomVerb = 'get' | 'upload' | 'list' | 'delete'

// Finestra massima di validità di un token (tag `expiration`) rispetto ad "ora".
// Il client Flectos usa 1h; 2h coprono la tolleranza di clock. Oltre → rifiuto,
// così un token catturato non resta replayabile a lungo.
const MAX_EXPIRATION_WINDOW_SEC = 2 * 60 * 60

export type BlossomAuthResult =
  | { ok: true; event: Event; pubkey: string }
  | { ok: false; code: BlossomAuthErrorCode; message: string }

export type BlossomAuthErrorCode =
  | 'missing_header'
  | 'malformed'
  | 'bad_kind'
  | 'bad_signature'
  | 'missing_expiration'
  | 'expired'
  | 'verb_mismatch'
  | 'blob_mismatch'
  | 'expiration_too_far'

function tagValue(event: Event, name: string): string | undefined {
  return event.tags.find((t) => t[0] === name)?.[1]
}

/** True se l'evento porta un tag `['x', hash]` con hash === atteso (case-insensitive). */
function hasBlobTag(event: Event, blobHash: string): boolean {
  const wanted = blobHash.toLowerCase()
  return event.tags.some((t) => t[0] === 'x' && typeof t[1] === 'string' && t[1].toLowerCase() === wanted)
}

/**
 * Verifica un header `Authorization: Nostr <base64>` Blossom contro l'operazione.
 *
 * @param authHeader header Authorization grezzo
 * @param opts.verb  verbo atteso (deve combaciare col tag `t`)
 * @param opts.now   unix seconds correnti
 * @param opts.blobHash  se presente (upload/delete), un tag `x` deve combaciare
 *
 * Verifica: schema header, base64/JSON, kind 24242, firma Schnorr (verifyEvent),
 * `expiration` presente e non scaduta, tag `t` === verb, e (se richiesto) tag `x`.
 */
export function verifyBlossomAuth(
  authHeader: string | null,
  opts: { verb: BlossomVerb; now: number; blobHash?: string },
): BlossomAuthResult {
  if (!authHeader) {
    return { ok: false, code: 'missing_header', message: 'Header Authorization Blossom mancante.' }
  }

  const match = /^Nostr\s+(.+)$/i.exec(authHeader.trim())
  if (!match) {
    return { ok: false, code: 'malformed', message: 'Authorization deve essere nel formato "Nostr <base64>".' }
  }

  let event: Event
  try {
    event = JSON.parse(atob(match[1].trim())) as Event
  } catch {
    return { ok: false, code: 'malformed', message: 'Evento Blossom non decodificabile (base64/JSON).' }
  }

  if (event.kind !== BLOSSOM_AUTH_KIND) {
    return { ok: false, code: 'bad_kind', message: `Kind atteso ${BLOSSOM_AUTH_KIND} (Blossom).` }
  }

  // verifyEvent ricalcola l'id e verifica la firma Schnorr: integrità + firma.
  if (!verifyEvent(event)) {
    return { ok: false, code: 'bad_signature', message: 'Firma dell\'evento Blossom non valida.' }
  }

  // Freschezza Blossom: l'evento vale finché non scade il tag `expiration`.
  const expRaw = tagValue(event, 'expiration')
  if (!expRaw) {
    return { ok: false, code: 'missing_expiration', message: 'Tag "expiration" mancante.' }
  }
  const exp = Number(expRaw)
  if (!Number.isFinite(exp) || exp <= opts.now) {
    return { ok: false, code: 'expired', message: 'Evento di auth scaduto (expiration).' }
  }
  // Cap sul futuro: senza, un token con expiration lontanissima resta replayabile
  // per anni (soprattutto delete). Il client usa 1h; limitiamo a 2h (tolleranza
  // di clock). Riduce la finestra di replay di un token catturato.
  if (exp > opts.now + MAX_EXPIRATION_WINDOW_SEC) {
    return { ok: false, code: 'expiration_too_far', message: 'Expiration troppo lontana nel futuro.' }
  }

  // Il verbo dichiarato (tag `t`) deve combaciare con l'operazione richiesta.
  if (tagValue(event, 't') !== opts.verb) {
    return { ok: false, code: 'verb_mismatch', message: `Il tag "t" non è "${opts.verb}".` }
  }

  // Binding al blob: per upload/delete un tag `x` deve essere l'hash del blob.
  if (opts.blobHash !== undefined && !hasBlobTag(event, opts.blobHash)) {
    return { ok: false, code: 'blob_mismatch', message: 'Nessun tag "x" corrisponde all\'hash del blob.' }
  }

  return { ok: true, event, pubkey: event.pubkey.toLowerCase() }
}
