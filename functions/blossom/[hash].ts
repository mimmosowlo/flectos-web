// /blossom/<sha256> — retrieval (GET/HEAD, BUD-01) e delete (DELETE, BUD-02).
// GET/HEAD pubblici, no auth: i blob sono ciphertext E2EE, la confidenzialità è
// dell'utente (§0 D5). Supporta range, ETag (= lo SHA-256, validatore forte
// content-addressed), 304, CORS. DELETE è firmato (verb delete, tag x = hash).
// I segmenti statici (/upload, /mirror, /list) hanno precedenza: qui arrivano
// solo gli SHA-256. Spec: design interno Fase 1 (Blossom server) §4.

import { nowSec, type Env } from '../lib/db'
import { HEX64, corsResponse, preflight, parseRange } from '../lib/blossom/http'
import { verifyBlossomAuth } from '../lib/blossom/auth'
import { deleteBlobOwnership, countOwners } from '../lib/blossom/blobs'
import { releaseBlobBilling } from '../lib/blossom/limits'

export const onRequest: PagesFunction<Env> = async ({ request, params, env }) => {
  if (request.method === 'OPTIONS') return preflight()

  // params.hash può essere string | string[]; qui è un singolo segmento.
  const hash = String(params.hash).toLowerCase()

  if (request.method === 'DELETE') return handleDelete(hash, request, env)

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return corsResponse(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', Allow: 'GET, HEAD, DELETE, OPTIONS' },
    })
  }
  if (!HEX64.test(hash)) {
    return corsResponse(JSON.stringify({ error: 'bad_hash' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  }

  const bucket = env.BLOSSOM_BUCKET
  if (!bucket) {
    return corsResponse(JSON.stringify({ error: 'storage_unavailable' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
  }

  const etag = `"${hash}"`

  // Conditional: content-addressed, quindi If-None-Match sull'hash è definitivo.
  const inm = request.headers.get('If-None-Match')
  if (inm && inm.split(',').some((t) => t.trim() === etag || t.trim() === '*')) {
    return corsResponse(null, { status: 304, headers: { ETag: etag } })
  }

  // HEAD: solo metadata, nessun body.
  if (request.method === 'HEAD') {
    const meta = await bucket.head(hash)
    if (!meta) return corsResponse(null, { status: 404 })
    const headers = new Headers()
    meta.writeHttpMetadata(headers)
    headers.set('Content-Length', String(meta.size))
    headers.set('ETag', etag)
    headers.set('Accept-Ranges', 'bytes')
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/octet-stream')
    return corsResponse(null, { status: 200, headers })
  }

  // GET con Range: prima la size (head), valida, poi get parziale.
  const rangeHeader = request.headers.get('Range')
  if (rangeHeader) {
    const meta = await bucket.head(hash)
    if (!meta) return corsResponse(null, { status: 404 })
    const r = parseRange(rangeHeader, meta.size)
    if (r === 'unsatisfiable') {
      return corsResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${meta.size}`, 'Accept-Ranges': 'bytes' } })
    }
    if (r) {
      const obj = await bucket.get(hash, { range: { offset: r.offset, length: r.length } })
      if (!obj) return corsResponse(null, { status: 404 })
      const headers = new Headers()
      obj.writeHttpMetadata(headers)
      headers.set('Content-Range', `bytes ${r.offset}-${r.offset + r.length - 1}/${meta.size}`)
      headers.set('Content-Length', String(r.length))
      headers.set('ETag', etag)
      headers.set('Accept-Ranges', 'bytes')
      if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/octet-stream')
      return corsResponse(obj.body, { status: 206, headers })
    }
    // range malformato: cade al full body sotto.
  }

  const obj = await bucket.get(hash)
  if (!obj) return corsResponse(null, { status: 404 })
  const headers = new Headers()
  obj.writeHttpMetadata(headers)
  headers.set('Content-Length', String(obj.size))
  headers.set('ETag', etag)
  headers.set('Accept-Ranges', 'bytes')
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/octet-stream')
  return corsResponse(obj.body, { status: 200, headers })
}

// --- DELETE /blossom/<sha256> (BUD-02) ---------------------------------------
// Firmato (verb delete, tag x = hash). Rimuove SOLO la proprietà del chiamante;
// l'oggetto R2 si cancella (GC) solo quando sparisce l'ultimo owner — così non
// tolgo un blob ancora posseduto da altri.
function json(body: unknown, status: number): Response {
  return corsResponse(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function handleDelete(hash: string, request: Request, env: Env): Promise<Response> {
  if (!HEX64.test(hash)) return json({ error: 'bad_hash' }, 404)
  const bucket = env.BLOSSOM_BUCKET
  if (!bucket) return json({ error: 'storage_unavailable' }, 503)

  const now = nowSec()
  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'delete', now, blobHash: hash })
  if (!auth.ok) return json({ error: auth.code, message: auth.message }, 401)

  const existed = await deleteBlobOwnership(env.DB, hash, auth.pubkey)
  if (!existed) return json({ error: 'not_found' }, 404)

  // Ultimo owner? allora l'oggetto R2 è orfano: rimuovilo e libera il billing
  // (decrementa il cap globale free se il blob era del pool free, #21).
  if ((await countOwners(env.DB, hash)) === 0) {
    await bucket.delete(hash)
    await releaseBlobBilling(env.DB, hash)
  }
  return json({ deleted: true, sha256: hash }, 200)
}
