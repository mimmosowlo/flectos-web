// POST|DELETE /api/push/register, registra/rimuove una subscription Web Push per
// il gateway (Fase 3). Firmato NIP-98. In v1 il push è GRATIS per tutti (Web Push
// non ha costi terzi): nessun gate entitlement. Spec: design interno Fase 3 §3.1.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { parsePushSubscription } from '../../lib/push/subscription'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err(CODICI.REQUEST_BODY_INVALID, 400)
  }
  const sub = parsePushSubscription(parsed)
  if (!sub) return err(CODICI.PUSH_SUBSCRIPTION_INVALID, 422)

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) return err(auth.code, 401, auth.dettaglio)
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) return err(CODICI.AUTH_REPLAY, 401)

  await env.DB.prepare(
    'INSERT INTO push_subs (pubkey_hex, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) ' +
      'ON CONFLICT(pubkey_hex, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth',
  )
    .bind(auth.pubkey, sub.endpoint, sub.p256dh, sub.auth, now)
    .run()

  // `exclusive` (default true): questo endpoint notifica SOLO l'identità che si è
  // appena registrata, e le associazioni precedenti vengono rimosse.
  //
  // È il default perché un endpoint è un dispositivo: legarlo a più pubkey direbbe al
  // gateway che quelle identità sono la stessa persona, proprio la correlazione che
  // il multi-account serve a evitare. Chi la accetta in cambio della comodità passa
  // exclusive:false (impostazione esplicita nell'app, con l'avviso).
  //
  // Rimuovere associazioni altrui è legittimo qui e solo qui: l'endpoint è una URL
  // capability: conoscerla implica possedere quella subscription, cioè quel browser.
  // Il vincolo su endpoint nella WHERE è ciò che impedisce di toccare altri device.
  const exclusive = (parsed as { exclusive?: unknown }).exclusive !== false
  if (exclusive) {
    await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND pubkey_hex != ?')
      .bind(sub.endpoint, auth.pubkey)
      .run()
  }

  return json({ ok: true, exclusive }, 201)
}

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  let parsed: { endpoint?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err(CODICI.REQUEST_BODY_INVALID, 400)
  }
  if (typeof parsed.endpoint !== 'string') return err(CODICI.REQUEST_ENDPOINT_REQUIRED, 422)

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'DELETE', rawBody, now)
  if (!auth.ok) return err(auth.code, 401, auth.dettaglio)

  await env.DB.prepare('DELETE FROM push_subs WHERE pubkey_hex = ? AND endpoint = ?')
    .bind(auth.pubkey, parsed.endpoint)
    .run()

  return json({ ok: true }, 200)
}
