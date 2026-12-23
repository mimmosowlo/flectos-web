// POST /api/account/delete, rimuove tutto ciò che l'operatore conserva sulla
// pubkey firmante.
//
// GDPR Art. 17 (cancellazione). Finora l'unica strada era scrivere a una casella
// di posta, e le cancellazioni disponibili erano per-funzionalità: un nome, una
// subscription push, la proprietà di un blob. Nessun modo di dire "toglietemi
// tutto", mentre `entitlements` (con `payment_ref`), `push_subs` e le righe
// riuscite di `reminder_log` non venivano potati da nessun cron.
//
// L'operazione è IRREVERSIBILE e fa perdere servizi pagati. Per questo il body
// deve contenere una conferma esplicita: la firma NIP-98 prova CHI sta
// chiedendo, non che abbia capito cosa succede. E siccome la firma è legata
// all'hash del body, la conferma è dentro ciò che è stato firmato, non si può
// aggiungere dopo.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { cancellaAccount, esportaAccount } from '../../lib/account'
import { CODICI } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'
import { checkAndRecordRate } from '../../lib/ratelimit'

/** Il client deve mandare esattamente questo, e firmarlo. */
const CONFERMA = 'ELIMINA IL MIO ACCOUNT'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()
  const now = nowSec()

  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) return json(corpoErrore(auth.code, auth.dettaglio), 401)

  let parsed: { conferma?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return json(corpoErrore(CODICI.REQUEST_BODY_INVALID), 400)
  }
  if (parsed.conferma !== CONFERMA) {
    return json(
      {
        // Il codice dice COSA manca, `dettaglio` porta la stringa attesa, e
        // l'avviso è a sua volta un codice: la frase lunga vive nel dizionario
        // del client, che è l'unico posto in cui esiste una traduzione.
        ...corpoErrore(CODICI.ACCOUNT_CONFIRM_REQUIRED, CONFERMA),
        avvertenza: CODICI.ACCOUNT_CONFIRM_WARNING,
      },
      400,
    )
  }

  // Il dedup dell'event.id sta DOPO il controllo della conferma: altrimenti una
  // richiesta rifiutata per conferma mancante brucerebbe l'evento di auth, e il
  // secondo tentativo, quello giusto, fallirebbe con "già utilizzato".
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) return json(corpoErrore(CODICI.AUTH_REPLAY), 401)

  // Come l'export, che la cancellazione ripete per intero (copia di cortesia):
  // è il lavoro più pesante che un utente può chiedere, e chi ha già cancellato
  // non ha motivo di rifarlo a raffica (audit 2026-12-05, W-SEC-11).
  if (!await checkAndRecordRate(env.DB, { bucket: 'account_delete', subject: auth.pubkey, max: 5, windowSec: 3600 }, now)) {
    return json(corpoErrore(CODICI.ACCOUNT_DELETE_RATE_LIMITED), 429)
  }

  // Copia di cortesia PRIMA di cancellare: dopo non c'è più modo di sapere cosa
  // c'era, e "ho cancellato tutto" senza dire cosa non è una risposta utile.
  const copia = await esportaAccount(env.DB, auth.pubkey, now)
  const esito = await cancellaAccount(env.DB, env.BLOSSOM_BUCKET, auth.pubkey, now)

  return json(
    {
      ok: true,
      status: esito.pulizia_fisica === 'pending' ? 'pending_cleanup' : 'account_data_removed',
      cancellato: esito,
      copia_finale: copia,
      // Codici, non frasi: le rende il client nella lingua dell'utente.
      note: [
        CODICI.ACCOUNT_NOTE_NIP05_REVOKED,
        CODICI.ACCOUNT_NOTE_BLOBS_SHARED,
        CODICI.ACCOUNT_NOTE_INBOX_EXPIRY,
      ],
    },
    esito.pulizia_fisica === 'pending' ? 202 : 200,
  )
}
