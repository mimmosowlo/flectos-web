import { describe, it, expect, vi, afterEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { wrapEvent } from 'nostr-tools/nip59'
import { Inbox } from '../../workers/inbox/src/inbox'

function sqlStorage(sqlite: DatabaseSync) {
  return {
    get databaseSize() { return Number(sqlite.prepare('PRAGMA page_count').get()!.page_count) * 4096 },
    exec(sql: string, ...params: (string | number)[]) {
      const stmt = sqlite.prepare(sql)
      const rows = stmt.columns().length ? stmt.all(...params) : (stmt.run(...params), [])
      return { one: () => rows[0], toArray: () => rows }
    },
  }
}

async function harness(shared?: ReturnType<typeof storageData>) {
  const data = shared ?? storageData()
  let init: Promise<unknown> = Promise.resolve()
  const sockets: ReturnType<typeof socket>[] = []
  const state = { storage: data.storage, getWebSockets: () => sockets,
    blockConcurrencyWhile(fn: () => Promise<void>) { init = fn(); return init },
  } as unknown as DurableObjectState
  const db = {
    prepare: () => ({
      bind: () => ({
        first: async () => ({ status: 'active', paid_until: Math.floor(Date.now() / 1000) + 3600, tier: 'standard' }),
      }),
    }),
  }
  const env = { DB: db, PUSH_NOTIFY_URL: 'https://flectos.test/notify', PUSH_NOTIFY_SECRET: 'test' }
  const box = new Inbox(state, env as never) as any
  await init
  return { box, data, sockets }
}
function storageData() {
  const sqlite = new DatabaseSync(':memory:')
  const values = new Map<string, unknown>([['owner', OWNER]])
  let alarm: number | null = null
  const storage = { sql: sqlStorage(sqlite), async get(key: string) { return values.get(key) },
    async put(key: string, value: unknown) { values.set(key, value) },
    async getAlarm() { return alarm }, async setAlarm(at: number) { alarm = at },
  }
  return { sqlite, storage, values, get alarm() { return alarm }, consumeAlarm() { alarm = null } }
}
function socket(authed = true) {
  const messages: unknown[][] = []
  let attachment = { authed, subs: [], evTimes: [], callTimes: [] }
  return { messages, send(data: string) { messages.push(JSON.parse(data)) },
    deserializeAttachment() { return attachment }, serializeAttachment(value: any) { attachment = value }, close() {},
  }
}
const OWNER_KEY = new Uint8Array(32).fill(1)
const OWNER = getPublicKey(OWNER_KEY)
const CONTACT = new Uint8Array(32).fill(2)
function store(box: any, event: ReturnType<typeof finalizeEvent>) { box.store(event, 3600, 1700000000) }
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('R04 / R10 inbox ownership and selected deletion', () => {
  it('does not disclose budget, scans or owner notices to unauthenticated sockets', async () => {
    const { box, sockets } = await harness()
    const anon = socket(false), owner = socket(true)
    sockets.push(anon, owner)
    box.onBudget(anon); box.onCleanupScan(anon, ''); box.notifyOwner('inbox-full: test')
    expect(anon.messages.every(msg => msg[0] === 'CLOSED')).toBe(true)
    expect(owner.messages).toEqual([['NOTICE', 'inbox-full: test']])
  })

  it('rejects legacy PURGE; explicit IDs preserve all unselected self/contact wraps', async () => {
    const { box, data } = await harness()
    const own = wrapEvent({ kind: 14, content: 'own', tags: [['p', OWNER]] }, OWNER_KEY, OWNER)
    const friend = wrapEvent({ kind: 14, content: 'friend', tags: [['p', OWNER]] }, CONTACT, OWNER)
    const stranger = wrapEvent({ kind: 14, content: 'stranger', tags: [['p', OWNER]] }, generateSecretKey(), OWNER)
    for (const event of [own, friend, stranger]) store(box, event)
    const ws = socket()
    box.onPurge(ws, undefined)
    expect(ws.messages.at(-1)?.[2]).toBe(false)
    expect(data.sqlite.prepare('SELECT COUNT(*) AS n FROM events').get()!.n).toBe(3)
    box.onPurge(ws, [stranger.id])
    expect(ws.messages.at(-1)).toEqual(['OK', 'purge', true, 'purged: 1'])
    expect(data.sqlite.prepare('SELECT id FROM events ORDER BY id').all().map(row => row.id)).toEqual([own.id, friend.id].sort())
  })

  it('full inbox rejects incoming events without deleting existing contact or own copies', async () => {
    const { box, data, sockets } = await harness()
    const own = wrapEvent({ kind: 14, content: 'own', tags: [['p', OWNER]] }, OWNER_KEY, OWNER)
    const friend = wrapEvent({ kind: 14, content: 'friend', tags: [['p', OWNER]] }, CONTACT, OWNER)
    store(box, own); store(box, friend)
    data.sqlite.prepare(`INSERT INTO events(id,pubkey,kind,created_at,content,tags,raw) VALUES(?, ?, 1059, 0, '', '[]', zeroblob(?))`)
      .run('f'.repeat(64), 'e'.repeat(64), 64 * 1024 * 1024)
    const receiver = socket(), sender = socket(false)
    sockets.push(receiver, sender)
    const arriving = wrapEvent({ kind: 14, content: 'new', tags: [['p', OWNER]] }, generateSecretKey(), OWNER)
    await box.onEvent(sender, arriving)
    expect(sender.messages.at(-1)?.[2]).toBe(false)
    expect(String(sender.messages.at(-1)?.[3])).toMatch(/^full:/)
    expect(data.sqlite.prepare('SELECT id FROM events WHERE id IN (?,?)').all(own.id, friend.id)).toHaveLength(2)
    expect(receiver.messages.at(-1)?.[0]).toBe('NOTICE')
  })

  it('cleanup cursor is stable across selected deletion and VACUUM', async () => {
    const { box } = await harness()
    const events = Array.from({ length: 20 }, () => wrapEvent({ kind: 14, content: 'msg', tags: [['p', OWNER]] }, CONTACT, OWNER))
    for (const event of events) store(box, event)
    const ws = socket(); box.onCleanupScan(ws, '')
    const page = ws.messages.at(-1)![1] as any
    expect(page.events).toHaveLength(16)
    box.onPurge(ws, page.events.map((event: any) => event.id))
    box.onCleanupScan(ws, page.cursor)
    expect((ws.messages.at(-1)![1] as any).events).toHaveLength(4)
  })
})

describe('R11 persistent trailing push', () => {
  it('sends a trailing notification after hibernation with no third event needed', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 })); vi.stubGlobal('fetch', fetchMock)
    const { box, data } = await harness()
    const now = Math.floor(Date.now() / 1000)
    await box.triggerPush('a'.repeat(64), now)
    await box.triggerPush('b'.repeat(64), now + 10)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(data.alarm).toBe((now + 20) * 1000)
    vi.setSystemTime((now + 20) * 1000); data.consumeAlarm()
    const resumed = await harness(data)
    await resumed.box.alarm()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string).ids).toEqual(['b'.repeat(64)])
  })

  it('retains failed notifications and retries via alarm', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 503 })).mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    const { box, data } = await harness(); const now = Math.floor(Date.now() / 1000)
    await box.triggerPush('a'.repeat(64), now)
    expect(data.sqlite.prepare('SELECT * FROM pending_message_push').all()).toHaveLength(1)
    vi.setSystemTime((now + 20) * 1000); data.consumeAlarm(); await box.alarm()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(data.sqlite.prepare('SELECT * FROM pending_message_push').all()).toHaveLength(0)
  })
})

