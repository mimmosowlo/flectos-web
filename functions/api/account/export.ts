// POST /api/account/export — tutto ciò che l'operatore conserva sulla pubkey
// firmante, in JSON.
//
// GDPR Art. 20 (portabilità). Il backup che l'app già offre esporta i dati
// LOCALI dell'utente, che sono un'altra cosa: qui ci sono i dati che stanno sui
// nostri server e che l'utente non può vedere da nessun'altra parte — registro
// dei nomi, abbonamenti con i riferimenti di pagamento, dispositivi push.
//
// È POST e non GET per la stessa ragione di /api/entitlement/status: verifyNip98
// lega la firma all'hash del body, quindi un body serve comunque. E il body qui
// non contiene nulla: è la FIRMA a dire di chi sono i dati. Nessun parametro
// `pubkey`, così non esiste il caso "ho chiesto i dati di un altro".

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { esportaAccount } from '../../lib/account'
import { checkAndRecordRate, posInt } from '../../lib/ratelimit'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      // Il browser lo salva invece di mostrarlo: è un documento da conservare,
      // e contiene riferimenti di pagamento.
      'Content-Disposition': 'attachment; filename="flectos-export.json"',
    },
  })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  const now = nowSec()

  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) return json({ error: `auth_${auth.code}`, message: auth.message }, 401)
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) return json({ error: 'auth_replay', message: 'Evento di auth già utilizzato.' }, 401)

  // Un export legge sei tabelle: è l'endpoint autenticato più costoso che
  // abbiamo, e nessuno ha motivo di chiamarlo più di qualche volta al giorno.
  const consentito = await checkAndRecordRate(
    env.DB,
    {
      bucket: 'account_export',
      subject: auth.pubkey,
      max: posInt(env.ACCOUNT_EXPORT_MAX, 10),
      windowSec: posInt(env.ACCOUNT_EXPORT_WINDOW_SEC, 3600),
    },
    now,
  )
  if (!consentito) {
    return json({ error: 'rate_limited', message: 'Troppe richieste di export, riprova più tardi.' }, 429)
  }

  return json(await esportaAccount(env.DB, auth.pubkey, now), 200)
}
