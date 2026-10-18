import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import type { DecryptedMessage, Group } from '../../../types/nostr'
const { state } = vi.hoisted(() => ({ state: { key: null as CryptoKey | null, keyOwner: '', activeOwner: '', openGate: null as Promise<void> | null, instances: new Map<string, any>() } }))
vi.mock('../../../store/authStore', () => ({ useAuthStore: { getState: () => ({ publicKey: state.activeOwner }) } }))
vi.mock('../../crypto/keys', () => ({ getDbKey: () => state.keyOwner === state.activeOwner ? state.key : null }))
// Only IndexedDB transport is replaced. Production database APIs, encryption,
// identity switching, overlay and write queue all execute unchanged.
vi.mock('dexie', () => {
  class Rows {
    rows = new Map<string, any>()
    constructor(private table: string) {}
    id(r: any) { return JSON.stringify(this.table === 'groups' ? r.groupId : this.table === 'groupKeys' ? [r.groupId, r.keyVersion] : this.table === 'groupMembers' ? [r.groupId, r.pubkey] : this.table === 'pendingGroupInvites' ? [r.groupId, r.senderPubkey] : r.id) }
    async put(r: any) { this.rows.set(this.id(r), structuredClone(r)) }
    async bulkPut(rows: any[]) { for (const r of rows) await this.put(r) }
    async get(id: any) { const r = this.rows.get(JSON.stringify(id)); return r ? structuredClone(r) : undefined }
    async delete(id: any) { this.rows.delete(JSON.stringify(id)) }
    async bulkDelete(ids: any[]) { for (const id of ids) await this.delete(id) }
    async clear() { this.rows.clear() }
    async toArray() { return structuredClone([...this.rows.values()]) }
    filter(fn: (r: any) => boolean) { return this.query(fn) }
    where(field: string) { return { equals: (value: any) => this.query((r: any) => r[field] === value) } }
    orderBy(field: string) { return { uniqueKeys: async () => [...new Set([...this.rows.values()].map(r => r[field]))] } }
    toCollection() { return { primaryKeys: async () => [...this.rows.keys()].map(k => JSON.parse(k)) } }
    query(fn: (r: any) => boolean) {
      const selected = () => [...this.rows.values()].filter(fn)
      return {
        toArray: async () => structuredClone(selected()), first: async () => structuredClone(selected()[0]),
        sortBy: async (field: string) => structuredClone(selected().sort((a, b) => a[field] - b[field])),
        delete: async () => { for (const r of selected()) this.rows.delete(this.id(r)) },
        modify: async (update: any) => { for (const r of selected()) { if (typeof update === 'function') update(r); else Object.assign(r, update) } },
      }
    }
  }
  class FakeDexie {
    [key: string]: any
    static async exists() { return false }
    static async delete() {}
    constructor(public name: string) { state.instances.set(name, this) }
    version() { return { stores: (tables: Record<string, string>) => { for (const t of Object.keys(tables)) this[t] ??= new Rows(t) } } }
    on() {}
    isOpen() { return !state.openGate }
    async open() { await state.openGate }
    close() {}
    async transaction(...args: any[]) { return args[args.length - 1]() }
  }
  return { default: FakeDexie }
})
import * as database from '../database'
import { drainDeferredWritesForTest, setDeferredWriteOwner, flushDeferredWrites, deferredWriteCount } from '../atRestPolicy'
import { useAtRestStore } from '../../../store/atRestStore'
const A = 'a'.repeat(64), B = 'b'.repeat(64)
const message = (id: string, conversationId = 'peer'): DecryptedMessage => ({ id, conversationId, senderPubkey: A, content: 'secret ' + id, createdAt: 1, isOwn: true })
const group: Omit<Group, 'members'> = { groupId: 'g', name: 'Private group', groupType: 'small', access: 'closed', myRole: 'member', createdAt: 1, lastMessageAt: 1, unreadCount: 0, unconfirmed: true }
async function select(owner: string) { state.activeOwner = owner; await database.openDbForIdentity(owner); setDeferredWriteOwner(owner) }
async function unlock(owner = A, byte = 1) {
  state.key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(byte), 'AES-GCM', false, ['encrypt', 'decrypt'])
  state.keyOwner = owner; await flushDeferredWrites()
}
beforeEach(async () => {
  drainDeferredWritesForTest(); await database.closeDb(); state.key = null; state.keyOwner = ''; await select(A)
  useAtRestStore.setState({ richiesta: true, plaintextOptIn: false })
})
afterEach(() => { drainDeferredWritesForTest(); vi.restoreAllMocks() })
it('deferred groups and keys are readable immediately and newer bootstrap replaces prior snapshot', async () => {
  await database.upsertGroup(group)
  expect((await database.getGroupById('g'))?.name).toBe('Private group')
  await database.upsertGroup({ ...group, name: 'Latest group', pendingRoster: { senderPubkey: A, createdAt: 2, members: [{ pubkey: A, role: 'admin' }] } })
  await database.upsertGroupKey({ groupId: 'g', keyVersion: 2, keyHex: '02'.repeat(32) })
  expect((await database.getCurrentGroupKey('g'))?.keyVersion).toBe(2)
  await database.incrementGroupUnread('g')
  expect((await database.getGroupById('g'))?.unreadCount).toBe(1)
  await unlock()
  expect((await database.getGroupById('g'))?.pendingRoster?.members).toEqual([{ pubkey: A, role: 'admin' }])
  expect((await database.getGroupById('g'))?.name).toBe('Latest group')
  expect((await database.getCurrentGroupKey('g'))?.keyHex).toBe('02'.repeat(32))
})
it.each(['message', 'conversation', 'all', 'group'] as const)('deleting %s cancels queued saves permanently', async (kind) => {
  const m = { ...message('m'), ...(kind === 'group' ? { groupId: 'g' } : {}) }
  await database.saveMessage(m)
  expect(await database.getMessageById('m')).toEqual(m)
  if (kind === 'message') await database.deleteMessageById('m')
  if (kind === 'conversation') await database.deleteMessagesByConversation('peer')
  if (kind === 'all') await database.deleteAllMessages()
  if (kind === 'group') await database.deleteGroup('g')
  await unlock()
  expect(await database.getMessageById('m')).toBeUndefined()
  expect(await database.existsById('m')).toBe(false)
})
it('account B cannot flush or read A queued message, which resumes with A key', async () => {
  await database.saveMessage(message('A-message'))
  await select(B); await unlock(B, 2)
  expect(await database.getMessageById('A-message')).toBeUndefined()
  expect(deferredWriteCount()).toBe(0)
  await select(A)
  expect(deferredWriteCount()).toBe(1)
  await unlock()
  expect((await database.getMessageById('A-message'))?.content).toBe('secret A-message')
})
it('deletion during WebCrypto encryption invalidates the active write', async () => {
  await database.saveMessage(message('m'))
  let entered!: () => void, resume!: () => void
  const started = new Promise<void>(r => { entered = r }), pause = new Promise<void>(r => { resume = r })
  const original = crypto.subtle.encrypt.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => { entered(); await pause; return original(...args) })
  const flushing = unlock(); await started
  await database.deleteMessageById('m'); resume(); await flushing
  expect(await database.getMessageById('m')).toBeUndefined()
})
it('search, media and sidebar summaries include the same unsaved in-memory message as the chat', async () => {
  const m = { ...message('m'), mediaType: 'image' as const, mediaUrl: 'https://example.com/a.jpg' }
  await database.saveMessage(m)
  expect(await database.searchMessages('secret')).toEqual([m])
  expect(await database.getMediaMessages()).toEqual([m])
  expect((await database.getConversationSummaries())[0]?.lastMessage).toEqual(m)
  expect(await database.getLatestMessagePerConversation()).toEqual([m])
})

