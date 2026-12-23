import { purchaseTerms, getInvoiceTerms, knownTerms } from '../../lib/pay/terms'
// POST /api/entitlement/reserve, prenota un servizio a pagamento (generico).
// Body { service, tier }, firmato NIP-98 dalla pubkey. Rispecchia nip05/reserve
// ma senza layer nomi: la chiave è (pubkey, service).
// Spec: design interno Fase 0 (payment rail generico) §7.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { checkAndRecordRate, clientIp, type RateLimit } from '../../lib/ratelimit'
import { phoenixdConfigured, phoenixd } from '../../lib/lightning'
import { getTierDef, tierToPaidUntil } from '../../lib/pay/services'
import { parseServicePurchase } from '../../lib/pay/request'
import { createEntitlementInvoice } from '../../lib/pay/invoice'
import {
  getEntitlement,
  reservePaidEntitlement,
  grantFreeEntitlement,
  planEntitlementReserve,
  prenotazioneViva,
} from '../../lib/pay/entitlement'
import { settleGenericOutcome } from '../../lib/pay/settle'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'
import { logMetrica } from '../../lib/metriche'
import { invoiceCreationPaused, invoicePausedResponse } from '../../lib/pay/cutover'

// TTL prenotazione = scadenza invoice.
const RESERVE_TTL_SEC = 15 * 60

