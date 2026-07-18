// GET|HEAD /blossom/<sha256> — retrieval di un blob (BUD-01). Pubblico, no auth:
// i blob sono ciphertext E2EE, la confidenzialità è dell'utente (§0 D5). Supporta
// range request, ETag (= lo SHA-256, validatore forte content-addressed), 304, CORS.
// I segmenti statici (/upload, /mirror, /list) hanno precedenza: qui arrivano
// solo gli SHA-256. Spec: design interno Fase 1 (Blossom server) §4.

import type { Env } from '../lib/db'
import { HEX64, corsResponse, preflight, parseRange } from '../lib/blossom/http'

export const onRequest: PagesFunction<Env> = async ({ request, params, env }) => {
  if (request.method === 'OPTIONS') return preflight()
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return corsResponse(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', Allow: 'GET, HEAD, OPTIONS' },
    })
  }

  // params.hash può essere string | string[]; qui è un singolo segmento.
  const hash = String(params.hash).toLowerCase()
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
