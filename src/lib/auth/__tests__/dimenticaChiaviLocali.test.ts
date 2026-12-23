import { describe, expect, it, vi } from 'vitest'
vi.mock('../../../store/authStore', () => ({ useAuthStore: { getState: () => ({}) } }))
vi.mock('../../db/database', () => ({ deleteIdentityDb: vi.fn() }))
vi.mock('../passkey', () => ({ unlockWithPasskeyFor: vi.fn(), hasPasskey: vi.fn(), clearPasskey: vi.fn() }))
import { dimenticaChiaviLocali } from '../accounts'

function memoria(iniziale: Record<string, string>): Storage {
  const m = new Map(Object.entries(iniziale))
  return {
    get length() { return m.size },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v) },
    removeItem: (k: string) => { m.delete(k) },
    clear: () => m.clear(),
  }
}

describe('rimozione di un account: chiavi locali (W-SEC-5)', () => {
  it('toglie solo le chiavi di quella identità', () => {
    const A = 'a'.repeat(64), B = 'b'.repeat(64)
    const s = memoria({
      [`nostr-settings::${A}`]: '1', [`flectos-dbkey-${A}`]: '2',
      [`nostr-settings::${B}`]: '3', [`flectos-dbkey-${B}`]: '4', 'flectos-accounts': '5',
    })
    dimenticaChiaviLocali(A, s)
    expect(s.getItem(`nostr-settings::${A}`)).toBeNull()
    expect(s.getItem(`flectos-dbkey-${A}`)).toBeNull()
    expect(s.getItem(`nostr-settings::${B}`)).toBe('3')
    expect(s.getItem(`flectos-dbkey-${B}`)).toBe('4')
    expect(s.getItem('flectos-accounts')).toBe('5')
  })
})
