import { afterEach, describe, expect, it, vi } from 'vitest'
import { copySecretText } from '../clipboard'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('copySecretText (SEC-05)', () => {
  it('delegates to Electron main-process clipboard bridge when available', async () => {
    const copySecret = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('window', {
      flectosDesktop: {
        isDesktop: true,
        clipboard: { copySecret },
      },
    })
    expect(await copySecretText('nsec1desktop', 15_000)).toBe(true)
    expect(copySecret).toHaveBeenCalledWith('nsec1desktop', 15_000)
  })

  it('clears browser clipboard after TTL only if unchanged and waits for focus if blurred', async () => {
    vi.useFakeTimers()
    let focused = false
    let clip = 'nsec1browser'
    const listeners = new Map<string, (() => void)[]>()
    const writeText = vi.fn(async (v: string) => { clip = v })
    const readText = vi.fn(async () => clip)

    vi.stubGlobal('window', {
      isSecureContext: true,
      addEventListener: (ev: string, cb: () => void) => listeners.set(ev, [...(listeners.get(ev) ?? []), cb]),
      removeEventListener: (ev: string, cb: () => void) =>
        listeners.set(ev, (listeners.get(ev) ?? []).filter((f) => f !== cb)),
    })
    vi.stubGlobal('document', {
      hasFocus: () => focused,
      addEventListener: (ev: string, cb: () => void) => listeners.set(ev, [...(listeners.get(ev) ?? []), cb]),
      removeEventListener: (ev: string, cb: () => void) =>
        listeners.set(ev, (listeners.get(ev) ?? []).filter((f) => f !== cb)),
    })
    vi.stubGlobal('navigator', { clipboard: { writeText, readText } })

    expect(await copySecretText('nsec1browser', 30_000)).toBe(true)
    vi.advanceTimersByTime(30_000)
    await Promise.resolve()
    // Blurred: not cleared yet
    expect(clip).toBe('nsec1browser')

    // User focuses back: cleared automatically
    focused = true
    for (const cb of listeners.get('focus') ?? []) cb()
    await Promise.resolve()
    await Promise.resolve()
    expect(clip).toBe('')
  })

  it('never wipes clipboard if user copied a different value', async () => {
    vi.useFakeTimers()
    let clip = ''
    const writeText = vi.fn(async (v: string) => { clip = v })
    const readText = vi.fn(async () => clip)
    vi.stubGlobal('window', {
      isSecureContext: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('document', {
      hasFocus: () => true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('navigator', { clipboard: { writeText, readText } })

    expect(await copySecretText('nsec1old', 10_000)).toBe(true)
    clip = 'my-other-password'
    vi.advanceTimersByTime(10_000)
    await Promise.resolve()
    await Promise.resolve()
    expect(clip).toBe('my-other-password')
  })
})
