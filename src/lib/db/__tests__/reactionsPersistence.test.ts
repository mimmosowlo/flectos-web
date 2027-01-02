import { beforeEach, describe, expect, it, vi } from 'vitest'

const { state } = vi.hoisted(() => ({
  state: {
    key: null as CryptoKey | null,
    activeOwner: 'a'.repeat(64),
    instances: new Map<string, any>(),
  },
}))

vi.mock('../../../store/authStore', () => ({
  useAuthStore: { getState: () => ({ publicKey: state.activeOwner }) },
}))
vi.mock('../../crypto/keys', () => ({
  getDbKey: () => state.key,
}))
vi.mock('dexie', () => {
  class Rows {
    rows = new Map<string, any>()
    constructor(private table: string) {}
    id(r: any) {
      if (this.table === 'reactions') return JSON.stringify([r.rumorId, r.context, r.senderPubkey])
      if (this.table === 'historyState' || this.table === 'drafts') return JSON.stringify(r.key)
      if (this.table === 'conversationMeta') return JSON.stringify(r.conversationId)
      if (this.table === 'groups') return JSON.stringify(r.groupId)
      if (this.table === 'groupKeys') return JSON.stringify([r.groupId, r.keyVersion])
      if (this.table === 'groupMembers') return JSON.stringify([r.groupId, r.pubkey])
      if (this.table === 'pendingGroupInvites') return JSON.stringify([r.groupId, r.senderPubkey])
      return JSON.stringify(r.id ?? r.callId)
    }
    async put(r: any) { this.rows.set(this.id(r), structuredClone(r)) }
    async bulkPut(rows: any[]) { for (const r of rows) await this.put(r) }
    async get(id: any) { const r = this.rows.get(JSON.stringify(id)); return r ? structuredClone(r) : undefined }
    async bulkGet(ids: any[]) { return Promise.all(ids.map((id) => this.get(id))) }
    async delete(id: any) { this.rows.delete(JSON.stringify(id)) }
    async bulkDelete(ids: any[]) { for (const id of ids) await this.delete(id) }
    async clear() { this.rows.clear() }
    async toArray() { return structuredClone([...this.rows.values()]) }
    filter(fn: (r: any) => boolean) { return this.query(fn) }
    field(row: any, field: string) {
      return field.startsWith('[') ? field.slice(1, -1).split('+').map((k) => row[k]) : row[field === ':id' ? 'id' : field]
    }
    where(field: string) {
      return {
        equals: (value: any) => this.query((r: any) => JSON.stringify(this.field(r, field)) === JSON.stringify(value)),
        belowOrEqual: (value: any) => this.query((r: any) => this.field(r, field) !== undefined && this.field(r, field) <= value),
        above: (value: any) => this.query((r: any) => r[field === ':id' ? 'id' : field] > value),
      }
    }
    orderBy() { return this.query(() => true) }
    toCollection() { return { primaryKeys: async () => [...this.rows.keys()].map((k) => JSON.parse(k)) } }
    query(fn: (r: any) => boolean) {
      const self = this
      const selected = () => [...self.rows.values()].filter(fn)
      return {
        limit() { return this },
        filter(extra: (r: any) => boolean) { return this.clone(extra) },
        clone(extra?: (r: any) => boolean) {
          const prev = selected
          const next = () => prev().filter(extra ?? (() => true))
          return {
            toArray: async () => structuredClone(next()),
            delete: async () => { for (const r of next()) self.rows.delete(self.id(r)) },
            modify: async (update: any) => { for (const r of next()) { if (typeof update === 'function') update(r); else Object.assign(r, update) } },
          }
        },
        toArray: async () => structuredClone(selected()),
        delete: async () => { for (const r of selected()) self.rows.delete(self.id(r)) },
        modify: async (update: any) => { for (const r of selected()) { if (typeof update === 'function') update(r); else Object.assign(r, update) } },
      }
    }
  }
  class FakeDexie {
    [key: string]: any
    static vip<T>(fn: () => T): T { return fn() }
    static async exists() { return false }
    static async delete() {}
    constructor(public name: string) { state.instances.set(name, this) }
    version() {
      return {
        stores: (tables: Record<string, string>) => {
          for (const t of Object.keys(tables)) this[t] ??= new Rows(t)
        },
      }
    }
    on() {}
    async open() { return this }
    close() {}
    async transaction(...args: any[]) { return args[args.length - 1]() }
  }
  return { default: FakeDexie }
})

