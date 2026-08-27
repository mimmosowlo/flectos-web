// NIP-05 verification: https://github.com/nostr-protocol/nips/blob/master/05.md
//
// Un identificativo nip05 è "local@domain" (es. "alice@example.com"). La verifica
// chiede a https://{domain}/.well-known/nostr.json?name={local} e controlla che
// nel JSON di risposta `names.{local}` corrisponda alla pubkey hex dichiarata.

import { nip19 } from 'nostr-tools'

// Regex local-part da NIP-05: solo caratteri ASCII safe. Blocca payload con
// quote/parentesi che potrebbero confondere il server o produrre URL malformate.
const NIP05_NAME_REGEX = /^[a-z0-9._-]+$/i

// Domain regex minimale (no path, no port, no schema): blocca tentativi di
// iniezione di URL completi nel campo nip05.
const NIP05_DOMAIN_REGEX = /^[a-z0-9.-]+\.[a-z]{2,}$/i

// Timeout via AbortController: i server NIP-05 possono essere lenti o down,
// non vogliamo bloccare l'UI di un contatto perché un dominio non risponde.
const NIP05_TIMEOUT_MS = 5_000

// Cap di sicurezza sulla risposta: il JSON dovrebbe essere piccolo, blocchiamo
// risposte multi-MB che potrebbero saturare memoria/parser.
const NIP05_MAX_BYTES = 64 * 1024

export interface Nip05ParseResult {
  name: string
  domain: string
}

/**
 * Suddivide "local@domain" applicando le regex NIP-05. Ritorna null se il
 * formato non rispetta la spec (impedisce verify su input arbitrari).
 */
export function parseNip05(nip05: string): Nip05ParseResult | null {
  const trimmed = nip05.trim()
  const at = trimmed.indexOf('@')
  if (at <= 0 || at === trimmed.length - 1) return null
  // NIP-05: local-part e dominio sono case-insensitive. Normalizziamo a lowercase
  // così la query `?name=` e il match della chiave in "names" combaciano coi server
  // che listano i nomi in minuscolo (convenzione della spec).
  const name = trimmed.slice(0, at).toLowerCase()
  const domain = trimmed.slice(at + 1).toLowerCase()
  if (!NIP05_NAME_REGEX.test(name)) return null
  if (!NIP05_DOMAIN_REGEX.test(domain)) return null
  return { name, domain }
}

/**
 * Estrae names[name] con match esatto e, in fallback, case-insensitive sulle
 * chiavi: alcuni server rispondono con la chiave nel case di registrazione, non
 * necessariamente lowercase.
 */
function extractName(names: Record<string, unknown>, name: string): string | null {
  const exact = names[name]
  if (typeof exact === 'string') return exact
  for (const [k, v] of Object.entries(names)) {
    if (k.toLowerCase() === name && typeof v === 'string') return v
  }
  return null
}

/**
 * Risolve un identificativo NIP-05 nella corrispondente pubkey hex.
 * Restituisce la pubkey (lowercase hex 64 char) o null se non trovata/errore.
 */
export async function lookupNip05(nip05: string): Promise<string | null> {
  const parsed = parseNip05(nip05)
  if (!parsed) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), NIP05_TIMEOUT_MS)

  try {
    const url = `https://${parsed.domain}/.well-known/nostr.json?name=${encodeURIComponent(parsed.name)}`
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      redirect: 'error'
    })
    if (!res.ok) return null

    const text = await res.text()
    if (text.length > NIP05_MAX_BYTES) return null

    const data = JSON.parse(text)
    const names = data?.names
    if (!names || typeof names !== 'object') return null

    const pubkey = extractName(names, parsed.name)
    if (typeof pubkey !== 'string') return null
    if (!/^[0-9a-f]{64}$/i.test(pubkey)) return null
    return pubkey.toLowerCase()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export type ResolvePubkeyResult =
  | { ok: true; pubkey: string }
  | { ok: false; reason: 'invalid' | 'nip05_not_found' }

/**
 * Risolve un input utente (npub1…, pubkey hex 64 char, oppure identificativo
 * NIP-05 "nome@dominio") nella pubkey hex lowercase.
 *
 * È il punto unico usato sia dalla chat 1-a-1 sia dall'aggiunta membri ai
 * gruppi, così i due flussi accettano gli stessi formati.
 *
 *   - 'invalid'         → formato non riconosciuto (npub/hex malformati)
 *   - 'nip05_not_found' → NIP-05 ben formato ma non risolto (assente/down/timeout)
 */
