import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { finalizeEvent } from 'nostr-tools'
import type { EventTemplate } from 'nostr-tools'
import type { Group, GroupKey, GroupMember } from '../../../types/nostr'
import type { NostrClient } from '../client'

const state = vi.hoisted(() => ({
  owner: 'a'.repeat(64), badKind: 0, onSign: undefined as (() => void) | undefined,
  groups: new Map<string, Omit<Group, 'members'>>(),
  members: new Map<string, GroupMember[]>(), keys: new Map<string, GroupKey[]>(),
  published: [] as Array<{ kind: number; created_at: number }>, wraps: 0,
}))
vi.mock('../../../store/authStore', () => ({ useAuthStore: { getState: () => ({ publicKey: state.owner }) } }))
vi.mock('../../crypto/encryptedStorage', () => ({ createEncryptedStorage: () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} }), hasUnreadableBlob: () => false }))
vi.mock('../../db/database', () => ({
  upsertGroup: async (g: Omit<Group, 'members'>) => { state.groups.set(g.groupId, structuredClone(g)) },
  getGroupById: async (id: string) => structuredClone(state.groups.get(id)),
  upsertGroupMembers: async (members: Array<GroupMember & { groupId: string }>) => {
    for (const m of members) state.members.set(m.groupId, [...(state.members.get(m.groupId) ?? []).filter(x => x.pubkey !== m.pubkey), { pubkey: m.pubkey, role: m.role }])
  },
  getMembersForGroup: async (id: string) => structuredClone(state.members.get(id) ?? []),
  removeGroupMember: async (id: string, pk: string) => { state.members.set(id, (state.members.get(id) ?? []).filter(m => m.pubkey !== pk)) },
  getAllGroupKeys: async (id: string) => structuredClone(state.keys.get(id) ?? []),
  getCurrentGroupKey: async (id: string) => { const keys = state.keys.get(id) ?? []; return structuredClone(keys[keys.length - 1]) },
  upsertGroupKey: async (key: GroupKey) => { state.keys.set(key.groupId, [...(state.keys.get(key.groupId) ?? []), key]) },
  deleteGroup: async (id: string) => { state.groups.delete(id) }, replaceGroupMembers: async () => {},
}))
vi.mock('../remoteSigner', () => ({
  isRemoteLogin: () => true,
  getSigner: () => ({ signEvent: async (template: EventTemplate) => {
    state.onSign?.()
    return finalizeEvent({ ...template, created_at: template.created_at - (template.kind === state.badKind ? 1 : 0) }, new Uint8Array(32).fill(1))
  } }),
}))
vi.mock('../nip17', async original => ({ ...await original<typeof import('../nip17')>(),
  createGiftWrapsAny: async () => { state.wraps++; return { toRecipient: { kind: 1059 }, toSelf: { kind: 1059 } } },
}))
import { createGroup, updateGroupMetadata, addMember, removeMember, rotateGroupKey } from '../groupService'
import { useReplaceableSyncStore } from '../../../store/replaceableSyncStore'
import { GroupSignerTimestampError } from '../groupSigning'

const ME = 'a'.repeat(64), OTHER = 'b'.repeat(64), NEW = 'c'.repeat(64)
const group = (access: 'open' | 'closed' = 'closed'): Group => ({ groupId: 'group', name: 'Original', groupType: 'large', access, myRole: 'admin', members: [{ pubkey: ME, role: 'admin' }, { pubkey: OTHER, role: 'member' }], keyVersion: 1, createdAt: 100, lastMessageAt: 100, unreadCount: 0 })
const key: GroupKey = { groupId: 'group', keyVersion: 1, keyHex: '11'.repeat(32) }
const client = { publish: async (event: { kind: number; created_at: number }) => { state.published.push(event) } } as unknown as NostrClient
const common = (g = group()) => ({ group: g, publicKey: ME, loginMethod: 'nip07' as const, nostrClient: client })
function seed(g = group()) { const { members, ...record } = g; state.groups.set(g.groupId, record); state.members.set(g.groupId, members); state.keys.set(g.groupId, [key]); return g }
function snapshot() { return JSON.stringify([[...state.groups], [...state.members], [...state.keys], useReplaceableSyncStore.getState().applied]) }
beforeEach(() => {
  state.owner = ME; state.badKind = 0; state.onSign = undefined; state.wraps = 0
  state.groups.clear(); state.members.clear(); state.keys.clear(); state.published.length = 0
  useReplaceableSyncStore.setState({ applied: {}, issued: {} })
  vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
})
afterEach(() => vi.restoreAllMocks())

