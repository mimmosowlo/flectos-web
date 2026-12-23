// POST /api/push/test — invia una sveglia push di prova al SOLO dispositivo
// registrato del chiamante (firmato NIP-98). Permette di verificare in 1 tap
// che Google FCM, UnifiedPush o Web Push (e l'avvio automatico OEM) funzionino.
// Con `delaySec` (1..10, es. 5s) usa `waitUntil` così l'utente può chiudere o
// bloccare l'app subito dopo il tap e ricevere comunque il ping di verifica.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { checkAndRecordRate, clientIp } from '../../lib/ratelimit'
import { verifyNip98 } from '../../lib/nip98'
import { isFcmEndpoint, sendFcmWake } from '../../lib/push/fcm'
import { sendEmptyWebPush } from '../../lib/push/webpush'
import { getFcmConfig, getVapidConfig } from '../../lib/push/tick'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

const PUSH_TEST_IP_MAX = 30
const PUSH_TEST_PUBKEY_MAX = 10
const MAX_DELAY_SEC = 10

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const rawBody = await request.text()
  let parsed: { endpoint?: unknown; delaySec?: unknown }
  try {
    parsed = JSON.parse(rawBody) as { endpoint?: unknown; delaySec?: unknown }
  } catch {
    return err(CODICI.REQUEST_BODY_INVALID, 400)
  }

  const endpoint = typeof parsed?.endpoint === 'string' ? parsed.endpoint.trim() : ''
  if (!endpoint || endpoint.length > 4100) return err(CODICI.REQUEST_ENDPOINT_REQUIRED, 422)

  const rawDelay = typeof parsed?.delaySec === 'number' && Number.isFinite(parsed.delaySec)
    ? Math.floor(parsed.delaySec)
    : 0
  const delaySec = Math.max(0, Math.min(MAX_DELAY_SEC, rawDelay))

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) return err(auth.code, 401, auth.dettaglio)
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) return err(CODICI.AUTH_REPLAY, 401)

  const perIp = await checkAndRecordRate(env.DB, {
    bucket: 'push_test_ip', subject: clientIp(request),
    max: PUSH_TEST_IP_MAX, windowSec: 3600,
  }, now)
  const perChiave = perIp && await checkAndRecordRate(env.DB, {
    bucket: 'push_test', subject: auth.pubkey,
    max: PUSH_TEST_PUBKEY_MAX, windowSec: 3600,
  }, now)
  if (!perIp || !perChiave) return err(CODICI.PUSH_REGISTER_RATE_LIMITED, 429)

  // Verifica che questo endpoint appartenga davvero alla pubkey che ha firmato.
  const row = await env.DB.prepare(
    'SELECT endpoint FROM push_subs WHERE pubkey_hex = ? AND endpoint = ?',
  ).bind(auth.pubkey, endpoint).first<{ endpoint: string }>()
  if (!row) return json({ ok: false, error: 'not_registered' }, 404)

  const isFcm = isFcmEndpoint(endpoint)
  const fcmCfg = isFcm ? getFcmConfig(env) : null
  const vapidCfg = !isFcm ? getVapidConfig(env) : null
  if (isFcm && !fcmCfg) return err(CODICI.PUSH_FCM_NOT_CONFIGURED, 503)
  if (!isFcm && !vapidCfg) return json({ ok: false, error: 'push_not_configured' }, 503)

  const deliver = async () => {
    const sendAt = nowSec()
    return isFcm
      ? sendFcmWake(endpoint, fcmCfg!, sendAt, 60, 'flectos-test', 10_000)
      : sendEmptyWebPush(endpoint, vapidCfg!, sendAt, 60, 'flectos-test', 10_000)
  }

  if (delaySec > 0) {
    // Risponde subito 202 e manda il ping dopo `delaySec` secondi in background,
    // così l'utente può chiudere l'app dalle recenti senza interrompere la fetch.
    waitUntil(
      new Promise<void>((resolve) => setTimeout(resolve, delaySec * 1000))
        .then(() => deliver())
        .catch(() => {})
        .then(() => {}),
    )
    return json({ ok: true, scheduled: true, delaySec }, 202)
  }

  try {
    const res = await deliver()
    if (!res.ok) return json({ ok: false, status: res.status, gone: res.gone }, 502)
    return json({ ok: true, sent: true }, 200)
  } catch {
    return json({ ok: false, error: 'send_failed' }, 502)
  }
}
