import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import type { DecryptedMessage, Group } from '../../../types/nostr'
const { state } = vi.hoisted(() => ({ state: { key: null as CryptoKey | null, keyOwner: '', activeOwner: '', openGate: null as Promise<void> | null, deleteGate: null as Promise<void> | null, openHook: null as (() => void) | null, instances: new Map<string, any>() } }))
vi.mock('../../../store/authStore', () => ({ useAuthStore: { getState: () => ({ publicKey: state.activeOwner }) } }))
vi.mock('../../crypto/keys', () => ({ getDbKey: () => state.keyOwner === state.activeOwner ? state.key : null }))
// Only IndexedDB transport is replaced. Production database APIs, encryption,
// identity switching, overlay and write queue all execute unchanged.
vi.mock('dexie', () => {
  class Rows {
    rows = new Map<string, any>()
    constructor(private table: string) {}
    id(r: any) { return JSON.stringify(this.table === 'historyState' || this.table === 'drafts' ? r.key : this.table === 'conversationMeta' ? r.conversationId : this.table === 'groups' ? r.groupId : this.table === 'groupKeys' ? [r.groupId, r.keyVersion] : this.table === 'groupMembers' ? [r.groupId, r.pubkey] : this.table === 'pendingGroupInvites' ? [r.groupId, r.senderPubkey] : r.id) }
    async put(r: any) { this.rows.set(this.id(r), structuredClone(r)) }
    async bulkPut(rows: any[]) { for (const r of rows) await this.put(r) }
    async get(id: any) { const r = this.rows.get(JSON.stringify(id)); return r ? structuredClone(r) : undefined }
    async bulkGet(ids:any[]) {return Promise.all(ids.map(id=>this.get(id)))}
    async delete(id: any) { this.rows.delete(JSON.stringify(id)) }
    async bulkDelete(ids: any[]) { for (const id of ids) await this.delete(id) }
    async clear() { this.rows.clear() }
    async toArray() { return structuredClone([...this.rows.values()]) }
    filter(fn: (r: any) => boolean) { return this.query(fn) }
    field(row:any,field:string):any {return field.startsWith('[') ? field.slice(1,-1).split('+').map(k=>row[k]) : row[field===':id'?'id':field]}
    compare(a:any,b:any):number {if(Array.isArray(a)&&Array.isArray(b)){for(let i=0;i<Math.min(a.length,b.length);i++){const d=this.compare(a[i],b[i]);if(d)return d}return a.length-b.length} if(a===b)return 0;if(b===Infinity)return -1;if(a===Infinity)return 1;return a<b?-1:1}
    where(field: string) { return {
      equals: (value: any) => this.query((r: any) => this.compare(this.field(r,field),value)===0,field),
      between: (a:any,b:any,includeA=false,includeB=false)=>this.query((r:any)=>{const x=this.field(r,field);return this.compare(x,a)>(includeA?-1:0)&&this.compare(x,b)<(includeB?1:0)},field),
      belowOrEqual:(value:any)=>this.query((r:any)=>this.field(r,field)!==undefined && this.compare(this.field(r,field),value)<=0,field),
      above: (value: any) => this.query((r: any) => r[field === ':id' ? 'id' : field] > value),
    } }
    orderBy(field: string) { return {
      ...this.query(() => true),
      uniqueKeys: async () => [...new Set([...this.rows.values()].map(r => r[field]))],
    } }
    toCollection() { return { primaryKeys: async () => [...this.rows.keys()].map(k => JSON.parse(k)) } }
    query(fn: (r: any) => boolean,field='id') {
      let limit = Infinity,reverse=false,offset=0
      let extra=(_r:any)=>true
      const selected = () => [...this.rows.values()].filter(fn).filter(r=>extra(r)).sort((a,b)=>(reverse?-1:1)*this.compare(this.field(a,field),this.field(b,field))).slice(offset,offset+limit)
      return {
        limit(count: number) { limit = count; return this },
        offset(count:number){offset=count;return this},
        filter(fn:(r:any)=>boolean) {const prev=extra;extra=(r:any)=>prev(r)&&fn(r);return this},
        reverse() {reverse=!reverse;return this},clone(){return this},count:async()=>selected().length,primaryKeys:async()=>selected().map(r=>JSON.parse(this.id(r))),
        toArray: async () => structuredClone(selected()), first: async () => structuredClone(selected()[0]),
        sortBy: async (field: string) => structuredClone(selected().sort((a, b) => a[field] - b[field])),
        delete: async () => { for (const r of selected()) this.rows.delete(this.id(r)) },
        modify: async (update: any) => { for (const r of selected()) { if (typeof update === 'function') update(r); else Object.assign(r, update) } },
      }
    }
  }
  class FakeDexie {
    [key: string]: any
    static vip<T>(fn:()=>T):T{return fn()}
    static waitFor<T>(promise:Promise<T>):Promise<T>{return promise}
    static minKey=-Infinity
    static maxKey=Infinity
    static async exists() { return false }
    static async delete() { if (state.deleteGate) await state.deleteGate }
    constructor(public name: string) { state.instances.set(name, this) }
    version() { return { stores: (tables: Record<string, string>) => { for (const t of Object.keys(tables)) this[t] ??= new Rows(t) } } }
    on() {}
    isOpen() { return !state.openGate }
    async open() { await state.openGate; state.openHook?.() }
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
  expect(await database.getConversationSummaries()).toEqual([{ lastMessage: m, unreadCount: 0, hasOwnMessage: true }])
})

it('search pages raw history, retains newest matches and finds legacy rows without timestamps', async () => {
  const raw = state.instances.get('nostr-chat-v1-' + A)
  await raw.messages.clear()
  await raw.messages.bulkPut([
    ...Array.from({ length: 1001 }, (_, i) => ({ ...message('row-' + String(i).padStart(4, '0')), createdAt: i })),
    { ...message('legacy'), createdAt: undefined, content: 'legacy missing date' },
  ])
  vi.spyOn(raw.messages, 'toArray').mockRejectedValue(new Error('Unbounded full table read'))
  expect((await database.searchMessages('secret', { limit: 3 })).map(m => m.createdAt)).toEqual([1000, 999, 998])
  expect((await database.searchMessages('missing date')).map(m => m.id)).toEqual(['legacy'])
  expect((await database.searchMessages('row-0001')).map(m => m.id)).toEqual(['row-0001'])
})

it('search cancellation prevents publishing a stale batch', async () => {
  const controller = new AbortController()
  const searching = database.searchMessages('secret', { signal: controller.signal })
  controller.abort()
  await expect(searching).rejects.toMatchObject({ name: 'AbortError' })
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

it('deleting an inactive identity cancels its still-opening DB before delete', async () => {
  let resume!: () => void
  state.openGate = new Promise(r => { resume = r })
  const opening = database.openDbForIdentity(B)
  const deletion = database.deleteIdentityDb(B)
  resume()
  await expect(opening).rejects.toThrow('DB_OPEN_CANCELLED')
  await deletion
  state.openGate = null
})

it('rejects an open when deletion starts between open resolution and activation', async () => {
  let resume!: () => void
  let deletion!: Promise<void>
  state.openGate = new Promise(r => { resume = r })
  // Two microtask hops put the deletion *after* the open continuation that
  // performs the lifecycle/generation checks, but keep beginDeletion before the
  // activation check. This isolates the isDeleting(name) guard: removing it
  // makes the opening resolve instead of rejecting.
  state.openHook = () => queueMicrotask(() => queueMicrotask(() => {
    deletion = database.deleteIdentityDb(B)
  }))
  const opening = database.openDbForIdentity(B)
  resume()
  await expect(opening).rejects.toThrow('DB_OPEN_CANCELLED')
  await deletion
  state.openGate = null
  state.openHook = null
})

it('keeps the deletion gate closed until the last concurrent delete finishes', async () => {
  let resume!: () => void
  state.deleteGate = new Promise(r => { resume = r })
  const first = database.deleteIdentityDb(A)
  const second = database.deleteIdentityDb(A)
  await expect(database.openDbForIdentity(A)).rejects.toThrow('DB_OPEN_CANCELLED')
  resume()
  await Promise.all([first, second])
  state.deleteGate = null
  // The last delete released the gate; a fresh open is allowed again.
  await database.openDbForIdentity(A)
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

it('a one-row around window keeps a large deferred overlay bounded', async()=> {
  for(let i=0;i<350;i++) await database.saveMessage({...message('overlay-'+String(i).padStart(3,'0')),createdAt:i,isOwn:false})
  const page=await database.getMessageHistoryPage('peer',{aroundId:'overlay-175',limit:1})
  expect(page.messages.map(m=>m.id)).toEqual(['overlay-175'])
  expect(page.hasOlder).toBe(true);expect(page.hasNewer).toBe(true)
  expect((await database.getMessageHistoryPage('peer')).messages).toHaveLength(100)
})
it('deleting the final persisted preview removes its metadata without materializing history',async()=>{
  await unlock();await database.saveMessage(message('last'))
  expect((await database.getConversationSummary('peer'))?.lastMessage.id).toBe('last')
  await database.deleteMessageById('last')
  expect(await database.getConversationSummary('peer')).toBeUndefined()
  expect(await database.getMessageHistoryPage('peer')).toMatchObject({messages:[],hasOlder:false,hasNewer:false})
})
it('a deferred update replaces its persisted cursor when checking older/newer pages',async()=>{
  await unlock()
  for(let i=0;i<3;i++)await database.saveMessage({...message('row'+i),createdAt:i,isOwn:false})
  const {pauseAtRestWrites}=await import('../atRestPolicy')
  const release=await pauseAtRestWrites(A)
  try {
  await database.saveMessage({...message('row1'),createdAt:99,isOwn:false,content:'new unsaved revision'})
  const old=await database.getMessageHistoryPage('peer',{before:{time:50,id:'x'}})
  expect(old.messages.map(m=>m.id)).toEqual(['row0','row2']);expect(old.hasNewer).toBe(true)
  const latest=await database.getMessageHistoryPage('peer',{limit:1})
  expect(latest.messages[0].content).toBe('new unsaved revision')
  expect(latest.hasNewer).toBe(false)
  } finally {release()}
})

it('expiry removes old off-page history in bounded batches and repairs summaries',async()=>{
  await unlock()
  for(let i=0;i<450;i++) await database.saveMessage({...message('expired-'+String(i).padStart(3,'0')),createdAt:i,expiresAt:1})
  await database.saveMessage({...message('kept'),createdAt:1000,isOwn:false})
  expect(await database.purgeExpiredMessageHistory(A)).toBe(450)
  expect((await database.getMessageHistoryPage('peer')).messages.map(m=>m.id)).toEqual(['kept'])
  expect((await database.getConversationSummaries())[0].unreadCount).toBe(1)
})
it('expiry respects a newer deferred TTL and cancels an expired unsaved row',async()=>{
  await unlock();await database.saveMessage({...message('extended'),expiresAt:1})
  const {pauseAtRestWrites}=await import('../atRestPolicy');const release=await pauseAtRestWrites(A)
  try {
    await database.saveMessage({...message('extended'),expiresAt:4_000_000_000})
    await database.saveMessage({...message('expired-unsaved'),expiresAt:1})
    expect(await database.purgeExpiredMessageHistory(A)).toBe(1)
    expect((await database.getMessageById('extended'))?.expiresAt).toBe(4_000_000_000)
    expect(await database.getMessageById('expired-unsaved')).toBeUndefined()
  } finally {release()}
})

it('before the first sent message the separator follows the session badge across indexed and deferred rows',async()=>{
  await unlock()
  for(let i=0;i<300;i++)await database.saveMessage({...message('badge-'+i),createdAt:i,isOwn:false})
  expect((await database.getConversationHistoryBoundary('peer',3))?.firstUnreadId).toBe('badge-297')
  expect((await database.getConversationHistoryBoundary('peer',0))?.firstUnreadId).toBeUndefined()
  const {pauseAtRestWrites}=await import('../atRestPolicy');const release=await pauseAtRestWrites(A)
  try {
    await database.saveMessage({...message('badge-299'),createdAt:-1,isOwn:false})
    await database.saveMessage({...message('badge-new'),createdAt:500,isOwn:false})
    expect((await database.getConversationHistoryBoundary('peer',3))?.firstUnreadId).toBe('badge-297')
    expect((await database.getConversationHistoryBoundary('peer',1))?.firstUnreadId).toBe('badge-new')
    expect((await database.getConversationHistoryBoundary('peer',999))?.firstUnreadId).toBe('badge-299')
  } finally {release()}
})

it('searchMessages matches decrypted attachment filenames and skips encrypted ciphertext when locked', async () => {
  await unlock()
  const doc: DecryptedMessage = {
    ...message('doc-1'),
    content: '',
    mediaType: 'file',
    mediaName: 'invoice-2026.pdf',
  }
  await database.saveMessage(doc)
  expect((await database.searchMessages('invoice')).map(m => m.id)).toEqual(['doc-1'])
  expect((await database.searchMessages('2026.pdf')).map(m => m.id)).toEqual(['doc-1'])

  state.key = null
  state.keyOwner = ''
  expect(await database.searchMessages('enc:')).toEqual([])
  expect(await database.searchMessages('invoice')).toEqual([])
})

it('drafts are stored encrypted at rest and never written in plaintext when locked', async () => {
  useAtRestStore.setState({ richiesta: true, plaintextOptIn: true })
  expect(await database.saveDraft('peer', 'never plaintext')).toBe(false)
  const raw = state.instances.get('nostr-chat-v1-' + A)
  expect(await raw.drafts.toArray()).toEqual([])

  await unlock()
  expect(await database.saveDraft('peer', 'bozza segreta')).toBe(true)
  const stored = await raw.drafts.get('peer')
  expect(typeof stored?.content).toBe('string')
  expect(stored.content.startsWith('enc:')).toBe(true)
  expect(stored.content).not.toContain('bozza segreta')
  expect(await database.getDraft('peer')).toBe('bozza segreta')

  await database.saveDraft('peer', '')
  expect(await raw.drafts.get('peer')).toBeUndefined()
  expect(await database.getDraft('peer')).toBe('')
})

it('deleting a draft during WebCrypto encryption prevents resurrecting it', async () => {
  await unlock()
  let entered!: () => void, resume!: () => void
  const started = new Promise<void>(r => { entered = r }), pause = new Promise<void>(r => { resume = r })
  const original = crypto.subtle.encrypt.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(async (...args) => { entered(); await pause; return original(...args) })
  const saving = database.saveDraft('peer', 'stale draft')
  await started
  await database.deleteDraft('peer')
  resume()
  expect(await saving).toBe(false)
  expect(await database.getDraft('peer')).toBe('')
})

it('drafts are cleaned up on conversation delete, group delete, clearAllDrafts, deleteAllData and isolated by account', async () => {
  await unlock()
  await database.saveDraft('peer', 'dm draft')
  await database.saveDraft('group:g', 'group draft')
  await database.deleteMessagesByConversation('peer')
  expect(await database.getDraft('peer')).toBe('')
  expect(await database.getDraft('group:g')).toBe('group draft')

  await database.deleteGroup('g')
  expect(await database.getDraft('group:g')).toBe('')

  await database.saveDraft('peer', 'for clearAllDrafts')
  await database.clearAllDrafts()
  expect(await database.getDraft('peer')).toBe('')

  await database.saveDraft('peer', 'for deleteAllData')
  await database.deleteAllData()
  expect(await database.getDraft('peer')).toBe('')

  await database.saveDraft('peer', 'account A only')
  const rawA = state.instances.get('nostr-chat-v1-' + A)
  const storedA = await rawA.drafts.get('peer')
  expect(storedA?.content?.startsWith('enc:')).toBe(true)
  expect(await database.getAllDrafts()).toEqual({ peer: 'account A only' })
  await select(B); await unlock(B, 2)
  expect(await database.getDraft('peer')).toBe('')
  expect(await database.getAllDrafts()).toEqual({})
  const rawB = state.instances.get('nostr-chat-v1-' + B)
  expect(await rawB.drafts.toArray()).toEqual([])
  // Even if account A's ciphertext were copied into account B's table, B's key cannot decrypt it.
  await rawB.drafts.put(storedA)
  expect(await database.getDraft('peer')).toBe('')
  expect(await database.getAllDrafts()).toEqual({})
  state.key = null
  expect(await database.getAllDrafts()).toEqual({})
})

it('scopes getMessageByRumorId and getPendingRepliesForRumorId by conversationId (S-02)', async () => {
  await select(A)
  await unlock(A, 1)
  const sharedRumor = 'r'.repeat(64)
  await database.saveMessage({ ...message('m1', 'conv-1'), rumorId: sharedRumor, content: 'first conv' })
  await database.saveMessage({ ...message('m2', 'conv-2'), rumorId: sharedRumor, content: 'second conv' })
  await database.saveMessage({ ...message('r1', 'conv-1'), replyToId: sharedRumor, content: 'reply 1' })
  await database.saveMessage({ ...message('r2', 'conv-2'), replyToId: sharedRumor, content: 'reply 2' })

  const found1 = await database.getMessageByRumorId(sharedRumor, 'conv-1')
  const found2 = await database.getMessageByRumorId(sharedRumor, 'conv-2')
  const missing = await database.getMessageByRumorId(sharedRumor, 'conv-3')
  expect(found1?.content).toBe('first conv')
  expect(found2?.content).toBe('second conv')
  expect(missing).toBeUndefined()

  const pending1 = await database.getPendingRepliesForRumorId(sharedRumor, 'conv-1')
  const pending2 = await database.getPendingRepliesForRumorId(sharedRumor, 'conv-2')
  expect(pending1.map((m) => m.id)).toEqual(['r1'])
  expect(pending2.map((m) => m.id)).toEqual(['r2'])
})
