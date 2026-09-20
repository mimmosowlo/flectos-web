// POST /api/entitlement/status, stato dell'entitlement della pubkey firmante.
// Body { service }, firmato NIP-98. Read-only: NON consuma l'auth event, così il
// client può fare polling (pending -> active) riusando la firma entro la finestra
// di freschezza (~60s). Solo il titolare vede il proprio stato (pubkey dalla firma).
// Spec: design interno Fase 0 (payment rail generico) §7.
//
// Nota: è POST (non GET come nel primo schema) perché verifyNip98 lega la firma
// all'hash del body, un body { service } è il match naturale.

import { nowSec, type Env } from '../../lib/db'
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
