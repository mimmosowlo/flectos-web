import { isService, getTierDef, type Service } from './services'
import { CODICI } from '../codici'
import { corpoErrore } from '../errore'

type PurchaseRequest = { ok: true; service: Service; tier: string } | { ok: false; response: Response }

/** Identical request syntax, before auth/replay; lifecycle policy stays in endpoints. */
export function parseServicePurchase(rawBody: string): PurchaseRequest {
  const error = (code: Parameters<typeof corpoErrore>[0], status: number): PurchaseRequest => ({
    ok: false,
    response: new Response(JSON.stringify(corpoErrore(code)), { status, headers: { 'Content-Type': 'application/json' } }),
  })
  let parsed: { service?: unknown; tier?: unknown } | null
  try { parsed = JSON.parse(rawBody) }
  catch { return error(CODICI.REQUEST_BODY_INVALID, 400) }
  if (typeof parsed?.service !== 'string' || !isService(parsed.service)) return error(CODICI.ENTITLEMENT_SERVICE_INVALID, 422)
  if (typeof parsed.tier !== 'string' || !getTierDef(parsed.service, parsed.tier)) return error(CODICI.ENTITLEMENT_TIER_INVALID, 422)
  return { ok: true, service: parsed.service, tier: parsed.tier }
}
