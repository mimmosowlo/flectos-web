// POST /api/nip05/ln-webhook — notifica di pagamento da phoenixd.
// Spec: "PROGETTO-NIP05-FLECTOS.md" §7.3, §11.
//
// Il webhook è solo un TRIGGER: estrae il paymentHash e delega a
// settleByPaymentHash, che RI-VERIFICA su phoenixd prima di attivare. Quindi un
// webhook falso/forgiato non può attivare nulla (phoenixd è la fonte di verità).
// Endpoint pubblico per forza (phoenixd lo chiama da fuori) ma non fidato.

import { nowSec, type Env } from '../../lib/db'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { settleByPaymentHash } from '../../lib/settle'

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

  const result = await settleByPaymentHash(env.DB, phoenixd(cfg), paymentHash.toLowerCase(), nowSec())
  // Sempre 200 sugli esiti gestiti: phoenixd non deve ritentare all'infinito
  // per un pagamento non-attivante (la riconciliazione del cron fa da rete).
  return json({ ok: true, result }, 200)
}
