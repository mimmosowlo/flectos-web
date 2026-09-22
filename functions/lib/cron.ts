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
import { timingSafeEqual } from './timing'

// Righe zap non pagate più vecchie di un giorno: spazzatura da ripulire.
// Stessa soglia che aveva callback.ts, da cui questa potatura è stata spostata.
const ZAP_STALE_SEC = 24 * 3600
// Le finestre di rate-limit più larghe in uso sono di un'ora; qui si tiene
// molto più del necessario, perché il punto è solo evitare che la tabella
// cresca senza fine, non fare rispettare un limite.
const RATE_LIMIT_MAX_WINDOW_SEC = 24 * 3600

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

// Confronto a tempo costante per il segreto (evita timing oracle sul Bearer).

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

    // entitlements (rail generico), settleGeneric instrada e verifica su phoenixd.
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

  // Potatura delle righe zap non pagate. Girava dentro /api/lnurlp/callback,
  // che è non autenticato e crea una invoice a ogni hit: la manutenzione stava
  // esattamente nel punto in cui il carico è massimo. Qui è al posto giusto.
  let zapPruned = 0
  try {
    const res = await env.DB.prepare('DELETE FROM zap_pending WHERE receipt_sent = 0 AND created_at < ?')
      .bind(now - ZAP_STALE_SEC)
      .run()
    zapPruned = res.meta?.changes ?? 0
  } catch {
    /* si riprova al giro dopo */
  }

  // Righe del rate-limit ormai fuori da qualunque finestra utile. Gli helper
  // potano solo il proprio soggetto: senza questo, i soggetti visti una volta
  // sola resterebbero per sempre.
  let rateLimitPruned = 0
  try {
    const res = await env.DB.prepare('DELETE FROM rate_limit_log WHERE ts < ?')
      .bind(now - RATE_LIMIT_MAX_WINDOW_SEC)
      .run()
    rateLimitPruned = res.meta?.changes ?? 0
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
    // FL-60: il dettaglio resta nel log del Worker, non nella risposta. La
    // risposta è autenticata, ma un testo d'eccezione può contenere frammenti di
    // query, path o configurazione, e chi legge la risposta non ha bisogno di
    // saperlo per capire che qualcosa è fallito: basta il codice.
    console.error('[cron] invio dei solleciti fallito:', e)
    return json(
      { ok: true, now, reconciled, names, entitlements, blob_retention: blobRetention, push, reminders, entitlement_reminders: entitlementReminders, zap_pruned: zapPruned, rate_limit_pruned: rateLimitPruned, reminders_error: 'reminders-failed' },
      200,
    )
  }

  return json({ ok: true, now, reconciled, names, entitlements, blob_retention: blobRetention, push, reminders, entitlement_reminders: entitlementReminders, zap_pruned: zapPruned, rate_limit_pruned: rateLimitPruned }, 200)
}
