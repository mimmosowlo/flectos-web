// Verifica NIP-98 (HTTP Auth, kind:27235) lato server per autenticare le
// operazioni firmate del servizio NIP-05 (reserve/renew/revoke).
// Spec NIP-98: https://github.com/nostr-protocol/nips/blob/master/98.md
// Decisione di design: vedi nota dell'Architect: NIP-98 invece di un kind
// custom, così il client riusa i signer esistenti (NIP-07/46/passkey) e la
// firma è legata a URL + metodo + hash del body (anti-replay/anti-sostituzione).

import { verifyEvent } from 'nostr-tools'
import type { Event } from 'nostr-tools'
import { CODICI } from './codici'

const NIP98_KIND = 27235

// Finestra di freschezza del timestamp: la firma vale solo per ~60s. Stretta
// per ridurre la superficie di replay (rinforzata dal dedup dell'event.id).
const FRESHNESS_WINDOW_SEC = 60

/**
 * Esito della verifica.
 *
 * `code` è un codice STABILE di `codici.ts`, non una frase: l'API lo restituisce
 * al client, che lo traduce con il proprio dizionario. Prima qui viaggiava un
 * `message` italiano, che finiva a schermo anche per un utente inglese.
 *
 * `dettaglio` porta il valore che la frase deve interpolare (il kind atteso),
 * quando ce n'è uno: separato dal codice perché il codice dev'essere confrontabile
 * e identico fra le lingue, il valore no.
 */
export type Nip98Result =
  | { ok: true; event: Event; pubkey: string }
  | { ok: false; code: Nip98ErrorCode; dettaglio?: string }

/** I codici che questa verifica può produrre. Unione stretta: un codice di
 *  un'altra area non compila. */
export type Nip98ErrorCode =
  | typeof CODICI.AUTH_MISSING_HEADER
  | typeof CODICI.AUTH_MALFORMED
  | typeof CODICI.AUTH_EVENT_UNDECODABLE
  | typeof CODICI.AUTH_BAD_KIND
  | typeof CODICI.AUTH_BAD_SIGNATURE
  | typeof CODICI.AUTH_STALE
  | typeof CODICI.AUTH_URL_MISMATCH
  | typeof CODICI.AUTH_METHOD_MISMATCH
  | typeof CODICI.AUTH_PAYLOAD_MISMATCH

function tagValue(event: Event, name: string): string | undefined {
  const tag = event.tags.find((t) => t[0] === name)
  return tag?.[1]
}

/** sha256 hex (lowercase) di una stringa UTF-8, via Web Crypto (Workers). */
export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Confronta due URL: host, pathname (senza slash finale) E query.
 *
 * La query faceva parte del confronto solo per omissione, veniva ignorata, e
 * l'effetto era che una firma catturata restava spendibile, per tutta la
 * finestra di freschezza, su QUALUNQUE parametro dello stesso percorso. Su
 * `/api/nip05/reminders-log`, che filtra per `name`, quello significa leggere
 * gli avvisi di un nome diverso da quello che l'admin aveva autorizzato.
 *
 * I client firmano gia' l'URL completo di query (vedi `fetchReminderLog` nel
 * web e `signedPost` su Android), quindi stringere qui non chiede nulla a
 * nessuno: allinea il controllo a cio' che veniva gia' firmato.
 *
 * Il confronto e' esatto, non normalizzato: due query con gli stessi parametri
 * in ordine diverso sono due richieste diverse, e riordinarle per farle
 * combaciare riaprirebbe uno spiraglio dello stesso tipo.
 */
function sameUrl(a: string, b: string): boolean {
  try {
    const ua = new URL(a)
    const ub = new URL(b)
    const pa = ua.pathname.replace(/\/$/, '')
    const pb = ub.pathname.replace(/\/$/, '')
    // FL-25: anche lo SCHEMA. `https://host/path` e `http://host/path` hanno
    // host, path e query identici, quindi un header firmato per la richiesta in
    // chiaro superava il confronto su quella cifrata (e viceversa): il binding
    // deve coprire l'URL che il firmatario ha visto, non solo la sua parte finale.
    return ua.protocol === ub.protocol && ua.host === ub.host && pa === pb && ua.search === ub.search
  } catch {
    return false
  }
}

/**
 * Verifica un header Authorization NIP-98 contro la request corrente.
 *
 * @param authHeader  valore dell'header `Authorization` (formato "Nostr <base64>")
 * @param requestUrl  request.url (per il match del tag `u`)
 * @param method      metodo HTTP atteso (es. "POST")
 * @param rawBody     body grezzo della request (per il match del tag `payload`)
 * @param now         unix seconds correnti
 *
 * Verifica: schema header, base64/JSON, kind 27235, firma Schnorr (verifyEvent),
 * freschezza created_at, tag `u` == URL, tag `method`, tag `payload` == sha256(body).
 * NON gestisce il dedup dell'event.id: lo fa il chiamante con consumeAuthEvent().
 */
export async function verifyNip98(
  authHeader: string | null,
  requestUrl: string,
  method: string,
  rawBody: string,
  now: number,
): Promise<Nip98Result> {
  if (!authHeader) {
    return { ok: false, code: CODICI.AUTH_MISSING_HEADER }
  }

  const match = /^Nostr\s+(.+)$/i.exec(authHeader.trim())
  if (!match) {
    return { ok: false, code: CODICI.AUTH_MALFORMED }
  }

  let event: Event
  try {
    const json = atob(match[1].trim())
    event = JSON.parse(json) as Event
  } catch {
    return { ok: false, code: CODICI.AUTH_EVENT_UNDECODABLE }
  }

  if (event.kind !== NIP98_KIND) {
    return { ok: false, code: CODICI.AUTH_BAD_KIND, dettaglio: String(NIP98_KIND) }
  }

  // verifyEvent ricalcola l'id e verifica la firma Schnorr: copre integrità+firma.
  if (!verifyEvent(event)) {
    return { ok: false, code: CODICI.AUTH_BAD_SIGNATURE }
  }

  if (Math.abs(now - event.created_at) > FRESHNESS_WINDOW_SEC) {
    return { ok: false, code: CODICI.AUTH_STALE }
  }

  const uTag = tagValue(event, 'u')
  if (!uTag || !sameUrl(uTag, requestUrl)) {
    return { ok: false, code: CODICI.AUTH_URL_MISMATCH }
  }

  const methodTag = tagValue(event, 'method')
  if (!methodTag || methodTag.toUpperCase() !== method.toUpperCase()) {
    return { ok: false, code: CODICI.AUTH_METHOD_MISMATCH }
  }

  // payload è obbligatorio qui (anche se NIP-98 lo rende opzionale): lega la
  // firma al contenuto esatto del body, impedendo di riusarla per un altro nome.
  const payloadTag = tagValue(event, 'payload')
  const bodyHash = await sha256Hex(rawBody)
  if (!payloadTag || payloadTag.toLowerCase() !== bodyHash) {
    return { ok: false, code: CODICI.AUTH_PAYLOAD_MISMATCH }
  }

  return { ok: true, event, pubkey: event.pubkey.toLowerCase() }
}
