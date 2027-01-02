import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import worker, { resetIpUpgradeLimiterForTests } from '../index'
import { Inbox, type Env } from '../inbox'
import { CALL_SIGNAL_KIND } from '../nostr'

interface MockSqlCall {
  sql: string
  params: unknown[]
}

interface StoredEventRow {
  id: string
  pubkey: string
  kind: number
  created_at: number
  content: string
  tags: string
  raw: string
  d_tag: string
  expires_at: number | null
}

class FakeWebSocket {
  attachment: unknown = null
  sent: unknown[] = []
  closed: Array<{ code?: number; reason?: string }> = []
  bufferedAmount = 0
  serializeAttachment(v: unknown) { this.attachment = structuredClone(v) }
  deserializeAttachment() { return this.attachment == null ? null : structuredClone(this.attachment) }
  send(data: string) { this.sent.push(JSON.parse(data)) }
  close(code?: number, reason?: string) { this.closed.push({ code, reason }) }
  messages(): unknown[][] { return this.sent as unknown[][] }
  clearSent() { this.sent.length = 0 }
}

function createMockSql() {
  const calls: MockSqlCall[] = []
  const events = new Map<string, StoredEventRow>()
  const writeLog: number[] = []

  const wrap = (rows: Record<string, unknown>[]) => ({
    one: () => rows[0] ?? { n: 0 },
    toArray: () => rows,
  })

  const sql = {
    get databaseSize() {
      let sum = 0
      for (const r of events.values()) sum += new TextEncoder().encode(r.raw).byteLength
      return sum
    },
    exec(query: string, ...params: unknown[]) {
      calls.push({ sql: query, params })
      const q = query.trim().replace(/\s+/g, ' ')
      if (q.startsWith('CREATE TABLE') || q.startsWith('CREATE INDEX') || q === 'VACUUM') {
        return wrap([])
      }
      if (q.startsWith('SELECT COALESCE(SUM(LENGTH(CAST(raw AS BLOB))), 0) AS n FROM events WHERE kind = ?')) {
        const kind = params[0] as number
        let sum = 0
        for (const r of events.values()) {
          if (r.kind === kind) sum += new TextEncoder().encode(r.raw).byteLength
        }
        return wrap([{ n: sum }])
      }
      if (q.startsWith('DELETE FROM events WHERE kind = ? AND expires_at IS NOT NULL AND expires_at < ?')) {
        const [kind, now] = params as [number, number]
        for (const [id, r] of events.entries()) {
          if (r.kind === kind && r.expires_at !== null && r.expires_at < now) events.delete(id)
        }
        return wrap([])
      }
      if (q.startsWith('DELETE FROM write_log WHERE ts < ?')) {
        const cutoff = params[0] as number
        for (let i = writeLog.length - 1; i >= 0; i--) {
          if (writeLog[i] < cutoff) writeLog.splice(i, 1)
        }
        return wrap([])
      }
      if (q.startsWith('DELETE FROM write_log')) {
        writeLog.length = 0
        return wrap([])
      }
      if (q.startsWith('SELECT COUNT(*) AS n FROM write_log')) {
        return wrap([{ n: writeLog.length }])
      }
      if (q.startsWith('INSERT INTO write_log (ts) VALUES (?)')) {
        writeLog.push(params[0] as number)
        return wrap([])
      }
      if (q.startsWith('INSERT OR REPLACE INTO events') || q.startsWith('INSERT OR IGNORE INTO events')) {
        const [id, pubkey, kind, created_at, content, tags, raw, d_tag, expires_at] = params as [
          string, string, number, number, string, string, string, string, number | null,
        ]
        if (q.startsWith('INSERT OR IGNORE') && events.has(id)) return wrap([])
        events.set(id, { id, pubkey, kind, created_at, content, tags, raw, d_tag, expires_at })
        return wrap([])
      }
      if (q.startsWith('SELECT COUNT(*) AS n FROM events WHERE id = ? AND kind = 1059')) {
        const id = params[0] as string
        const r = events.get(id)
        return wrap([{ n: r && r.kind === 1059 ? 1 : 0 }])
      }
      if (q.startsWith('SELECT COUNT(*) AS n FROM events WHERE id = ?')) {
        const id = params[0] as string
        return wrap([{ n: events.has(id) ? 1 : 0 }])
      }
      if (q === 'DELETE FROM events') {
        events.clear()
        return wrap([])
      }
      if (q === 'DELETE FROM pending_message_push') {
        return wrap([])
      }
      if (q.startsWith('DELETE FROM events WHERE id = ? AND kind = 1059')) {
        const id = params[0] as string
        const r = events.get(id)
        if (r && r.kind === 1059) events.delete(id)
        return wrap([])
      }
      if (q.startsWith('INSERT INTO pending_message_push') || q.startsWith('SELECT event_id, due_sec, attempts FROM pending_message_push')) {
        return wrap([])
      }
      return wrap([])
    },
  }
  return { sql, calls, events, writeLog }
}

