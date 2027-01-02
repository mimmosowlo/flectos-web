// POST /api/lnurlp/settled, webhook phoenixd per le donazioni-zap.
// Quando un'invoice di donazione viene pagata, firma e pubblica la zap receipt
// (kind:9735) sui relay del zap request. Vedi NIP-57.
//
// Come per il NIP-05: il webhook è solo un TRIGGER, la verità è phoenixd
// (getIncomingPayment). Un webhook forgiato non può far pubblicare receipt per
// pagamenti mai avvenuti. Idempotente: receipt_sent evita i doppioni.

import { nowSec, type Env } from '../../lib/db'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { parseServiceKey } from '../../lib/serviceKey'
import { buildZapReceipt, requestedRelays } from '../../lib/donations'
import { publishToRelays } from '../../lib/relayPublish'
import { DEFAULT_FLECTOS_RELAYS } from '../../lib/relays'
import { checkAndRecordRate, clientIp, posInt } from '../../lib/ratelimit'
import type { Event } from 'nostr-tools'

const HEX64 = /^[0-9a-f]{64}$/i


function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

interface ZapPendingRow {
  payment_hash: string
  zap_request: string
  amount_msat: number
  bolt11: string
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
  if (!paymentHash || !HEX64.test(paymentHash)) return json({ error: 'bad_payment_hash' }, 400)

  // Endpoint pubblico che interroga phoenixd a ogni chiamata: freno per IP.
  // Il nodo e' esente come nel webhook dei pagamenti (lib/pay/webhook.ts).
  // Il default e' largo apposta: le receipt NON hanno un retry, e senza
  // PHOENIXD_WEBHOOK_IP i webhook legittimi condividono questo tetto.
  const ip = clientIp(request)
  const fromNode = !!env.PHOENIXD_WEBHOOK_IP && ip === env.PHOENIXD_WEBHOOK_IP
  if (!fromNode) {
    const consentito = await checkAndRecordRate(
      env.DB,
      { bucket: 'lnurl_settled_ip', subject: ip, max: posInt(env.LNURL_SETTLED_MAX, 120), windowSec: 3600 },
      nowSec(),
    )
    if (!consentito) return json({ error: 'rate_limited' }, 429)
  }
  paymentHash = paymentHash.toLowerCase()

  // Ci interessano solo i pagamenti che sono zap in attesa di receipt.
  // OGNI invoice di donazione (anche "nuda") chiama questo webhook: se la tabella
  // zap_pending non c'è (migration 0006 non applicata) o il DB è momentaneamente
  // giù, non facciamo saltare il webhook a ogni pagamento, logghiamo e usciamo
  // in modo gestito. Le donazioni non-zap non hanno comunque nulla da fare qui.
  let row: ZapPendingRow | null
  try {
    row = await env.DB.prepare(
      'SELECT payment_hash, zap_request, amount_msat, bolt11 FROM zap_pending WHERE payment_hash = ? AND receipt_sent = 0',
    )
      .bind(paymentHash)
      .first<ZapPendingRow>()
  } catch (e) {
    console.error('settled: lettura zap_pending fallita', e)
    return json({ ok: true, result: 'db_unavailable' }, 200)
  }
  // Non è uno zap (o receipt già emessa): esito gestito, niente retry infiniti.
  if (!row) return json({ ok: true, result: 'ignored' }, 200)

  // Verità su phoenixd: mai fidarsi del solo webhook.
  const pay = await phoenixd(cfg).getIncomingPayment(paymentHash)
  if (!pay || !pay.isPaid) return json({ ok: true, result: 'not_paid' }, 200)

  const svc = parseServiceKey(env.FLECTOS_SERVICE_NSEC)
  if (!svc) return json({ ok: true, result: 'no_service_key' }, 200)

  // Atomic claim (0 -> 2) prevents duplicate kind:9735 receipts under concurrent webhooks.
  const claim = await env.DB.prepare(
    'UPDATE zap_pending SET receipt_sent = 2 WHERE payment_hash = ? AND receipt_sent = 0',
  )
    .bind(paymentHash)
    .run()
  if ((claim.meta?.changes ?? 0) === 0) return json({ ok: true, result: 'ignored' }, 200)

  let zapEvent: Event
  try {
    zapEvent = JSON.parse(row.zap_request) as Event
  } catch {
    // zap request corrotto: marca come gestito così non riprova all'infinito.
    await env.DB.prepare('UPDATE zap_pending SET receipt_sent = 1 WHERE payment_hash = ? AND receipt_sent = 2')
      .bind(paymentHash)
      .run()
    return json({ ok: true, result: 'bad_zap' }, 200)
  }

  // created_at = paid_at (NIP-57, idempotenza); preimage come tag opzionale.
  const receipt = buildZapReceipt(
    svc,
    row.zap_request,
    zapEvent,
    row.bolt11,
    pay.paidAtSec ?? nowSec(),
    pay.preimage,
  )

  // Pubblica sui relay del zap request + i default Flectos (unione, dedup).
  const relays = [...new Set([...requestedRelays(zapEvent), ...DEFAULT_FLECTOS_RELAYS])]
  let pub: { ok: number; tried: number }
  try {
    pub = await publishToRelays(relays, receipt)
  } catch {
    await env.DB.prepare('UPDATE zap_pending SET receipt_sent = 0 WHERE payment_hash = ? AND receipt_sent = 2')
      .bind(paymentHash)
      .run()
    return json({ ok: true, result: 'publish_failed' }, 200)
  }

  // Marca inviata solo se almeno un relay ha accettato: altrimenti rilascia il claim.
  if (pub.ok > 0) {
    await env.DB.prepare('UPDATE zap_pending SET receipt_sent = 1 WHERE payment_hash = ? AND receipt_sent = 2')
      .bind(paymentHash)
      .run()
  } else {
    await env.DB.prepare('UPDATE zap_pending SET receipt_sent = 0 WHERE payment_hash = ? AND receipt_sent = 2')
      .bind(paymentHash)
      .run()
  }

  return json({ ok: true, result: 'receipt', relays_ok: pub.ok, relays_tried: pub.tried }, 200)
}
