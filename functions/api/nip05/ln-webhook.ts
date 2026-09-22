// POST /api/nip05/ln-webhook, notifica di pagamento da phoenixd.
// Spec: "PROGETTO-NIP05-FLECTOS.md" §7.3, §11.
//
// Il webhook è solo un TRIGGER: estrae il paymentHash e delega a
// settleByPaymentHash, che RI-VERIFICA su phoenixd prima di attivare. Quindi un
// webhook falso/forgiato non può attivare nulla (phoenixd è la fonte di verità).
// Endpoint pubblico per forza (phoenixd lo chiama da fuori) ma non fidato.
//
// FL-08: era anche SENZA freno. Ogni POST con un hash 64-hex valido costringe una
// getIncomingPayment in uscita verso il nodo dell'operatore: il webhook e' un
// amplificatore. Il settlement resta sicuro (il body non e' mai creduto), quello
// che va limitato e' il logorio del nodo.

import { nowSec, type Env } from '../../lib/db'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { settleByPaymentHash } from '../../lib/settle'
import { checkAndRecordRate, clientIp } from '../../lib/ratelimit'

const HEX64 = /^[0-9a-f]{64}$/i

// Freno anti-amplificazione (FL-08), per IP. phoenixd manda UN webhook per
// pagamento ricevuto e NON ritenta: in Api.kt (notifyWebhook) c'e' un solo POST
// per evento PaymentReceived e l'eventuale fallimento e' soltanto loggato.
//
// ATTENZIONE al soggetto: phoenixd e' il nodo DELL'OPERATORE, quindi in
// produzione TUTTI i webhook legittimi arrivano dallo STESSO IP. Il tetto non va
// quindi letto come "600 per un attaccante", ma come "600 per l'intero servizio"
// finche' il nodo non e' esentato: va scelto sul volume MASSIMO plausibile di
// pagamenti del servizio, non su una stima del traffico attuale, altrimenti
// crescere lo trasforma in un guasto silenzioso (webhook scartati, attivazione
// rimandata alla riconciliazione del cron). 600/ora = 10/minuto sostenuti, un
// ordine di grandezza sopra qualunque picco realistico di questo servizio.
//
// La via di uscita corretta e' PHOENIXD_WEBHOOK_IP (sotto): configurarla in
// produzione e' la scelta consigliata, cosi' il nodo non e' mai frenato.
//
// Perche' un rate limit e non un segreto condiviso: NON esiste un
// LN_WEBHOOK_SECRET, ed e' deliberato (functions/lib/db.ts e
// wrangler.example.toml): il body non e' creduto, la verita' la stabilisce
// settleByPaymentHash ri-chiedendo a phoenixd, quindi un segreto aggiungerebbe
// zero sicurezza. Qui serve solo a non far amplificare un IP ostile verso il
// nodo.
//
// Un 429 non innesca ritentativi infiniti proprio perche' phoenixd non ritenta;
// gli esiti GESTITI del settle restano 200 (sotto).
const RL_BUCKET = 'nip05_ln_webhook_ip'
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
  // Forma PRIMA di tutto: un body malformato non tocca il nodo e non consuma il
  // budget del rate limit, che e' lo stesso dei webhook legittimi di phoenixd.
  if (!paymentHash || !HEX64.test(paymentHash)) {
    return json({ error: 'bad_payment_hash' }, 400)
  }

  const now = nowSec()
  const ip = clientIp(request)
  // Unica eccezione ammessa: il nodo stesso. `clientIp` legge CF-Connecting-IP,
  // che l'edge imposta e il client NON puo' sovrascrivere (lib/ratelimit.ts),
  // quindi non e' un bypass falsificabile. Se PHOENIXD_WEBHOOK_IP non e'
  // configurato, il comportamento resta quello senza esenzione.
  const daNodo = !!env.PHOENIXD_WEBHOOK_IP && ip === env.PHOENIXD_WEBHOOK_IP
  if (!daNodo) {
    const consentito = await checkAndRecordRate(
      env.DB,
      { bucket: RL_BUCKET, subject: ip, max: RL_MAX, windowSec: RL_WINDOW_SEC },
      now,
    )
    if (!consentito) return json({ error: 'rate_limited' }, 429)
  }

  const result = await settleByPaymentHash(env.DB, phoenixd(cfg), paymentHash.toLowerCase(), now)
  // Sempre 200 sugli esiti gestiti: phoenixd non deve ritentare all'infinito
  // per un pagamento non-attivante (la riconciliazione del cron fa da rete).
  return json({ ok: true, result }, 200)
}
