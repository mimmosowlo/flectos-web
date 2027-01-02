// Verifica dell'auth event Blossom (kind:24242, BUD-01/02) lato server. Gemello
// di nip98.ts ma col contratto Blossom: la freschezza è il tag `expiration` (non
// created_at), e il tag `x` lega il token AL blob specifico (SHA-256).
// Contratto client: src/lib/nostr/blossom.ts (verb via tag `t`, x, expiration).
// Spec: design interno Fase 1 (Blossom server) §2.

import { verifyEvent } from 'nostr-tools'
import type { Event } from 'nostr-tools'
import { CODICI } from '../codici'

const BLOSSOM_AUTH_KIND = 24242

// I verbi Blossom (tag `t`): retrieval, upload, list, delete.
export type BlossomVerb = 'get' | 'upload' | 'list' | 'delete'

// Finestra massima di validità di un token (tag `expiration`) rispetto ad "ora".
// Rimane a 2h per retrocompatibilità con i client Android/Desktop v0.1.6.h che
// firmano token da 1h; l'anti-replay su `delete` e `mirror` è garantito da
// `consumeAuthEvent()`. Stringere a 900s/300s dopo il rollout dei client aggiornati.
const MAX_EXPIRATION_WINDOW_SEC = 2 * 60 * 60

/**
 * Esito della verifica.
 *
 * `code` è un codice STABILE di `codici.ts`, non una frase: l'API Blossom lo
 * restituisce, e il client lo traduce col proprio dizionario. `dettaglio` porta
 * il valore da interpolare quando la frase ne ha uno (il kind atteso, il verbo).
 */
export type BlossomAuthResult =
  | { ok: true; event: Event; pubkey: string }
  | { ok: false; code: BlossomAuthErrorCode; dettaglio?: string }

/** I codici che questa verifica può produrre. */
export type BlossomAuthErrorCode =
  | typeof CODICI.BLOSSOM_AUTH_MISSING_HEADER
  | typeof CODICI.BLOSSOM_AUTH_MALFORMED
  | typeof CODICI.BLOSSOM_AUTH_EVENT_UNDECODABLE
  | typeof CODICI.BLOSSOM_AUTH_BAD_KIND
  | typeof CODICI.BLOSSOM_AUTH_BAD_SIGNATURE
  | typeof CODICI.BLOSSOM_AUTH_MISSING_EXPIRATION
  | typeof CODICI.BLOSSOM_AUTH_EXPIRED
  | typeof CODICI.BLOSSOM_AUTH_EXPIRATION_TOO_FAR
  | typeof CODICI.BLOSSOM_AUTH_VERB_MISMATCH
  | typeof CODICI.BLOSSOM_AUTH_BLOB_MISMATCH
  | typeof CODICI.BLOSSOM_AUTH_SERVER_MISMATCH

function tagValue(event: Event, name: string): string | undefined {
  return event.tags.find((t) => t[0] === name)?.[1]
}

/** True se l'evento porta un tag `['x', hash]` con hash === atteso (case-insensitive). */
function hasBlobTag(event: Event, blobHash: string): boolean {
  const wanted = blobHash.toLowerCase()
  return event.tags.some((t) => t[0] === 'x' && typeof t[1] === 'string' && t[1].toLowerCase() === wanted)
}

/**
 * True se il token si dichiara valido per questo dominio.
 *
 * BUD-11 (`server` tag): "If one or more `server` tags are present, the server
 * MUST verify that its domain name appears in at least one `server` tag".
 *
 * Senza alcun tag `server` il token vale su QUALUNQUE server Blossom, ed è il
 * caso che BUD-11 chiama esplicitamente pericoloso: un token di `delete`
 * intercettato si può rigiocare contro ogni altro server che ospita lo stesso
 * blob. Il rimedio è che i NOSTRI client lo leghino sempre (tag `server`); qui
 * si RISPETTA il vincolo quando c'è. Rifiutare i token senza tag romperebbe i
 * client di terzi e i client non ancora aggiornati, e BUD-11 non lo chiede.
 */
