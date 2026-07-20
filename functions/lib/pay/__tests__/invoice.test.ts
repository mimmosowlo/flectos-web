// createEntitlementInvoice lega importo ed externalId corretti all'invoice: se
// sbaglia l'externalId, settle non ritrova l'entitlement. Provider Lightning finto.
import { describe, it, expect } from 'vitest'
import { createEntitlementInvoice } from '../invoice'
import type { CreatedInvoice, LightningProvider } from '../../lightning'

const PK = 'a'.repeat(64)

function fakeProvider(): { provider: LightningProvider; lastArgs: () => Record<string, unknown> | null } {
  let captured: Record<string, unknown> | null = null
  const provider: LightningProvider = {
    async createInvoice(args): Promise<CreatedInvoice> {
      captured = args as unknown as Record<string, unknown>
      return { paymentHash: 'h'.repeat(64), bolt11: 'lnbc1...', amountSat: args.amountSat }
    },
    async getIncomingPayment() {
      return null
    },
  }
  return { provider, lastArgs: () => captured }
}

describe('createEntitlementInvoice', () => {
  it('tier a pagamento: importo dal registry + externalId corretto', async () => {
    const { provider, lastArgs } = fakeProvider()
    const inv = await createEntitlementInvoice({
      provider, service: 'blossom', pubkey: PK, tier: '2gb_1y',
      webhookUrl: 'https://flectos.com/api/entitlement/ln-webhook', expirySeconds: 900,
    })
    expect(inv?.amountSat).toBe(20000)
    const args = lastArgs()!
    expect(args.amountSat).toBe(20000)
    expect(args.externalId).toBe(`flectos:blossom:${PK}:2gb_1y`)
    expect(args.webhookUrl).toBe('https://flectos.com/api/entitlement/ln-webhook')
  })

  it('tier gratuito (price 0) -> nessuna invoice', async () => {
    const { provider, lastArgs } = fakeProvider()
    const inv = await createEntitlementInvoice({
      provider, service: 'blossom', pubkey: PK, tier: 'free',
      webhookUrl: 'https://x', expirySeconds: 900,
    })
    expect(inv).toBeNull()
    expect(lastArgs()).toBeNull() // provider mai chiamato
  })

  it('tier sconosciuto -> nessuna invoice', async () => {
    const { provider } = fakeProvider()
    const inv = await createEntitlementInvoice({
      provider, service: 'push', pubkey: PK, tier: 'nope',
      webhookUrl: 'https://x', expirySeconds: 900,
    })
    expect(inv).toBeNull()
  })
})
