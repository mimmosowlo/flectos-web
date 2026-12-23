// POST /api/nip05/renew, rinnovo di un nome (firmato NIP-98).
// Spec: "PROGETTO-NIP05-FLECTOS.md" §5, §7.4.
//
// Solo il titolare può rinnovare. Valido per entry `active` o `grace` (durante
// il grace period rinnova solo il titolare originale). Genera una invoice e, AL
// PAGAMENTO, estende `expires_at` (estensione fatta dal ln-webhook).
// Finché il Lightning è stub, qui si crea solo l'invoice fittizia e si calcola
// la scadenza che il pagamento produrrebbe (would_expire_at).

import { getName, consumeAuthEvent, nowSec, type Env, type Tier } from '../../lib/db'
import { normalizeName } from '../../lib/names'
import { verifyNip98 } from '../../lib/nip98'
import { tierToExpiry } from '../../lib/lifecycle'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { purchaseTerms, writeInvoice } from '../../lib/pay/terms'
import { buildExternalId } from '../../lib/pay/externalId'
import { settleByPaymentHash } from '../../lib/settle'
import { checkAndRecordRate, clientIp, posInt } from '../../lib/ratelimit'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'
import { invoiceCreationPaused, invoicePausedResponse } from '../../lib/pay/cutover'

const VALID_TIERS: ReadonlySet<string> = new Set<Tier>(['1y', '5y', 'lifetime'])

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (invoiceCreationPaused(env)) return invoicePausedResponse()
  const rawBody = await request.text()

  let parsed: { name?: unknown; tier?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err(CODICI.REQUEST_BODY_INVALID, 400)
  }
  if (typeof parsed.name !== 'string') {
    return err(CODICI.REQUEST_NAME_REQUIRED, 400)
  }
  if (typeof parsed.tier !== 'string' || !VALID_TIERS.has(parsed.tier)) {
    return err(CODICI.NIP05_TIER_INVALID, 422)
  }
  const tier = parsed.tier as Tier
  const name = normalizeName(parsed.name)

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) {
    return err(auth.code, 401, auth.dettaglio)
  }

  const row = await getName(env.DB, name)
  if (!row) {
    return err(CODICI.NIP05_NAME_NOT_FOUND, 404)
  }
  if (auth.pubkey !== row.pubkey_hex) {
    return err(CODICI.NIP05_RENEW_NOT_OWNER, 403)
  }
  // Rinnovabile solo se attivo o in grace (non pending/revoked).
  if (row.status !== 'active' && row.status !== 'grace') {
    return err(CODICI.NIP05_STATUS_NOT_RENEWABLE, 409, row.status)
  }
  // Un nome a vita è già permanente: rinnovarlo non ha senso e calcolerebbe una
  // scadenza (expires_at null -> base=now), DECLASSANDOLO a 1y/5y. Bloccato.
  if (row.tier === 'lifetime') {
    return err(CODICI.NIP05_NOT_RENEWABLE_LIFETIME, 409)
  }

  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) {
    return err(CODICI.AUTH_REPLAY, 401)
  }

  // Base del rinnovo: se ancora attivo e non scaduto si estende DALLA scadenza
  // attuale (no tempo perso); se in grace o già scaduto, da adesso.
  const base = row.status === 'active' && row.expires_at && row.expires_at > now ? row.expires_at : now
  const wouldExpireAt = tierToExpiry(tier, base)

  // Invoice di rinnovo. L'estensione di expires_at la applica ln-webhook/settle
  // al pagamento confermato. phoenixd se configurato, altrimenti stub.
  // Renewal also mints real invoices: apply the same per-owner/IP budgets as
  // reserve before any provider call. A new renewal is never a free reload.
  for (const limit of [
    { bucket: 'nip05_reserve_pk', subject: auth.pubkey, max: posInt(env.NIP05_RESERVE_MAX, 10), windowSec: posInt(env.NIP05_RESERVE_WINDOW_SEC, 3600) },
    { bucket: 'nip05_reserve_ip', subject: clientIp(request), max: posInt(env.NIP05_RESERVE_IP_MAX, 30), windowSec: posInt(env.NIP05_RESERVE_WINDOW_SEC, 3600) },
  ]) {
    if (!(await checkAndRecordRate(env.DB, limit, now))) return err(CODICI.NIP05_RESERVE_RATE_LIMITED, 429)
  }

  const cfg = phoenixdConfigured(env)
  const provider = cfg ? phoenixd(cfg) : null
  if (provider && row.invoice_id && !row.invoice_id.startsWith('stub_')) {
    try {
      const previous = await provider.getIncomingPayment(row.invoice_id)
      if (previous?.isPaid) {
        // Credit the existing purchase first. Never replace a known paid
        // invoice or silently buy a second term when the user retries.
        await settleByPaymentHash(env.DB, provider, row.invoice_id, now)
        const credited = await env.DB.prepare(
          'SELECT payment_hash FROM nip05_settled_payments WHERE payment_hash = ?',
        ).bind(row.invoice_id).first()
        const after = await getName(env.DB, name)
        if (!credited || !after || after.pubkey_hex !== auth.pubkey || after.status !== 'active') {
          return err(CODICI.PAY_UNAVAILABLE, 503)
        }
        return json({ name, status: after.status, tier: after.tier, expires_at: after.expires_at,
          would_expire_at: after.expires_at, settled: true }, 200)
      }
    } catch {
      // Unknown provider state must not erase a possibly paid invoice.
      return err(CODICI.PAY_UNAVAILABLE, 503)
    }
  }
  const terms = purchaseTerms('nip05', tier)
  const reservedUntil = now + 15 * 60
  let invoiceId: string
  let payment: Record<string, unknown>
  if (provider) {
    try {
      const origin = new URL(request.url).origin
      const inv = await provider.createInvoice({
        amountSat: terms.amountSat,
        description: `Flectos NIP-05 rinnovo ${name}@flectos.com (${tier})`,
        externalId: buildExternalId({ service: 'nip05', name, tier }),
        webhookUrl: `${origin}/api/nip05/ln-webhook`,
        expirySeconds: 15 * 60,
      })
      invoiceId = inv.paymentHash
      payment = { provider: 'phoenixd', bolt11: inv.bolt11, amount_sat: inv.amountSat, payment_hash: inv.paymentHash }
    } catch {
      return err(CODICI.PAY_UNAVAILABLE, 503)
    }
  } else {
    invoiceId = `stub_${crypto.randomUUID()}`
    payment = { provider: 'stub', invoice_id: invoiceId, note: 'stub' }
  }

  // Unpaid invoices can still be replaced (existing policy). A late payment
  // becomes a manual orphan, never a silent loss. CAS also protects a renewal
  // or settlement that completed while the provider was creating this invoice.
  const written = await writeInvoice(env.DB, { hash: invoiceId, service: 'nip05', pubkey: auth.pubkey, name, now, terms }, env.DB.prepare(
    'UPDATE names SET invoice_id=?, updated_at=? WHERE name=? AND pubkey_hex=? AND status=? AND invoice_id IS ? AND expires_at IS ?',
  ).bind(invoiceId, now, name, auth.pubkey, row.status, row.invoice_id, row.expires_at))
  if (written === 0) return err(CODICI.NIP05_NAME_TAKEN, 409)

  return json(
    {
      name,
      status: row.status,
      tier,
      would_expire_at: wouldExpireAt,
      reserved_until: reservedUntil,
      payment,
    },
    201,
  )
}
