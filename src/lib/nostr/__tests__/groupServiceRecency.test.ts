import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Group, GroupMember } from '../../../types/nostr'
import type { NostrClient } from '../client'

const state = vi.hoisted(() => ({
  owner: 'a'.repeat(64),
  afterMemberWrite: undefined as (() => void) | undefined,
  groups: new Map<string, Omit<Group, 'members'>>(),
  members: new Map<string, Map<string, GroupMember & { groupId: string; addedAt: number }>>(),
  calls: [] as Array<{ payload: Record<string, unknown>; createdAt: number | undefined; recipient: string }>,
}))
vi.mock('../../../store/authStore', () => ({ useAuthStore: { getState: () => ({ publicKey: state.owner }) } }))
vi.mock('../../db/database', () => ({
  upsertGroup: async (group: Omit<Group, 'members'>) => { state.groups.set(group.groupId, structuredClone(group)) },
  upsertGroupMembers: async (members: Array<GroupMember & { groupId: string; addedAt: number }>) => {
    for (const member of members) {
      const perGroup = state.members.get(member.groupId) ?? new Map()
      perGroup.set(member.pubkey, member)
      state.members.set(member.groupId, perGroup)
    }
    state.afterMemberWrite?.()
  },
  removeGroupMember: async (id: string, pubkey: string) => { state.members.get(id)?.delete(pubkey) },
  getMembersForGroup: async (id: string) => [...(state.members.get(id)?.values() ?? [])],
  getGroupById: async (id: string) => state.groups.get(id),
  getCurrentGroupKey: async () => undefined, getAllGroupKeys: async () => [],
  upsertGroupKey: async () => {}, deleteGroup: async () => {},
}))
vi.mock('../../crypto/encryptedStorage', () => ({
  createEncryptedStorage: () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} }),
  hasUnreadableBlob: () => false,
}))
vi.mock('../nip17', async importOriginal => ({
  ...await importOriginal<typeof import('../nip17')>(),
  createGiftWrapsAny: vi.fn(async (
    content: string, _sender: string, recipient: string, _login: string,
    _reply?: string, _file?: unknown, _expiration?: number, createdAt?: number,
  ) => {
    state.calls.push({ payload: JSON.parse(content), recipient, createdAt })
    return { toRecipient: { id: recipient }, toSelf: { id: 'self' }, rumorId: 'rumor' }
  }),
}))
import { createGroup, removeMember, addMember, updateGroupMetadata, rotateGroupKey } from '../groupService'
import { useReplaceableSyncStore } from '../../../store/replaceableSyncStore'

const ME = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
const client = { publish: vi.fn(async () => {}) } as unknown as NostrClient
beforeEach(() => {
  state.owner = ME; state.afterMemberWrite = undefined
  state.groups.clear(); state.members.clear(); state.calls.length = 0
  useReplaceableSyncStore.setState({ applied: {}, issued: {} })
  vi.spyOn(Date, 'now').mockReturnValue(1_000_000_000)
})
afterEach(() => vi.restoreAllMocks())

it('creazione e rimozione nello stesso secondo sono ordinate per tutti, incluso il rimosso', async () => {
  const { group } = await createGroup({ name: 'Test', memberPubkeys: [OTHER], groupType: 'small',
    access: 'closed', publicKey: ME, loginMethod: 'nip07', nostrClient: client })
  expect(useReplaceableSyncStore.getState().applied[group.groupId + ':39101']).toBe(1_000_000)
  await removeMember({ group, pubkeyToRemove: OTHER, publicKey: ME, loginMethod: 'nip07', nostrClient: client })
  expect(useReplaceableSyncStore.getState().applied[group.groupId + ':39101']).toBe(1_000_001)
  expect(useReplaceableSyncStore.getState().shouldApply(group.groupId + ':39101', 1_000_000)).toBe(false)
  const initial = state.calls.filter(call => call.payload.type === 'group_invite' && call.payload.rosterVersion === 1_000_000)
  const update = state.calls.filter(call => call.payload.type === 'group_invite' && call.payload.rosterVersion === 1_000_001)
  expect(initial.map(call => call.createdAt)).toEqual([1_000_000, 1_000_000])
  expect(update.map(call => call.createdAt)).toEqual([1_000_001])
  expect(state.calls.find(call => call.payload.type === 'group_removed')).toMatchObject({ recipient: OTHER, createdAt: 1_000_001 })
})

it('nessun servizio di modifica attribuisce autorità a un gruppo non confermato', async () => {
  const group: Group = { groupId: 'pending', name: 'Test', groupType: 'small', access: 'closed', myRole: 'admin',
    members: [{ pubkey: ME, role: 'admin' }], createdAt: 1, lastMessageAt: 1, unreadCount: 0, unconfirmed: true }
  const common = { group, publicKey: ME, loginMethod: 'nip07' as const, nostrClient: client }
  await expect(addMember({ ...common, newPubkey: OTHER })).rejects.toThrow()
  await expect(removeMember({ ...common, pubkeyToRemove: OTHER })).rejects.toThrow()
  await expect(updateGroupMetadata({ ...common, name: 'Changed' })).rejects.toThrow()
  await expect(rotateGroupKey(common)).rejects.toThrow()
  expect(state.calls).toEqual([])
  expect(state.members.size).toBe(0)
  expect(state.groups.size).toBe(0)
})


it('la baseline segue le scritture locali prima del fanout anche quando il relay fallisce', async () => {
  const { group } = await createGroup({ name: 'Test', memberPubkeys: [], groupType: 'small',
    access: 'closed', publicKey: ME, loginMethod: 'nip07', nostrClient: client })
  const failingClient = { publish: vi.fn(async () => {
    expect(useReplaceableSyncStore.getState().applied[group.groupId + ':39101']).toBe(1_000_001)
    expect(state.members.get(group.groupId)?.has(OTHER)).toBe(true)
    throw new Error('relay unavailable')
  }) } as unknown as NostrClient
  await expect(addMember({ group, newPubkey: OTHER, publicKey: ME, loginMethod: 'nip07', nostrClient: failingClient })).rejects.toThrow('relay unavailable')
  expect(useReplaceableSyncStore.getState().shouldApply(group.groupId + ':39101', 1_000_000)).toBe(false)
})


it('non aggiorna la baseline né pubblica se l’owner cambia durante la scrittura locale', async () => {
  const { group } = await createGroup({ name: 'Test', memberPubkeys: [], groupType: 'small',
    access: 'closed', publicKey: ME, loginMethod: 'nip07', nostrClient: client })
  const before = { ...useReplaceableSyncStore.getState().applied }
  const count = state.calls.length
  state.afterMemberWrite = () => { state.owner = OTHER }
  await expect(addMember({ group, newPubkey: OTHER, publicKey: ME, loginMethod: 'nip07', nostrClient: client })).rejects.toThrow('AT_REST_IDENTITY_CHANGED')
  expect(useReplaceableSyncStore.getState().applied).toEqual(before)
  expect(state.calls).toHaveLength(count)
})
