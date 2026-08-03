// /blossom/upload — preflight (HEAD, BUD-06) e upload (PUT, BUD-02).
//
// HEAD: il client chiede "posso caricare N byte con hash X?" PRIMA di mandare il
// body. Il server controlla cap per-blob e quota (gating Fase 0) e risponde 200
// oppure 402 (BUD-07) con X-Reason. Zero byte sprecati.
//
// PUT: streamma il body direttamente su R2 con verifica SHA-256 nativa (R2 rifiuta
// se i byte non corrispondono all'hash firmato nel tag `x`). Nessun hashing in
// memoria → nessun limite di RAM del Worker. Idempotente per SHA-256.
// Spec: design interno Fase 1 (Blossom server) §4.1.

import { nowSec, type Env } from '../lib/db'
import { HEX64, MAX_BLOB_BYTES, preflight, withCors } from '../lib/blossom/http'
import { verifyBlossomAuth } from '../lib/blossom/auth'
import { resolveBlossomQuota, getBlobUsage, ownsBlob, insertBlobOwnership, countOwners } from '../lib/blossom/blobs'
import {
  checkAndRecordUploadRate, uploadRateMax, uploadRateWindowSec,
  getFreeBytesTotal, globalFreeCapBytes, recordBlobBilling,
} from '../lib/blossom/limits'

function json(body: unknown, status: number, reason?: string): Response {
  const headers = withCors({ 'Content-Type': 'application/json' })
  if (reason) headers.set('X-Reason', reason)
  return new Response(JSON.stringify(body), { status, headers })
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (request.method === 'OPTIONS') return preflight()
  if (request.method === 'HEAD') return preflightUpload(request, env)
  if (request.method === 'PUT') return putUpload(request, env)
  return json({ error: 'method_not_allowed' }, 405)
}

// --- BUD-06: HEAD /upload (check quota/size prima del body) -------------------
async function preflightUpload(request: Request, env: Env): Promise<Response> {
  const xHash = request.headers.get('X-SHA-256')?.toLowerCase()
  if (!xHash || !HEX64.test(xHash)) {
    return json({ error: 'bad_sha256' }, 400, 'missing_x_sha_256')
  }
  const now = nowSec()
  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'upload', now, blobHash: xHash })
  if (!auth.ok) return json({ error: auth.code, message: auth.message }, 401, 'auth')

  const size = Number(request.headers.get('X-Content-Length'))
  if (!Number.isFinite(size) || size < 0) {
    return json({ error: 'bad_length' }, 400, 'missing_x_content_length')
  }
  if (size > MAX_BLOB_BYTES) {
    return json({ error: 'too_large', max: MAX_BLOB_BYTES }, 413, 'blob_too_large')
  }

  // Già posseduto: ri-upload idempotente, non consuma quota → ok subito.
  if (await ownsBlob(env.DB, xHash, auth.pubkey)) {
    return json({ ok: true, owned: true }, 200)
  }

  const { quotaBytes } = await resolveBlossomQuota(env.DB, auth.pubkey, now)
  const usage = await getBlobUsage(env.DB, auth.pubkey)
  if (usage + size > quotaBytes) {
    return json({ error: 'quota_exceeded', quota: quotaBytes, used: usage }, 402, 'quota_exceeded')
  }
  return json({ ok: true }, 200)
}

// --- BUD-02: PUT /upload -----------------------------------------------------
async function putUpload(request: Request, env: Env): Promise<Response> {
  const bucket = env.BLOSSOM_BUCKET
  if (!bucket) return json({ error: 'storage_unavailable' }, 503)

  const now = nowSec()
  // L'hash atteso è il tag `x` dell'evento firmato: verifichiamo l'auth (verb
  // upload) e lo estraiamo. R2 poi garantirà che i byte corrispondano a `x`.
  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'upload', now })
  if (!auth.ok) return json({ error: auth.code, message: auth.message }, 401, 'auth')

  const xHash = auth.event.tags.find((t) => t[0] === 'x')?.[1]?.toLowerCase()
  if (!xHash || !HEX64.test(xHash)) {
    return json({ error: 'missing_x_tag' }, 400, 'missing_x_tag')
  }
  const pubkey = auth.pubkey
  const contentType = request.headers.get('Content-Type') || 'application/octet-stream'

  const declaredLen = Number(request.headers.get('Content-Length'))
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BLOB_BYTES) {
    return json({ error: 'too_large', max: MAX_BLOB_BYTES }, 413, 'blob_too_large')
  }

  // Pre-check quota + freni anti-abuso (#21), solo per un blob NUOVO per l'owner.
  const alreadyOwns = await ownsBlob(env.DB, xHash, pubkey)
  let isFree = false
  let wasDistinct = false
  if (!alreadyOwns) {
    const { quotaBytes, tier } = await resolveBlossomQuota(env.DB, pubkey, now)
    isFree = tier === 'free'
    // Quota per-pubkey (usa Content-Length se dichiarato).
    if (Number.isFinite(declaredLen)) {
      const usage = await getBlobUsage(env.DB, pubkey)
      if (usage + declaredLen > quotaBytes) {
        return json({ error: 'quota_exceeded', quota: quotaBytes, used: usage }, 402, 'quota_exceeded')
      }
    }
    // Rate-limit anti-churn per-pubkey.
    if (!(await checkAndRecordUploadRate(env.DB, pubkey, now, uploadRateMax(env), uploadRateWindowSec(env)))) {
      return json({ error: 'rate_limited', message: 'Troppi upload, riprova più tardi.' }, 429, 'rate_limited')
    }
    // Cap globale del free tier: solo per un blob DISTINTO (nuovo su R2) di una
    // pubkey free. I paganti (trial/GB) non sono soggetti al cap free.
    wasDistinct = (await countOwners(env.DB, xHash)) === 0
    if (isFree && wasDistinct && Number.isFinite(declaredLen)) {
      const freeTotal = await getFreeBytesTotal(env.DB)
      if (freeTotal + declaredLen > globalFreeCapBytes(env)) {
        return json({ error: 'free_tier_full', message: 'Spazio free esaurito: passa al trial.' }, 507, 'free_tier_full')
      }
    }
  }

  if (!request.body) return json({ error: 'empty_body' }, 400)

  // Streaming su R2 con verifica SHA-256: se i byte non corrispondono a `x`,
  // R2 rifiuta la put → 400 hash_mismatch (l'integrità è garantita, non fidata).
  let obj: R2Object
  try {
    obj = await bucket.put(xHash, request.body, {
      httpMetadata: { contentType },
      sha256: xHash,
    })
  } catch {
    return json({ error: 'hash_mismatch' }, 400, 'sha256_mismatch')
  }

  const size = obj.size
  await insertBlobOwnership(env.DB, { sha256: xHash, pubkey, size, type: contentType, now })
  // Contabilizza il blob distinto nel cap globale free (#21) se era nuovo su R2.
  if (!alreadyOwns && wasDistinct) {
    await recordBlobBilling(env.DB, xHash, size, isFree)
  }

  const origin = new URL(request.url).origin
  return json(
    { url: `${origin}/blossom/${xHash}`, sha256: xHash, size, type: contentType, uploaded: now },
    201,
  )
}
