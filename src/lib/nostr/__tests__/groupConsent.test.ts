import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import type { Group, GroupMember, GroupKey } from '../../../types/nostr'

const state = vi.hoisted(() => ({
  groups: new Map<string, Omit<Group, 'members'>>(),
  members: new Map<string, Array<GroupMember & { groupId: string; addedAt: number }>>(),
  keys: new Map<string, GroupKey[]>(),
  locked: false,
}))
vi.mock('../../db/database', () => ({
  getGroupById: async (id: string) => structuredClone(state.groups.get(id)),
  getMembersForGroup: async (id: string) => structuredClone(state.members.get(id) ?? []),
  getAllGroupKeys: async (id: string) => structuredClone(state.keys.get(id) ?? []),
  upsertGroup: async (group: Omit<Group, 'members'>) => { state.groups.set(group.groupId, structuredClone(group)) },
  upsertGroupMembers: async (members: Array<GroupMember & { groupId: string; addedAt: number }>) => {
    state.members.set(members[0].groupId, structuredClone(members))
  },
  replaceGroupMembers: async (id: string, members: Array<GroupMember & { groupId: string; addedAt: number }>) => {
    state.members.set(id, structuredClone(members))
  },
  upsertGroupKey: async (key: GroupKey) => { state.keys.set(key.groupId, [structuredClone(key)]) },
}))
vi.mock('../../crypto/encryptedStorage', () => ({
  createEncryptedStorage: () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} }),
  hasUnreadableBlob: () => state.locked,
}))

import * as database from '../../db/database'
import { confirmUnconfirmedGroup, stagePendingRoster, withGroupMutation } from '../groupConsent'
import { planInviteBootstrap, canApplyRosterUpdate, evaluateGroupSender } from '../groupMembershipTrust'
import { evaluateIncomingGroupKey } from '../groupKeyTrust'
import { encryptGroupMessage, decryptGroupMessage, parseGroupControl } from '../nip17Group'
import { useGroupStore } from '../../../store/groupStore'
import { groupReplaceableKey, useReplaceableSyncStore } from '../../../store/replaceableSyncStore'

const ADMIN = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
const ME = 'c'.repeat(64)
const KEY = 'd'.repeat(64)
const ID = 'consent-test'
const syncKey = groupReplaceableKey(ID, 39101)
const member = (pubkey: string, role: GroupMember['role'] = 'member'): GroupMember => ({ pubkey, role })
const initial = [member(ADMIN, 'admin'), member(ME), member(OTHER)]
const candidate = (createdAt: number, members: GroupMember[] = [member(ADMIN, 'admin'), member(ME)]) =>
  ({ senderPubkey: ADMIN, createdAt, members })

async function seedGroup(members = initial): Promise<void> {
  const group: Group = {
    groupId: ID, name: 'Test', groupType: 'small', access: 'closed', myRole: 'member',
    createdAt: 1, lastMessageAt: 1, unreadCount: 0, unconfirmed: true, members,
  }
  const { members: _members, ...record } = group
  await database.upsertGroup(record)
  await database.upsertGroupMembers(members.map(m => ({ ...m, groupId: ID, addedAt: 1 })))
  useGroupStore.getState().addGroup(group)
  useReplaceableSyncStore.getState().markApplied(syncKey, 10)
}

beforeEach(() => {
  state.groups.clear()
  state.members.clear()
  state.keys.clear()
  state.locked = false
  useGroupStore.setState({ groups: [], groupKeys: {}, groupMessages: {} })
  useReplaceableSyncStore.setState({ applied: {}, issued: {} })
})

