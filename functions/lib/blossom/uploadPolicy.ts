// Common accounting/rate mechanisms. Endpoint-specific order, stream, SSRF,
// length errors and response shapes remain explicit in upload/mirror.
import type { Env } from '../db'
import { resolveBlossomQuota, getBlobUsage, ownsBlob, countOwners } from './blobs'
import { MAX_BLOB_BYTES } from './http'
import {
  checkAndRecordUploadRate, uploadRateMax, uploadRateWindowSec, LARGE_BLOB_MIN_BYTES,
  largeUploadRateMax, getFreeBytesTotal, globalFreeCapBytes,
} from './limits'
import { checkAndRecordRate } from '../ratelimit'

export async function blobUploadAllowance(db: D1Database, hash: string, pubkey: string, now: number) {
  const alreadyOwns = await ownsBlob(db, hash, pubkey)
  if (alreadyOwns) return { alreadyOwns, isFree: false, quotaBytes: 0, usage: 0, cap: MAX_BLOB_BYTES, exhausted: false }
  const { quotaBytes, tier } = await resolveBlossomQuota(db, pubkey, now)
  const usage = await getBlobUsage(db, pubkey)
  const remaining = quotaBytes - usage
  return { alreadyOwns, isFree: tier === 'free', quotaBytes, usage, cap: Math.min(MAX_BLOB_BYTES, remaining), exhausted: remaining <= 0 }
}

export async function blobUploadRate(db: D1Database, env: Env, pubkey: string, declaredSize: number, now: number) {
  if (!Number.isFinite(declaredSize) || declaredSize < LARGE_BLOB_MIN_BYTES) {
    return checkAndRecordUploadRate(db, pubkey, now, uploadRateMax(env), uploadRateWindowSec(env))
  }
  const ok = await checkAndRecordRate(db, {
    bucket: 'blossom_large', subject: pubkey, max: largeUploadRateMax(env), windowSec: uploadRateWindowSec(env),
  }, now)
  return ok ? { ok: true as const } : { ok: false as const, retryAfterSec: uploadRateWindowSec(env) }
}

/** Upload also checks the declared bytes; mirror historically checks fullness
 * here and enforces its size in the following quota/stream checks. Do not merge
 * that intentional call-order difference while extracting shared plumbing.
 */
export async function blobFreePoolFull(db: D1Database, env: Env, hash: string, isFree: boolean, declaredBytes?: number) {
  const distinct = (await countOwners(db, hash)) === 0
  if (!isFree || !distinct) return false
  const total = await getFreeBytesTotal(db)
  const cap = globalFreeCapBytes(env)
  return total >= cap || (declaredBytes !== undefined && Number.isFinite(declaredBytes) && total + declaredBytes > cap)
}
