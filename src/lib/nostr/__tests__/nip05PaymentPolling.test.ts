import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../nip05Register', () => ({ getNameStatus: vi.fn(), listMyNames: vi.fn() }))
import { pollNamePayment, type NamePaymentTarget } from '../nip05PaymentPolling'
import type { MyName, StatusResult } from '../nip05Register'

const own = (extra: Partial<MyName> = {}): MyName => ({ name: 'alice', status: 'active', tier: '1y', created_at: 1,
  expires_at: 5000, grace_until: null, reserved_until: null, ...extra })
const active: StatusResult = { name: 'alice', status: 'active', expires_at: 5000 }
function setup(flow: Partial<NamePaymentTarget> = {}) {
  let current = true
  const api = { getNameStatus: vi.fn().mockResolvedValue(active), listMyNames: vi.fn().mockResolvedValue([]) }
  const onActivated = vi.fn(), onExpired = vi.fn(), onOwnershipChecked = vi.fn()
  const stop = pollNamePayment({ flow: { kind: 'reserve', name: 'alice', deadline: 1900, ...flow },
    owner: 'owner-a', loginMethod: 'nip46', api, isCurrent: () => current, onActivated, onExpired, onOwnershipChecked })
  return { api, onActivated, onExpired, onOwnershipChecked, stop, switchIdentity() { current = false } }
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000) })
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('NIP05 payment confirmation', () => {
  it('does not treat public ACTIVE owned by someone else as success; signed ownership must appear', async () => {
    const test = setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(test.onActivated).not.toHaveBeenCalled()
    expect(test.onOwnershipChecked).toHaveBeenCalledWith(false)
    expect(test.api.listMyNames).toHaveBeenCalledWith('nip46', expect.objectContaining({ expectedPubkey: 'owner-a' }))
    test.api.listMyNames.mockResolvedValue([own()])
    await vi.advanceTimersByTimeAsync(3000)
    expect(test.onActivated).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(test.api.getNameStatus).toHaveBeenCalledTimes(2)
  })

  it.each([6000, null])('requires the authenticated expiry target for renewal %s', async target => {
    const test = setup({ kind: 'renew', wouldExpireAt: target })
    test.api.listMyNames.mockResolvedValue([own({ expires_at: target })])
    await vi.advanceTimersByTimeAsync(0)
    expect(test.onActivated).not.toHaveBeenCalled()
    // The public status still shows the old term: no signed owner list yet.
    expect(test.api.listMyNames).not.toHaveBeenCalled()
    test.api.getNameStatus.mockResolvedValue({ name: 'alice', status: 'active', expires_at: target })
    await vi.advanceTimersByTimeAsync(3000)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(1)
    expect(test.onActivated).toHaveBeenCalledTimes(1)
  })

  it('backs off and stops after repeated proof that the name belongs to another owner', async () => {
    const test = setup()
    test.api.listMyNames.mockResolvedValue([])
    await vi.advanceTimersByTimeAsync(0)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3000)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(6000)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(3)
    expect(test.onActivated).not.toHaveBeenCalled()
  })

  it('keeps the expiry timer after three non-ownership checks', async () => {
    const test = setup({ deadline: 1010 })
    test.api.listMyNames.mockResolvedValue([])
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(3000)
    await vi.advanceTimersByTimeAsync(6000)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1000)
    expect(test.onExpired).toHaveBeenCalledTimes(1)
  })

  it('does not count errors separated by healthy polls as consecutive', async () => {
    const test = setup({ kind: 'renew', wouldExpireAt: 6000 })
    let calls = 0
    test.api.getNameStatus.mockImplementation(async () => {
      calls++
      if (calls % 2 === 1) throw new Error('temporary network error')
      return { name: 'alice', status: 'active', expires_at: 5000 }
    })
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 7; i++) await vi.advanceTimersByTimeAsync(3000)
    await vi.advanceTimersByTimeAsync(10_000)
    // Four errors, each followed by a successful public status below target:
    // polling must continue instead of stopping at the fourth error.
    expect(calls).toBeGreaterThanOrEqual(9)
    expect(test.api.listMyNames).not.toHaveBeenCalled()
    expect(test.onActivated).not.toHaveBeenCalled()
  })

  it('backs off signer/list failures instead of soliciting the signer continuously', async () => {
    const test = setup()
    test.api.listMyNames.mockRejectedValue(new Error('signer unavailable'))
    await vi.advanceTimersByTimeAsync(0)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3000)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(6000)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(12_000)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(4)
    expect(test.onActivated).not.toHaveBeenCalled()
  })

  it('never overlaps a slow authenticated signer/list request', async () => {
    const test = setup()
    let resolve!: (names: MyName[]) => void
    test.api.listMyNames.mockReturnValue(new Promise<MyName[]>(yes => { resolve = yes }))
    await vi.advanceTimersByTimeAsync(12_000)
    expect(test.api.getNameStatus).toHaveBeenCalledTimes(1)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(1)
    resolve([])
    await vi.advanceTimersByTimeAsync(2999)
    expect(test.api.getNameStatus).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(test.api.getNameStatus).toHaveBeenCalledTimes(2)
  })

  it('expires independently of a blocked signer and ignores its late success', async () => {
    const test = setup({ deadline: 1004 })
    let resolve!: (names: MyName[]) => void
    test.api.listMyNames.mockReturnValue(new Promise<MyName[]>(yes => { resolve = yes }))
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.onExpired).toHaveBeenCalledTimes(1)
    expect(test.api.listMyNames.mock.calls[0][1].signal.aborted).toBe(true)
    resolve([own()])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(test.onActivated).not.toHaveBeenCalled()
    expect(test.api.getNameStatus).toHaveBeenCalledTimes(1)
  })

  it.each(['close', 'identity'])('discards an authenticated late response after %s', async action => {
    const test = setup()
    let resolve!: (names: MyName[]) => void
    test.api.listMyNames.mockReturnValue(new Promise<MyName[]>(yes => { resolve = yes }))
    await vi.advanceTimersByTimeAsync(0)
    if (action === 'close') test.stop()
    else test.switchIdentity()
    resolve([own()])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(test.onActivated).not.toHaveBeenCalled()
    expect(test.api.getNameStatus).toHaveBeenCalledTimes(1)
  })

  it('retries unknown/taken states and transient errors while the invoice is live', async () => {
    const test = setup()
    test.api.getNameStatus.mockResolvedValueOnce({ name: 'alice', status: 'taken' })
      .mockRejectedValueOnce(new Error('network')).mockResolvedValue(active)
    test.api.listMyNames.mockResolvedValue([own()])
    await vi.advanceTimersByTimeAsync(6000)
    expect(test.onActivated).toHaveBeenCalledTimes(1)
    expect(test.api.listMyNames).toHaveBeenCalledTimes(1)
  })
})
