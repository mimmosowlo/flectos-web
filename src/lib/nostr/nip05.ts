// NIP-05 verification: https://github.com/nostr-protocol/nips/blob/master/05.md
//
// Un identificativo nip05 è "local@domain" (es. "alice@example.com"). La verifica
// chiede a https://{domain}/.well-known/nostr.json?name={local} e controlla che
// nel JSON di risposta `names.{local}` corrisponda alla pubkey hex dichiarata.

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
  const at = nip05.indexOf('@')
  if (at <= 0 || at === nip05.length - 1) return null
  const name = nip05.slice(0, at)
  const domain = nip05.slice(at + 1)
  if (!NIP05_NAME_REGEX.test(name)) return null
  if (!NIP05_DOMAIN_REGEX.test(domain)) return null
  return { name, domain }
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

    const pubkey = names[parsed.name]
    if (typeof pubkey !== 'string') return null
    if (!/^[0-9a-f]{64}$/i.test(pubkey)) return null
    return pubkey.toLowerCase()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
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
export async function verifyNip05(nip05: string, pubkey: string): Promise<boolean> {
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
    if (!res.ok) return false

    // Leggiamo come testo per applicare il cap di taglia prima di JSON.parse.
    const text = await res.text()
    if (text.length > NIP05_MAX_BYTES) return false

    const data = JSON.parse(text)
    const names = data?.names
    if (!names || typeof names !== 'object') return false

    const claimed = names[parsed.name]
    if (typeof claimed !== 'string') return false
    return claimed.toLowerCase() === pubkey.toLowerCase()
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