import {
  deleteAllData,
  deleteReaction,
  dumpCanonicalTables,
  getAllReactions,
  restoreCanonicalTables,
  saveReaction,
  openDbForIdentity,
} from '../database'
import { useReactionStore } from '../../../store/reactionStore'
import { contestoDm, contestoGruppo } from '../../chat/contestoReazione'

const ME = 'a'.repeat(64)
const PEER = 'b'.repeat(64)

describe('reactions persistence (Dexie v8 + Backup v2 + FL-23)', () => {
  beforeEach(async () => {
    state.activeOwner = ME
    state.key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
    await openDbForIdentity(ME)
    await deleteAllData()
    useReactionStore.getState().reset()
  })

  it('encrypts emoji at-rest, enforces LWW, and isolates FL-23 contexts', async () => {
    await saveReaction({ rumorId: 'r1', context: contestoDm(PEER), senderPubkey: PEER, emoji: '👍', ts: 100 })
    // Older timestamp must not overwrite newer one.
    await saveReaction({ rumorId: 'r1', context: contestoDm(PEER), senderPubkey: PEER, emoji: '👎', ts: 90 })
    // Same rumorId in group context stays separate (FL-23).
    await saveReaction({ rumorId: 'r1', context: contestoGruppo('grp1'), senderPubkey: PEER, emoji: '🔥', ts: 105 })

    const rawDb = state.instances.get(`nostr-chat-v1-${ME}`)
    const stored = [...rawDb.reactions.rows.values()]
    expect(stored).toHaveLength(2)
    expect(stored.every((r: any) => String(r.emoji).startsWith('enc:'))).toBe(true)

    const loaded = await getAllReactions()
    expect(loaded).toHaveLength(2)
    expect(loaded.find((r) => r.context === contestoDm(PEER))?.emoji).toBe('👍')
    expect(loaded.find((r) => r.context === contestoGruppo('grp1'))?.emoji).toBe('🔥')

    useReactionStore.getState().hydrate(loaded)
    expect(useReactionStore.getState().byRumor.r1[contestoDm(PEER)][PEER].emoji).toBe('👍')
    expect(useReactionStore.getState().byRumor.r1[contestoGruppo('grp1')][PEER].emoji).toBe('🔥')

    await deleteReaction('r1', PEER)
    expect(await getAllReactions()).toEqual([])
  })

  it('round-trips reactions in Backup v2 dump/restore and tolerates missing reactions', async () => {
    await saveReaction({ rumorId: 'r2', context: contestoDm(PEER), senderPubkey: ME, emoji: '❤️', ts: 200 })
    const dump = await dumpCanonicalTables()
    expect(dump.reactions).toHaveLength(1)
    expect(dump.reactions?.[0]).toEqual({
      rumorId: 'r2',
      context: contestoDm(PEER),
      senderPubkey: ME,
      emoji: '❤️',
      ts: 200,
    })

    await deleteAllData()
    expect(await getAllReactions()).toEqual([])

    // Restoring v2 backup without reactions field succeeds.
    await restoreCanonicalTables({ messages: [], groups: [], group_members: [], group_keys: [] })
    expect(await getAllReactions()).toEqual([])

    // Restoring dump with reactions merges LWW.
    await restoreCanonicalTables(dump)
    await restoreCanonicalTables({
      messages: [],
      groups: [],
      group_members: [],
      group_keys: [],
      reactions: [{ rumorId: 'r2', context: contestoDm(PEER), senderPubkey: ME, emoji: '😢', ts: 150 }],
    })
    const restored = await getAllReactions()
    expect(restored).toHaveLength(1)
    expect(restored[0].emoji).toBe('❤️')
    expect(restored[0].ts).toBe(200)
  })
})