describe('roster in attesa del consenso', () => {
  it('mantiene solo il candidato più recente senza attribuirgli autorità o avanzare la baseline', async () => {
    await seedGroup()
    expect(await stagePendingRoster(ID, candidate(30))).toBe(true)
    expect(await stagePendingRoster(ID, candidate(20, initial))).toBe(false)
    expect(await stagePendingRoster(ID, candidate(30, initial))).toBe(false)
    expect((await database.getMembersForGroup(ID)).map(m => m.pubkey)).toContain(OTHER)
    expect(useGroupStore.getState().groups[0].members.map(m => m.pubkey)).toContain(OTHER)
    expect(state.groups.get(ID)?.pendingRoster?.createdAt).toBe(30)
    expect(useReplaceableSyncStore.getState().applied[syncKey]).toBe(10)
  })

  it('la conferma adotta la rimozione arrivata mentre il consenso era in attesa', async () => {
    await seedGroup()
    await stagePendingRoster(ID, candidate(20))
    expect(await confirmUnconfirmedGroup(ID, ME)).toBe(true)
    expect((await database.getMembersForGroup(ID)).map(m => m.pubkey)).toEqual([ADMIN, ME])
    expect(useGroupStore.getState().groups[0]).toMatchObject({ unconfirmed: false, removed: false })
    expect(useGroupStore.getState().groups[0].members.map(m => m.pubkey)).toEqual([ADMIN, ME])
    expect(state.groups.get(ID)?.pendingRoster).toBeUndefined()
    expect(useReplaceableSyncStore.getState().applied[syncKey]).toBe(20)
  })

  it('un candidato può provenire soltanto da un admin del roster iniziale', async () => {
    await seedGroup()
    expect(await stagePendingRoster(ID, { ...candidate(20), senderPubkey: OTHER })).toBe(false)
    expect(state.groups.get(ID)?.pendingRoster).toBeUndefined()
  })

  it('rivaluta autore e baseline anche quando conferma un candidato persistito', async () => {
    await seedGroup()
    await stagePendingRoster(ID, candidate(20))
    useReplaceableSyncStore.getState().markApplied(syncKey, 30)
    await confirmUnconfirmedGroup(ID, ME)
    expect((await database.getMembersForGroup(ID)).map(m => m.pubkey)).toContain(OTHER)
    expect(useReplaceableSyncStore.getState().applied[syncKey]).toBe(30)
  })

  it('una baseline illeggibile non consente di confermare il gruppo', async () => {
    await seedGroup()
    await stagePendingRoster(ID, candidate(20))
    state.locked = true
    expect(await confirmUnconfirmedGroup(ID, ME)).toBe(false)
    expect(state.groups.get(ID)?.unconfirmed).toBe(true)
    expect((await database.getMembersForGroup(ID)).map(m => m.pubkey)).toContain(OTHER)
  })

  it('conserva la rimozione del titolare prima del consenso senza riabilitare l’invio', async () => {
    await seedGroup()
    await stagePendingRoster(ID, { ...candidate(20, [member(ADMIN, 'admin'), member(OTHER)]), removed: true })
    await confirmUnconfirmedGroup(ID, ME)
    expect(state.groups.get(ID)).toMatchObject({ unconfirmed: false, removed: true })
  })

  it('una conferma accodata non cambia dati o UI se l’identità è cambiata', async () => {
    await seedGroup()
    await stagePendingRoster(ID, candidate(20))
    expect(await confirmUnconfirmedGroup(ID, ME, () => false)).toBe(false)
    expect(state.groups.get(ID)?.unconfirmed).toBe(true)
    expect(state.groups.get(ID)?.pendingRoster?.createdAt).toBe(20)
    expect(useGroupStore.getState().groups[0].unconfirmed).toBe(true)
  })

  it('serializza aggiornamenti concorrenti e non lascia un lock dopo un errore', async () => {
    const order: number[] = []
    const first = withGroupMutation(ID, async () => { await Promise.resolve(); order.push(1); throw new Error('failed') })
    const second = withGroupMutation(ID, async () => { order.push(2) })
    await expect(first).rejects.toThrow('failed')
    await second
    await withGroupMutation(ID, async () => { order.push(3) })
    expect(order).toEqual([1, 2, 3])
  })
})

