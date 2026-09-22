// PUT /blossom/mirror, copia un blob da un URL remoto (BUD-04). È il pezzo che
// vende resilienza ONESTA della Classe A: l'utente tiene Flectos come uno-di-N.
// Il server fetcha, e R2 verifica lo SHA-256 contro il tag `x` firmato: se non
// torna → 409, nessun blob spurio entra. SSRF guard obbligatoria sull'URL e sui
// redirect. Spec: design interno Fase 1 (Blossom server) §4.1.

import { nowSec, type Env } from '../lib/db'
import { HEX64, MAX_BLOB_BYTES, withCors, preflight, serverHostOf } from '../lib/blossom/http'
import { verifyBlossomAuth } from '../lib/blossom/auth'
import { checkUrlSsrf } from '../lib/blossom/ssrf'
import { resolveBlossomQuota, getBlobUsage, ownsBlob, insertBlobOwnership, countOwners } from '../lib/blossom/blobs'
import {
  checkAndRecordUploadRate, uploadRateMax, uploadRateWindowSec,
  getFreeBytesTotal, globalFreeCapBytes, recordBlobBilling, LARGE_BLOB_MIN_BYTES,
  largeUploadRateMax,
} from '../lib/blossom/limits'
import { safeBlobMime } from '../lib/blossom/mime'
import { fixedLengthBody, isOverLength } from '../lib/blossom/stream'
import { CODICI } from '../lib/codici'
import { corpoErrore } from '../lib/errore'
import { checkAndRecordRate } from '../lib/ratelimit'

const MAX_REDIRECTS = 3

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
  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'upload', now, serverHost: serverHostOf(request) })
  if (!auth.ok) return json(corpoErrore(auth.code, auth.dettaglio), 401, 'auth')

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

  // #19: il tetto di byte va applicato allo STREAM, non al solo Content-Length
  // dichiarato, un upstream senza Content-Length (o che mente) riempirebbe
  // altrimenti R2 e bypasserebbe la quota. Tetto = MAX_BLOB_BYTES e, per un blob
  // nuovo, la quota residua della pubkey.
  const declaredLen = Number(res.headers.get('Content-Length'))
  const alreadyOwns = await ownsBlob(env.DB, xHash, pubkey)
  let cap = MAX_BLOB_BYTES
  let isFree = false
  let wasDistinct = false
  if (!alreadyOwns) {
    const { quotaBytes, tier } = await resolveBlossomQuota(env.DB, pubkey, now)
    isFree = tier === 'free'
    const usage = await getBlobUsage(env.DB, pubkey)
    const remaining = quotaBytes - usage
    if (remaining <= 0) return json({ error: 'quota_exceeded', quota: quotaBytes, used: usage }, 402, 'quota_exceeded')
    cap = Math.min(MAX_BLOB_BYTES, remaining)
    // Rate-limit anti-churn per-pubkey (#21): solo per i blob piccoli, come
    // nell'upload diretto (vedi LARGE_BLOB_MIN_BYTES). Un mirror di un chunk
    // grande non è churn. Lunghezza ignota = non classificabile → si conta.
    if (!Number.isFinite(declaredLen) || declaredLen < LARGE_BLOB_MIN_BYTES) {
      const esito = await checkAndRecordUploadRate(env.DB, pubkey, now, uploadRateMax(env), uploadRateWindowSec(env))
      if (!esito.ok) {
        return json(corpoErrore(CODICI.BLOSSOM_UPLOAD_RATE_LIMITED), 429, 'rate_limited', esito.retryAfterSec)
      }
    } else if (
      // I grandi non passano dal freno anti-churn, ma un tetto ce l'hanno:
      // «non contarli come churn» e «non avere alcun tetto» non sono la stessa
      // cosa, e le chiavi sono gratis. 2000/ora non lo tocca nessun uso reale
      // (il piano da 100 GB fa ~3200 chunk in tutto, non all'ora); lo tocca solo
      // chi cicla upload/delete. Vedi `largeUploadRateMax`.
      !(await checkAndRecordRate(
        env.DB,
        {
          bucket: 'blossom_large',
          subject: pubkey,
          max: largeUploadRateMax(env),
          windowSec: uploadRateWindowSec(env),
        },
        now,
      ))
    ) {
      return json(corpoErrore(CODICI.BLOSSOM_UPLOAD_RATE_LIMITED), 429, 'rate_limited', uploadRateWindowSec(env))
    }
    // Cap globale free (#21): blob distinto di pubkey free. Il tetto effettivo
    // sullo stream è già il minore tra MAX/quota; qui blocchiamo in anticipo se
    // il pool free globale è pieno.
    wasDistinct = (await countOwners(env.DB, xHash)) === 0
    if (isFree && wasDistinct) {
      const freeTotal = await getFreeBytesTotal(env.DB)
      if (freeTotal >= globalFreeCapBytes(env)) {
        return json(corpoErrore(CODICI.BLOSSOM_FREE_TIER_FULL), 507, 'free_tier_full')
      }
    }
  }
  // Fast-reject se l'upstream dichiara già una dimensione oltre il tetto.
  if (Number.isFinite(declaredLen) && declaredLen > cap) {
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
  if (!Number.isFinite(declaredLen)) {
    return json({ error: 'upstream_length_unknown' }, 502, 'upstream_length_unknown')
  }

  // Stream su R2: la FixedLengthStream tiene la lunghezza nota E fa da tetto
  // (il confronto con `cap` e' gia' avvenuto sopra), R2 verifica lo SHA-256
  // contro il tag `x` firmato (BUD-04: hash mismatch → 409).
  const { readable, drained } = fixedLengthBody(res.body, declaredLen)
  let obj: R2Object
  try {
    obj = await bucket.put(xHash, readable, { httpMetadata: { contentType }, sha256: xHash })
  } catch (err) {
    await drained
    // L'upstream ha mandato piu' byte di quanti ne dichiarava: non e' l'hash.
    if (isOverLength(err)) return json({ error: 'upstream_length_mismatch', declared: declaredLen }, 502, 'upstream_length_mismatch')
    return json({ error: 'hash_mismatch' }, 409, 'sha256_mismatch')
  }
  await drained

  const size = obj.size
  await insertBlobOwnership(env.DB, { sha256: xHash, pubkey, size, type: contentType, now })
  if (!alreadyOwns && wasDistinct) {
    await recordBlobBilling(env.DB, xHash, size, isFree)
  }

  const origin = new URL(request.url).origin
  return json({ url: `${origin}/blossom/${xHash}`, sha256: xHash, size, type: contentType, uploaded: now }, 201)
}