function createHarness(opts?: { entitlementActive?: boolean; omitDb?: boolean }) {
  const kv = new Map<string, unknown>()
  const putCalls: unknown[] = []
  const sockets: FakeWebSocket[] = []
  const mockSql = createMockSql()
  let alarm: number | null = null
  let entitlementActive = opts?.entitlementActive ?? true

  const storage = {
    sql: mockSql.sql,
    get: vi.fn(async (k: string) => kv.get(k)),
    put: vi.fn(async (k: string | Record<string, unknown>, v?: unknown) => {
      putCalls.push(typeof k === 'string' ? { [k]: v } : k)
      if (typeof k === 'string') kv.set(k, v)
      else for (const [ek, ev] of Object.entries(k)) kv.set(ek, ev)
    }),
    getAlarm: vi.fn(async () => alarm),
    setAlarm: vi.fn(async (t: number) => { alarm = t }),
    deleteAll: vi.fn(async () => { kv.clear(); alarm = null }),
  }

  const state = {
    storage,
    waitUntil: vi.fn((p: Promise<unknown>) => { void p }),
    blockConcurrencyWhile: (fn: () => Promise<unknown>) => { void fn() },
    acceptWebSocket: (ws: FakeWebSocket) => { sockets.push(ws) },
    getWebSockets: () => sockets,
  }

  const db = {
    prepare: () => ({
      bind: () => ({
        first: async () => (entitlementActive
          ? { status: 'active', paid_until: Math.floor(Date.now() / 1000) + 3600, tier: 'standard' }
          : null),
      }),
    }),
  }

  const env = {
    INBOX: {} as DurableObjectNamespace,
    ...(opts?.omitDb ? {} : { DB: db as unknown as D1Database }),
  } as Env

  const inbox = new Inbox(state as unknown as DurableObjectState, env)

  return {
    inbox,
    sockets,
    mockSql,
    putCalls,
    setEntitlementActive: (active: boolean) => { entitlementActive = active },
  }
}

describe('CF-02 — Worker index routing, NIP-11 removal, and IP rate limit', () => {
  const ownerPk = getPublicKey(generateSecretKey())

  beforeEach(() => {
    resetIpUpgradeLimiterForTests()
  })

  it('rifiuta path con segmenti extra oltre /<64-hex> con 400 e X-Robots-Tag', async () => {
    const getSpy = vi.fn()
    const env = { INBOX: { idFromName: (k: string) => k, get: getSpy } } as unknown as Env
    for (const path of [`/${ownerPk}/extra`, `/${ownerPk}/`, `//${ownerPk}`, '/short']) {
      const res = await worker.fetch(new Request(`https://inbox.flectos.com${path}`), env)
      expect(res.status).toBe(400)
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    }
    expect(getSpy).not.toHaveBeenCalled()
  })

  it('non espone NIP-11 HTTP 200 su /<64-hex> e restituisce 426 con X-Robots-Tag', async () => {
    const getSpy = vi.fn()
    const env = { INBOX: { idFromName: (k: string) => k, get: getSpy } } as unknown as Env
    const res = await worker.fetch(
      new Request(`https://inbox.flectos.com/${ownerPk}`, {
        headers: { Accept: 'application/nostr+json' },
      }),
      env,
    )
    expect(res.status).toBe(426)
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    expect(getSpy).not.toHaveBeenCalled()
  })

  it('limita flood di upgrade WS per IP con 429 prima di toccare env.INBOX.get', async () => {
    const getSpy = vi.fn(() => ({ fetch: async () => new Response('ok', { status: 200 }) }))
    const env = { INBOX: { idFromName: (k: string) => k, get: getSpy } } as unknown as Env

    let lastStatus = 0
    for (let i = 0; i < 61; i++) {
      const randPk = getPublicKey(generateSecretKey())
      const res = await worker.fetch(
        new Request(`https://inbox.flectos.com/${randPk}`, {
          headers: { Upgrade: 'websocket', 'CF-Connecting-IP': '198.51.100.10' },
        }),
        env,
      )
      lastStatus = res.status
      if (i === 60) {
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
      }
    }
    expect(lastStatus).toBe(429)
    expect(getSpy).toHaveBeenCalledTimes(60)
  })
})

