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
  const env = { PUSH_NOTIFY_URL: 'https://flectos.test/notify', PUSH_NOTIFY_SECRET: 'test' }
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
