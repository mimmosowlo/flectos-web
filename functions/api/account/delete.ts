// POST /api/account/delete — rimuove tutto ciò che l'operatore conserva sulla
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
// all'hash del body, la conferma è dentro ciò che è stato firmato — non si può
// aggiungere dopo.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { cancellaAccount, esportaAccount } from '../../lib/account'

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
  if (!auth.ok) return json({ error: `auth_${auth.code}`, message: auth.message }, 401)

  let parsed: { conferma?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return json({ error: 'bad_body', message: 'Body JSON non valido.' }, 400)
  }
  if (parsed.conferma !== CONFERMA) {
    return json(
      {
        error: 'conferma_mancante',
        message: `Per procedere il body deve contenere {"conferma":"${CONFERMA}"}.`,
        avvertenza:
          'L\'operazione è irreversibile: i nomi NIP-05 vengono revocati e gli abbonamenti attivi ' +
          'rimossi senza rimborso. I messaggi non sono coinvolti — non sono mai stati sui nostri server.',
      },
      400,
    )
  }

  // Il dedup dell'event.id sta DOPO il controllo della conferma: altrimenti una
  // richiesta rifiutata per conferma mancante brucerebbe l'evento di auth, e il
  // secondo tentativo — quello giusto — fallirebbe con "già utilizzato".
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) return json({ error: 'auth_replay', message: 'Evento di auth già utilizzato.' }, 401)

  // Copia di cortesia PRIMA di cancellare: dopo non c'è più modo di sapere cosa
  // c'era, e "ho cancellato tutto" senza dire cosa non è una risposta utile.
  const copia = await esportaAccount(env.DB, auth.pubkey, now)
  const esito = await cancellaAccount(env.DB, env.BLOSSOM_BUCKET, auth.pubkey, now)

  return json(
    {
      ok: true,
      cancellato: esito,
      copia_finale: copia,
      note: [
        'I nomi NIP-05 sono stati REVOCATI, non cancellati: un nome è un identificatore pubblico e ' +
          'renderlo subito ri-registrabile farebbe finire a un estraneo chi ti scriveva a quell\'indirizzo.',
        'I blob condivisi con altri proprietari restano su disco per loro: è sparita la tua proprietà.',
        'Se usavi l\'inbox relay, i gift wrap ancora in attesa lì scadono da soli entro 90 giorni.',
      ],
    },
    200,
  )
}
