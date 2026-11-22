// POST /api/push/tick, esegue SOLO il push tick (#22): scan relay + web push per
// gli account SENZA inbox. Separato da /api/cron (manutenzione NIP-05/entitlement,
// oraria via GitHub Action): questo è chiamato di frequente dal Cron Trigger del
// worker inbox, così le notifiche dei non-inbox arrivano con bassa latenza senza
// rieseguire tutta la manutenzione ogni pochi minuti.
//
// Auth: Bearer PUSH_NOTIFY_SECRET (lo stesso secret già condiviso worker↔Pages per
// /api/push/notify). Non è un endpoint pubblico.

import { nowSec, type Env } from '../../lib/db'
import { runPushTick } from '../../lib/push/tick'
import { logMetrica } from '../../lib/metriche'
import { timingSafeEqual } from '../../lib/timing'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.PUSH_NOTIFY_SECRET
  if (!secret) return json({ error: 'not_configured' }, 503)
  // Auth: Bearer col secret condiviso, confrontato a tempo costante come in
  // push/notify e cron: `!==` si ferma al primo carattere diverso.
  const header = request.headers.get('Authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!timingSafeEqual(token, secret)) return json({ error: 'unauthorized' }, 401)

  const r = await runPushTick(env.DB, env, nowSec())
  // §5, metrica 4: il riepilogo del tick finiva solo nel corpo della risposta, e
  // chi lo chiama lo scarta (il Cron Trigger del worker inbox, e la GitHub Action
  // che non stampa il corpo). Senza questa riga «quanti push sono partiti» non si
  // poteva sapere da nessuna parte. Tre contatori, una riga per tick (ogni 5
  // minuti): nessun identificatore, nessun destinatario.
  logMetrica('push_tick', {
    pubkeys: r.push_pubkeys,
    sent: r.push_sent,
    pruned: r.push_pruned,
  })
  return json({ ok: true, ...r }, 200)
}