// Esegue l'handler effettivo di ChatLayout, senza montare React o copiare i suoi
// gate. Si sostituiscono soltanto persistenza e unwrap dell'envelope, mentre le
// decisioni di trust e la cifratura NIP-44 del roster sono reali.
function realChatHandler(currentOwner: () => string = () => ME, bufferPendingGroupEvent: (id: string, event: unknown) => void = () => {}): (event: unknown) => Promise<void> {
  const source = readFileSync('src/components/chat/ChatLayout.tsx', 'utf8')
  const onEvent = source.slice(source.indexOf('  onEventRef.current = async (event: Event) => {'),
    source.indexOf('\n  useEffect(() => {\n    // Reset dello stato in-memory'))
    .replace('onEventRef.current =', 'const handler =')
  const apply = source.slice(source.indexOf('  const applyAcceptedGroupKey = async ('),
    source.indexOf("\n  // Consenso esplicito dall'UI"))
  const js = ts.transpileModule(`${apply}\n${onEvent}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  const scope = {
    hasKey: false, loginMethod: 'nip07', publicKey: ME, isRemoteLogin: () => true,
    useAuthStore: { getState: () => ({ publicKey: currentOwner() }) },
    getMessageById: async () => undefined,
    unwrapGiftWrapAny: async (event: { decoded: unknown }) => event.decoded,
    useBlockStore: { getState: () => ({ isBlocked: () => false }) },
    useDeletedMessagesStore: { getState: () => ({ isDeletedBy: () => false }) },
    usePinnedMessagesStore: { getState: () => ({ applyPin: () => {} }) },
    KIND_CALL_MISSED_TRACE: 25056,
    useLeftGroupsStore: { getState: () => ({ isLeft: () => false }) },
    useContactsStore: { getState: () => ({ isContact: () => false }) },
    getGroupById: database.getGroupById, getMembersForGroup: database.getMembersForGroup,
    getAllGroupKeys: database.getAllGroupKeys, upsertGroup: database.upsertGroup,
    upsertGroupMembers: database.upsertGroupMembers, replaceGroupMembers: database.replaceGroupMembers,
    upsertGroupKey: database.upsertGroupKey,
    addGroup: useGroupStore.getState().addGroup, updateGroup: useGroupStore.getState().updateGroup,
    setGroupKey: () => {}, removePendingGroupInvitesForGroup: () => {},
    deletePendingGroupInvitesForGroup: async () => {}, flushPendingGroupEvents: () => {},
    bufferPendingGroupEvent, evaluateGroupSender,
    stagePendingRoster, withGroupMutation, planInviteBootstrap, canApplyRosterUpdate,
    evaluateIncomingGroupKey, useReplaceableSyncStore, groupReplaceableKey, decryptGroupMessage, parseGroupControl,
  }
  return new Function('scope', `with(scope){${js};return handler;}`)(scope)
}
function wrap(id: string, payload: unknown, createdAt: number) {
  return { id, kind: 1059, tags: [], decoded: {
    kind: 14, content: JSON.stringify(payload), senderPubkey: ADMIN, createdAt, rumorId: id,
  } }
}

describe('ingressi reali di ChatLayout e consenso', () => {
  it('i percorsi group_key e39101 non attribuiscono autorità al bootstrap non confermato', async () => {
    const handler = realChatHandler()
    await handler(wrap('initial', { type: 'group_invite', groupId: ID, groupName: 'Test', members: initial }, 10))
    expect(state.groups.get(ID)?.unconfirmed).toBe(true)
    await handler(wrap('key', { type: 'group_key', groupId: ID, keyHex: KEY, keyVersion: 1 }, 11))
    expect(state.keys.has(ID)).toBe(false)
    // Anche una chiave residua da una vecchia versione non deve aprire il gate.
    state.keys.set(ID, [{ groupId: ID, keyHex: KEY, keyVersion: 1 }])
    await handler({ kind: 39101, id: 'roster', pubkey: ADMIN, created_at: 12,
      tags: [['g', ID], ['d', ID]], content: encryptGroupMessage(JSON.stringify({ members: [member(OTHER, 'admin')] }), KEY) })
    expect((await database.getMembersForGroup(ID)).map(m => m.pubkey)).toEqual(initial.map(m => m.pubkey))
    expect(state.groups.get(ID)?.unconfirmed).toBe(true)
  })

  it('un invito Tipo A non riscrive il roster di un gruppo Tipo B', async () => {
    await seedGroup()
    const group = state.groups.get(ID)!
    state.groups.set(ID, { ...group, groupType: 'large', unconfirmed: false })
    const handler = realChatHandler()
    await handler(wrap('cross-type', { type: 'group_invite', groupId: ID, groupName: 'Changed',
      members: [member(OTHER, 'admin')] }, 20))
    expect(state.groups.get(ID)?.name).toBe('Test')
    expect((await database.getMembersForGroup(ID)).map(m => m.pubkey)).toEqual(initial.map(m => m.pubkey))
  })

  it('un evento accodato per A non muta il gruppo dopo il cambio di identità', async () => {
    let owner = ME
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const block = withGroupMutation(ID, () => gate)
    const handler = realChatHandler(() => owner)
    const pending = handler(wrap('initial', { type: 'group_invite', groupId: ID, groupName: 'Test', members: initial }, 10))
    await new Promise(resolve => setTimeout(resolve, 0))
    owner = OTHER
    release()
    await Promise.all([block, pending])
    expect(state.groups.size).toBe(0)
    expect(useGroupStore.getState().groups).toEqual([])
  })

  it('conserva via dispatch il roster più nuovo e lo adotta al consenso', async () => {
    const handler = realChatHandler()
    await handler(wrap('initial', { type: 'group_invite', groupId: ID, groupName: 'Test', members: initial }, 10))
    await handler(wrap('update', { type: 'group_invite', groupId: ID, groupName: 'Test', members: candidate(20).members }, 20))
    expect(state.groups.get(ID)?.pendingRoster?.createdAt).toBe(20)
    expect((await database.getMembersForGroup(ID)).map(m => m.pubkey)).toContain(OTHER)
    await confirmUnconfirmedGroup(ID, ME)
    expect((await database.getMembersForGroup(ID)).map(m => m.pubkey)).not.toContain(OTHER)
    await handler(wrap('old-legacy', { type: 'group_invite', groupId: ID, groupName: 'Test', members: initial }, 15))
    expect((await database.getMembersForGroup(ID)).map(m => m.pubkey)).not.toContain(OTHER)
  })
})


it('deferisce un mittente del roster candidato e lo rivaluta dopo il consenso reale', async () => {
  await seedGroup([member(ADMIN, 'admin'), member(ME)])
  await stagePendingRoster(ID, candidate(20, initial))
  const buffer = vi.fn()
  const handler = realChatHandler(() => ME, buffer)
  const event = { id: 'new-member-before-consent', kind: 1059, tags: [], decoded: {
    kind: 5, senderPubkey: OTHER, content: '', groupId: ID, createdAt: 21, rumorId: 'new-member',
  } }
  await handler(event)
  expect(buffer).toHaveBeenCalledWith(ID, event)
  await confirmUnconfirmedGroup(ID, ME)
  buffer.mockClear()
  await handler(event)
  expect(buffer).not.toHaveBeenCalled()
})

it('il listener reale di consenso svuota il buffer soltanto dopo il nuovo roster', async () => {
  await seedGroup([member(ADMIN, 'admin'), member(ME)])
  await stagePendingRoster(ID, candidate(20, initial))
  const source = readFileSync('src/components/chat/ChatLayout.tsx', 'utf8')
  const start = source.indexOf('  useEffect(() => useGroupStore.subscribe(')
  const code = source.slice(start, source.indexOf("\n  // Persiste una group key ACCETTATA", start))
  let unsubscribe = () => {}
  const flush = vi.fn((id: string) => {
    expect(state.members.get(id)?.map(m => m.pubkey)).toContain(OTHER)
    expect(state.groups.get(id)?.unconfirmed).toBe(false)
  })
  const scope = { useEffect: (fn: () => () => void) => { unsubscribe = fn() }, useGroupStore,
    useAuthStore: { getState: () => ({ publicKey: ME }) }, publicKey: ME, flushPendingGroupEvents: flush }
  new Function('scope', `with(scope){${ts.transpileModule(code, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText}}`)(scope)
  await confirmUnconfirmedGroup(ID, ME)
  expect(flush).toHaveBeenCalledExactlyOnceWith(ID)
  unsubscribe()
})