describe('P1 inbox attachment protection (never silently evict dm-inbox)', () => {
  it('rejects oversized REQ with filter-too-large and preserves existing dm-inbox subscription', async () => {
    const { box, sockets } = await harness()
    const ws = socket(true)
    sockets.push(ws)

    box.onReq(ws, 'dm-inbox', [{ kinds: [1059], '#p': [OWNER], since: 0 }])
    expect(ws.messages.at(-1)).toEqual(['EOSE', 'dm-inbox'])

    const manyAuthors = Array.from({ length: 40 }, (_, i) => i.toString(16).padStart(64, '0'))
    box.onReq(ws, 'dm-profiles', [{ kinds: [0], authors: manyAuthors }])
    const last = ws.messages.at(-1) as unknown[]
    expect(last[0]).toBe('CLOSED')
    expect(last[1]).toBe('dm-profiles')
    expect(String(last[2])).toMatch(/^filter-too-large:/)

    const subIds = (ws.deserializeAttachment().subs as [string, unknown][]).map(([id]) => id)
    expect(subIds).toEqual(['dm-inbox'])

    const dm = wrapEvent({ kind: 14, content: 'still-delivered', tags: [['p', OWNER]] }, CONTACT, OWNER)
    box.broadcast(dm)
    const delivered = ws.messages.filter((m) => m[0] === 'EVENT' && m[1] === 'dm-inbox')
    expect(delivered).toHaveLength(1)
  })

  it('under rate-limit update pressure evicts non-priority sub before dm-inbox and sends CLOSED', async () => {
    const { box } = await harness()
    const ws = socket(true)
    const dmSub: [string, unknown[]] = ['dm-inbox', [{ kinds: [1059], '#p': [OWNER] }]]
    const lowSub: [string, unknown[]] = ['nicknames', [{ kinds: [30078], authors: [OWNER], '#d': ['flectos/nicknames'] }]]
    const padTimes = Array.from({ length: 165 }, () => 1700000000)

    // Pre-fill attachment near limit so saveConn(..., true) must drop one subscription.
    ws.serializeAttachment({
      authed: true,
      challenge: 'c',
      subs: [dmSub, lowSub],
      evTimes: padTimes,
      callTimes: [],
    })

    const saved = box.saveConn(ws, ws.deserializeAttachment(), true)
    expect(saved).toBe(true)

    const remainingIds = (ws.deserializeAttachment().subs as [string, unknown][]).map(([id]) => id)
    expect(remainingIds).toContain('dm-inbox')
    expect(remainingIds).not.toContain('nicknames')
    expect(ws.messages).toContainEqual(['CLOSED', 'nicknames', 'error: connection state limit'])
  })
})
