// POST /api/entitlement/renew, rinnova/estende un servizio attivo (generico).
// Body { service, tier }, firmato NIP-98. Valido per entitlement active o grace.
// L'estensione di paid_until la applica settle al pagamento confermato.
// Spec: design interno Fase 0 (payment rail generico) §7.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { isService, getTierDef, tierToPaidUntil } from '../../lib/pay/services'
import { createEntitlementInvoice } from '../../lib/pay/invoice'
import { getEntitlement, setEntitlementRenewalInvoice } from '../../lib/pay/entitlement'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

const RESERVE_TTL_SEC = 15 * 60

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()

  let parsed: { service?: unknown; tier?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err(CODICI.REQUEST_BODY_INVALID, 400)
  }
  if (typeof parsed.service !== 'string' || !isService(parsed.service)) {
    return err(CODICI.ENTITLEMENT_SERVICE_INVALID, 422)
  }
  if (typeof parsed.tier !== 'string' || !getTierDef(parsed.service, parsed.tier)) {
    return err(CODICI.ENTITLEMENT_TIER_INVALID, 422)
  }
  const service = parsed.service
  const tier = parsed.tier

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

  const cfg = phoenixdConfigured(env)
  let invoiceId: string
  let bolt11: string | null
  let payment: Record<string, unknown>
  if (cfg) {
    try {
      const origin = new URL(request.url).origin
      const inv = await createEntitlementInvoice({
        provider: phoenixd(cfg),
        service,
        pubkey,
        tier,
        webhookUrl: `${origin}/api/entitlement/ln-webhook`,
        expirySeconds: RESERVE_TTL_SEC,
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

  await setEntitlementRenewalInvoice(env.DB, { pubkey, service, invoiceId, bolt11, now })

  return json({ service, tier, status: row.status, would_paid_until: wouldPaidUntil, payment }, 201)
}
