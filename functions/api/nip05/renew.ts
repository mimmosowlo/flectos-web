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
import { phoenixdConfigured, phoenixd, priceForTier } from '../../lib/lightning'
import { buildExternalId } from '../../lib/pay/externalId'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

const VALID_TIERS: ReadonlySet<string> = new Set<Tier>(['1y', '5y', 'lifetime'])

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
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
  const cfg = phoenixdConfigured(env)
  let invoiceId: string
  let payment: Record<string, unknown>
  if (cfg) {
    try {
      const origin = new URL(request.url).origin
      const inv = await phoenixd(cfg).createInvoice({
        amountSat: priceForTier(tier),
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

  await env.DB.prepare('UPDATE names SET invoice_id=?, updated_at=? WHERE name=?')
    .bind(invoiceId, now, name)
    .run()

  return json(
    {
      name,
      status: row.status,
      tier,
      would_expire_at: wouldExpireAt,
      payment,
    },
    201,
  )
}
