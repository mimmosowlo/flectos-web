// Reminder di scadenza via NIP-17. Eseguito dal cron: trova i nomi `active`
// prossimi alla scadenza e invia al titolare un DM cifrato dall'account di
// servizio Flectos. Privacy-first: nessuna email, nessun dato personale.
//
// Soglie: 30 / 7 / 1 giorni prima della scadenza. `reminded_stage` sulla riga
// tiene l'ultima soglia (più piccola = più urgente) già inviata, per non
// duplicare. Si resetta a NULL al rinnovo (settle.ts) così riparte il ciclo.

import type { Env, NameRow } from './db'
import { resolveRelays, DEFAULT_FLECTOS_RELAYS } from './relays'
import { parseServiceKey } from './serviceKey'
import { buildGiftWrap } from './nip17'
import { publishToRelays } from './relayPublish'
import { fetchDmRelayList } from './relayQuery'

const DAY = 24 * 60 * 60
const STAGES = [30, 7, 1] as const // giorni prima della scadenza
const SITE = 'https://flectos.com'
const MAX_PER_RUN = 50

export interface ReminderSummary {
  reminders_checked: number
  reminders_sent: number
}

export async function sendDueReminders(db: D1Database, env: Env, now: number): Promise<ReminderSummary> {
  const key = parseServiceKey(env.FLECTOS_SERVICE_NSEC)
  if (!key) return { reminders_checked: 0, reminders_sent: 0 } // servizio non configurato

  // Candidati: attivi, con scadenza entro 30gg e non già avvisati alla soglia
  // più urgente (1). Il filtro fine per soglia è in JS (dipende da reminded_stage).
  const maxAhead = now + 30 * DAY
  const res = await db
    .prepare(
      "SELECT * FROM names WHERE status='active' AND expires_at IS NOT NULL " +
        'AND expires_at > ? AND expires_at <= ? AND (reminded_stage IS NULL OR reminded_stage > 1) ' +
        'LIMIT ?',
    )
    .bind(now, maxAhead, MAX_PER_RUN)
    .all<NameRow>()

  const candidates = res.results ?? []

  const sentFlags = await Promise.all(
    candidates.map((row) => sendOne(db, key, row, now).catch(() => false)),
  )

  return {
    reminders_checked: candidates.length,
    reminders_sent: sentFlags.filter(Boolean).length,
  }
}

async function sendOne(
  db: D1Database,
  key: { sk: Uint8Array; pk: string },
  row: NameRow,
  now: number,
): Promise<boolean> {
  const secsLeft = (row.expires_at as number) - now
  // Soglia bersaglio = la più urgente già attraversata (la più piccola).
  const target = STAGES.filter((s) => secsLeft <= s * DAY).sort((a, b) => a - b)[0]
  if (target === undefined) return false
  // Già avvisato a questa soglia (o a una più urgente)? Niente duplicati.
  if (row.reminded_stage !== null && row.reminded_stage <= target) return false

  const days = Math.max(1, Math.ceil(secsLeft / DAY))
  const message = buildMessage(row.name, days)
  const wrap = buildGiftWrap({
    serviceSk: key.sk,
    servicePk: key.pk,
    recipientHex: row.pubkey_hex,
    message,
  })

  // NIP-17: il destinatario indica i suoi DM relay con kind:10050; il gift wrap
  // va consegnato lì (è dove legge davvero i DM). Lo cerchiamo interrogando i
  // suoi relay noti + i default Flectos. Se non lo pubblica (o quei relay non
  // rispondono), degradiamo ai relay noti dell'entry — è un reminder, meglio
  // best-effort che silenzioso.
  const fallbackRelays = resolveRelays(row.relays_json)
  const queryRelays = [...new Set([...fallbackRelays, ...DEFAULT_FLECTOS_RELAYS])]
  const dmRelays = await fetchDmRelayList(queryRelays, row.pubkey_hex).catch(() => [])

  let pub = await publishToRelays(dmRelays.length ? dmRelays : fallbackRelays, wrap)
  if (pub.ok === 0 && dmRelays.length) {
    pub = await publishToRelays(fallbackRelays, wrap)
  }
  if (pub.ok === 0) return false

  // Atomico: avanza la soglia di dedup E scrive la riga di audit. Il log è la
  // sola vista operatore di "cosa è partito" (l'account di servizio non riceve
  // self-copy dei propri reminder). Solo invii riusciti → il log = ciò che è
  // uscito davvero; un target fallito si ritenta al giro dopo senza sporcarlo.
  await db.batch([
    db.prepare('UPDATE names SET reminded_stage=?, updated_at=? WHERE name=?').bind(target, now, row.name),
    db
      .prepare(
        'INSERT INTO reminder_log (name, pubkey_hex, stage, days_left, expires_at, relays_ok, relays_tried, sent_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(row.name, row.pubkey_hex, target, days, row.expires_at as number, pub.ok, pub.tried, now),
  ])
  return true
}

function buildMessage(name: string, days: number): string {
  const quando = days === 1 ? 'domani' : `tra ${days} giorni`
  return (
    `Ciao 👋 Il tuo identificativo NIP-05 ${name}@flectos.com scade ${quando}.\n\n` +
    `Per non perderlo, rinnovalo qui: ${SITE}/#/nip05\n\n` +
    `Messaggio automatico del servizio NIP-05 di Flectos.`
  )
}
