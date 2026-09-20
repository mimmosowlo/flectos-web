// GET /api/nip05/reminders-log, audit degli avvisi di scadenza inviati.
// Vista OPERATORE: elenca cosa è partito (a quale nome/pubkey, quando, a quale
// soglia, con che esito), cosa è FALLITO e cosa è IN RITARDO/non ancora
// consegnato. Necessario perché i reminder li manda il cron come DM NIP-17 senza
// self-copy: l'account di servizio, loggato sul sito, NON li vede nella propria
// mailbox cifrata. Qui invece è tutto tracciato in D1.
//
// AUTH: NIP-98 (kind 27235) method GET, body vuoto (payload = sha256("")), e la
// pubkey firmataria deve stare in ADMIN_PUBKEYS. Lettura idempotente → non si
// consuma l'evento di auth (come /api/nip05/names).
//
// Query opzionali: ?name=<local-part> filtra un nome; ?limit=N (default 100,
// max 500); ?before=<unix> paginazione "più vecchi di". `pending` e `stats`
// sono uno snapshot globale: calcolati solo sulla prima pagina (before assente).

import { nowSec, type Env, consumeAuthEvent } from '../../lib/db'
import { normalizeName } from '../../lib/names'
import { verifyNip98 } from '../../lib/nip98'
import { DAY, dueStage } from '../../lib/reminders'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

function isAdmin(env: Env, pubkey: string): boolean {
  return (env.ADMIN_PUBKEYS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(pubkey)
}

interface LogRow {
  id: number
  name: string
  pubkey_hex: string
  stage: number
  days_left: number
  expires_at: number
  relays_ok: number
  relays_tried: number
  sent_at: number
  outcome: string
  attempts: number
}

// Un nome in scadenza il cui reminder DOVUTO non risulta ancora consegnato.
interface PendingRow {
  name: string
  pubkey_hex: string
  expires_at: number
  days_left: number
  due_stage: number
  attempts: number // ritentativi falliti finora per questa soglia (0 = mai tentato/appena entrato)
  relays_tried: number
}

// Calcola i nomi "in ritardo": attivi, entro 30gg, la cui soglia dovuta non è
// ancora stata inviata (reminded_stage non l'ha raggiunta). Il cron è orario,
// quindi una voce che resta qui a lungo è genuinamente bloccata (non "appena
// entrata"). Arricchita coi tentativi falliti dalla tabella reminder_log.
async function computePending(db: D1Database, now: number, name: string | null): Promise<PendingRow[]> {
  const where = ["status='active'", 'expires_at IS NOT NULL', 'expires_at > ?', 'expires_at <= ?']
  const binds: (string | number)[] = [now, now + 30 * DAY]
  if (name) {
    where.push('name = ?')
    binds.push(name)
  }
  const res = await db
    .prepare(
      `SELECT name, pubkey_hex, expires_at, reminded_stage FROM names WHERE ${where.join(' AND ')} LIMIT 200`,
    )
    .bind(...binds)
    .all<{ name: string; pubkey_hex: string; expires_at: number; reminded_stage: number | null }>()

  const due = (res.results ?? []).flatMap((r) => {
    const secsLeft = r.expires_at - now
    const stage = dueStage(secsLeft)
    if (stage === undefined) return []
    // Già avvisato a questa soglia (o a una più urgente)? Allora non è in ritardo.
    if (r.reminded_stage !== null && r.reminded_stage <= stage) return []
    const days = Math.max(1, Math.ceil(secsLeft / DAY))
    return [{ name: r.name, pubkey_hex: r.pubkey_hex, expires_at: r.expires_at, days_left: days, due_stage: stage }]
  })
  if (due.length === 0) return []

  // Arricchisci con i tentativi falliti registrati (map per name+stage).
  const fails = await db
    .prepare("SELECT name, stage, attempts, relays_tried FROM reminder_log WHERE outcome='failed'")
    .all<{ name: string; stage: number; attempts: number; relays_tried: number }>()
  const failMap = new Map<string, { attempts: number; relays_tried: number }>()
  for (const f of fails.results ?? []) failMap.set(`${f.name}:${f.stage}`, f)

  return due
    .map((d) => {
      const f = failMap.get(`${d.name}:${d.due_stage}`)
      return { ...d, attempts: f?.attempts ?? 0, relays_tried: f?.relays_tried ?? 0 }
    })
    .sort((a, b) => a.expires_at - b.expires_at) // più urgenti (scadenza prima) in cima
}

async function computeStats(db: D1Database, now: number) {
  const q = (sql: string, ...b: (string | number)[]) => db.prepare(sql).bind(...b).first<{ c: number }>()
  const [sentTotal, sent30d, failing] = await Promise.all([
    q("SELECT COUNT(*) AS c FROM reminder_log WHERE outcome='sent'"),
    q("SELECT COUNT(*) AS c FROM reminder_log WHERE outcome='sent' AND sent_at >= ?", now - 30 * DAY),
    q("SELECT COUNT(*) AS c FROM reminder_log WHERE outcome='failed'"),
  ])
  return {
    sent_total: sentTotal?.c ?? 0,
    sent_30d: sent30d?.c ?? 0,
    failing: failing?.c ?? 0,
  }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const now = nowSec()
  // GET senza body: payload firmato = sha256(""). Vedi api/nip05/names.ts.
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'GET', '', now)
  if (!auth.ok) {
    return err(auth.code, 401, auth.dettaglio)
  }
  if (!isAdmin(env, auth.pubkey)) {
    return err(CODICI.NIP05_ADMIN_ONLY, 403)
  }

  // Monouso, come gli altri endpoint firmati. Qui mancava: un header catturato
  // restava spendibile per tutta la finestra di freschezza, e questo e' l'unico
  // endpoint firmato che espone i dati di NOMI ALTRUI. Il client costruisce un
  // evento nuovo a ogni richiesta, quindi non cambia nulla per l'uso legittimo.
  if (!(await consumeAuthEvent(env.DB, auth.event.id, now))) {
    return err(CODICI.AUTH_REPLAY, 401)
  }

  const url = new URL(request.url)
  const nameParam = url.searchParams.get('name')
  const name = nameParam ? normalizeName(nameParam) : null

  const limitRaw = parseInt(url.searchParams.get('limit') ?? '', 10)
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 500) : 100

  const beforeRaw = parseInt(url.searchParams.get('before') ?? '', 10)
  const before = Number.isFinite(beforeRaw) ? beforeRaw : null

  // Filtri componibili sul log: WHERE dinamico con bind posizionali.
  const where: string[] = []
  const binds: (string | number)[] = []
  if (name) {
    where.push('name = ?')
    binds.push(name)
  }
  if (before !== null) {
    where.push('sent_at < ?')
    binds.push(before)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  binds.push(limit)

  const res = await env.DB.prepare(
    `SELECT id, name, pubkey_hex, stage, days_left, expires_at, relays_ok, relays_tried, sent_at, outcome, attempts
     FROM reminder_log ${whereSql} ORDER BY sent_at DESC, id DESC LIMIT ?`,
  )
    .bind(...binds)
    .all<LogRow>()

  const rows = res.results ?? []
  const next_before = rows.length === limit ? rows[rows.length - 1].sent_at : null

  // pending + stats solo alla prima pagina (snapshot globale, non paginato).
  // `now` e' quello preso in cima all'handler: la freschezza dell'auth e le
  // statistiche devono guardare lo stesso istante.
  const extra =
    before === null
      ? { pending: await computePending(env.DB, now, name), stats: await computeStats(env.DB, now) }
      : {}

  return json({ count: rows.length, next_before, reminders: rows, ...extra })
}
