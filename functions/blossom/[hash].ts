// /blossom/<sha256>, retrieval (GET/HEAD, BUD-01) e delete (DELETE, BUD-02).
// GET/HEAD pubblici, no auth: i blob sono ciphertext E2EE, la confidenzialità è
// dell'utente (§0 D5). Supporta range, ETag (= lo SHA-256, validatore forte
// content-addressed), 304, CORS. DELETE è firmato (verb delete, tag x = hash).
// I segmenti statici (/upload, /mirror, /list) hanno precedenza: qui arrivano
// solo gli SHA-256. Spec: design interno Fase 1 (Blossom server) §4.

import { consumeAuthEvent, nowSec, type Env } from '../lib/db'
import { HEX64, corsResponse, preflight, parseRange, serverHostOf } from '../lib/blossom/http'
import { verifyBlossomAuth } from '../lib/blossom/auth'
import { deleteBlobOwnership } from '../lib/blossom/blobs'
import { blobObjectKey, runBlobGc } from '../lib/blossom/objects'
import { hardenBlobHeaders } from '../lib/blossom/mime'
import { corpoErrore } from '../lib/errore'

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

  const objectKey = await blobObjectKey(env.DB, hash)
  if (!objectKey) return corsResponse(null, { status: 404 })
  const etag = `"${hash}"`

  // Conditional: content-addressed, quindi If-None-Match sull'hash è definitivo.
  const inm = request.headers.get('If-None-Match')
  if (inm && inm.split(',').some((t) => t.trim() === etag || t.trim() === '*')) {
    return corsResponse(null, { status: 304, headers: { ETag: etag } })
  }

  // HEAD: solo metadata, nessun body.
  if (request.method === 'HEAD') {
    const meta = await bucket.head(objectKey)
    if (!meta) return corsResponse(null, { status: 404 })
    const headers = new Headers()
    meta.writeHttpMetadata(headers)
    headers.set('Content-Length', String(meta.size))
    headers.set('ETag', etag)
    headers.set('Accept-Ranges', 'bytes')
    hardenBlobHeaders(headers, hash)
    return corsResponse(null, { status: 200, headers })
  }

  // GET con Range: prima la size (head), valida, poi get parziale.
  const rangeHeader = request.headers.get('Range')
  if (rangeHeader) {
    const meta = await bucket.head(objectKey)
    if (!meta) return corsResponse(null, { status: 404 })
    const r = parseRange(rangeHeader, meta.size)
    if (r === 'unsatisfiable') {
      return corsResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${meta.size}`, 'Accept-Ranges': 'bytes' } })
    }
    if (r) {
      const obj = await bucket.get(objectKey, { range: { offset: r.offset, length: r.length } })
      if (!obj) return corsResponse(null, { status: 404 })
      const headers = new Headers()
      obj.writeHttpMetadata(headers)
      headers.set('Content-Range', `bytes ${r.offset}-${r.offset + r.length - 1}/${meta.size}`)
      headers.set('Content-Length', String(r.length))
      headers.set('ETag', etag)
      headers.set('Accept-Ranges', 'bytes')
      hardenBlobHeaders(headers, hash)
      return corsResponse(obj.body, { status: 206, headers })
    }
    // range malformato: cade al full body sotto.
  }

  const obj = await bucket.get(objectKey)
  if (!obj) return corsResponse(null, { status: 404 })
  const headers = new Headers()
  obj.writeHttpMetadata(headers)
  headers.set('Content-Length', String(obj.size))
  headers.set('ETag', etag)
  headers.set('Accept-Ranges', 'bytes')
  hardenBlobHeaders(headers, hash)
  return corsResponse(obj.body, { status: 200, headers })
}

// --- DELETE /blossom/<sha256> (BUD-02) ---------------------------------------
// Firmato (verb delete, tag x = hash). Rimuove SOLO la proprietà del chiamante;
// l'oggetto R2 si cancella (GC) solo quando sparisce l'ultimo owner, così non
// tolgo un blob ancora posseduto da altri.
function json(body: unknown, status: number): Response {
  return corsResponse(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function handleDelete(hash: string, request: Request, env: Env): Promise<Response> {
  if (!HEX64.test(hash)) return json({ error: 'bad_hash' }, 404)
  const bucket = env.BLOSSOM_BUCKET
  if (!bucket) return json({ error: 'storage_unavailable' }, 503)

  const now = nowSec()
  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'delete', now, serverHost: serverHostOf(request), blobHash: hash })
  if (!auth.ok) return json(corpoErrore(auth.code, auth.dettaglio), 401)
  if (!(await consumeAuthEvent(env.DB, auth.event.id, now))) {
    return json({ error: 'auth_replay' }, 401)
  }

  const objectKey = await blobObjectKey(env.DB, hash)
  const existed = await deleteBlobOwnership(env.DB, hash, auth.pubkey)
  if (!existed) return json({ error: 'not_found' }, 404)

  // Ownership removal atomically retires the last physical generation via the
  // migration trigger. Physical cleanup may fail; its durable job survives.
  if (objectKey) await runBlobGc(env.DB, bucket, now, { limit: 1, scanKeys: 0, stagingLimit: 0, onlyKey: objectKey })

  return json({ deleted: true, sha256: hash }, 200)
}
