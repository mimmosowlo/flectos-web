// PUT /blossom/mirror — copia un blob da un URL remoto (BUD-04). È il pezzo che
// vende resilienza ONESTA della Classe A: l'utente tiene Flectos come uno-di-N.
// Il server fetcha, e R2 verifica lo SHA-256 contro il tag `x` firmato: se non
// torna → 409, nessun blob spurio entra. SSRF guard obbligatoria sull'URL e sui
// redirect. Spec: design interno Fase 1 (Blossom server) §4.1.

import { nowSec, type Env } from '../lib/db'
import { HEX64, MAX_BLOB_BYTES, withCors, preflight } from '../lib/blossom/http'
import { verifyBlossomAuth } from '../lib/blossom/auth'
import { checkUrlSsrf } from '../lib/blossom/ssrf'
import { resolveBlossomQuota, getBlobUsage, ownsBlob, insertBlobOwnership } from '../lib/blossom/blobs'

const MAX_REDIRECTS = 3

function json(body: unknown, status: number, reason?: string): Response {
  const headers = withCors({ 'Content-Type': 'application/json' })
  if (reason) headers.set('X-Reason', reason)
  return new Response(JSON.stringify(body), { status, headers })
}

// Fetch con SSRF guard applicata all'URL iniziale E a ogni redirect (manuale).
async function guardedFetch(
  startUrl: string,
): Promise<{ ok: true; res: Response } | { ok: false; status: number; reason: string }> {
  let current = startUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const chk = checkUrlSsrf(current)
    if (!chk.ok) return { ok: false, status: chk.reason === 'invalid_url' ? 400 : 403, reason: chk.reason }

    const res = await fetch(current, { method: 'GET', redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (!loc) return { ok: false, status: 502, reason: 'bad_redirect' }
      current = new URL(loc, current).toString()
      continue
    }
    return { ok: true, res }
  }
  return { ok: false, status: 502, reason: 'too_many_redirects' }
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (request.method === 'OPTIONS') return preflight()
  if (request.method !== 'PUT') return json({ error: 'method_not_allowed' }, 405)

  const bucket = env.BLOSSOM_BUCKET
  if (!bucket) return json({ error: 'storage_unavailable' }, 503)

  const now = nowSec()
  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'upload', now })
  if (!auth.ok) return json({ error: auth.code, message: auth.message }, 401, 'auth')

  const xHash = auth.event.tags.find((t) => t[0] === 'x')?.[1]?.toLowerCase()
  if (!xHash || !HEX64.test(xHash)) return json({ error: 'missing_x_tag' }, 400, 'missing_x_tag')

  let body: { url?: unknown }
  try {
    body = (await request.json()) as { url?: unknown }
  } catch {
    return json({ error: 'bad_body' }, 400)
  }
  if (typeof body.url !== 'string') return json({ error: 'bad_url' }, 400)

  const pubkey = auth.pubkey

  // SSRF guard + fetch (redirect ri-validati).
  const fetched = await guardedFetch(body.url)
  if (!fetched.ok) return json({ error: 'ssrf_blocked', detail: fetched.reason }, fetched.status, fetched.reason)
  const res = fetched.res
  if (!res.ok) return json({ error: 'upstream_error', status: res.status }, 502, 'upstream_error')
  if (!res.body) return json({ error: 'upstream_empty' }, 502)

  // Cap dimensione (se l'upstream dichiara Content-Length) + pre-check quota.
  const declaredLen = Number(res.headers.get('Content-Length'))
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BLOB_BYTES) {
    return json({ error: 'too_large', max: MAX_BLOB_BYTES }, 413, 'blob_too_large')
  }
  const alreadyOwns = await ownsBlob(env.DB, xHash, pubkey)
  if (!alreadyOwns && Number.isFinite(declaredLen)) {
    const { quotaBytes } = await resolveBlossomQuota(env.DB, pubkey, now)
    const usage = await getBlobUsage(env.DB, pubkey)
    if (usage + declaredLen > quotaBytes) {
      return json({ error: 'quota_exceeded', quota: quotaBytes, used: usage }, 402, 'quota_exceeded')
    }
  }

  const contentType = res.headers.get('Content-Type') || 'application/octet-stream'

  // Stream su R2 con verifica SHA-256: se il contenuto remoto non è il blob
  // autorizzato (tag x), R2 rifiuta → 409 (BUD-04: hash mismatch).
  let obj: R2Object
  try {
    obj = await bucket.put(xHash, res.body, { httpMetadata: { contentType }, sha256: xHash })
  } catch {
    return json({ error: 'hash_mismatch' }, 409, 'sha256_mismatch')
  }

  const size = obj.size
  await insertBlobOwnership(env.DB, { sha256: xHash, pubkey, size, type: contentType, now })

  const origin = new URL(request.url).origin
  return json({ url: `${origin}/blossom/${xHash}`, sha256: xHash, size, type: contentType, uploaded: now }, 201)
}
