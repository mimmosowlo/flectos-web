// PUT /blossom/mirror, copia un blob da un URL remoto (BUD-04). È il pezzo che
// vende resilienza ONESTA della Classe A: l'utente tiene Flectos come uno-di-N.
// Il server fetcha, e R2 verifica lo SHA-256 contro il tag `x` firmato: se non
// torna → 409, nessun blob spurio entra. SSRF guard obbligatoria sull'URL e sui
// redirect. Spec: design interno Fase 1 (Blossom server) §4.1.

import { consumeAuthEvent, nowSec, type Env } from '../lib/db'
import { HEX64, MAX_BLOB_BYTES, withCors, preflight, serverHostOf } from '../lib/blossom/http'
import { LARGE_BLOB_MIN_BYTES, globalFreeCapBytes } from '../lib/blossom/limits'
import { getBlobUsage } from '../lib/blossom/blobs'
import { verifyBlossomAuth } from '../lib/blossom/auth'
import { checkUrlSsrf } from '../lib/blossom/ssrf'
import { blobUploadAllowance, blobUploadRate, blobFreePoolFull } from '../lib/blossom/uploadPolicy'
import { beginBlobUpload, abandonBlobUpload, publishStoredBlobUpload } from '../lib/blossom/objects'
import { safeBlobMime } from '../lib/blossom/mime'
import { fixedLengthBody, isOverLength } from '../lib/blossom/stream'
import { CODICI } from '../lib/codici'
import { corpoErrore } from '../lib/errore'

const MAX_REDIRECTS = 3
// Tempo massimo per avere le intestazioni da un host scelto da chi chiama. Solo
// le intestazioni: il corpo può essere grande e lo limita già la FixedLengthStream.
const HEADERS_TIMEOUT_MS = 10_000
const STREAM_TIMEOUT_MS = 60_000

function json(body: unknown, status: number, reason?: string, retryAfterSec?: number): Response {
  const headers = withCors({ 'Content-Type': 'application/json' })
  if (reason) headers.set('X-Reason', reason)
  if (retryAfterSec !== undefined) headers.set('Retry-After', String(retryAfterSec))
  return new Response(JSON.stringify(body), { status, headers })
}

