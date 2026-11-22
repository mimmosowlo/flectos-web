// GET /api/nip05/names, elenco dei nomi posseduti dal CHIAMANTE.
// Spec: "PROGETTO-NIP05-FLECTOS.md" §9 (privacy). Usato dalla UI "gestisci i
// miei nomi" per mostrare stato/scadenza e abilitare rinnovo/revoca.
//
// PRIVACY: NON è un endpoint pubblico `?pubkey=`. Esporre pubkey -> [nomi] in
// chiaro permetterebbe la reverse-enumeration di tutti i nomi (anche pending/
// revoked) di un'identità. Qui la pubkey si ricava dalla FIRMA NIP-98 del
// chiamante: ognuno vede solo i propri nomi.
//
// AUTH: NIP-98 (kind 27235) con method GET e body vuoto (payload = sha256("")).
//
// Monouso come tutti gli altri endpoint firmati: l'evento di auth viene bruciato
// in used_auth_events (FL-24). Prima non lo era, con questa motivazione: «è una
// lettura idempotente, e così un refresh non gonfia la tabella». Reggeva solo
// finché il rischio sembrava nullo: un header Authorization catturato (proxy che
// termina TLS, log di un intermediario, estensione) restava spendibile per tutta
// la finestra di freschezza di 60s, e QUESTA lettura rivela il collegamento
// nome <-> pubkey, cioè proprio ciò che la firma serve a non mostrare a chi non
// ha la chiave. La tabella non cresce senza limite: la manutenzione oraria
// (`runMaintenance` in lib/lifecycle.ts) pota gli eventi più vecchi di un'ora.
//
// Per l'uso legittimo non cambia nulla: il client firma un evento NUOVO a ogni
// richiesta, con un tag `nonce` casuale (src/lib/nostr/nip96.ts), quindi due
// letture partite nello stesso secondo non hanno più lo stesso id.

import { consumeAuthEvent, getNamesByPubkey, nowSec, type Env, type NameRow } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { corpoErrore } from '../../lib/errore'
import { CODICI, type CodiceApi } from '../../lib/codici'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

// Vista pubblica-al-titolare di una entry: niente invoice_id / revoked_reason.
function toEntry(row: NameRow) {
  return {
    name: row.name,
    status: row.status,
    tier: row.tier,
    created_at: row.created_at,
    expires_at: row.expires_at,
    grace_until: row.grace_until,
    reserved_until: row.reserved_until,
  }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  // GET senza body: payload firmato = sha256(""). verifyNip98 lo ricalcola dal
  // rawBody (qui stringa vuota) → combacia col tag payload del client.
  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'GET', '', now)
  if (!auth.ok) {
    return err(auth.code, 401, auth.dettaglio)
  }
  // Monouso: vedi la testa del file (FL-24).
  if (!(await consumeAuthEvent(env.DB, auth.event.id, now))) {
    return err(CODICI.AUTH_REPLAY, 401)
  }

  const rows = await getNamesByPubkey(env.DB, auth.pubkey)
  return json({ pubkey: auth.pubkey, names: rows.map(toEntry) })
}
