// POST /api/entitlement/renew — rinnova/estende un servizio attivo (generico).
// Body { service, tier }, firmato NIP-98. Valido per entitlement active o grace.
// L'estensione di paid_until la applica settle al pagamento confermato.
// Spec: design interno Fase 0 (payment rail generico) §7.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { isService, getTierDef, tierToPaidUntil } from '../../lib/pay/services'
import { createEntitlementInvoice } from '../../lib/pay/invoice'
import { getEntitlement, setEntitlementRenewalInvoice } from '../../lib/pay/entitlement'

const RESERVE_TTL_SEC = 15 * 60

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: string, message: string, status: number): Response {
  return json({ error: code, message }, status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()

  let parsed: { service?: unknown; tier?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err('bad_body', 'Body JSON non valido.', 400)
  }
  if (typeof parsed.service !== 'string' || !isService(parsed.service)) {
    return err('bad_service', 'Service non valido (atteso blossom | inbox | push).', 422)
  }
  if (typeof parsed.tier !== 'string' || !getTierDef(parsed.service, parsed.tier)) {
    return err('bad_tier', 'Tier non valido per questo servizio.', 422)
  }
  const service = parsed.service
  const tier = parsed.tier

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) {
    return err(`auth_${auth.code}`, auth.message, 401)
  }
  const pubkey = auth.pubkey

  const row = await getEntitlement(env.DB, pubkey, service)
  if (!row) {
    return err('not_found', 'Nessun entitlement da rinnovare: usa /reserve.', 404)
  }
  if (row.status !== 'active' && row.status !== 'grace') {
    return err('not_renewable', `Stato "${row.status}" non rinnovabile.`, 409)
  }

  const def = getTierDef(service, tier)!
  if (def.priceSat <= 0) {
    return err('not_renewable', 'Un tier gratuito non si rinnova a pagamento.', 409)
  }

  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) {
    return err('auth_replay', 'Evento di auth già utilizzato.', 401)
  }

  // Base del rinnovo: estende dalla scadenza attuale se ancora futura, altrimenti da ora.
  const base = row.paid_until && row.paid_until > now ? row.paid_until : now
  const wouldPaidUntil = tierToPaidUntil(service, tier, base)!

  const cfg = phoenixdConfigured(env)
  let invoiceId: string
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
      if (!inv) return err('bad_tier', 'Tier non acquistabile.', 422)
      invoiceId = inv.paymentHash
      payment = { provider: 'phoenixd', bolt11: inv.bolt11, amount_sat: inv.amountSat, payment_hash: inv.paymentHash }
    } catch {
      return err('ln_unavailable', 'Pagamento momentaneamente non disponibile, riprova tra poco.', 503)
    }
  } else {
    invoiceId = `stub_${crypto.randomUUID()}`
    payment = { provider: 'stub', invoice_id: invoiceId, note: 'Lightning non ancora configurato.' }
  }

  await setEntitlementRenewalInvoice(env.DB, { pubkey, service, invoiceId, now })

  return json({ service, tier, status: row.status, would_paid_until: wouldPaidUntil, payment }, 201)
}