// Fetch con SSRF guard applicata all'URL iniziale E a ogni redirect (manuale).
async function guardedFetch(
  startUrl: string,
): Promise<{ ok: true; res: Response } | { ok: false; status: number; reason: string }> {
  let current = startUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const chk = checkUrlSsrf(current, { blockSelfDomain: true })
    if (!chk.ok) return { ok: false, status: chk.reason === 'invalid_url' ? 400 : 403, reason: chk.reason }

    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), HEADERS_TIMEOUT_MS)
    let res: Response
    try {
      res = await fetch(current, { method: 'GET', redirect: 'manual', signal: ac.signal })
    } catch {
      return { ok: false, status: 502, reason: ac.signal.aborted ? 'upstream_timeout' : 'upstream_unreachable' }
    } finally {
      clearTimeout(timer)
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      await res.body?.cancel().catch(() => {})
      if (!loc) return { ok: false, status: 502, reason: 'bad_redirect' }
      try { current = new URL(loc, current).toString() } catch { return { ok: false, status: 502, reason: 'bad_redirect' } }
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
  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'upload', now, serverHost: serverHostOf(request) })
  if (!auth.ok) return json(corpoErrore(auth.code, auth.dettaglio), 401, 'auth')
  if (!(await consumeAuthEvent(env.DB, auth.event.id, now))) {
    return json({ error: 'auth_replay' }, 401, 'auth_replay')
  }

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

  // Quota e rate-limit PRIMA di contattare l'host remoto (audit 2026-12-05,
  // W-SEC-2). Prima il fetch partiva per primo: qualunque chiave gratuita, anche
  // a quota esaurita, poteva usare il server come scaricatore illimitato verso
  // URL a sua scelta, e il rate-limit contava solo i mirror andati a buon fine.
  //
  // Il rate-limit vale anche per un blob che si possiede già: ogni mirror fa
  // scaricare al server un URL scelto da chi chiama, e prima bastava caricare un
  // blob qualsiasi per poi chiedere mirror infiniti con quello stesso `x`, verso
  // qualunque URL, senza alcun freno (revisione Gemini su f598cde8).
  const { alreadyOwns, isFree, quotaBytes, usage, cap, exhausted } = await blobUploadAllowance(env.DB, xHash, pubkey, now)
  if (!alreadyOwns && exhausted) return json({ error: 'quota_exceeded', quota: quotaBytes, used: usage }, 402, 'quota_exceeded')
  const rate = await blobUploadRate(env.DB, env, pubkey, NaN, now)
  if (!rate.ok) return json(corpoErrore(CODICI.BLOSSOM_UPLOAD_RATE_LIMITED), 429, 'rate_limited', rate.retryAfterSec)

  // SSRF guard + fetch (redirect ri-validati).
  const fetched = await guardedFetch(body.url)
  if (!fetched.ok) return json({ error: 'ssrf_blocked', detail: fetched.reason }, fetched.status, fetched.reason)
  const res = fetched.res
  // Ogni risposta scartata va chiusa: altrimenti lo stream resta aperto e il
  // runtime continua a scaricarlo fino a quando non lo raccoglie.
  const scarta = async () => { await res.body?.cancel().catch(() => {}) }
  if (!res.ok) { await scarta(); return json({ error: 'upstream_error', status: res.status }, 502, 'upstream_error') }
  if (!res.body) return json({ error: 'upstream_empty' }, 502)

  // #19: il tetto di byte va applicato allo STREAM, non al solo Content-Length
  // dichiarato, un upstream senza Content-Length (o che mente) riempirebbe
  // altrimenti R2 e bypasserebbe la quota. Tetto = MAX_BLOB_BYTES e, per un blob
  // nuovo, la quota residua della pubkey.
  const rawLength=res.headers.get('Content-Length')
  const declaredLen=rawLength!==null && /^\d+$/.test(rawLength.trim()) ? Number(rawLength) : NaN
  if (!alreadyOwns) {
    // Il tetto dei blob GRANDI si conosce solo ora che l'upstream ha dichiarato
    // la dimensione: quello generale è già stato contato prima del fetch.
    if (Number.isFinite(declaredLen) && declaredLen >= LARGE_BLOB_MIN_BYTES) {
      const grandi = await blobUploadRate(env.DB, env, pubkey, declaredLen, now)
      if (!grandi.ok) { await scarta(); return json(corpoErrore(CODICI.BLOSSOM_UPLOAD_RATE_LIMITED), 429, 'rate_limited', grandi.retryAfterSec) }
    }
    if (await blobFreePoolFull(env.DB, env, xHash, isFree, declaredLen)) {
      await scarta()
      return json(corpoErrore(CODICI.BLOSSOM_FREE_TIER_FULL), 507, 'free_tier_full')
    }
  }
  // Fast-reject se l'upstream dichiara già una dimensione oltre il tetto.
  if (Number.isFinite(declaredLen) && declaredLen > cap) {
    await scarta()
    const overQuota = cap < MAX_BLOB_BYTES
    return json(
      overQuota ? { error: 'quota_exceeded', max: cap } : { error: 'too_large', max: cap },
      overQuota ? 402 : 413,
      overQuota ? 'quota_exceeded' : 'blob_too_large',
    )
  }

  // Il tipo lo dichiara un host remoto scelto da chi chiama: stesso input non
  // fidato dell'upload diretto, stessa riduzione all'allowlist (vedi mime.ts).
  const contentType = safeBlobMime(res.headers.get('Content-Type'))

  // Upstream senza Content-Length: non specchiabile. R2 pretende uno stream di
  // lunghezza nota (vedi stream.ts) e bufferare in RAM riaprirebbe il buco che
  // il tetto #19 chiudeva. Il blob resta prendibile con un upload diretto.
  if (!Number.isSafeInteger(declaredLen)) {
    await res.body.cancel().catch(()=>{})
    return json({ error: 'upstream_length_unknown' }, 502, 'upstream_length_unknown')
  }

  // Stream su R2: la FixedLengthStream tiene la lunghezza nota E fa da tetto
  // (il confronto con `cap` e' gia' avvenuto sopra), R2 verifica lo SHA-256
  // contro il tag `x` firmato (BUD-04: hash mismatch → 409).
  const { readable, drained } = fixedLengthBody(res.body, declaredLen)
  const upload = await beginBlobUpload(env.DB, xHash, pubkey, now)
  const streamTimer = setTimeout(() => {
    void res.body?.cancel().catch(() => {})
  }, STREAM_TIMEOUT_MS)
  let obj: R2Object
  try {
    obj = await bucket.put(upload.key, readable, { httpMetadata: { contentType }, sha256: xHash })
  } catch (err) {
    await abandonBlobUpload(env.DB, upload)
    await drained
    // L'upstream ha mandato piu' byte di quanti ne dichiarava: non e' l'hash.
    if (isOverLength(err)) return json({ error: 'upstream_length_mismatch', declared: declaredLen }, 502, 'upstream_length_mismatch')
    return json({ error: 'hash_mismatch' }, 409, 'sha256_mismatch')
  } finally {
    clearTimeout(streamTimer)
  }
  await drained

  const size = obj.size
  const published = await publishStoredBlobUpload(env.DB, bucket, upload, {
    size,
    type: contentType,
    now,
    isFree,
    quotaBytes: alreadyOwns ? undefined : quotaBytes,
    freeCapBytes: isFree ? globalFreeCapBytes(env) : undefined,
  })
  if (!published) {
    if (!alreadyOwns) {
      const usedNow = await getBlobUsage(env.DB, pubkey)
      if (usedNow + size > quotaBytes) {
        return json({ error: 'quota_exceeded', quota: quotaBytes, used: usedNow }, 402, 'quota_exceeded')
      }
      if (await blobFreePoolFull(env.DB, env, xHash, isFree, size)) {
        return json(corpoErrore(CODICI.BLOSSOM_FREE_TIER_FULL), 507, 'free_tier_full')
      }
    }
    return json({ error: 'upload_expired' }, 503, 'retry_upload')
  }

  const origin = new URL(request.url).origin
  return json({ url: `${origin}/blossom/${xHash}`, sha256: xHash, size, type: contentType, uploaded: now }, 201)
}
