// Shared trigger plumbing; the rail-specific bucket and settlement stay explicit.
import { nowSec, type Env } from '../db'
import { phoenixdConfigured, phoenixd, type LightningProvider } from '../lightning'
import { checkAndRecordRate, clientIp } from '../ratelimit'
import type { SettleResult } from '../settle'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

type Settlement = (db: D1Database, provider: LightningProvider, hash: string, now: number) => Promise<SettleResult>

export function paymentWebhook(bucket: string, settle: Settlement): PagesFunction<Env> {
  return async ({ request, env }) => {
    const cfg = phoenixdConfigured(env)
    if (!cfg) return json({ error: 'not_configured' }, 503)
    let hash: unknown
    try {
      const body = await request.json() as { paymentHash?: unknown; payment_hash?: unknown } | null
      if (body === null) return json({ error: 'bad_body' }, 400)
      hash = body.paymentHash ?? body.payment_hash
    } catch { return json({ error: 'bad_body' }, 400) }
    // Malformed triggers never consume a legitimate webhook's rate budget.
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/i.test(hash)) return json({ error: 'bad_payment_hash' }, 400)
    const now = nowSec()
    const ip = clientIp(request)
    const fromNode = !!env.PHOENIXD_WEBHOOK_IP && ip === env.PHOENIXD_WEBHOOK_IP
    if (!fromNode && !(await checkAndRecordRate(env.DB, { bucket, subject: ip, max: 600, windowSec: 3600 }, now))) {
      return json({ error: 'rate_limited' }, 429)
    }
    const result = await settle(env.DB, phoenixd(cfg), hash.toLowerCase(), now)
    return json({ ok: true, result }, 200)
  }
}
