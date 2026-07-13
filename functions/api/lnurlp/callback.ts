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
// Righe zap non pagate più vecchie di un giorno: spazzatura da ripulire.
const ZAP_STALE_SEC = 24 * 3600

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
      await env.DB.prepare('DELETE FROM zap_pending WHERE receipt_sent = 0 AND created_at < ?')
        .bind(now - ZAP_STALE_SEC)
        .run()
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
