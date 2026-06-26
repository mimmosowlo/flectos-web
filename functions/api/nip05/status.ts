// GET /api/nip05/status?name=<local-part> — stato di una prenotazione.
// Usato dalla pagina web per fare polling dopo aver mostrato l'invoice:
// pending -> (pagamento) -> active. Non espone nulla di più del lookup pubblico.

import { getName, type Env } from '../../lib/db'
import { normalizeName } from '../../lib/names'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const raw = new URL(request.url).searchParams.get('name')
  if (!raw) return json({ error: 'missing_name' }, 400)

  const name = normalizeName(raw)
  const row = await getName(env.DB, name)
  if (!row) return json({ name, status: 'free' })

  return json({
    name,
    status: row.status, // pending | active | grace | revoked
    expires_at: row.expires_at,
    reserved_until: row.reserved_until,
  })
}
