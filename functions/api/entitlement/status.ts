// POST /api/entitlement/status, stato dell'entitlement della pubkey firmante.
// Body { service }, firmato NIP-98. Solo il titolare vede il proprio stato
// (pubkey dalla firma). Spec: design interno Fase 0 (payment rail generico) §7.
//
// Monouso (FL-24). Qui la scusa era più concreta che altrove, ed è FALSA: «il
// client fa polling (pending -> active) riusando la firma entro i ~60s di
// freschezza». Nessun client riusa la firma. I due che esistono rifirmano a ogni
// giro con un evento nuovo — `setInterval(poll, 3000)` nel web
// (InboxUpgradeModal/BlossomUpgradeModal/CallsUpgradeModal) e `delay(3000)` in
// Android (InboxPlanViewModel/BlossomPlanViewModel) — quindi l'evento era nuovo
// comunque e il non-consumarlo non serviva a nessuno: lasciava solo, per 60s, un
// header catturato capace di leggere il tier acquistato (cioè se quella pubkey
// paga).
//
// Il polling resta possibile per la stessa ragione di prima: ogni giro firma un
// evento nuovo, e da FL-24 il nuovo evento porta anche un tag `nonce` casuale
// (vedi src/lib/nostr/nip96.ts e Nip17.createNip98AuthEventAny), così due giri
// nello stesso secondo non collidono sull'id.
//
// Nota: è POST (non GET come nel primo schema) perché verifyNip98 lega la firma
// all'hash del body, un body { service } è il match naturale.

import { consumeAuthEvent, nowSec, type Env } from '../../lib/db'
import { verifyNip98 } from '../../lib/nip98'
import { isService } from '../../lib/pay/services'
import { getEntitlement, evaluateEntitlement } from '../../lib/pay/entitlement'
import { CODICI, type CodiceApi } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}
function err(code: CodiceApi, status: number, dettaglio?: string): Response {
  return json(corpoErrore(code, dettaglio), status)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rawBody = await request.text()

  let parsed: { service?: unknown }
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return err(CODICI.REQUEST_BODY_INVALID, 400)
  }
  if (typeof parsed.service !== 'string' || !isService(parsed.service)) {
    return err(CODICI.ENTITLEMENT_SERVICE_INVALID, 422)
  }
  const service = parsed.service

  const now = nowSec()
  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', rawBody, now)
  if (!auth.ok) {
    return err(auth.code, 401, auth.dettaglio)
  }
  // Monouso: vedi la testa del file (FL-24).
  if (!(await consumeAuthEvent(env.DB, auth.event.id, now))) {
    return err(CODICI.AUTH_REPLAY, 401)
  }

  const row = await getEntitlement(env.DB, auth.pubkey, service)
  const check = evaluateEntitlement(row, service, now)

  return json({
    service,
    active: check.active,
    row_status: row?.status ?? 'none', // pending | active | grace | expired | none
    tier: check.tier ?? row?.tier ?? null,
    paid_until: check.paid_until ?? row?.paid_until ?? null,
    in_grace: check.inGrace ?? false,
    reserved_until: row?.reserved_until ?? null,
  }, 200)
}
