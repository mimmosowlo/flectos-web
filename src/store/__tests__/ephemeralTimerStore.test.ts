import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  MAX_EPHEMERAL_SECONDS,
  isValidEphemeralSeconds,
  useEphemeralTimerStore,
} from '../ephemeralTimerStore'

const OWNER = 'a'.repeat(64)
const PEER = 'b'.repeat(64)

describe('ephemeralTimerStore (S-21)', () => {
  beforeEach(() => {
    const mem = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
      key: () => null,
      length: 0,
    })
    useEphemeralTimerStore.setState({ timers: {} })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('isValidEphemeralSeconds accetta solo interi in [0, MAX_EPHEMERAL_SECONDS]', () => {
    expect(isValidEphemeralSeconds(0)).toBe(true)
    expect(isValidEphemeralSeconds(86400)).toBe(true)
    expect(isValidEphemeralSeconds(MAX_EPHEMERAL_SECONDS)).toBe(true)
    expect(isValidEphemeralSeconds(-1)).toBe(false)
    expect(isValidEphemeralSeconds(MAX_EPHEMERAL_SECONDS + 1)).toBe(false)
    expect(isValidEphemeralSeconds(1.5)).toBe(false)
    expect(isValidEphemeralSeconds(Number.POSITIVE_INFINITY)).toBe(false)
    expect(isValidEphemeralSeconds(Number.NaN)).toBe(false)
    expect(isValidEphemeralSeconds('86400')).toBe(false)
  })

  it('setTimer ignora valori negativi/non finiti e applica il tetto massimo', () => {
    const store = useEphemeralTimerStore.getState()
    store.setTimer(OWNER, PEER, -100, 1)
    expect(useEphemeralTimerStore.getState().getTimer(OWNER, PEER)).toBe(0)

    store.setTimer(OWNER, PEER, Number.NaN, 2)
    expect(useEphemeralTimerStore.getState().getTimer(OWNER, PEER)).toBe(0)

    store.setTimer(OWNER, PEER, MAX_EPHEMERAL_SECONDS + 99999, 3)
    expect(useEphemeralTimerStore.getState().getTimer(OWNER, PEER)).toBe(MAX_EPHEMERAL_SECONDS)
  })
})
