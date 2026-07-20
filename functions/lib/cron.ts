// Handler condiviso della manutenzione periodica, per NIP-05 (names) E per gli
// entitlement generici (blossom/inbox/push). Le Pages Functions non hanno cron
// nativi: questo endpoint è protetto da segreto Bearer (CRON_SECRET) e va
// chiamato da uno scheduler esterno. Idempotente.
//
// Esposto da /api/cron (canonico) e da /api/nip05/cron (alias deprecato, per non
// rompere lo scheduler esistente). Spec: design interno Fase 0 (payment rail generico) §5.3.

import { nowSec, type Env } from './db'
import { runMaintenance } from './lifecycle'
import { runEntitlementMaintenance } from './pay/maintenance'
import { phoenixdConfigured, phoenixd } from './lightning'
import { settleByPaymentHash } from './settle'
import { settleGeneric } from './pay/settle'
import { sendDueReminders, type ReminderSummary } from './reminders'
import { sendDueEntitlementReminders } from './pay/reminders'
import { runBlobRetention, type BlobRetentionSummary } from './blossom/retention'
import { runPushTick, type PushTickSummary } from './push/tick'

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

export async function handleCron(request: Request, env: Env): Promise<Response> {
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
  // andato perso, sia per names sia per entitlements. Così un pending pagato non
  // viene rimosso dalla maintenance prima di essere attivato.
  let reconciled = 0
  const cfg = phoenixdConfigured(env)
  if (cfg) {
    const provider = phoenixd(cfg)

    // names (comportamento NIP-05 invariato).
    const nameRows = await env.DB.prepare(
      "SELECT invoice_id FROM names WHERE invoice_id IS NOT NULL AND invoice_id NOT LIKE 'stub_%' " +
        "AND status IN ('pending','active','grace') LIMIT 50",
    ).all<{ invoice_id: string }>()
    for (const r of nameRows.results ?? []) {
      try {
        const res = await settleByPaymentHash(env.DB, provider, r.invoice_id, now)
        if (res === 'activated' || res === 'renewed') reconciled++
      } catch {
        // phoenixd irraggiungibile o altro: si riprova al giro dopo.
      }
    }

    // entitlements (rail generico) — settleGeneric instrada e verifica su phoenixd.
    const entRows = await env.DB.prepare(
      "SELECT invoice_id FROM entitlements WHERE invoice_id IS NOT NULL AND invoice_id NOT LIKE 'stub_%' " +
        "AND status IN ('pending','active','grace') LIMIT 50",
    ).all<{ invoice_id: string }>()
    for (const r of entRows.results ?? []) {
      try {
        const res = await settleGeneric(env.DB, provider, r.invoice_id, now)
        if (res === 'activated' || res === 'renewed') reconciled++
      } catch {
        // idem: retry al giro successivo.
      }
    }
  }

  const names = await runMaintenance(env.DB, now)
  const entitlements = await runEntitlementMaintenance(env.DB, now)

  // Retention/GC dei blob DOPO la maintenance (che imposta lo stato `expired`).
  // Solo se il bucket è configurato; è l'unico step che cancella dati utente,
  // e lo fa solo per entitlement blossom scaduti (7gg oltre paid_until).
  let blobRetention: BlobRetentionSummary = { blobs_deleted: 0, objects_gc: 0 }
  if (env.BLOSSOM_BUCKET) {
    blobRetention = await runBlobRetention(env.DB, env.BLOSSOM_BUCKET, 100)
  }

  // Push gateway (Fase 3): sveglia i device registrati sui nuovi gift wrap.
  // Self-guard: no-op se VAPID non è configurato. In try/catch: uno scan relay
  // lento non deve far fallire la manutenzione critica.
  let push: PushTickSummary = { push_pubkeys: 0, push_sent: 0, push_pruned: 0 }
  try {
    push = await runPushTick(env.DB, env, now)
  } catch {
    /* si riprova al giro dopo */
  }

  // Reminder di scadenza (NIP-17). In try/catch: un problema di invio (relay,
  // chiave) non deve far fallire la manutenzione, che è il compito critico.
  let reminders: ReminderSummary = { reminders_checked: 0, reminders_sent: 0 }
  let entitlementReminders: ReminderSummary = { reminders_checked: 0, reminders_sent: 0 }
  try {
    reminders = await sendDueReminders(env.DB, env, now)
    entitlementReminders = await sendDueEntitlementReminders(env.DB, env, now)
  } catch (e) {
    return json(
      { ok: true, now, reconciled, names, entitlements, blob_retention: blobRetention, push, reminders, entitlement_reminders: entitlementReminders, reminders_error: String(e) },
      200,
    )
  }

  return json({ ok: true, now, reconciled, names, entitlements, blob_retention: blobRetention, push, reminders, entitlement_reminders: entitlementReminders }, 200)
}
