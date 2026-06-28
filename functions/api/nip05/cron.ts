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
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { settleByPaymentHash } from '../../lib/settle'
import { sendDueReminders, type ReminderSummary } from '../../lib/reminders'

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

  // Riconciliazione PRIMA della pulizia: recupera i pagamenti il cui webhook è
  // andato perso (pending/rinnovi con invoice phoenixd). Così un pending pagato
  // non viene cancellato da runMaintenance prima di essere attivato.
  let reconciled = 0
  const cfg = phoenixdConfigured(env)
  if (cfg) {
    const provider = phoenixd(cfg)
    const rows = await env.DB.prepare(
      "SELECT invoice_id FROM names WHERE invoice_id IS NOT NULL AND invoice_id NOT LIKE 'stub_%' " +
        "AND status IN ('pending','active','grace') LIMIT 50",
    ).all<{ invoice_id: string }>()
    for (const r of rows.results ?? []) {
      try {
        const res = await settleByPaymentHash(env.DB, provider, r.invoice_id, now)
        if (res === 'activated' || res === 'renewed') reconciled++
      } catch {
        // phoenixd irraggiungibile o altro: si riprova al giro dopo.
      }
    }
  }

  const summary = await runMaintenance(env.DB, now)

  // Reminder di scadenza NIP-17. In try/catch: un problema di invio (relay,
  // chiave) non deve far fallire la manutenzione, che è il compito critico.
  let reminders: ReminderSummary = { reminders_checked: 0, reminders_sent: 0 }
  try {
    reminders = await sendDueReminders(env.DB, env, now)
  } catch (e) {
    return json({ ok: true, now, reconciled, ...summary, ...reminders, reminders_error: String(e) }, 200)
  }

  return json({ ok: true, now, reconciled, ...summary, ...reminders }, 200)
}
