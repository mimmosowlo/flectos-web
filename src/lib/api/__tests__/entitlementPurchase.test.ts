import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEntitlementPurchase } from '../entitlementPurchase'
import type { EntitlementStatus, ReserveEntitlementResult } from '../../nostr/entitlementClient'

const pending = (extra: Partial<ReserveEntitlementResult> = {}): ReserveEntitlementResult => ({
  service: 'calls', tier: '1m', status: 'pending', reserved_until: 10_000,
  payment: { provider: 'phoenixd', bolt11: 'ln-invoice' }, ...extra,
})
const status = (extra: Partial<EntitlementStatus> = {}): EntitlementStatus => ({
  service: 'calls', active: false, tier: null, paid_until: null, in_grace: false,
  row_status: 'pending', reserved_until: 10_000, ...extra,
})
const deferred = <T>() => {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function setup() {
  let current = true
  const api = {
    fetchCatalog: vi.fn().mockResolvedValue({ tiers: [{ id: '1m', priceSat: 10, durationSec: 30 }], pricing: null }),
    reserveEntitlement: vi.fn().mockResolvedValue(pending()),
    renewEntitlement: vi.fn().mockResolvedValue(pending()),
    getEntitlementStatus: vi.fn().mockResolvedValue(status()),
  }
  const activated = vi.fn()
  const flow = createEntitlementPurchase({ service: 'calls', loginMethod: 'nip46', api, isCurrent: () => current, onActivated: activated })
  flow.start()
  return { flow, api, activated, switchIdentity: () => { current = false } }
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000) })
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('shared entitlement purchase lifecycle', () => {
  it('rejects an unaccepted purchase and prevents rapid duplicate requests', async () => {
    const { flow, api } = setup()
    await flow.buy('1m', false)
    expect(api.reserveEntitlement).not.toHaveBeenCalled()
    const gate = deferred<ReserveEntitlementResult>()
    api.reserveEntitlement.mockReturnValue(gate.promise)
    const first = flow.buy('1m', true)
    await flow.buy('1m', true)
    expect(api.reserveEntitlement).toHaveBeenCalledTimes(1)
    gate.resolve(pending()); await first
    expect(flow.getSnapshot().flow?.tier).toBe('1m')
  })

  it('waits for a slow signer/request before scheduling the next poll', async () => {
    const { flow, api } = setup()
    const slow = deferred<EntitlementStatus>()
    api.getEntitlementStatus.mockReturnValueOnce(slow.promise)
    await flow.buy('1m', true)
    await vi.advanceTimersByTimeAsync(12_000)
    expect(api.getEntitlementStatus).toHaveBeenCalledTimes(1)
    slow.resolve(status()); await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(2_999)
    expect(api.getEntitlementStatus).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(api.getEntitlementStatus).toHaveBeenCalledTimes(2)
  })

  it('retries network failures, ignores other tiers and activates only once', async () => {
    const { flow, api, activated } = setup()
    api.getEntitlementStatus.mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(status({ active: true, tier: '1y' }))
      .mockResolvedValue(status({ active: true, tier: '1m' }))
    await flow.buy('1m', true)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(activated).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(activated).toHaveBeenCalledTimes(1)
    expect(flow.getSnapshot().activated).toBe(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(api.getEntitlementStatus).toHaveBeenCalledTimes(3)
  })

  it('renewal waits for the credited paid_until rather than an already active tier', async () => {
    const { flow, api, activated } = setup()
    api.reserveEntitlement.mockRejectedValueOnce({ status: 409 })
    api.renewEntitlement.mockResolvedValueOnce(pending({ status: 'active', would_paid_until: 50_000 }))
    api.getEntitlementStatus.mockResolvedValueOnce(status({ active: true, tier: '1m', paid_until: 40_000 }))
      .mockResolvedValue(status({ active: true, tier: '1m', paid_until: 50_000 }))
    await flow.buy('1m', true)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.renewEntitlement).toHaveBeenCalledTimes(1)
    expect(activated).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(activated).toHaveBeenCalledTimes(1)
  })

  it('a paid reserve or completed renewal without invoice activates immediately', async () => {
    const { flow, api, activated } = setup()
    api.reserveEntitlement.mockResolvedValueOnce({ service: 'calls', tier: '1m', status: 'active' })
    await flow.buy('1m', true)
    expect(activated).toHaveBeenCalledTimes(1)
    expect(api.getEntitlementStatus).not.toHaveBeenCalled()
  })

  it.each(['close', 'identity'] as const)('discards late activation after %s and does not poll again', async action => {
    const { flow, api, activated, switchIdentity } = setup()
    const late = deferred<EntitlementStatus>()
    api.getEntitlementStatus.mockReturnValueOnce(late.promise)
    await flow.buy('1m', true)
    if (action === 'close') flow.stop()
    else switchIdentity()
    late.resolve(status({ active: true, tier: '1m' }))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(activated).not.toHaveBeenCalled()
    expect(flow.getSnapshot().activated).toBe(false)
    expect(api.getEntitlementStatus).toHaveBeenCalledTimes(1)
    if (action === 'close') expect(api.getEntitlementStatus.mock.calls[0][0].signal.aborted).toBe(true)
  })

  it('closing during reserve prevents both invoice UI and fallback renewal', async () => {
    const { flow, api, activated } = setup()
    const late = deferred<ReserveEntitlementResult>()
    api.reserveEntitlement.mockReturnValueOnce(late.promise)
    const purchase = flow.buy('1m', true)
    flow.stop(); late.reject({ status: 409 }); await purchase
    expect(api.renewEntitlement).not.toHaveBeenCalled()
    expect(flow.getSnapshot().flow).toBeNull()
    expect(activated).not.toHaveBeenCalled()
  })

  it('restart has an independent generation and ignores the previous catalog', async () => {
    const { flow, api } = setup()
    const oldCatalog = deferred<any>()
    api.fetchCatalog.mockReturnValueOnce(oldCatalog.promise)
    flow.start(); flow.stop(); flow.start()
    await vi.advanceTimersByTimeAsync(0)
    oldCatalog.resolve({ tiers: [] }); await vi.advanceTimersByTimeAsync(0)
    expect(flow.getSnapshot().loadErr).toBe(false)
    expect(flow.getSnapshot().tiers?.[0].id).toBe('1m')
  })

  it('stops at the server reservation deadline and ignores a late paid response', async () => {
    const { flow, api, activated } = setup()
    const late = deferred<EntitlementStatus>()
    api.reserveEntitlement.mockResolvedValueOnce(pending({ reserved_until: 1_004 }))
    api.getEntitlementStatus.mockReturnValueOnce(late.promise)
    await flow.buy('1m', true)
    await vi.advanceTimersByTimeAsync(4_000)
    expect(flow.getSnapshot().expired).toBe(true)
    late.resolve(status({ active: true, tier: '1m' }))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(activated).not.toHaveBeenCalled()
    expect(api.getEntitlementStatus).toHaveBeenCalledTimes(1)
  })

  it('expires an unpaid renewal at its server invoice deadline and aborts an in-flight status', async () => {
    const { flow, api, activated } = setup()
    api.reserveEntitlement.mockRejectedValueOnce({ status: 409 })
    api.renewEntitlement.mockResolvedValueOnce(pending({ status: 'active', would_paid_until: 50_000, reserved_until: 1_005 }))
    const late = deferred<EntitlementStatus>()
    api.getEntitlementStatus.mockReturnValue(late.promise)
    await flow.buy('1m', true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(flow.getSnapshot().expired).toBe(true)
    expect(api.getEntitlementStatus.mock.calls[0][0].signal.aborted).toBe(true)
    late.resolve(status({ active: true, tier: '1m', paid_until: 50_000 }))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(activated).not.toHaveBeenCalled()
    expect(api.getEntitlementStatus).toHaveBeenCalledTimes(1)
  })

  it('bounds an older renewal response without a server deadline to fifteen minutes', async () => {
    const { flow, api } = setup()
    api.reserveEntitlement.mockRejectedValueOnce({ status: 409 })
    api.renewEntitlement.mockResolvedValueOnce(pending({ reserved_until: undefined }))
    await flow.buy('1m', true)
    await vi.advanceTimersByTimeAsync(16 * 60_000)
    expect(flow.getSnapshot().expired).toBe(true)
    const calls = api.getEntitlementStatus.mock.calls.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.getEntitlementStatus).toHaveBeenCalledTimes(calls)
  })

  it('preserves actionable pending-tier conflicts and stub feedback', async () => {
    const { flow, api } = setup()
    api.reserveEntitlement.mockRejectedValueOnce({ status: 422, code: 'ENTITLEMENT_PENDING_TIER_CONFLICT', pendingTier: 'base_1m' })
    await flow.buy('1m', true)
    expect(flow.getSnapshot().pendingTier).toBe('base_1m')
    api.reserveEntitlement.mockResolvedValueOnce(pending({ payment: { provider: 'stub' } }))
    await flow.buy('base_1m', true)
    expect(flow.getSnapshot().error).toEqual({ chiave: 'upgrade.errStub' })
  })
})
