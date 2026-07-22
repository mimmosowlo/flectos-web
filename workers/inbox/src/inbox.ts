// Durable Object "Inbox": un relay Nostr per-pubkey con storage SQLite nel DO.
// Pezzo 1: NIP-01 (EVENT/REQ/CLOSE) su WebSocket + store/query.
// Pezzo 2: NIP-42 AUTH (solo il titolare legge), policy di accettazione
// (owner-authored / kind:1059 #p==owner) e gating sull'entitlement `inbox` (D1).
// TODO Pezzo 3: retention/alarm + semantica replaceable.

import { verifyEvent, matchFilters, authedPubkey, isAcceptable, type NostrEvent, type Filter } from './nostr'

export interface Env {
  INBOX: DurableObjectNamespace
  DB?: D1Database // entitlements (stesso D1 delle Pages Functions) per il gating
}

const MAX_LIMIT = 2000
const DEFAULT_LIMIT = 500
const ENTITLEMENT_TTL = 60 // cache del gating, secondi
const HEX64 = /^[0-9a-f]{64}$/

interface Conn {
  subs: Map<string, Filter[]>
  challenge: string
  authed: boolean
}

export class Inbox {
  private sql: SqlStorage
  private env: Env
  private conns = new Map<WebSocket, Conn>()
  private owner = ''
  private entitlementCache?: { active: boolean; until: number }

  constructor(state: DurableObjectState, env: Env) {
    this.env = env
    this.sql = state.storage.sql
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, pubkey TEXT NOT NULL, kind INTEGER NOT NULL,
        created_at INTEGER NOT NULL, content TEXT NOT NULL, tags TEXT NOT NULL,
        raw TEXT NOT NULL, expires_at INTEGER
      )`,
    )
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at)`)
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_kind ON events(kind)`)
  }

  async fetch(request: Request): Promise<Response> {
    // Il titolare del DO = il pubkey nel path (il Worker garantisce il routing).
    const pk = new URL(request.url).pathname.replace(/^\/+/, '').split('/')[0].toLowerCase()
    if (HEX64.test(pk)) this.owner = pk
    if (!this.owner) return new Response('inbox: owner non risolto', { status: 400 })
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('expected websocket', { status: 426 })
    }
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    server.accept()
    const conn: Conn = { subs: new Map(), challenge: crypto.randomUUID(), authed: false }
    this.conns.set(server, conn)
    server.addEventListener('message', (ev) => this.onMessage(server, ev.data))
    server.addEventListener('close', () => this.conns.delete(server))
    server.addEventListener('error', () => this.conns.delete(server))
    this.send(server, ['AUTH', conn.challenge]) // NIP-42: sfida per l'autenticazione
    return new Response(null, { status: 101, webSocket: client })
  }

  private onMessage(ws: WebSocket, data: string | ArrayBuffer) {
    let msg: unknown
    try {
      msg = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data))
    } catch {
      return
    }
    if (!Array.isArray(msg) || typeof msg[0] !== 'string') return
    switch (msg[0]) {
      case 'EVENT':
        void this.onEvent(ws, msg[1])
        break
      case 'REQ':
        this.onReq(ws, String(msg[1]), msg.slice(2) as Filter[])
        break
      case 'CLOSE':
        this.conns.get(ws)?.subs.delete(String(msg[1]))
        break
      case 'AUTH':
        this.onAuth(ws, msg[1])
        break
    }
  }

  private onAuth(ws: WebSocket, event: unknown) {
    const conn = this.conns.get(ws)
    if (!conn) return
    const pk = authedPubkey(event, conn.challenge, Math.floor(Date.now() / 1000))
    const ok = pk === this.owner
    conn.authed = ok
    this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', ok, ok ? '' : 'auth-failed: challenge/pubkey non validi'])
  }

  private async onEvent(ws: WebSocket, event: unknown) {
    if (!verifyEvent(event)) {
      this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', false, 'invalid: firma o struttura'])
      return
    }
    if (!isAcceptable(event, this.owner)) {
      this.send(ws, ['OK', event.id, false, 'restricted: questo relay conserva solo l’inbox del titolare'])
      return
    }
    if (!(await this.ownerHasInbox(Math.floor(Date.now() / 1000)))) {
      this.send(ws, ['OK', event.id, false, 'restricted: inbox non attivo per questo utente'])
      return
    }
    this.store(event)
    this.send(ws, ['OK', event.id, true, ''])
    this.broadcast(event)
  }

  private store(e: NostrEvent) {
    this.sql.exec(
      `INSERT OR REPLACE INTO events (id, pubkey, kind, created_at, content, tags, raw, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      e.id, e.pubkey, e.kind, e.created_at, e.content, JSON.stringify(e.tags), JSON.stringify(e), null,
    )
    // Pezzo 3: semantica replaceable/addressable (tieni l'ultimo) + expires_at per SLA.
  }

  private onReq(ws: WebSocket, subId: string, filters: Filter[]) {
    const conn = this.conns.get(ws)
    if (!conn) return
    // Leggere l'inbox richiede l'autenticazione come titolare (NIP-42).
    if (!conn.authed) {
      this.send(ws, ['CLOSED', subId, 'auth-required: autenticati come titolare dell’inbox'])
      return
    }
    conn.subs.set(subId, filters)
    for (const e of this.query(filters)) this.send(ws, ['EVENT', subId, e])
    this.send(ws, ['EOSE', subId])
  }

  // Pezzo 1/2: prende gli ultimi N e filtra in memoria. Pezzo 3 spingerà i filtri in SQL.
  private query(filters: Filter[]): NostrEvent[] {
    const limit = Math.min(MAX_LIMIT, Math.max(DEFAULT_LIMIT, ...filters.map((f) => f.limit ?? 0)))
    const rows = this.sql.exec<{ raw: string }>(`SELECT raw FROM events ORDER BY created_at DESC LIMIT ?`, limit).toArray()
    const events = rows.map((r) => JSON.parse(r.raw) as NostrEvent)
    return filters.length ? events.filter((e) => matchFilters(filters, e)) : events
  }

  private broadcast(e: NostrEvent) {
    for (const [ws, conn] of this.conns) {
      if (!conn.authed) continue // solo il titolare autenticato riceve il live
      for (const [subId, filters] of conn.subs) {
        if (matchFilters(filters, e)) this.send(ws, ['EVENT', subId, e])
      }
    }
  }

  /**
   * Il titolare ha un entitlement `inbox` attivo? Cache breve per non martellare il D1.
   * Mirror della logica di evaluateEntitlement per il servizio inbox (grace 0).
   * Senza binding D1 (dev/wrangler locale) NON gate, per lo smoke test.
   */
  private async ownerHasInbox(now: number): Promise<boolean> {
    if (this.entitlementCache && now < this.entitlementCache.until) return this.entitlementCache.active
    let active = true
    if (this.env.DB) {
      try {
        const row = await this.env.DB.prepare(
          `SELECT status, paid_until FROM entitlements WHERE pubkey_hex = ? AND service = 'inbox'`,
        ).bind(this.owner).first<{ status: string; paid_until: number | null }>()
        active = !!row && (row.status === 'active' || row.status === 'grace') && row.paid_until != null && row.paid_until >= now
      } catch {
        active = false
      }
    }
    this.entitlementCache = { active, until: now + ENTITLEMENT_TTL }
    return active
  }

  private send(ws: WebSocket, msg: unknown) {
    try {
      ws.send(JSON.stringify(msg))
    } catch {
      /* ws già chiuso */
    }
  }
}
