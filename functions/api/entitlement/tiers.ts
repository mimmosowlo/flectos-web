// GET /api/entitlement/tiers?service=blossom, catalogo pubblico dei tier
// (prezzi/durate/quota) per la UI di acquisto. Pubblico: i prezzi non sono
// segreti e il client li mostra prima di riservare. Fonte unica: il registry
// pay/services.ts (niente prezzi duplicati lato client).

import type { Env } from '../../lib/db'
import { isService, listTiers, getBlossomPricing } from '../../lib/pay/services'
import { CODICI } from '../../lib/codici'
import { corpoErrore } from '../../lib/errore'

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
  })
}

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  const service = new URL(request.url).searchParams.get('service')
  if (!isService(service)) {
    return json(corpoErrore(CODICI.ENTITLEMENT_SERVICE_INVALID), 422)
  }
  // Per blossom includiamo le tariffe per-GB: la UI calcola i tier personalizzati
  // (prezzo lineare) senza hardcodare nulla.
  return json({ service, tiers: listTiers(service), pricing: service === 'blossom' ? getBlossomPricing() : undefined }, 200)
}