// Freni anti-abuso (FL-02). Stessi default e stessa meccanica del gemello
// NIP-05 (checkAndRecordRate), con bucket dedicati: un limite non consuma il
// budget dell'altro rail. Due soggetti perché uno solo si aggira: la pubkey si
// rigenera in un millisecondo, l'IP no (e viceversa dietro NAT).
//
// Quale freno si consuma dipende da cosa PUÒ fare la richiesta, e la differenza
// è tutta in `prenotazioneViva`:
//  - se c'è già una prenotazione viva, la richiesta non può coniare (l'esito è
//    riuso, già attivo o incasso orfano): si applica solo il tetto di ricarica
//    `RELOAD`, largo, il cui scopo è impedire che il RIPETERE diventi un modo per
//    far interrogare phoenixd all'infinito;
//  - altrimenti si applicano i due tetti stretti, che sono il freno al CONIO.
//
// Prima i due tetti stretti stavano prima di tutto e si consumavano anche su una
// pura ricarica della pagina: dieci ricariche in un'ora e l'utente legittimo non
// poteva più pagare (429 su una prenotazione valida) — cioè esattamente il
// contrario di ciò che questo commento prometteva. Il freno serve al conio, e
// ora morde il conio: un utente che prenota una volta sola, per quanto ricarichi,
// non lo incontra mai.
const RESERVE_MAX = 10
const RESERVE_IP_MAX = 30
const RESERVE_WINDOW_SEC = 3600
// Ricariche della pagina di pagamento, per IP. Volutamente irraggiungibile da
// una persona (cinque al minuto per un'ora) e sufficiente a fermare un ciclo.
const RESERVE_RELOAD_IP_MAX = 300

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (invoiceCreationPaused(env)) return invoicePausedResponse()
  const rawBody = await request.text()

  const parsed = parseServicePurchase(rawBody)
  if (!parsed.ok) return parsed.response
  const { service, tier } = parsed

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) {
    return err(auth.code, 401, auth.dettaglio)
  }
  const pubkey = auth.pubkey

  // Già attivo o in grace: si rinnova, non si ri-prenota (eviterebbe il declassamento).
  let row = await getEntitlement(env.DB, pubkey, service)
  if (row && (row.status === 'active' || row.status === 'grace')) {
    return err(CODICI.ENTITLEMENT_ALREADY_ACTIVE, 409)
  }

  // Anti-replay: la firma vale una volta sola.
  const fresh = await consumeAuthEvent(env.DB, auth.event.id, now)
  if (!fresh) {
    return err(CODICI.AUTH_REPLAY, 401)
  }

  // Freno al mint illimitato (FL-02). Ogni prenotazione crea una invoice vera su
  // phoenixd, e con chiavi usa-e-getta il conio era illimitato. Il limite sta
  // DOPO l'anti-replay e PRIMA di qualunque chiamata al provider: un 429 non
  // deve costare una invoice.
  //
  // Il tetto stretto si consuma SOLO se la richiesta può coniare. Con una
  // prenotazione viva la richiesta è un riuso (o un settle di un'eventuale
  // pagamento): non conia, quindi non tocca il tetto del conio. Vedi il commento
  // dei freni in testa al file per il perché di questa distinzione.
  const freni: RateLimit[] = prenotazioneViva(row, now)
    ? [
        {
          bucket: 'entitlement_reserve_reload_ip',
          subject: clientIp(request),
          max: RESERVE_RELOAD_IP_MAX,
          windowSec: RESERVE_WINDOW_SEC,
        },
      ]
    : [
        { bucket: 'entitlement_reserve_pk', subject: pubkey, max: RESERVE_MAX, windowSec: RESERVE_WINDOW_SEC },
        { bucket: 'entitlement_reserve_ip', subject: clientIp(request), max: RESERVE_IP_MAX, windowSec: RESERVE_WINDOW_SEC },
      ]
  for (const freno of freni) {
    if (!(await checkAndRecordRate(env.DB, freno, now))) {
      // §5, metrica 6: un 429 sulla reserve era invisibile — nessun log, e la
      // tabella del rate limit non distingue chi prenota una volta da chi abusa.
      // Si logga il BUCKET e la soglia, mai il soggetto: «quanti 429, su quale
      // freno» è la domanda della metrica; «chi» non è una domanda a cui questi
      // log devono poter rispondere.
      logMetrica('reserve_rate_limited', { bucket: freno.bucket, max: freno.max })
      return err(CODICI.ENTITLEMENT_RESERVE_RATE_LIMITED, 429)
    }
  }

  const def = getTierDef(service, tier)!
  const terms = purchaseTerms(service, tier)

  // Tier gratuito: concessione diretta, niente Lightning.
  if (def.priceSat <= 0) {
    if (row?.status === 'pending' && row.invoice_id && row.tier !== tier) {
      return json({ error: CODICI.ENTITLEMENT_PENDING_TIER_CONFLICT,
        pending_tier: row.tier, reserved_until: row.reserved_until }, 422)
    }
    const paidUntil = tierToPaidUntil(service, tier, now)!
    await grantFreeEntitlement(env.DB, { pubkey, service, tier, paidUntil, now })
    return json({ service, tier, status: 'active', paid_until: paidUntil }, 201)
  }

  const cfg = phoenixdConfigured(env)
  const provider = cfg ? phoenixd(cfg) : null

  // Prima di qualunque conio si guarda l'invoice pendente, se c'è. Si passa dal
  // percorso di settle ESISTENTE (settleGenericOutcome, lo stesso del webhook e
  // del cron) invece di interrogare phoenixd a mano: niente logica duplicata.
  let check = { settled: false, paid: false }
  if (provider && row?.status === 'pending' && row.invoice_id && !row.invoice_id.startsWith('stub_')) {
    try {
      const outcome = await settleGenericOutcome(env.DB, provider, row.invoice_id, now)
      check = { settled: outcome.result === 'activated' || outcome.result === 'renewed', paid: outcome.paid }
      if (!check.settled) {
        // Il settle può aver scoperto che la riga è già attiva (es. webhook
        // arrivato per primo) o averla appena attivata: rileggere evita di
        // rispondere `pending` a un servizio già attivo.
        const after = await getEntitlement(env.DB, pubkey, service)
        if (after) row = after
        if (row.status === 'active' || row.status === 'grace') check.settled = true
      }
    } catch {
      // phoenixd irraggiungibile: non si può dimostrare che l'invoice pendente
      // NON sia pagata, quindi non la si sovrascrive. Meglio un 503 che un
      // incasso perso.
      return err(CODICI.PAY_UNAVAILABLE, 503)
    }
  }

  // Un riuso è idempotente solo per lo stesso acquisto. Il QR e il prezzo
  // non possono descrivere tier diversi. Anche una fattura già pagata ma non
  // accreditata resta legata al suo tier originale.
  if (row?.status === 'pending' && row.tier !== tier &&
      (prenotazioneViva(row, now) || check.paid)) {
    return json({ error: CODICI.ENTITLEMENT_PENDING_TIER_CONFLICT,
      pending_tier: row.tier, reserved_until: row.reserved_until }, 422)
  }

  const originalTerms = row?.invoice_id ? await getInvoiceTerms(env.DB, row.invoice_id) : null
  const invoiceAmount = knownTerms(originalTerms) ? originalTerms.amount_sat : null
  const plan = planEntitlementReserve(row, now, check)
  // Do not invite a new payment while the original offer cannot be verified.
  // Operators can recover evidence-backed terms; a paid legacy invoice remains
  // recorded as an outstanding orphan instead of being replaced or repriced.
  if ((plan.kind === 'reuse' || plan.kind === 'paid_uncredited') && !knownTerms(originalTerms)) {
    return err(CODICI.PAY_UNAVAILABLE, 503)
  }

  if (plan.kind === 'already_active') {
    const after = await getEntitlement(env.DB, pubkey, service)
    return json({ service, tier: after?.tier ?? row?.tier ?? tier, status: 'active', paid_until: after?.paid_until ?? null }, 200)
  }

  if (plan.kind === 'paid_uncredited') {
    // L'invoice È pagata, ma il settle non ha potuto accreditarla (importo
    // insufficiente, externalId non combaciante): l'orfano è già stato
    // registrato da settleGenericOutcome. NON si conia e NON si sovrascrive: la
    // riga resta com'è e la chiusura è manuale (TODO in pay/orphans.ts).
    return json(
      {
        service,
        tier,
        status: 'pending',
        reserved_until: row?.reserved_until ?? null,
        payment: {
          provider: 'phoenixd',
          bolt11: row?.bolt11 ?? undefined,
          amount_sat: invoiceAmount,
          payment_hash: plan.invoiceId,
        },
      },
      200,
    )
  }

  if (plan.kind === 'reuse') {
    // Stessa invoice di prima, non una nuova: ricaricare la pagina non cambia
    // più l'invoice sotto i piedi, e non si conia nulla su phoenixd.
    return json(
      {
        service,
        tier,
        status: 'pending',
        reserved_until: plan.reservedUntil,
        payment: {
          provider: 'phoenixd',
          bolt11: plan.bolt11,
          amount_sat: invoiceAmount,
          payment_hash: plan.invoiceId,
        },
      },
      200,
    )
  }

  // plan.kind === 'mint': nessuna invoice pendente riusabile, e la vecchia (se
  // c'era) NON risulta pagata. Solo qui si conia.
  let invoiceId: string
  let bolt11: string | null
  let payment: Record<string, unknown>
  if (provider) {
    try {
      const origin = new URL(request.url).origin
      const inv = await createEntitlementInvoice({
        provider,
        service,
        pubkey,
        tier,
        webhookUrl: `${origin}/api/entitlement/ln-webhook`,
        expirySeconds: RESERVE_TTL_SEC,
        terms,
      })
      if (!inv) return err(CODICI.PAY_TIER_NOT_PURCHASABLE, 422)
      invoiceId = inv.paymentHash
      bolt11 = inv.bolt11
      payment = { provider: 'phoenixd', bolt11: inv.bolt11, amount_sat: inv.amountSat, payment_hash: inv.paymentHash }
    } catch {
      return err(CODICI.PAY_UNAVAILABLE, 503)
    }
  } else {
    invoiceId = `stub_${crypto.randomUUID()}`
    bolt11 = null
    payment = { provider: 'stub', invoice_id: invoiceId, note: 'stub' }
  }

  const reservedUntil = now + RESERVE_TTL_SEC
  const written = await reservePaidEntitlement(env.DB, {
    pubkey,
    service,
    tier,
    invoiceId,
    bolt11,
    reservedUntil,
    now,
    expectedInvoiceId: row?.invoice_id ?? null,
    terms,
  })
  if (written === 0) {
    // CAS fallita: tra la lettura e la scrittura la riga è cambiata, tipicamente
    // perché il settle ha attivato la vecchia invoice. Non si presenta come
    // successo un'invoice che il DB non ha accettato.
    const after = await getEntitlement(env.DB, pubkey, service)
    if (after && (after.status === 'active' || after.status === 'grace')) {
      return json({ service, tier, status: 'active', paid_until: after.paid_until ?? null }, 200)
    }
    return err(CODICI.ENTITLEMENT_ALREADY_ACTIVE, 409)
  }

  return json({ service, tier, status: 'pending', reserved_until: reservedUntil, payment }, 201)
}