it('a queued backup cannot restore into another account or resurrect data after deletion', async () => {
  await database.restoreCanonicalTables({ messages: [message('backup')], groups: [], group_members: [], group_keys: [] })
  await select(B); await unlock(B, 2)
  expect(await database.getMessageById('backup')).toBeUndefined()
  await select(A); await database.deleteAllMessages(); await unlock()
  expect(await database.getMessageById('backup')).toBeUndefined()
})
it('restore strips foreign candidate metadata and skips malformed pending roster', async () => {
  await unlock()
  await database.restoreCanonicalTables({ messages: [], groups: [
    { ...group, pendingRoster: { senderPubkey: A, createdAt: 2, members: [{ pubkey: A, role: 'admin' }], name: 'must not persist in candidate', picture: 'private-url' } } as any,
    { ...group, groupId: 'bad', pendingRoster: { senderPubkey: A, createdAt: 2, members: 'invalid' } } as any,
  ], group_members: [], group_keys: [] })
  expect((await database.getGroupById('g'))?.pendingRoster).toEqual({ senderPubkey: A, createdAt: 2, members: [{ pubkey: A, role: 'admin' }] })
  expect(await database.getGroupById('bad')).toBeUndefined()
})

it('a message arriving while B database opens remains owned by still-active A', async () => {
  await database.openDbForIdentity(B) // setAuth has not yet activated B
  await database.saveMessage(message('during-switch'))
  await select(B); await unlock(B, 2)
  expect(await database.getMessageById('during-switch')).toBeUndefined()
  await select(A); await unlock()
  expect((await database.getMessageById('during-switch'))?.content).toBe('secret during-switch')
})

it('opening B keeps A database selected until atomic activation, and cancelled opens never activate', async () => {
  let resume!: () => void
  state.openGate = new Promise(r => { resume = r })
  const activate = vi.fn(() => { state.activeOwner = B; setDeferredWriteOwner(B) })
  let current = true
  const opening = database.openDbForIdentity(B, activate, () => current)
  await database.saveMessage(message('while-opening'))
  expect((await database.getMessageById('while-opening'))?.senderPubkey).toBe(A)
  current = false; resume()
  await expect(opening).rejects.toThrow('DB_OPEN_CANCELLED')
  expect(activate).not.toHaveBeenCalled()
  state.openGate = null; await unlock()
  expect((await database.getMessageById('while-opening'))?.content).toBe('secret while-opening')
})


