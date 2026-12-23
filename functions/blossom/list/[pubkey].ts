// GET /blossom/list/<pubkey>, elenco dei blob di una pubkey (BUD-02).
//
// SCELTA PRIVACY: richiede auth (verb list) ed è OWNER-ONLY, la pubkey firmante
// deve combaciare con quella nell'URL. Elencare i blob altrui senza auth
// esporrebbe metadata (quanti blob, dimensioni, timestamp), contro l'invariante.
// Deviazione consapevole dal BUD-02 (che ammette /list pubblico).
// Spec: design interno Fase 1 (Blossom server) §4, §7.

import { nowSec, type Env } from '../../lib/db'
import { HEX64, corsResponse, preflight, serverHostOf } from '../../lib/blossom/http'
import { verifyBlossomAuth } from '../../lib/blossom/auth'
import { listBlobs } from '../../lib/blossom/blobs'
import { corpoErrore } from '../../lib/errore'

function json(body: unknown, status: number): Response {
  return corsResponse(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

export const onRequest: PagesFunction<Env> = async ({ request, params, env }) => {
  if (request.method === 'OPTIONS') return preflight()
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405)

  const pubkey = String(params.pubkey).toLowerCase()
  if (!HEX64.test(pubkey)) return json({ error: 'bad_pubkey' }, 400)

  const now = nowSec()
  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'list', now, serverHost: serverHostOf(request) })
  if (!auth.ok) return json(corpoErrore(auth.code, auth.dettaglio), 401)
  // Owner-only: si elencano solo i propri blob.
  if (auth.pubkey !== pubkey) return json({ error: 'forbidden' }, 403)

  const origin = new URL(request.url).origin
  const rows = await listBlobs(env.DB, pubkey)
  // Blob descriptor BUD-02 per ogni blob.
  const blobs = rows.map((r) => ({
    url: `${origin}/blossom/${r.sha256}`,
    sha256: r.sha256,
    size: r.size,
    type: r.type ?? 'application/octet-stream',
    uploaded: r.created_at,
  }))
  return json(blobs, 200)
}
