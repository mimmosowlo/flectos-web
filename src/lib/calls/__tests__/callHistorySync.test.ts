import { describe, it, expect, vi, beforeEach } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { CALL_HISTORY_D, CALL_HISTORY_KIND } from '../callHistory'

const mockDecryptSelf = vi.fn()
const mockMergeCallRecords = vi.fn(async () => {})
const mockDeleteCallsOlderThan = vi.fn(async () => {})
const mockGetAllCalls = vi.fn(async () => [])

vi.mock('../../nostr/nip51Mute', () => ({
  signEventAny: vi.fn(),
  encryptSelf: vi.fn(),
  decryptSelf: mockDecryptSelf,
}))

vi.mock('../../db/database', () => ({
  getAllCalls: mockGetAllCalls,
  mergeCallRecords: mockMergeCallRecords,
  deleteCallsOlderThan: mockDeleteCallsOlderThan,
}))

const syncMod = await import('../callHistorySync')

beforeEach(() => {
  mockDecryptSelf.mockReset()
  mockMergeCallRecords.mockClear()
  mockDeleteCallsOlderThan.mockClear()
  syncMod.configureCallHistorySync(null)
})

describe('handleRemoteCallHistoryEvent signature & timestamp bounds [SEC-11]', () => {
  it('rejects forged/unsigned events even if ciphertext decrypts', async () => {
    const sk = generateSecretKey()
    const pubkey = getPublicKey(sk)
    syncMod.configureCallHistorySync({ selfPubkey: pubkey, loginMethod: 'nsec' })

    const valid = finalizeEvent(
      {
        kind: CALL_HISTORY_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['d', CALL_HISTORY_D]],
        content: 'ciphertext',
      },
      sk,
    )
    mockDecryptSelf.mockResolvedValue(JSON.stringify({ v: 1, calls: [], cleared: {} }))

    const forged = { ...valid, created_at: valid.created_at + 999999 }
    await syncMod.handleRemoteCallHistoryEvent(forged)
    expect(mockDecryptSelf).not.toHaveBeenCalled()

    await syncMod.handleRemoteCallHistoryEvent(valid)
    expect(mockDecryptSelf).toHaveBeenCalledTimes(1)
  })
})
