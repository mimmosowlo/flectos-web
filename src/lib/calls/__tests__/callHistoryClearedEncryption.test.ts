import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateSecretKey, getPublicKey } from 'nostr-tools'

let mockDbKey: CryptoKey | null = null

vi.mock('../../crypto/keys', () => ({
  getDbKey: () => mockDbKey,
}))

vi.mock('../../db/database', () => ({
  getAllCalls: async () => [],
  mergeCallRecords: async () => {},
  deleteCallsOlderThan: async () => {},
}))

vi.mock('../../nostr/nip51Mute', () => ({
  signEventAny: vi.fn(),
  encryptSelf: vi.fn(),
  decryptSelf: vi.fn(),
}))

const syncMod = await import('../callHistorySync')

afterEach(() => {
  mockDbKey = null
  vi.unstubAllGlobals()
  syncMod.clearCallHistorySyncState()
})

describe('callHistorySync encrypted cleared map (SEC-05)', () => {
  it('migrates legacy plaintext flectos-calls-cleared entry to enc: AES-GCM when dbKey is available', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    })

    mockDbKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
    const selfPk = getPublicKey(generateSecretKey())
    const peerPk = getPublicKey(generateSecretKey())
    const storageKey = `flectos-calls-cleared:${selfPk.slice(0, 16).toLowerCase()}`
    store.set(storageKey, JSON.stringify({ [peerPk]: 1_700_000_000 }))

    syncMod.configureCallHistorySync({ selfPubkey: selfPk, loginMethod: 'nsec' })
    syncMod.recordConversationCallsCleared(peerPk)

    await vi.waitFor(() => {
      const saved = store.get(storageKey) ?? ''
      expect(saved.startsWith('enc:')).toBe(true)
      expect(saved.includes(peerPk)).toBe(false)
    })
  })
})
