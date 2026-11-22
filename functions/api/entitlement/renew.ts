import { purchaseTerms, writeInvoice } from '../../lib/pay/terms'
// POST /api/entitlement/renew, rinnova/estende un servizio attivo (generico).
// Body { service, tier }, firmato NIP-98. Valido per entitlement active o grace.
// L'estensione di paid_until la applica settle al pagamento confermato.
// Spec: design interno Fase 0 (payment rail generico) §7.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { getTierDef, tierToPaidUntil } from '../../lib/pay/services'
import { parseServicePurchase } from '../../lib/pay/request'
import { createEntitlementInvoice } from '../../lib/pay/invoice'
import { getEntitlement } from '../../lib/pay/entitlement'
import { settleGenericOutcome } from '../../lib/pay/settle'
import { checkAndRecordRate, clientIp } from '../../lib/ratelimit'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'
import { invoiceCreationPaused, invoicePausedResponse } from '../../lib/pay/cutover'

const RESERVE_TTL_SEC = 15 * 60

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (invoiceCreationPaused(env)) return invoicePausedResponse()
  const rawBody = await request.text()

  const parsed = parseServicePurchase(rawBody)
  if (!parsed.ok) return parsed.response
  const { service, tier } = parsed

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) {
    return err(auth.code, 401, auth.dettaglio)
  }
  const pubkey = auth.pubkey

  const row = await getEntitlement(env.DB, pubkey, service)
  if (!row) {
    return err(CODICI.ENTITLEMENT_NOT_FOUND, 404)
  }
  if (row.status !== 'active' && row.status !== 'grace') {
    return err(CODICI.ENTITLEMENT_STATUS_NOT_RENEWABLE, 409, row.status)
  }

  const def = getTierDef(service, tier)!
  const terms = purchaseTerms(service, tier)
  if (def.priceSat <= 0) {
    return err(CODICI.ENTITLEMENT_NOT_RENEWABLE_FREE, 409)
  }

  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) {
    return err(CODICI.AUTH_REPLAY, 401)
  }

  // Base del rinnovo: estende dalla scadenza attuale se ancora futura, altrimenti da ora.
  const base = row.paid_until && row.paid_until > now ? row.paid_until : now
  const wouldPaidUntil = tierToPaidUntil(service, tier, base)!

  // The same owner/IP minting budgets as reserve cover renewals too.
  for (const limit of [
    { bucket: 'entitlement_reserve_pk', subject: pubkey, max: 10, windowSec: 3600 },
    { bucket: 'entitlement_reserve_ip', subject: clientIp(request), max: 30, windowSec: 3600 },
  ]) {
    if (!(await checkAndRecordRate(env.DB, limit, now))) return err(CODICI.ENTITLEMENT_RESERVE_RATE_LIMITED, 429)
  }

  const cfg = phoenixdConfigured(env)
  const provider = cfg ? phoenixd(cfg) : null
  if (provider && row.invoice_id && !row.invoice_id.startsWith('stub_')) {
    try {
      const outcome = await settleGenericOutcome(env.DB, provider, row.invoice_id, now)
      if (outcome.paid) {
        const after = await getEntitlement(env.DB, pubkey, service)
        if (!after || after.status !== 'active' || after.payment_ref !== row.invoice_id) {
          return err(CODICI.PAY_UNAVAILABLE, 503)
        }
        // A retry completes the existing purchase; it does not buy a second
        // term or describe the credited invoice as the newly requested tier.
        return json({ service, tier: after.tier, status: 'active', paid_until: after.paid_until }, 200)
      }
    } catch {
      return err(CODICI.PAY_UNAVAILABLE, 503)
    }
  }
  let invoiceId: string
  let bolt11: string | null
  let payment: Record<string, unknown>
  if (provider) {
    try {
      const origin = new URL(request.url).origin
      const inv = await createEntitlementInvoice({
        provider,
        service,
        pubkey,
        tier,
        webhookUrl: `${origin}/api/entitlement/ln-webhook`,
        expirySeconds: RESERVE_TTL_SEC,
        terms,
      })
      if (!inv) return err(CODICI.PAY_TIER_NOT_PURCHASABLE, 422)
      invoiceId = inv.paymentHash
      bolt11 = inv.bolt11
      payment = { provider: 'phoenixd', bolt11: inv.bolt11, amount_sat: inv.amountSat, payment_hash: inv.paymentHash }
    } catch {
      return err(CODICI.PAY_UNAVAILABLE, 503)
    }
  } else {
    invoiceId = `stub_${crypto.randomUUID()}`
    bolt11 = null
    payment = { provider: 'stub', invoice_id: invoiceId, note: 'stub' }
  }

  // Preserve the existing unpaid-replacement policy. If the old invoice is
  // paid later its settlement records a manual orphan. Concurrent renewals or
  // settlements must never be overwritten by a stale provider response.
  const written = await writeInvoice(env.DB, { hash: invoiceId, service, pubkey, now, terms }, env.DB.prepare(
    'UPDATE entitlements SET invoice_id=?, bolt11=?, updated_at=? ' +
      'WHERE pubkey_hex=? AND service=? AND status=? AND invoice_id IS ? AND paid_until IS ?',
  ).bind(invoiceId, bolt11, now, pubkey, service, row.status, row.invoice_id, row.paid_until))
  if (written === 0) return err(CODICI.ENTITLEMENT_ALREADY_ACTIVE, 409)

  return json({ service, tier, status: row.status, would_paid_until: wouldPaidUntil, reserved_until: now + RESERVE_TTL_SEC, payment }, 201)
}