function claimsServer(event: Event, serverHost: string): boolean {
  const wanted = serverHost.toLowerCase()
  const dichiarati = event.tags.filter((t) => t[0] === 'server')
  if (dichiarati.length === 0) return true
  return dichiarati.some((t) => typeof t[1] === 'string' && t[1].toLowerCase() === wanted)
}

/**
 * Verifica un header `Authorization: Nostr <base64>` Blossom contro l'operazione.
 *
 * @param authHeader header Authorization grezzo
 * @param opts.verb  verbo atteso (deve combaciare col tag `t`)
 * @param opts.now   unix seconds correnti
 * @param opts.serverHost  dominio di QUESTO server (`new URL(request.url).host`).
 *   Obbligatorio di proposito: se fosse opzionale, una rotta che se ne dimentica
 *   salterebbe in silenzio il controllo BUD-11, cioè proprio il buco che il
 *   parametro esiste per chiudere. Così il `tsc` è il guardiano.
 * @param opts.blobHash  se presente (upload/delete), un tag `x` deve combaciare
 *
 * Verifica: schema header, base64/JSON, kind 24242, firma Schnorr (verifyEvent),
 * `expiration` presente e non scaduta, tag `t` === verb, binding al server
 * (tag `server`, se presente) e (se richiesto) tag `x` — nell'ordine di BUD-11 §
 * Validation.
 */
export function verifyBlossomAuth(
  authHeader: string | null,
  opts: { verb: BlossomVerb; now: number; serverHost: string; blobHash?: string },
): BlossomAuthResult {
  if (!authHeader) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_MISSING_HEADER }
  }

  const match = /^Nostr\s+(.+)$/i.exec(authHeader.trim())
  if (!match) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_MALFORMED }
  }

  let event: Event
  try {
    event = JSON.parse(atob(match[1].trim())) as Event
  } catch {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_EVENT_UNDECODABLE }
  }

  if (event.kind !== BLOSSOM_AUTH_KIND) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_BAD_KIND, dettaglio: String(BLOSSOM_AUTH_KIND) }
  }

  // verifyEvent ricalcola l'id e verifica la firma Schnorr: integrità + firma.
  if (!verifyEvent(event)) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_BAD_SIGNATURE }
  }

  // Freschezza Blossom: l'evento vale finché non scade il tag `expiration`.
  const expRaw = tagValue(event, 'expiration')
  if (!expRaw) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_MISSING_EXPIRATION }
  }
  const exp = Number(expRaw)
  if (!Number.isFinite(exp) || exp <= opts.now) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_EXPIRED }
  }
  // Cap sul futuro: senza, un token con expiration lontanissima resta replayabile
  // per anni (soprattutto delete). Il client usa 1h; limitiamo a 2h (tolleranza
  // di clock). Riduce la finestra di replay di un token catturato.
  if (exp > opts.now + MAX_EXPIRATION_WINDOW_SEC) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_EXPIRATION_TOO_FAR }
  }

  // Il verbo dichiarato (tag `t`) deve combaciare con l'operazione richiesta.
  if (tagValue(event, 't') !== opts.verb) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_VERB_MISMATCH, dettaglio: opts.verb }
  }


  // Binding al server (BUD-11 § Validation, punto 5).
  if (!claimsServer(event, opts.serverHost)) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_SERVER_MISMATCH }
  }

  // Binding al blob: per upload/delete un tag `x` deve essere l'hash del blob.
  if (opts.blobHash !== undefined && !hasBlobTag(event, opts.blobHash)) {
    return { ok: false, code: CODICI.BLOSSOM_AUTH_BLOB_MISMATCH }
  }

  return { ok: true, event, pubkey: event.pubkey.toLowerCase() }
}
