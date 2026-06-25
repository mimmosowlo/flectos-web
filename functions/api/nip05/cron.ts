// POST|GET /api/nip05/cron — manutenzione del ciclo di vita (scadenze/grace).
// Spec: "PROGETTO-NIP05-FLECTOS.md" §7.6.
//
// NOTA ARCHITETTURALE: le Cloudflare PAGES Functions non supportano i Cron
// Trigger nativi (sono una feature dei Workers). Quindi la manutenzione vive in
// un endpoint HTTP protetto da segreto Bearer (CRON_SECRET) da chiamare con uno
// scheduler esterno (un piccolo Worker con cron, una GitHub Action, un uptime
// monitor). Idempotente: chiamarlo più volte non fa danni.

import { nowSec, type Env } from '../../lib/db'
import { runMaintenance } from '../../lib/lifecycle'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

// Confronto a tempo costante per il segreto (evita timing oracle sul Bearer).
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  // Se il segreto non è configurato, l'endpoint resta CHIUSO (mai aperto a caso).
  if (!env.CRON_SECRET) {
    return json({ error: 'not_configured', message: 'CRON_SECRET non impostato.' }, 503)
  }

  const header = request.headers.get('Authorization') ?? ''
  const m = /^Bearer\s+(.+)$/i.exec(header)
  if (!m || !timingSafeEqual(m[1].trim(), env.CRON_SECRET)) {
    return json({ error: 'unauthorized' }, 401)
  }

  const now = nowSec()
  const summary = await runMaintenance(env.DB, now)
  return json({ ok: true, now, ...summary }, 200)
}
