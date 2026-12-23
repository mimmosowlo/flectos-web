// Helper "crea invoice per (service, pubkey, tier)": incapsula il calcolo di
// importo + externalId per gli entitlement pubkey-scoped, così reserve/renew non
// duplicano la logica. Il provider Lightning (phoenixd) resta iniettato.
// Spec: design interno Fase 0 (payment rail generico) §5 (pay/invoice.ts).

import type { CreatedInvoice, LightningProvider } from '../lightning'
import { buildExternalId } from './externalId'
import { priceForTier, type Service } from './services'

export interface EntitlementInvoiceArgs {
  provider: LightningProvider
  service: Service
  pubkey: string      // hex64, dalla firma verificata
  tier: string        // id tier del registry
  webhookUrl: string  // dove phoenixd notifica il pagamento
  expirySeconds: number
  terms?: { amountSat: number; durationSec: number | null; tier: string }
}

/**
 * Crea un'invoice phoenixd per un tier a pagamento. Ritorna null se il tier è
 * sconosciuto o gratuito (priceSat <= 0): i tier free non si acquistano, li
 * concede direttamente l'endpoint senza passare da Lightning.
 */
export async function createEntitlementInvoice(args: EntitlementInvoiceArgs): Promise<CreatedInvoice | null> {
  const amountSat = args.terms?.amountSat ?? priceForTier(args.service, args.tier)
  if (amountSat == null || amountSat <= 0) return null

  const externalId = buildExternalId({ service: args.service, pubkey: args.pubkey, tier: args.tier })
  return args.provider.createInvoice({
    amountSat,
    description: `Flectos ${args.service} (${args.tier})`,
    externalId,
    webhookUrl: args.webhookUrl,
    expirySeconds: args.expirySeconds,
  })
}
