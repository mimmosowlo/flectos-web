import { describe, expect, it, vi } from 'vitest'
vi.mock('../../../store/authStore', () => ({ useAuthStore: { getState: () => ({}) } }))
vi.mock('../../db/database', () => ({ deleteIdentityDb: vi.fn() }))
vi.mock('../passkey', () => ({ unlockWithPasskeyFor: vi.fn(), hasPasskey: vi.fn(), clearPasskey: vi.fn() }))
import { dimenticaChiaviLocali, removeAccount } from '../accounts'
import { useConversationPrefsStore } from '../../../store/conversationPrefsStore'
import { useEphemeralTimerStore } from '../../../store/ephemeralTimerStore'
import { usePinnedMessagesStore } from '../../../store/pinnedMessagesStore'
import { useLeftGroupsStore } from '../../../store/leftGroupsStore'
import { useDeclinedGroupInvitesStore } from '../../../store/declinedGroupInvitesStore'
import { useDeletedMessagesStore } from '../../../store/deletedMessagesStore'
import { useHiddenMessagesStore } from '../../../store/hiddenMessagesStore'
import { useSettingsStore } from '../../../store/settingsStore'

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
    const pA = A.slice(0, 16)
    const pB = B.slice(0, 16)
    const s = memoria({
      [`nostr-settings::${A}`]: '1',
      [`flectos-dbkey-${A}`]: '2',
      [`flectos-calls-cleared:${pA}`]: '123',
      [`flectos-backup-prompt:${pA}`]: '1',
      [`nostr-settings::${B}`]: '3',
      [`flectos-dbkey-${B}`]: '4',
      [`flectos-calls-cleared:${pB}`]: '456',
      [`flectos-backup-prompt:${pB}`]: '1',
      'flectos-accounts': '5',
    })
    dimenticaChiaviLocali(A, s)
    expect(s.getItem(`nostr-settings::${A}`)).toBeNull()
    expect(s.getItem(`flectos-dbkey-${A}`)).toBeNull()
    expect(s.getItem(`flectos-calls-cleared:${pA}`)).toBeNull()
    expect(s.getItem(`flectos-backup-prompt:${pA}`)).toBeNull()
    expect(s.getItem(`nostr-settings::${B}`)).toBe('3')
    expect(s.getItem(`flectos-dbkey-${B}`)).toBe('4')
    expect(s.getItem(`flectos-calls-cleared:${pB}`)).toBe('456')
    expect(s.getItem(`flectos-backup-prompt:${pB}`)).toBe('1')
    expect(s.getItem('flectos-accounts')).toBe('5')
  })

  it('pulisce gli store per-identità e inboxOptOut in removeAccount', async () => {
    const A = 'a'.repeat(64), B = 'b'.repeat(64)
    const orig = globalThis.localStorage
    const store = memoria({})
    ;(globalThis as unknown as { localStorage: Storage }).localStorage = store
    try {
      useConversationPrefsStore.getState().toggleMute(A, 'chat1')
      useConversationPrefsStore.getState().toggleMute(B, 'chat2')
      useEphemeralTimerStore.getState().setTimer(A, 'chat1', 60, 100)
      useEphemeralTimerStore.getState().setTimer(B, 'chat2', 60, 100)
      usePinnedMessagesStore.getState().applyPin(A, 'chat1', 'm1', true, 100, A)
      usePinnedMessagesStore.getState().applyPin(B, 'chat2', 'm2', true, 100, B)
      useLeftGroupsStore.getState().markLeft(A, 'g1')
      useLeftGroupsStore.getState().markLeft(B, 'g2')
      useDeclinedGroupInvitesStore.getState().markDeclined(A, 'g1', 's1')
      useDeclinedGroupInvitesStore.getState().markDeclined(B, 'g2', 's2')
      useDeletedMessagesStore.getState().markDeleted(A, 'd1', A)
      useDeletedMessagesStore.getState().markDeleted(B, 'd2', B)
      useHiddenMessagesStore.getState().hide(A, 'h1')
      useHiddenMessagesStore.getState().hide(B, 'h2')
      useSettingsStore.getState().setInboxOptOut(A, true)
      useSettingsStore.getState().setInboxOptOut(B, true)

      await removeAccount(A)

      expect(useConversationPrefsStore.getState().isMuted(A, 'chat1')).toBe(false)
      expect(useConversationPrefsStore.getState().isMuted(B, 'chat2')).toBe(true)
      expect(useEphemeralTimerStore.getState().getTimer(A, 'chat1')).toBe(0)
      expect(useEphemeralTimerStore.getState().getTimer(B, 'chat2')).toBe(60)
      expect(usePinnedMessagesStore.getState().getEntry(A, 'chat1', 'm1')).toBeUndefined()
      expect(usePinnedMessagesStore.getState().getEntry(B, 'chat2', 'm2')?.pinned).toBe(true)
      expect(useLeftGroupsStore.getState().isLeft(A, 'g1')).toBe(false)
      expect(useLeftGroupsStore.getState().isLeft(B, 'g2')).toBe(true)
      expect(useDeclinedGroupInvitesStore.getState().isDeclined(A, 'g1', 's1')).toBe(false)
      expect(useDeclinedGroupInvitesStore.getState().isDeclined(B, 'g2', 's2')).toBe(true)
      expect(useDeletedMessagesStore.getState().isDeletedBy(A, 'd1', A)).toBe(false)
      expect(useDeletedMessagesStore.getState().isDeletedBy(B, 'd2', B)).toBe(true)
      expect(useHiddenMessagesStore.getState().isHidden(A, 'h1')).toBe(false)
      expect(useHiddenMessagesStore.getState().isHidden(B, 'h2')).toBe(true)
      expect(useSettingsStore.getState().inboxOptOut[A]).toBeUndefined()
      expect(useSettingsStore.getState().inboxOptOut[B]).toBe(true)
    } finally {
      ;(globalThis as unknown as { localStorage: Storage }).localStorage = orig
    }
  })
})
