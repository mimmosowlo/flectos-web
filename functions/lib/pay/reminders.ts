// Reminder di scadenza degli entitlement via NIP-17, dall'account di servizio
// Flectos. Parametrico su service: le soglie (giorni prima) vengono dal registry
// per-tier — un tier mensile NON usa 30/7/1. Riusa l'infra NIP-17 esistente
// (gift wrap, DM relay lookup, publish) del modulo NIP-05.
// Spec: design interno Fase 0 (payment rail generico) §5, nota [Backend].

import type { Env } from '../db'
import { DEFAULT_FLECTOS_RELAYS } from '../relays'
import { parseServiceKey, type ServiceKey } from '../serviceKey'
import { buildGiftWrap } from '../nip17'
import { publishToRelays } from '../relayPublish'
import { fetchDmRelayList } from '../relayQuery'
import type { ReminderSummary } from '../reminders'
import { getTierDef, type Service } from './services'
import type { EntitlementRow } from './entitlement'

const DAY = 24 * 60 * 60
const SITE = 'https://flectos.com'
const MAX_PER_RUN = 50
// Finestra massima di look-ahead: la soglia più alta usata da qualunque tier.
const MAX_WINDOW_DAYS = 30

const SERVICE_LABEL: Record<Service, string> = {
  blossom: 'archiviazione cifrata (Blossom)',
  inbox: 'inbox relay',
  push: 'notifiche push',
  calls: 'chiamate voce e video',
}

/**
 * Soglia (giorni) del reminder DOVUTO per `secsLeft`, data la lista di soglie
 * del tier: la più urgente già attraversata. `undefined` se nessuna. Puro.
 */
export function dueStage(secsLeft: number, thresholdsDays: number[]): number | undefined {
  return thresholdsDays.filter((s) => secsLeft <= s * DAY).sort((a, b) => a - b)[0]
}

/** Testo del reminder per un servizio in scadenza. Puro (esportato per test). */
export function buildReminderMessage(service: Service, days: number): string {
  const quando = days === 1 ? 'domani' : `tra ${days} giorni`
  return (
    `Ciao 👋 Il tuo servizio Flectos "${SERVICE_LABEL[service]}" scade ${quando}.\n\n` +
    `Per non perdere l'accesso, rinnovalo qui: ${SITE}/#/servizi\n\n` +
    `Messaggio automatico del servizio Flectos.`
  )
}

export async function sendDueEntitlementReminders(db: D1Database, env: Env, now: number): Promise<ReminderSummary> {
  const key = parseServiceKey(env.FLECTOS_SERVICE_NSEC)
  if (!key) return { reminders_checked: 0, reminders_sent: 0 } // servizio non configurato

  // Candidati: attivi, in scadenza entro la finestra massima, non già avvisati
  // alla soglia più urgente (1gg). Il filtro fine per soglia è in JS (dipende
  // dalle soglie del tier e da reminded_stage).
  const maxAhead = now + MAX_WINDOW_DAYS * DAY
  const res = await db
    .prepare(
      "SELECT * FROM entitlements WHERE status='active' AND paid_until IS NOT NULL " +
        'AND paid_until > ? AND paid_until <= ? AND (reminded_stage IS NULL OR reminded_stage > 1) LIMIT ?',
    )
    .bind(now, maxAhead, MAX_PER_RUN)
    .all<EntitlementRow>()

  const candidates = res.results ?? []
  const sentFlags = await Promise.all(candidates.map((row) => sendOne(db, key, row, now).catch(() => false)))

  return {
    reminders_checked: candidates.length,
    reminders_sent: sentFlags.filter(Boolean).length,
  }
}

async function sendOne(db: D1Database, key: ServiceKey, row: EntitlementRow, now: number): Promise<boolean> {
  const def = getTierDef(row.service, row.tier)
  // Tier senza soglie (free/lifetime) o fuori registry: niente reminder.
  if (!def || def.reminderDaysBefore.length === 0) return false

  const secsLeft = (row.paid_until as number) - now
  const target = dueStage(secsLeft, def.reminderDaysBefore)
  if (target === undefined) return false
  // Già avvisato a questa soglia (o a una più urgente)? Niente duplicati.
  if (row.reminded_stage !== null && row.reminded_stage <= target) return false

  const days = Math.max(1, Math.ceil(secsLeft / DAY))
  const wrap = buildGiftWrap({
    serviceSk: key.sk,
    servicePk: key.pk,
    recipientHex: row.pubkey_hex,
    message: buildReminderMessage(row.service, days),
  })

  // Consegna sui DM relay del destinatario (kind:10050); se non pubblicati o
  // irraggiungibili, degrada ai default Flectos. Best-effort: è un reminder.
  const dmRelays = await fetchDmRelayList([...DEFAULT_FLECTOS_RELAYS], row.pubkey_hex).catch(() => [])
  const pub = await publishToRelays(dmRelays.length ? dmRelays : [...DEFAULT_FLECTOS_RELAYS], wrap)
  if (pub.ok === 0) return false // nessun relay ha accettato: NON avanzare lo stage → retry al giro dopo

  await db
    .prepare('UPDATE entitlements SET reminded_stage = ?, updated_at = ? WHERE pubkey_hex = ? AND service = ?')
    .bind(target, now, row.pubkey_hex, row.service)
    .run()
  return true
}