export async function resolvePubkeyInput(input: string): Promise<ResolvePubkeyResult> {
  const val = input.trim()
  if (!val) return { ok: false, reason: 'invalid' }

  const looksLikeNip05 =
    val.includes('@') && !val.startsWith('npub1') && !/^[0-9a-f]{64}$/i.test(val)

  if (looksLikeNip05) {
    const pubkey = await lookupNip05(val)
    return pubkey ? { ok: true, pubkey } : { ok: false, reason: 'nip05_not_found' }
  }

  try {
    let pubkey = val
    if (val.startsWith('npub1')) {
      const d = nip19.decode(val)
      if (d.type !== 'npub') throw new Error()
      pubkey = d.data as string
    }
    if (!/^[0-9a-f]{64}$/i.test(pubkey)) throw new Error()
    return { ok: true, pubkey: pubkey.toLowerCase() }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}

/**
 * Verifica un identificativo NIP-05 contro la pubkey hex dichiarata.
 *
 * Ritorna true solo se:
 *   - il formato è valido,
 *   - il server risponde 200 con JSON well-formed entro il timeout,
 *   - `names[name]` esiste ed è uguale a `pubkey` (case-insensitive).
 *
 * In ogni altro caso (network error, timeout, JSON malformato, name assente,
 * pubkey diversa) → false. Non solleva mai eccezioni.
 */
/**
 * @returns true se il server conferma la mappatura name → pubkey;
 *          false se il server ha RISPOSTO e la mappatura non regge (esito
 *          definitivo: 4xx, JSON malformato, name assente, pubkey diversa);
 *          null se non è stato possibile verificare ORA (rete, DNS, timeout,
 *          CORS, 5xx, 429) — che non è un fallimento della verifica.
 *
 * Perché 5xx e 429 sono `null` e non `false`: un server momentaneamente
 * sovraccarico o rate-limited non sta dicendo che il name NON è di quel
 * pubkey. Il vecchio comportamento (return false) marciava un contatto
 * legittimo come "non verificato" per 24h (TTL della cache profilo) dopo un
 * singolo picco di carico — finestra esattamente della durata sbagliata per
 * recuperare. Con `null` lo stato `nip05Verified` resta `undefined`, e il
 * backfill di `verifyPendingNip05` lo riprova alla prossima occasione.
 */
export async function verifyNip05(nip05: string, pubkey: string): Promise<boolean | null> {
  const parsed = parseNip05(nip05)
  if (!parsed) return false
  if (!/^[0-9a-f]{64}$/i.test(pubkey)) return false

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), NIP05_TIMEOUT_MS)

  try {
    const url = `https://${parsed.domain}/.well-known/nostr.json?name=${encodeURIComponent(parsed.name)}`
    const res = await fetch(url, {
      signal: controller.signal,
      // No-cors non funziona qui (vogliamo leggere il body): il server NIP-05 deve
      // servire i CORS headers giusti (Access-Control-Allow-Origin: *) — è
      // raccomandazione esplicita della spec.
      headers: { Accept: 'application/json' },
      redirect: 'error' // NIP-05 vieta esplicitamente i redirect
    })
    // Distinguiamo "il server ha parlato e ha detto no" (false) da
    // "il server è temporaneamente incapace di parlare" (null). Solo i 5xx e
    // 429 sono il secondo caso: il resto dei 4xx (404, 403, 400, 410) è un
    // verdetto — il name non c'è, o la richiesta è malformata, e riprovare
    // non cambierà la risposta.
    if (!res.ok) {
      if (res.status === 429 || res.status >= 500) return null
      return false
    }

    // Leggiamo come testo per applicare il cap di taglia prima di JSON.parse.
    const text = await res.text()
    if (text.length > NIP05_MAX_BYTES) return false

    const data = JSON.parse(text)
    const names = data?.names
    if (!names || typeof names !== 'object') return false

    const claimed = extractName(names, parsed.name)
    if (typeof claimed !== 'string') return false
    return claimed.toLowerCase() === pubkey.toLowerCase()
  } catch {
    // Rete assente, DNS giù, timeout, CORS non concesso: il server non ha detto
    // nulla, quindi non sappiamo. `null` — non `false` — così il chiamante non
    // incide una spunta negativa che poi resta in cache (i profili sono
    // persistiti) e fa apparire non verificato un contatto legittimo fino al
    // refresh successivo. Stesso fix applicato sull'app Android (Nip05Verifier).
    return null
  } finally {
    clearTimeout(timer)
  }
}
