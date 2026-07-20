// POST|DELETE /api/push/register — registra/rimuove una subscription Web Push per
// il gateway (Fase 3). Firmato NIP-98. In v1 il push è GRATIS per tutti (Web Push
// non ha costi terzi): nessun gate entitlement. Spec: design interno Fase 3 §3.1.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { parsePushSubscription } from '../../lib/push/subscription'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: string, message: string, status: number): Response {
  return json({ error: code, message }, status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err('bad_body', 'Body JSON non valido.', 400)
  }
  const sub = parsePushSubscription(parsed)
  if (!sub) return err('bad_subscription', 'Subscription Web Push non valida.', 422)

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) return err(`auth_${auth.code}`, auth.message, 401)
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) return err('auth_replay', 'Evento di auth già utilizzato.', 401)

  await env.DB.prepare(
    'INSERT INTO push_subs (pubkey_hex, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) ' +
      'ON CONFLICT(pubkey_hex, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth',
  )
    .bind(auth.pubkey, sub.endpoint, sub.p256dh, sub.auth, now)
    .run()

  return json({ ok: true }, 201)
}

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  let parsed: { endpoint?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err('bad_body', 'Body JSON non valido.', 400)
  }
  if (typeof parsed.endpoint !== 'string') return err('bad_endpoint', 'Campo "endpoint" obbligatorio.', 422)

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'DELETE', rawBody, now)
  if (!auth.ok) return err(`auth_${auth.code}`, auth.message, 401)

  await env.DB.prepare('DELETE FROM push_subs WHERE pubkey_hex = ? AND endpoint = ?')
    .bind(auth.pubkey, parsed.endpoint)
    .run()

  return json({ ok: true }, 200)
}
