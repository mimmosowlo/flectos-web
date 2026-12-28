import { describe, it, expect, vi } from 'vitest'
import { requestDesktopRevealKey } from '../revealKey'

function makeBridge(opts: { pinEnabled: boolean; retryAfterSec?: number; revealResult?: string | null }) {
  return {
    keychain: {
      getStatus: vi.fn(async () => ({
        available: true,
        backend: 'gnome_libsecret',
        pinEnabled: opts.pinEnabled,
        locked: false,
        autoLockMinutes: 0,
        retryAfterSec: opts.retryAfterSec ?? 0,
      })),
      revealKey: vi.fn(async (_pk: string, _pin?: string) => opts.revealResult ?? null),
    },
  } as unknown as Parameters<typeof requestDesktopRevealKey>[0]
}

describe('requestDesktopRevealKey [SEC-19]', () => {
  it('reveals directly when no Desktop PIN is configured', async () => {
    const bridge = makeBridge({ pinEnabled: false, revealResult: 'a'.repeat(64) })
    const res = await requestDesktopRevealKey(bridge, 'b'.repeat(64))
    expect(res).toEqual({ status: 'revealed', hex: 'a'.repeat(64) })
    expect(bridge.keychain.revealKey).toHaveBeenCalledWith('b'.repeat(64))
  })

  it('demands PIN prompt without calling revealKey when PIN is enabled', async () => {
    const bridge = makeBridge({ pinEnabled: true, revealResult: 'a'.repeat(64) })
    const res = await requestDesktopRevealKey(bridge, 'b'.repeat(64))
    expect(res).toEqual({ status: 'needs-pin' })
    expect(bridge.keychain.revealKey).not.toHaveBeenCalled()
  })

  it('maps wrong PIN and rate-limit responses accurately', async () => {
    const wrongBridge = makeBridge({ pinEnabled: true, revealResult: null, retryAfterSec: 0 })
    expect(await requestDesktopRevealKey(wrongBridge, 'b'.repeat(64), '0000')).toEqual({ status: 'wrong-pin' })

    const limitedBridge = makeBridge({ pinEnabled: true, revealResult: null, retryAfterSec: 30 })
    expect(await requestDesktopRevealKey(limitedBridge, 'b'.repeat(64), '0000')).toEqual({
      status: 'rate-limited',
      seconds: 30,
    })
  })

  it('reveals key once valid PIN is provided', async () => {
    const bridge = makeBridge({ pinEnabled: true, revealResult: 'c'.repeat(64) })
    const res = await requestDesktopRevealKey(bridge, 'b'.repeat(64), '1234')
    expect(res).toEqual({ status: 'revealed', hex: 'c'.repeat(64) })
    expect(bridge.keychain.revealKey).toHaveBeenCalledWith('b'.repeat(64), '1234')
  })
})