describe('CF-02 — Durable Object Inbox hardening', () => {
  const ownerSk = generateSecretKey()
  const ownerPk = getPublicKey(ownerSk)
  const senderSk = generateSecretKey()
  const now = () => Math.floor(Date.now() / 1000)

  let fakePairWs: [FakeWebSocket, FakeWebSocket]
  beforeEach(() => {
    vi.stubGlobal('WebSocketPair', function () {
      fakePairWs = [new FakeWebSocket(), new FakeWebSocket()]
      return fakePairWs
    })
    // Response(null, { status: 101, webSocket }) non è valido in Node undici.
    const OrigResponse = globalThis.Response
    vi.stubGlobal('Response', class extends OrigResponse {
      constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: unknown }) {
        if (init?.status === 101) {
          super(body, { status: 200, headers: init.headers })
          return
        }
        super(body, init)
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function openSocket(inbox: Inbox, pk = ownerPk): Promise<FakeWebSocket> {
    await inbox.fetch(new Request(`https://inbox.flectos.com/${pk}`, {
      headers: { Upgrade: 'websocket' },
    }))
    return fakePairWs[1]
  }

  it('non crea stato SQLite né storage.put per random <64-hex senza AUTH o consegna valida', async () => {
    const h = createHarness({ entitlementActive: false })
    const ws = await openSocket(h.inbox)
    const invalidEv = { kind: 1059, id: '0'.repeat(64), pubkey: '1'.repeat(64), sig: '2'.repeat(128), created_at: now(), tags: [['p', ownerPk]], content: 'x' }
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', invalidEv]))
    const validWrap = finalizeEvent({ kind: 1059, created_at: now(), tags: [['p', ownerPk]], content: 'ciao' }, senderSk)
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', validWrap]))

    expect(h.putCalls).toHaveLength(0)
    expect(h.mockSql.calls).toHaveLength(0)
    const okMsg = ws.messages().filter((m) => m[0] === 'OK' && m[1] === validWrap.id)[0]
    expect(okMsg?.[2]).toBe(false)
    expect(String(okMsg?.[3])).toContain('restricted:')
  })

  it('chiude l\'oracolo seenIds dopo verifica firma ed entitlement', async () => {
    const h = createHarness({ entitlementActive: true })
    const ws = await openSocket(h.inbox)
    const wrap = finalizeEvent({ kind: 1059, created_at: now(), tags: [['p', ownerPk]], content: 'ciao' }, senderSk)
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', wrap]))
    expect(ws.messages().find((m) => m[0] === 'OK' && m[1] === wrap.id)?.[2]).toBe(true)

    ws.clearSent()
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', { ...wrap, sig: '0'.repeat(128) }]))
    const badSig = ws.messages()[0]
    expect(badSig?.[2]).toBe(false)
    expect(String(badSig?.[3])).toContain('invalid:')

    // Riprova lo stesso id valido ma con entitlement disattivato (reset cache creando nuova istanza non serve:
    // verifica con una nuova istanza con entitlement false + cache non presente).
    const hInactive = createHarness({ entitlementActive: false })
    const wsInactive = await openSocket(hInactive.inbox)
    await hInactive.inbox.webSocketMessage(wsInactive as unknown as WebSocket, JSON.stringify(['EVENT', wrap]))
    const inactiveResp = wsInactive.messages().find((m) => m[0] === 'OK' && m[1] === wrap.id)
    expect(inactiveResp?.[2]).toBe(false)
    expect(String(inactiveResp?.[3])).toContain('restricted:')
  })

  it('calcola la dimensione dei frame in byte UTF-8 reali prima di JSON.parse', async () => {
    const h = createHarness({ entitlementActive: true })
    const ws = await openSocket(h.inbox)
    ws.clearSent()
    const parseSpy = vi.spyOn(JSON, 'parse')
    // 45.000 emoji da 4 byte UTF-8 (= 90.000 UTF-16 code unit < 128 KiB, ma 180.000 byte UTF-8 > 132 KiB)
    const oversizedUtf8 = '😀'.repeat(45_000)
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', { content: oversizedUtf8 }]))
    expect(parseSpy).not.toHaveBeenCalled()
    parseSpy.mockRestore()

    // Evento appena sotto 132 KiB sul wire ma > MAX_EVENT_BYTES (128 KiB) in UTF-8 JSON
    const smallWrapTooLarge = finalizeEvent({
      kind: 1059,
      created_at: now(),
      tags: [['p', ownerPk]],
      content: '€'.repeat(43_700), // ~131.100 byte UTF-8 (< 132 KiB, > 128 KiB)
    }, senderSk)
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', smallWrapTooLarge]))
    const resp = ws.messages().find((m) => m[0] === 'OK' && m[1] === smallWrapTooLarge.id)
    expect(resp?.[2]).toBe(false)
    expect(String(resp?.[3])).toContain('too-large:')
  })

  it('valida created_at: rifiuta 1059 futuro e 21059 stantio, accetta 1059 di 5 giorni fa', async () => {
    const h = createHarness({ entitlementActive: true })
    const ws = await openSocket(h.inbox)
    const t = now()
    const futureWrap = finalizeEvent({ kind: 1059, created_at: t + 3600, tags: [['p', ownerPk]], content: 'f' }, senderSk)
    const oldValidWrap = finalizeEvent({ kind: 1059, created_at: t - 5 * 86400, tags: [['p', ownerPk]], content: 'ok' }, senderSk)
    const staleCall = finalizeEvent({ kind: CALL_SIGNAL_KIND, created_at: t - 300, tags: [['p', ownerPk]], content: 'c' }, senderSk)

    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', futureWrap]))
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', oldValidWrap]))
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', staleCall]))

    const oks = ws.messages().filter((m) => m[0] === 'OK')
    expect(oks.find((m) => m[1] === futureWrap.id)?.[2]).toBe(false)
    expect(String(oks.find((m) => m[1] === futureWrap.id)?.[3])).toContain('timestamp fuori finestra')
    expect(oks.find((m) => m[1] === oldValidWrap.id)?.[2]).toBe(true)
    expect(oks.find((m) => m[1] === staleCall.id)?.[2]).toBe(false)
    expect(String(oks.find((m) => m[1] === staleCall.id)?.[3])).toContain('timestamp fuori finestra')
  })

  it('applica il rate-limit per connessione anche su firme invalide (prima di Schnorr)', async () => {
    const h = createHarness({ entitlementActive: true })
    const ws = await openSocket(h.inbox)
    const t = now()
    for (let i = 0; i < 25; i++) {
      const bad = {
        id: i.toString(16).padStart(64, '0'),
        pubkey: getPublicKey(senderSk),
        created_at: t,
        kind: 1059,
        tags: [['p', ownerPk]],
        content: `bad-${i}`,
        sig: '0'.repeat(128),
      }
      await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', bad]))
    }
    const limited = ws.messages().some((m) => m[0] === 'OK' && m[2] === false && String(m[3]).includes('rate-limited:'))
    expect(limited).toBe(true)
  })

  it('applica il rate-limit su AUTH (>5 tentativi in 60s)', async () => {
    const h = createHarness({ entitlementActive: true })
    const ws = await openSocket(h.inbox)
    const challenge = ws.messages().find((m) => m[0] === 'AUTH')?.[1] as string
    for (let i = 0; i < 6; i++) {
      const badAuth = finalizeEvent({
        kind: 22242,
        created_at: now(),
        tags: [['relay', `https://inbox.flectos.com/${ownerPk}`], ['challenge', `${challenge}-wrong-${i}`]],
        content: '',
      }, ownerSk)
      await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['AUTH', badAuth]))
    }
    const limited = ws.messages().some((m) => m[0] === 'OK' && m[2] === false && String(m[3]).includes('rate-limited:'))
    expect(limited).toBe(true)
  })

  it('onPurge elimina i 1059 richiesti senza eseguire DELETE FROM write_log', async () => {
    const h = createHarness({ entitlementActive: true })
    const ws = await openSocket(h.inbox)
    const challenge = ws.messages().find((m) => m[0] === 'AUTH')?.[1] as string
    const authEv = finalizeEvent({
      kind: 22242,
      created_at: now(),
      tags: [['relay', `https://inbox.flectos.com/${ownerPk}`], ['challenge', challenge]],
      content: '',
    }, ownerSk)
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['AUTH', authEv]))
    const wrap = finalizeEvent({ kind: 1059, created_at: now(), tags: [['p', ownerPk]], content: 'bye' }, senderSk)
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', wrap]))
    expect(h.mockSql.events.has(wrap.id)).toBe(true)

    h.mockSql.calls.length = 0
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['PURGE', [wrap.id]]))
    expect(h.mockSql.events.has(wrap.id)).toBe(false)
    expect(h.mockSql.calls.some((c) => /DELETE\s+FROM\s+write_log(?!\s+WHERE)/i.test(c.sql))).toBe(false)
  })

  it('CF-04b: dedup SQLite evita refresh expires_at e push duplicato dopo svuotamento seenIds', async () => {
    const h = createHarness({ entitlementActive: true })
    const ws = await openSocket(h.inbox)
    const wrap = finalizeEvent({ kind: 1059, created_at: now(), tags: [['p', ownerPk]], content: 'once' }, senderSk)
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', wrap]))
    const firstRow = h.mockSql.events.get(wrap.id)
    expect(firstRow).toBeDefined()
    const firstExpires = firstRow!.expires_at
    ;(h.inbox as unknown as { seenIds: Set<string> }).seenIds.clear()
    ws.clearSent()
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', wrap]))
    const dup = ws.messages().find((m) => m[0] === 'OK' && m[1] === wrap.id)
    expect(dup?.[2]).toBe(true)
    expect(String(dup?.[3])).toContain('duplicate:')
    expect(h.mockSql.events.get(wrap.id)?.expires_at).toBe(firstExpires)
  })

  it('CF-04b: fail-closed quando env.DB è assente', async () => {
    const h = createHarness({ omitDb: true })
    const ws = await openSocket(h.inbox)
    const wrap = finalizeEvent({ kind: 1059, created_at: now(), tags: [['p', ownerPk]], content: 'nope' }, senderSk)
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', wrap]))
    const resp = ws.messages().find((m) => m[0] === 'OK' && m[1] === wrap.id)
    expect(resp?.[2]).toBe(false)
    expect(String(resp?.[3])).toContain('restricted:')
  })

  it('CF-04b: wipe GDPR autenticato azzera events e storage e rifiuta token invalido', async () => {
    const h = createHarness({ entitlementActive: true })
    const stubFetch = vi.fn((r: Request) => h.inbox.fetch(r))
    const env = {
      INBOX: { idFromName: (k: string) => k, get: () => ({ fetch: stubFetch }) },
      PUSH_NOTIFY_SECRET: 'wipe-secret',
    } as unknown as Env

    const unauth = await worker.fetch(
      new Request(`https://inbox.flectos.com/internal/wipe/${ownerPk}`, { method: 'POST' }),
      env,
    )
    expect(unauth.status).toBe(401)
    expect(stubFetch).not.toHaveBeenCalled()

    const ws = await openSocket(h.inbox)
    const wrap = finalizeEvent({ kind: 1059, created_at: now(), tags: [['p', ownerPk]], content: 'secret' }, senderSk)
    await h.inbox.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(['EVENT', wrap]))
    expect(h.mockSql.events.size).toBe(1)

    const okRes = await worker.fetch(
      new Request(`https://inbox.flectos.com/internal/wipe/${ownerPk}`, {
        method: 'POST',
        headers: { Authorization: 'Bearer wipe-secret' },
      }),
      env,
    )
    expect(okRes.status).toBe(200)
    expect(h.mockSql.events.size).toBe(0)
    expect(ws.closed.length).toBeGreaterThan(0)
  })
})
