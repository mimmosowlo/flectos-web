// POST /api/push/notify, trigger EVENT-DRIVEN del push (#22). Chiamato SOLO
// dall'inbox relay quando memorizza un gift wrap nuovo per un titolare: manda il
// push ai suoi device (dedup su seen_ids, come il cron). Autenticato con un
// secret condiviso (PUSH_NOTIFY_SECRET), non è un endpoint pubblico. Per gli
// utenti con inbox questo sostituisce il cron-poll → nessun `#p` verso relay
// esterni, leak azzerato. Il cron continua a coprire i non-inbox.

import { nowSec, type Env } from '../../lib/db'
import { getFcmConfig, getVapidConfig, loadDevicesForPubkey, pushToDevices } from '../../lib/push/tick'
import { timingSafeEqual } from '../../lib/timing'
import { logMetrica } from '../../lib/metriche'

const HEX64 = /^[0-9a-f]{64}$/i

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.PUSH_NOTIFY_SECRET
  if (!secret) return json({ error: 'not_configured' }, 503)
  // Auth: Bearer col secret condiviso Worker↔Pages. FL-66: confronto a tempo
  // costante, la stessa funzione del cron. Questo è l'endpoint più esposto dei
  // due (lo chiama il Durable Object, ma è pubblico), quindi non è il posto dove
  // tenere la versione debole dello stesso controllo.
  const header = request.headers.get('Authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!timingSafeEqual(token, secret)) return json({ error: 'unauthorized' }, 401)

  const vapid = getVapidConfig(env)
  const fcm = getFcmConfig(env)
  if (!vapid && !fcm) return json({ error: 'push_not_configured' }, 503)

  let body: { pubkey?: unknown; ids?: unknown; call?: unknown }
  try {
    body = await request.json()
  } catch {
    return json({ error: 'bad_body' }, 400)
  }
  const pubkey = typeof body.pubkey === 'string' ? body.pubkey.toLowerCase() : ''
  if (!HEX64.test(pubkey)) return json({ error: 'bad_pubkey' }, 400)
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, 50)
    : []
  if (ids.length === 0) return json({ error: 'no_ids' }, 400)

  // The Inbox retries 503 through its durable alarm queue. Select only devices
  // still missing one of these IDs, so retries progress beyond the first batch.
  const deadlineMs=Date.now()+7_000
  const devices = await loadDevicesForPubkey(env.DB, pubkey,ids,201)
  if (devices.length === 0) return json({ ok: true, sent: 0, pruned: 0 }, 200)
  // Chiamata in arrivo: TTL corto e Topic separato. Una notifica di chiamata
  // consegnata dieci minuti dopo è spazzatura, peggio, fa richiamare qualcuno
  // che nel frattempo ha riagganciato. Quella di un messaggio invece resta
  // valida, e col Topic condiviso le due si sostituirebbero a vicenda.
  const isCall = body.call === true
  const r = await pushToDevices(
    env.DB,
    vapid,
    devices.slice(0,200),
    ids,
    nowSec(),
    { deadlineMs, fcm, ...(isCall ? { ttlSec: 45, topic: 'flectos-call' } : {}) },
  )
  // §5, metrica 4: il momento in cui il push parte davvero, che è l'unico istante
  // che il server conosce di questa catena (quello di ricezione sul device non
  // esiste: il service worker non registra un timestamp). Si logga solo se
  // qualcosa è partito: una riga per messaggio ricevuto sarebbe rumore proporzionale
  // al traffico invece che ai push.
  if (r.sent > 0) logMetrica('push_notify', { sent: r.sent, pruned: r.pruned, call: isCall })
  const deferred=devices.length>200 || r.failed>0
  return json({ ok: !deferred, sent: r.sent, pruned: r.pruned, deferred }, deferred ? 503 : 200)
}
