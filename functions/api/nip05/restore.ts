// POST /api/nip05/restore — ripristino di un nome REVOCATO (firmato NIP-98).
// Spec: "PROGETTO-NIP05-FLECTOS.md" §5, §7.5.
//
// Solo il TITOLARE originale, e solo DENTRO la finestra di reclaim (grace_until
// dopo la revoca), può annullare la revoca. È gratuito: la revoca non consuma il
// tempo residuo (expires_at è preservato), quindi il nome torna allo stato che
// aveva. Scaduta la finestra, il nome è libero per tutti e si riprende solo
// ri-registrandolo (reserve, con pagamento).

import { getName, consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { normalizeName } from '../../lib/names'
import { verifyNip98 } from '../../lib/nip98'
import { GRACE_PERIOD_SEC } from '../../lib/lifecycle'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: string, message: string, status: number): Response {
  return json({ error: code, message }, status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()

  let parsed: { name?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err('bad_body', 'Body JSON non valido.', 400)
  }
  if (typeof parsed.name !== 'string') {
    return err('bad_body', 'Campo "name" obbligatorio.', 400)
  }
  const name = normalizeName(parsed.name)

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) {
    return err(`auth_${auth.code}`, auth.message, 401)
  }

  const row = await getName(env.DB, name)
  if (!row) {
    return err('not_found', 'Nome non trovato.', 404)
  }
  if (row.status !== 'revoked') {
    return err('not_revoked', 'Il nome non è revocato: niente da ripristinare.', 409)
  }
  // Solo il titolare originale ripristina (mai un altro, mai un admin: il
  // ripristino riassegna il nome alla pubkey, è una decisione del titolare).
  if (auth.pubkey !== row.pubkey_hex) {
    return err('forbidden', 'Solo il titolare può ripristinare questo nome.', 403)
  }
  // Finestra di reclaim: i revoked legacy (grace_until NULL) o con finestra
  // scaduta non sono ripristinabili (vanno ri-registrati da zero con reserve).
  if (row.grace_until === null || row.grace_until <= now) {
    return err('reclaim_window_expired', 'Finestra di ripristino scaduta: ri-registra il nome.', 409)
  }

  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) {
    return err('auth_replay', 'Evento di auth già utilizzato.', 401)
  }

  // Stato di destinazione, in base alla scadenza PRESERVATA dalla revoca:
  //  - lifetime / non scaduto -> active (grace_until azzerato)
  //  - già scaduto (scaduto durante la revoca) -> grace, così il titolare può
  //    rinnovarlo (grace_until = expires_at + 30gg, come una scadenza normale).
  const expired = row.expires_at !== null && row.expires_at <= now
  const newStatus = expired ? 'grace' : 'active'
  const newGraceUntil = expired ? (row.expires_at as number) + GRACE_PERIOD_SEC : null

  await env.DB.prepare(
    "UPDATE names SET status=?, grace_until=?, revoked_reason=NULL, updated_at=? WHERE name=? AND status='revoked'",
  )
    .bind(newStatus, newGraceUntil, now, name)
    .run()

  return json({ name, status: newStatus, expires_at: row.expires_at }, 200)
}
