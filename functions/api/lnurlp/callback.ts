// GET /api/lnurlp/callback?amount=<msat>[&nostr=<zap request>][&comment=…]
// Secondo step LNURL-pay: crea l'invoice via phoenixd e la restituisce.
//
// Due modalità sullo stesso indirizzo:
//  - pagamento nudo: descriptionHash = sha256(metadata) (LUD-06);
//  - zap NIP-57: c'è `nostr`, allora descriptionHash = sha256(zap request) e il
//    request viene persistito per emettere la receipt al settle.
//
// Convenzione LNURL sugli errori: HTTP 200 con { status: "ERROR", reason }.

import { nowSec, type Env } from '../../lib/db'
import { checkAndRecordRate, clientIp, posInt } from '../../lib/ratelimit'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { parseServiceKey } from '../../lib/serviceKey'
import {
  donationName,
  buildMetadata,
  sha256Hex,
  parseZapRequest,
  DONATION_MIN_MSAT,
  DONATION_MAX_MSAT,
} from '../../lib/donations'

const INVOICE_EXPIRY_SEC = 3600

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: CORS })
}
function lnurlError(reason: string): Response {
  return json({ status: 'ERROR', reason }, 200)
}

export const onRequestOptions: PagesFunction<Env> = async () =>
  new Response(null, { status: 204, headers: CORS })

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const cfg = phoenixdConfigured(env)
  if (!cfg) return lnurlError('Pagamenti Lightning momentaneamente non disponibili.')

  const url = new URL(request.url)

  // amount è in MILLISAT (spec LNURL). Deve essere multiplo di 1000 (phoenixd
  // fattura in sat) e dentro i limiti dichiarati nella prima risposta.
  const amountMsat = Number(url.searchParams.get('amount'))
  if (
    !Number.isFinite(amountMsat) ||
    amountMsat < DONATION_MIN_MSAT ||
    amountMsat > DONATION_MAX_MSAT ||
    amountMsat % 1000 !== 0
  ) {
    return lnurlError('Importo non valido.')
  }

  const name = donationName(env)
  const lnAddress = `${name}@${url.host}`

  // --- descriptionHash: zap request oppure metadata LUD-06 --------------------
  const nostrParam = url.searchParams.get('nostr')
  let descriptionHash: string
  let zapRaw: string | null = null
  if (nostrParam) {
    // Senza service key non possiamo firmare la receipt: rifiuta lo zap invece
    // di emettere un'invoice che resterebbe orfana (il client non vedrebbe mai
    // arrivare la receipt). Coerente con allowsNostr annunciato solo se c'è.
    const svc = parseServiceKey(env.FLECTOS_SERVICE_NSEC)
    if (!svc) return lnurlError('Zap non supportati al momento.')
    const parsed = parseZapRequest(nostrParam, amountMsat, svc.pk)
    if (!parsed.ok) return lnurlError(`Zap request non valida: ${parsed.error}.`)
    zapRaw = parsed.zap.raw
    // Hash del testo GREZZO del zap request: è ciò su cui il wallet verifica.
    descriptionHash = sha256Hex(nostrParam)
  } else {
    descriptionHash = sha256Hex(buildMetadata(lnAddress))
  }

  // --- crea l'invoice ---------------------------------------------------------
  const now = nowSec()

  // Endpoint non autenticato — e non può esserlo: LNURL è un protocollo aperto,
  // chi paga non ha un'identità da presentare. Ogni hit però crea una invoice
  // VERA su phoenixd, quindi senza freno un ciclo di richieste riempie il nodo
  // di invoice non pagate. Il soggetto è l'IP: è tutto ciò che si ha.
  //
  // Il tetto è largo di proposito: un donatore reale fa una, forse due
  // richieste, e le invoice scadono in un'ora comunque.
  const consentito = await checkAndRecordRate(
    env.DB,
    {
      bucket: 'lnurl_callback',
      subject: clientIp(request),
      max: posInt(env.LNURL_CALLBACK_MAX, 20),
      windowSec: posInt(env.LNURL_CALLBACK_WINDOW_SEC, 3600),
    },
    now,
  )
  if (!consentito) return lnurlError('Troppe richieste, riprova fra poco.')

  let inv
  try {
    inv = await phoenixd(cfg).createInvoice({
      amountSat: amountMsat / 1000,
      descriptionHash,
      externalId: 'flectos:donation',
      webhookUrl: `${url.origin}/api/lnurlp/settled`,
      expirySeconds: INVOICE_EXPIRY_SEC,
    })
  } catch {
    return lnurlError('Impossibile creare la richiesta di pagamento, riprova.')
  }

  // --- persisti il zap request per la receipt ---------------------------------
  // Se lo store fallisce il pagamento funziona lo stesso: si perde solo la
  // receipt pubblica, non i sats. Perciò non facciamo fallire il callback.
  if (zapRaw) {
    try {
      // La potatura delle righe zap stantie NON sta più qui: girava dentro
      // l'endpoint più esposto del servizio, cioè aggiungeva lavoro proprio
      // quando il carico è massimo. Ora la fa il cron orario (lib/cron.ts).
      await env.DB.prepare(
        `INSERT OR REPLACE INTO zap_pending
           (payment_hash, zap_request, amount_msat, bolt11, created_at, receipt_sent)
         VALUES (?, ?, ?, ?, ?, 0)`,
      )
        .bind(inv.paymentHash, zapRaw, amountMsat, inv.bolt11, now)
        .run()
    } catch {
      /* best-effort */
    }
  }

  return json({ pr: inv.bolt11, routes: [] })
}