it('key-ready sweeps all legacy sensitive fields, preserves existing ciphertext and leaves indexes unchanged', async () => {
  await database.restoreTables({ messages: [{ ...message('legacy'), mediaUrl: 'private-url', replyToContent: 'private-reply', mediaKey: '01'.repeat(32), mediaNonce: '02'.repeat(12) }],
    groups: [group], groupMembers: [], groupKeys: [{ groupId: 'g', keyVersion: 1, keyHex: '03'.repeat(32) }] })
  const rawDb = state.instances.get('nostr-chat-v1-' + A)
  await rawDb.pendingGroupInvites.put({ groupId: 'g', senderPubkey: B, keyHex: '04'.repeat(32), keyVersion: 1, receivedAt: 1 })
  await unlock()
  await database.saveMessage(message('already-encrypted'))
  const originalCiphertext = (await rawDb.messages.get('already-encrypted')).content
  const { flushDbKeyReady } = await import('../../crypto/dbKeyEvents')
  flushDbKeyReady()
  await vi.waitFor(async () => expect((await rawDb.pendingGroupInvites.get(['g', B])).keyHex).toMatch(/^enc:/))
  const raw = (await database.dumpAllTables()).messages.find((row: any) => row.id === 'legacy') as any
  for (const field of ['content', 'mediaUrl', 'replyToContent', 'mediaKey', 'mediaNonce']) expect(raw[field]).toMatch(/^enc:/)
  expect(raw.conversationId).toBe('peer'); expect(raw.senderPubkey).toBe(A)
  expect((await rawDb.groups.get('g')).name).toMatch(/^enc:/)
  expect((await rawDb.groupKeys.get(['g', 1])).keyHex).toMatch(/^enc:/)
  expect((await rawDb.messages.get('already-encrypted')).content).toBe(originalCiphertext)
  expect((await database.getMessageById('legacy'))?.content).toBe('secret legacy')
  expect((await database.getPendingGroupInvites())[0].keyHex).toBe('04'.repeat(32))
  expect(await database.sweepLegacyPlaintext()).toBe(0)
})

it.each(['delete', 'update', 'switch', 'key-loss', 'opt-out'] as const)('legacy sweep cannot clobber %s during WebCrypto', async action => {
  await database.restoreTables({ messages: [message('legacy-race')], groups: [], groupMembers: [], groupKeys: [] })
  await unlock()
  const rawA = state.instances.get('nostr-chat-v1-' + A)
  let entered!: () => void, resume!: () => void
  const started = new Promise<void>(r => { entered = r }), pause = new Promise<void>(r => { resume = r })
  const original = crypto.subtle.encrypt.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => { entered(); await pause; return original(...args) })
  const sweeping = database.sweepLegacyPlaintext(); await started
  let paused: Promise<() => void> | undefined
  if (action === 'delete') await database.deleteMessageById('legacy-race')
  if (action === 'update') await database.saveMessage({ ...message('legacy-race'), content: 'newer local version' })
  if (action === 'switch') { await select(B); await unlock(B, 2) }
  if (action === 'key-loss') state.key = null
  if (action === 'opt-out') {
    const { pauseAtRestWrites } = await import('../atRestPolicy')
    paused = pauseAtRestWrites(A)
  }
  resume(); await sweeping
  if (paused) { const release = await paused; await database.rewriteAllPlaintext(); useAtRestStore.setState({ richiesta: false }); release() }
  const raw = await rawA.messages.get('legacy-race')
  if (action === 'delete') expect(raw).toBeUndefined()
  else if (action === 'update') expect((await database.getMessageById('legacy-race'))?.content).toBe('newer local version')
  else expect(raw.content).toBe('secret legacy-race')
  if (action === 'switch') expect(await database.getMessageById('legacy-race')).toBeUndefined()
})

it('legacy sweep honors encryption opt-out and failed encryption leaves original rows intact', async () => {
  await database.restoreTables({ messages: [message('legacy-failure')], groups: [], groupMembers: [], groupKeys: [] })
  await unlock()
  useAtRestStore.setState({ richiesta: false })
  expect(await database.sweepLegacyPlaintext()).toBe(0)
  useAtRestStore.setState({ richiesta: true })
  vi.spyOn(crypto.subtle, 'encrypt').mockRejectedValueOnce(new Error('encryption unavailable'))
  await expect(database.sweepLegacyPlaintext()).rejects.toThrow('encryption unavailable')
  expect((await state.instances.get('nostr-chat-v1-' + A).messages.get('legacy-failure')).content).toBe('secret legacy-failure')
})
