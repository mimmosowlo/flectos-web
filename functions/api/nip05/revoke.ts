// POST /api/nip05/revoke, revoca di un nome (firmata NIP-98).
// Spec: "PROGETTO-NIP05-FLECTOS.md" §5, §7.5.
//
// Autorizzazione: il TITOLARE (pubkey che possiede il nome) o un admin
// (ADMIN_PUBKEYS) firma un challenge NIP-98. Lo stato passa a 'revoked' (mai
// DELETE secco: revoca tracciabile/reversibile).

import { getName, consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { normalizeName } from '../../lib/names'
import { verifyNip98 } from '../../lib/nip98'
import { REVOKE_GRACE_SEC } from '../../lib/lifecycle'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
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

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()

  let parsed: { name?: unknown; reason?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err(CODICI.REQUEST_BODY_INVALID, 400)
  }
  if (typeof parsed.name !== 'string') {
    return err(CODICI.REQUEST_NAME_REQUIRED, 400)
  }
  const name = normalizeName(parsed.name)
  const reason = typeof parsed.reason === 'string' ? parsed.reason.slice(0, 200) : null

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) {
    return err(auth.code, 401, auth.dettaglio)
  }

  const row = await getName(env.DB, name)
  if (!row) {
    return err(CODICI.NIP05_NAME_NOT_FOUND, 404)
  }

  // Solo il titolare della pubkey o un admin possono revocare.
  if (auth.pubkey !== row.pubkey_hex && !isAdmin(env, auth.pubkey)) {
    return err(CODICI.NIP05_REVOKE_NOT_OWNER, 403)
  }

  // Già revocato: idempotente, non bruciamo un nuovo evento di auth.
  if (row.status === 'revoked') {
    return json({ name, status: 'revoked', already: true }, 200)
  }

  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) {
    return err(CODICI.AUTH_REPLAY, 401)
  }

  // Finestra di reclaim: per REVOKE_GRACE_SEC solo il titolare può ri-registrare
  // il nome (lo gestisce reserve.ts); scaduta, il cron lo libera (lifecycle.ts).
  const reclaimUntil = now + REVOKE_GRACE_SEC
  await env.DB.prepare(
    "UPDATE names SET status='revoked', revoked_reason=?, reserved_until=NULL, grace_until=?, updated_at=? WHERE name=?",
  )
    .bind(reason, reclaimUntil, now, name)
    .run()

  return json({ name, status: 'revoked', reclaim_until: reclaimUntil }, 200)
}
