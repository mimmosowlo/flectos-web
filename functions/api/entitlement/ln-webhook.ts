// POST /api/entitlement/ln-webhook — notifica di pagamento da phoenixd per gli
// entitlement generici. Come per NIP-05: solo un TRIGGER, la verità è phoenixd
// (settleGeneric ri-verifica). Un webhook falso non può attivare nulla.
// Spec: design interno Fase 0 (payment rail generico) §7.

import { nowSec, type Env } from '../../lib/db'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { settleGeneric } from '../../lib/pay/settle'

const HEX64 = /^[0-9a-f]{64}$/i

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const cfg = phoenixdConfigured(env)
  if (!cfg) return json({ error: 'not_configured' }, 503)

  let paymentHash: string | undefined
  try {
    const body = (await request.json()) as { paymentHash?: string; payment_hash?: string }
    paymentHash = body.paymentHash ?? body.payment_hash
  } catch {
    return json({ error: 'bad_body' }, 400)
  }
  if (!paymentHash || !HEX64.test(paymentHash)) {
    return json({ error: 'bad_payment_hash' }, 400)
  }

  const result = await settleGeneric(env.DB, phoenixd(cfg), paymentHash.toLowerCase(), nowSec())
  // Sempre 200 sugli esiti gestiti: phoenixd non deve ritentare all'infinito; la
  // riconciliazione del cron fa da rete su un webhook perso.
  return json({ ok: true, result }, 200)
}
