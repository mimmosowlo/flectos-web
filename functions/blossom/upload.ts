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
  const alreadyOwns = await ownsBlob(env.DB, xHash, pubkey)
  let cap = MAX_BLOB_BYTES
  let isFree = false
  let wasDistinct = false
  if (!alreadyOwns) {
    const { quotaBytes, tier } = await resolveBlossomQuota(env.DB, pubkey, now)
    isFree = tier === 'free'
    // Quota per-pubkey. Il tetto effettivo dello stream è il minore fra il cap
    // per-blob e la quota residua: vale anche quando la lunghezza non è nota.
    const usage = await getBlobUsage(env.DB, pubkey)
    const remaining = quotaBytes - usage
    if (remaining <= 0) {
      return json({ error: 'quota_exceeded', quota: quotaBytes, used: usage }, 402, 'quota_exceeded')
    }
    cap = Math.min(MAX_BLOB_BYTES, remaining)
    // Fast-reject se il client dichiara già una dimensione oltre il tetto.
    if (hasDeclaredLen && declaredLen > cap) {
      return json({ error: 'quota_exceeded', quota: quotaBytes, used: usage }, 402, 'quota_exceeded')
    }
    // Rate-limit anti-churn per-pubkey: SOLO per i blob piccoli (vedi
    // LARGE_BLOB_MIN_BYTES). I chunk di un file grande non sono churn — per
    // ripeterne tanti bisogna spedire davvero quei byte sulla propria rete — e
    // contarli faceva fallire a metà un upload da 1,55 GB: ~50 chunk contro un
    // tetto pensato per gli oggetti minuscoli. Una lunghezza ignota non è
    // classificabile e viene contata (prudente): quel caso esce comunque 411
    // più sotto.
    if (!hasDeclaredLen || declaredLen < LARGE_BLOB_MIN_BYTES) {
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
    // Cap globale del free tier: solo per un blob DISTINTO (nuovo su R2) di una
    // pubkey free. I paganti (trial/GB) non sono soggetti al cap free.
    wasDistinct = (await countOwners(env.DB, xHash)) === 0
    if (isFree && wasDistinct) {
      const freeTotal = await getFreeBytesTotal(env.DB)
      const freeCap = globalFreeCapBytes(env)
      // Pool già pieno, oppure lo riempirebbe la dimensione dichiarata. Con
      // lunghezza ignota resta il tetto sullo stream a fare da rete.
      if (freeTotal >= freeCap || (hasDeclaredLen && freeTotal + declaredLen > freeCap)) {
        return json(corpoErrore(CODICI.BLOSSOM_FREE_TIER_FULL), 507, 'free_tier_full')
      }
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
  let obj: R2Object
  try {
    obj = await bucket.put(xHash, readable, {
      httpMetadata: { contentType },
      sha256: xHash,
    })
  } catch (err) {
    await drained
    // Piu' byte del dichiarato: e' una violazione del protocollo, non un hash
    // sbagliato. Erano lo stesso 400 e mandavano la diagnosi fuori strada.
    if (isOverLength(err)) return json({ error: 'length_mismatch', declared: declaredLen }, 400, 'length_mismatch')
    return json({ error: 'hash_mismatch' }, 400, 'sha256_mismatch')
  }
  await drained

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
