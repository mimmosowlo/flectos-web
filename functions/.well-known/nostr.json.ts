// GET /.well-known/nostr.json?name=<local-part> — lookup pubblico NIP-05.
// Spec: NIP-05 + "PROGETTO-NIP05-FLECTOS.md" §3, §7.1.
//
// Function DINAMICA (non file statico): Cloudflare Pages ignora le cartelle che
// iniziano con "." nello statico, e comunque serve un mapping da D1. La
// precedenza su un eventuale vecchio file statico `_@flectos.com`/nostr.json è
// garantita includendo questo path in functions/_routes.json.
//
// Regole NIP-05 rispettate: pubkey hex lowercase, CORS *, nessun redirect.

import { getActiveName, type Env } from '../lib/db'
import { resolveRelays } from '../lib/relays'
import { normalizeName } from '../lib/names'

const CORS_HEADERS: Record<string, string> = {
  // NIP-05 richiede esplicitamente l'accesso cross-origin dai client web.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept',
  'Content-Type': 'application/json',
  // Breve cache: il mapping cambia di rado, ma deve propagarsi in fretta su
  // revoca/scadenza. 300s come nel vecchio _headers.
  'Cache-Control': 'public, max-age=300',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS })
}

export const onRequestOptions: PagesFunction<Env> = async () => {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  const rawName = url.searchParams.get('name')

  // Senza ?name= NON serviamo l'intero file: scelta privacy (§9) per non
  // permettere l'enumerazione banale di tutti i nomi/pubkey registrati.
  if (rawName === null) {
    return json({ names: {} })
  }

  const name = normalizeName(rawName)

  // TEMP DEBUG — da rimuovere dopo la diagnosi del 500. Distingue "binding D1
  // non agganciato a questo deploy" da "errore SQL" (tabella mancante, ecc.).
  if (!env.DB) {
    return json({ _debug: 'env.DB undefined: binding D1 non presente su QUESTO deploy (controlla ambiente Preview)' }, 500)
  }
  let row
  try {
    row = await getActiveName(env.DB, name)
  } catch (e) {
    return json({ _debug: 'errore query D1', message: e instanceof Error ? e.message : String(e) }, 500)
  }
  // FINE TEMP DEBUG

  if (!row) {
    // Nome non registrato/non attivo: risposta NIP-05 vuota (mai 404 sul body).
    return json({ names: {} })
  }

  const pubkey = row.pubkey_hex.toLowerCase()
  return json({
    names: { [name]: pubkey },
    relays: { [pubkey]: resolveRelays(row.relays_json) },
  })
}
