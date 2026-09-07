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

  // Il commento in testa dice "non espone nulla di più del lookup pubblico", ma
  // non era vero: `.well-known/nostr.json` serve deliberatamente SOLO i nomi
  // `active`, mentre qui uscivano anche `pending`, `grace` e `revoked` con i
  // timestamp esatti di scadenza — per qualsiasi nome, senza autenticazione.
  // Basta a cronometrare uno snipe nell'istante in cui una finestra di grazia
  // si chiude, cioè a soffiare il nome a un cliente che ha tardato il rinnovo.
  //
  // Cosa serve DAVVERO a questo endpoint: il polling dopo aver mostrato
  // l'invoice, cioè "il nome che ho appena prenotato è diventato attivo?".
  // Per quello bastano tre stati e nessuna data. La distinzione fine resta
  // disponibile a chi prova il possesso della chiave, via /api/entitlement/status.
  if (row.status === 'active') {
    return json({ name, status: 'active', expires_at: row.expires_at })
  }
  // pending / grace / revoked collassano in "occupato": chi sta facendo polling
  // sulla PROPRIA prenotazione sa già di averla fatta, e non gli serve altro.
  return json({ name, status: 'taken' })
}
