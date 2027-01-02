// /blossom/upload, preflight (HEAD, BUD-06) e upload (PUT, BUD-02).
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
import { HEX64, MAX_BLOB_BYTES, preflight, serverHostOf, withCors } from '../lib/blossom/http'
import { verifyBlossomAuth } from '../lib/blossom/auth'
import { resolveBlossomQuota, getBlobUsage, ownsBlob } from '../lib/blossom/blobs'
import { globalFreeCapBytes } from '../lib/blossom/limits'
import { blobUploadAllowance, blobUploadRate, blobFreePoolFull } from '../lib/blossom/uploadPolicy'
import { beginBlobUpload, abandonBlobUpload, publishStoredBlobUpload, blobObjectKey } from '../lib/blossom/objects'
import { safeBlobMime } from '../lib/blossom/mime'
import { fixedLengthBody, isOverLength } from '../lib/blossom/stream'
import { checkAndRecordRate, clientIp } from '../lib/ratelimit'
import { CODICI } from '../lib/codici'
import { corpoErrore } from '../lib/errore'

function json(body: unknown, status: number, reason?: string, retryAfterSec?: number): Response {
  const headers = withCors({ 'Content-Type': 'application/json' })
  if (reason) headers.set('X-Reason', reason)
  // `Retry-After` dice al client QUANTO aspettare: senza, l'unica alternativa
  // sensata era fallire e lasciare all'utente un «riprova più tardi» che non
  // diceva né quando né perché.
  if (retryAfterSec !== undefined) headers.set('Retry-After', String(retryAfterSec))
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
  const headAllowed = await checkAndRecordRate(env.DB, {
    bucket: 'blossom_head_ip',
    subject: clientIp(request),
    max: 120,
    windowSec: 60,
  }, now)
  if (!headAllowed) return json({ error: 'rate_limited' }, 429, 'rate_limited', 60)

  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'upload', now, serverHost: serverHostOf(request), blobHash: xHash })
  if (!auth.ok) return json(corpoErrore(auth.code, auth.dettaglio), 401, 'auth')

  // Header assente ⇒ `Number(null)` sarebbe 0, e un preflight "0 byte" passa
  // ogni controllo dicendo al client "vai pure" a prescindere dalla quota.
  // Qui la dimensione è OBBLIGATORIA: è tutto il senso del preflight.
  const rawSize = request.headers.get('X-Content-Length')
  if (rawSize === null || !/^\d+$/.test(rawSize.trim())) {
    return json({ error: 'bad_length' }, 400, 'missing_x_content_length')
  }
  const size = Number(rawSize.trim())
  if (!Number.isFinite(size)) {
    return json({ error: 'bad_length' }, 400, 'missing_x_content_length')
  }
  if (size > MAX_BLOB_BYTES) {
    return json({ error: 'too_large', max: MAX_BLOB_BYTES }, 413, 'blob_too_large')
  }

  // Già posseduto: ri-upload idempotente, non consuma quota → ok subito.
  if (await ownsBlob(env.DB, xHash, auth.pubkey)) {
    return json({ ok: true, owned: true }, 200)
  }

  const { quotaBytes } = await resolveBlossomQuota(env.DB, auth.pubkey, now, { readOnly: true })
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
  const auth = verifyBlossomAuth(request.headers.get('Authorization'), { verb: 'upload', now, serverHost: serverHostOf(request) })
  if (!auth.ok) return json(corpoErrore(auth.code, auth.dettaglio), 401, 'auth')

  const xHash = auth.event.tags.find((t) => t[0] === 'x')?.[1]?.toLowerCase()
  if (!xHash || !HEX64.test(xHash)) {
    return json({ error: 'missing_x_tag' }, 400, 'missing_x_tag')
  }
  const pubkey = auth.pubkey
  // Il Content-Type dichiarato è input dell'uploader (chiunque abbia una chiave
  // Nostr può caricare) e `/blossom` è STESSO ORIGIN dell'app: memorizzarlo
  // grezzo significa poter farsi servire `text/html` da flectos.com. Ridotto
  // all'allowlist qui, alla sorgente; il retrieval lo ri-riduce comunque.
  const contentType = safeBlobMime(request.headers.get('Content-Type'))

  // Content-Length assente (upload chunked) o non numerico = dimensione
  // SCONOSCIUTA. Trattarla come `Number(null) === 0` faceva passare ogni
  // controllo di quota con 0 byte dichiarati, e il body poi streammava senza
  // tetto. Sconosciuto ⇒ nessuna scorciatoia: decide il cap sullo stream.
  const rawLen = request.headers.get('Content-Length')
  const declaredLen = rawLen !== null && /^\d+$/.test(rawLen.trim()) ? Number(rawLen.trim()) : NaN
  const hasDeclaredLen = Number.isFinite(declaredLen)
  if (hasDeclaredLen && declaredLen > MAX_BLOB_BYTES) {
    return json({ error: 'too_large', max: MAX_BLOB_BYTES }, 413, 'blob_too_large')
  }

  // Pre-check quota + freni anti-abuso (#21), solo per un blob NUOVO per l'owner.
  const { alreadyOwns, isFree, quotaBytes, usage, cap, exhausted } = await blobUploadAllowance(env.DB, xHash, pubkey, now)
  if (alreadyOwns) {
    const reuploadAllowed = await checkAndRecordRate(env.DB, {
      bucket: 'blossom_reupload',
      subject: pubkey,
      max: 60,
      windowSec: 3600,
    }, now)
    if (!reuploadAllowed) return json(corpoErrore(CODICI.BLOSSOM_UPLOAD_RATE_LIMITED), 429, 'rate_limited', 60)
    const existingKey = await blobObjectKey(env.DB, xHash)
    const existingMeta = existingKey ? await bucket.head(existingKey) : null
    if (existingMeta) {
      await request.body?.cancel().catch(() => {})
      const origin = new URL(request.url).origin
      return json(
        {
          url: `${origin}/blossom/${xHash}`,
          sha256: xHash,
          size: existingMeta.size,
          type: safeBlobMime(existingMeta.httpMetadata?.contentType ?? contentType),
          uploaded: now,
        },
        201,
      )
    }
  } else {
    if (exhausted) return json({ error: 'quota_exceeded', quota: quotaBytes, used: usage }, 402, 'quota_exceeded')
    // Direct uploads reject declared over-quota bytes before consuming rate budget.
    if (hasDeclaredLen && declaredLen > cap) {
      return json({ error: 'quota_exceeded', quota: quotaBytes, used: usage }, 402, 'quota_exceeded')
    }
    const rate = await blobUploadRate(env.DB, env, pubkey, declaredLen, now)
    if (!rate.ok) return json(corpoErrore(CODICI.BLOSSOM_UPLOAD_RATE_LIMITED), 429, 'rate_limited', rate.retryAfterSec)
    if (await blobFreePoolFull(env.DB, env, xHash, isFree, hasDeclaredLen ? declaredLen : undefined)) {
      return json(corpoErrore(CODICI.BLOSSOM_FREE_TIER_FULL), 507, 'free_tier_full')
    }
  }

  if (!request.body) return json({ error: 'empty_body' }, 400)

  // Lunghezza ignota = non caricabile. R2 vuole uno stream di lunghezza nota
  // (vedi stream.ts) e l'unica alternativa sarebbe bufferare tutto in RAM,
  // cioe' proprio cio' che il tetto doveva impedire. Meglio un rifiuto chiaro
  // che un 500 opaco: il client manda un Blob, il Content-Length ce l'ha sempre.
  if (!hasDeclaredLen) return json({ error: 'length_required' }, 411, 'missing_content_length')

  // Il tetto e' gia' stato applicato sopra confrontando `declaredLen` con `cap`.
  // Qui la FixedLengthStream fa da rete per il caso restante: un client che
  // dichiara poco e poi spedisce molto. R2 verifica in piu' lo SHA-256 nativo
  // contro il tag `x` firmato, quindi i byte non possono nemmeno cambiare.
  const { readable, drained } = fixedLengthBody(request.body, declaredLen)
  const upload = await beginBlobUpload(env.DB, xHash, pubkey, now)
  let obj: R2Object
  try {
    obj = await bucket.put(upload.key, readable, {
      httpMetadata: { contentType },
      sha256: xHash,
    })
  } catch (err) {
    await abandonBlobUpload(env.DB, upload)
    await drained
    // Piu' byte del dichiarato: e' una violazione del protocollo, non un hash
    // sbagliato. Erano lo stesso 400 e mandavano la diagnosi fuori strada.
    if (isOverLength(err)) return json({ error: 'length_mismatch', declared: declaredLen }, 400, 'length_mismatch')
    return json({ error: 'hash_mismatch' }, 400, 'sha256_mismatch')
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
  return json(
    { url: `${origin}/blossom/${xHash}`, sha256: xHash, size, type: contentType, uploaded: now },
    201,
  )
}
