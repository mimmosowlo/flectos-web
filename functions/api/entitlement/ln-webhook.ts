// POST /api/entitlement/ln-webhook, notifica di pagamento da phoenixd per gli
// entitlement generici. Come per NIP-05: solo un TRIGGER, la verità è phoenixd
// (settleGeneric ri-verifica). Un webhook falso non può attivare nulla.
// Spec: design interno Fase 0 (payment rail generico) §7.
//
// FL-08: come il gemello NIP-05, era SENZA freno. Ogni POST con un hash 64-hex
// valido costringe una getIncomingPayment in uscita verso il nodo: il settlement
// e' sicuro, l'amplificazione no.

import { nowSec, type Env } from '../../lib/db'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { settleGeneric } from '../../lib/pay/settle'
import { checkAndRecordRate, clientIp } from '../../lib/ratelimit'

const HEX64 = /^[0-9a-f]{64}$/i

// Freno anti-amplificazione (FL-08), per IP e con bucket dedicato: il budget di
// questo rail non consuma quello del webhook NIP-05. phoenixd manda UN webhook
// per pagamento (Api.kt, notifyWebhook: un POST per PaymentReceived, nessun
// ritentativo).
//
// Soggetto e valore del tetto: phoenixd e' il nodo DELL'OPERATORE, quindi in
// produzione TUTTI i webhook legittimi arrivano dallo STESSO IP. 600/ora non e'
// "600 per un attaccante" ma il tetto dell'INTERO rail finche' il nodo non e'
// esentato, e va letto come volume massimo plausibile di pagamenti del servizio
// (10/minuto sostenuti): sceglierlo sul traffico attuale lo renderebbe un guasto
// silenzioso appena il servizio cresce (webhook scartati, attivazione rimandata
// alla riconciliazione del cron). La configurazione consigliata e'
// PHOENIXD_WEBHOOK_IP (sotto), che esenta il nodo del tutto.
//
// Perche' il freno e' un rate limit e non un segreto: NON esiste un
// LN_WEBHOOK_SECRET, ed e' deliberato (functions/lib/db.ts e
// wrangler.example.toml): il body non e' creduto, la verita' la stabilisce
// settleGeneric ri-chiedendo a phoenixd. Il 429 non innesca loop (phoenixd non
// ritenta); gli esiti gestiti restano 200.
const RL_BUCKET = 'entitlement_ln_webhook_ip'
const RL_MAX = 600
const RL_WINDOW_SEC = 3600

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
  // Forma PRIMA della chiamata al nodo e del consumo di budget: un body
  // malformato non deve poter esaurire il tetto dei webhook legittimi.
  if (!paymentHash || !HEX64.test(paymentHash)) {
    return json({ error: 'bad_payment_hash' }, 400)
  }

  const now = nowSec()
  const ip = clientIp(request)
  // Unica eccezione ammessa: il nodo stesso, se PHOENIXD_WEBHOOK_IP e'
  // configurato. L'IP viene da CF-Connecting-IP, impostato dall'edge e non
  // falsificabile dal client (lib/ratelimit.ts). Assente la variabile, nessuna
  // esenzione e vale il tetto sopra.
  const daNodo = !!env.PHOENIXD_WEBHOOK_IP && ip === env.PHOENIXD_WEBHOOK_IP
  if (!daNodo) {
    const consentito = await checkAndRecordRate(
      env.DB,
      { bucket: RL_BUCKET, subject: ip, max: RL_MAX, windowSec: RL_WINDOW_SEC },
      now,
    )
    if (!consentito) return json({ error: 'rate_limited' }, 429)
  }

  const result = await settleGeneric(env.DB, phoenixd(cfg), paymentHash.toLowerCase(), now)
  // Sempre 200 sugli esiti gestiti: phoenixd non deve ritentare all'infinito; la
  // riconciliazione del cron fa da rete su un webhook perso.
  return json({ ok: true, result }, 200)
}