it.each([39100, 39101])('creation rejects kind %i before creating a group or sending keys', async kind => {
  state.badKind = kind
  await expect(createGroup({ name: 'New', memberPubkeys: [OTHER], groupType: 'large', access: 'closed', publicKey: ME, loginMethod: 'nip07', nostrClient: client })).rejects.toBeInstanceOf(GroupSignerTimestampError)
  expect(state.groups.size).toBe(0); expect(state.keys.size).toBe(0)
  expect(state.wraps).toBe(0); expect(state.published).toEqual([])
  expect(useReplaceableSyncStore.getState().applied).toEqual({})
})

it.each(['metadata', 'add-open', 'add-closed', 'remove', 'rotate'])('%s refuses a timestamp change without modifying local state', async operation => {
  const g = seed(group(operation === 'add-open' ? 'open' : 'closed'))
  const before = snapshot(); state.badKind = operation === 'metadata' ? 39100 : 39101
  const action = operation === 'metadata' ? updateGroupMetadata({ ...common(g), name: 'Changed' })
    : operation.startsWith('add') ? addMember({ ...common(g), newPubkey: NEW, currentGroupKey: key })
    : operation === 'remove' ? removeMember({ ...common(g), pubkeyToRemove: OTHER }) : rotateGroupKey(common(g))
  await expect(action).rejects.toBeInstanceOf(GroupSignerTimestampError)
  expect(snapshot()).toBe(before); expect(state.wraps).toBe(0); expect(state.published).toEqual([])
})

it('two successful roster updates in the same second retain distinct signed timestamps', async () => {
  const g = seed()
  await rotateGroupKey(common(g)); await rotateGroupKey(common(g))
  expect(state.published.filter(e => e.kind === 39101).map(e => e.created_at)).toEqual([1_700_000_000, 1_700_000_001])
  expect(state.keys.get('group')?.map(k => k.keyVersion)).toEqual([1, 2, 3])
})

it('an account change while signing prevents local commit and publication', async () => {
  const g = seed(); const before = snapshot()
  state.onSign = () => { state.owner = OTHER }
  await expect(updateGroupMetadata({ ...common(g), name: 'Changed' })).rejects.toThrow('AT_REST_IDENTITY_CHANGED')
  expect(snapshot()).toBe(before); expect(state.published).toEqual([])
})

it('a removal received while the signer is open is preserved', async () => {
  const g = seed()
  state.onSign = () => { state.groups.set('group', { ...state.groups.get('group')!, removed: true }) }
  await expect(updateGroupMetadata({ ...common(g), name: 'Changed' })).rejects.toThrow()
  expect(state.groups.get('group')).toMatchObject({ name: 'Original', removed: true })
  expect(state.published).toEqual([])
})

it('message counters received while signing survive a successful metadata update', async () => {
  const g = seed()
  state.onSign = () => { state.groups.set('group', { ...state.groups.get('group')!, unreadCount: 7, lastMessageAt: 900 }) }
  await updateGroupMetadata({ ...common(g), name: 'Changed' })
  expect(state.groups.get('group')).toMatchObject({ name: 'Changed', unreadCount: 7, lastMessageAt: 900 })
  expect(state.published.map(e => e.kind)).toEqual([39100])
})

it('a newer applied version arriving while signing prevents the stale local update', async () => {
  const g = seed()
  state.onSign = () => { useReplaceableSyncStore.getState().markApplied('group:39100', 1_700_000_100) }
  await expect(updateGroupMetadata({ ...common(g), name: 'Changed' })).rejects.toThrow()
  expect(state.groups.get('group')?.name).toBe('Original')
  expect(useReplaceableSyncStore.getState().applied['group:39100']).toBe(1_700_000_100)
  expect(state.published).toEqual([])
})
