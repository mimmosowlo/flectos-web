// GET /.well-known/lnurlp/<name> — prima risposta LNURL-pay (LUD-16 Lightning
// Address + LUD-06). Serve l'indirizzo delle donazioni: <name>@<host>.
// Con FLECTOS_SERVICE_NSEC configurata dichiara anche il supporto agli zap
// NIP-57 (allowsNostr + nostrPubkey).
//
// Il pagamento vero e la creazione dell'invoice avvengono nel callback
// (/api/lnurlp/callback), non qui.

import { type Env } from '../../lib/db'
import { parseServiceKey } from '../../lib/serviceKey'
import {
  donationName,
  buildMetadata,
  DONATION_MIN_MSAT,
  DONATION_MAX_MSAT,
  DONATION_COMMENT_MAX,
} from '../../lib/donations'

const CORS: Record<string, string> = {
  // I wallet risolvono l'indirizzo da origini diverse: CORS aperto come NIP-05.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'public, max-age=300',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: CORS })
}

export const onRequestOptions: PagesFunction<Env> = async () =>
  new Response(null, { status: 204, headers: CORS })

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const name = String(params.name || '').toLowerCase()
  // Un solo indirizzo servito (quello delle donazioni): tutto il resto è ERROR,
  // come richiede LUD-06 (mai un body vuoto/500).
  if (name !== donationName(env)) {
    return json({ status: 'ERROR', reason: 'Destinatario sconosciuto' }, 404)
  }

  const url = new URL(request.url)
  const lnAddress = `${name}@${url.host}`

  const resp: Record<string, unknown> = {
    tag: 'payRequest',
    callback: `${url.origin}/api/lnurlp/callback`,
    minSendable: DONATION_MIN_MSAT,
    maxSendable: DONATION_MAX_MSAT,
    metadata: buildMetadata(lnAddress),
    commentAllowed: DONATION_COMMENT_MAX,
  }

  // Zap NIP-57 solo se il servizio ha una chiave per firmare le receipt.
  const svc = parseServiceKey(env.FLECTOS_SERVICE_NSEC)
  if (svc) {
    resp.allowsNostr = true
    resp.nostrPubkey = svc.pk
  }

  return json(resp)
}
