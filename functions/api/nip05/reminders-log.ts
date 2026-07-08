// GET /api/nip05/reminders-log — audit degli avvisi di scadenza inviati.
// Vista OPERATORE: elenca cosa è partito (a quale nome/pubkey, quando, a quale
// soglia, con che esito di consegna). Necessario perché i reminder li manda il
// cron come DM NIP-17 senza self-copy: l'account di servizio, loggato sul sito,
// NON li vede nella propria mailbox cifrata. Qui invece è tutto tracciato in D1.
//
// AUTH: NIP-98 (kind 27235) method GET, body vuoto (payload = sha256("")), e la
// pubkey firmataria deve stare in ADMIN_PUBKEYS. Lettura idempotente → non si
// consuma l'evento di auth (come /api/nip05/names).
//
// Query opzionali: ?name=<local-part> filtra un nome; ?limit=N (default 100,
// max 500); ?before=<unix> paginazione "più vecchi di" (usa sent_at dell'ultima
// riga della pagina precedente).

import { type Env } from '../../lib/db'
import { normalizeName } from '../../lib/names'
import { verifyNip98 } from '../../lib/nip98'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}
function err(code: string, message: string, status: number): Response {
  return json({ error: code, message }, status)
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
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  // GET senza body: payload firmato = sha256(""). Vedi api/nip05/names.ts.
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'GET', '', Math.floor(Date.now() / 1000))
  if (!auth.ok) {
    return err(`auth_${auth.code}`, auth.message, 401)
  }
  if (!isAdmin(env, auth.pubkey)) {
    return err('forbidden', 'Solo un admin può leggere il log dei reminder.', 403)
  }

  const url = new URL(request.url)
  const nameParam = url.searchParams.get('name')
  const name = nameParam ? normalizeName(nameParam) : null

  const limitRaw = parseInt(url.searchParams.get('limit') ?? '', 10)
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 500) : 100

  const beforeRaw = parseInt(url.searchParams.get('before') ?? '', 10)
  const before = Number.isFinite(beforeRaw) ? beforeRaw : null

  // Filtri componibili: costruiamo WHERE dinamico con bind posizionali.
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
    `SELECT id, name, pubkey_hex, stage, days_left, expires_at, relays_ok, relays_tried, sent_at
     FROM reminder_log ${whereSql} ORDER BY sent_at DESC, id DESC LIMIT ?`,
  )
    .bind(...binds)
    .all<LogRow>()

  const rows = res.results ?? []
  // next_before per la pagina successiva (sent_at dell'ultima riga), o null.
  const next_before = rows.length === limit ? rows[rows.length - 1].sent_at : null

  return json({ count: rows.length, next_before, reminders: rows })
}
