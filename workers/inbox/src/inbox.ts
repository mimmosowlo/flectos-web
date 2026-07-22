// Durable Object "Inbox": un relay Nostr per-pubkey con storage SQLite nel DO.
// Pezzo 1: NIP-01 minimale (EVENT/REQ/CLOSE) su WebSocket + store/query.
// TODO Pezzo 2: NIP-42 AUTH + policy di accettazione (owner-authored / #p==owner)
// + gating entitlement (bind D1). TODO Pezzo 3: retention/alarm + replaceable.

import { verifyEvent, matchFilters, type NostrEvent, type Filter } from './nostr'

export interface Env {
  INBOX: DurableObjectNamespace
  DB?: D1Database // per il gating entitlement (Pezzo 2)
}

const MAX_LIMIT = 2000
const DEFAULT_LIMIT = 500

export class Inbox {
  private sql: SqlStorage
  private subs = new Map<WebSocket, Map<string, Filter[]>>()

  constructor(state: DurableObjectState, _env: Env) {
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
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('expected websocket', { status: 426 })
    }
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    server.accept()
    this.subs.set(server, new Map())
    server.addEventListener('message', (ev) => this.onMessage(server, ev.data))
    server.addEventListener('close', () => this.subs.delete(server))
    server.addEventListener('error', () => this.subs.delete(server))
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
        this.onEvent(ws, msg[1])
        break
      case 'REQ':
        this.onReq(ws, String(msg[1]), msg.slice(2) as Filter[])
        break
      case 'CLOSE':
        this.subs.get(ws)?.delete(String(msg[1]))
        break
    }
  }

  private onEvent(ws: WebSocket, event: unknown) {
    if (!verifyEvent(event)) {
      this.send(ws, ['OK', (event as NostrEvent)?.id ?? '', false, 'invalid: firma o struttura'])
      return
    }
    // Pezzo 2: qui andrà la policy di accettazione (owner-authored / #p==owner)
    // e il gating sull'entitlement inbox attivo. Ora accetta e conserva.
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
    this.subs.get(ws)?.set(subId, filters)
    for (const e of this.query(filters)) this.send(ws, ['EVENT', subId, e])
    this.send(ws, ['EOSE', subId])
  }

  // Pezzo 1: prende gli ultimi N e filtra in memoria. Pezzo 3 spingerà i filtri in SQL.
  private query(filters: Filter[]): NostrEvent[] {
    const limit = Math.min(MAX_LIMIT, Math.max(DEFAULT_LIMIT, ...filters.map((f) => f.limit ?? 0)))
    const rows = this.sql.exec<{ raw: string }>(`SELECT raw FROM events ORDER BY created_at DESC LIMIT ?`, limit).toArray()
    const events = rows.map((r) => JSON.parse(r.raw) as NostrEvent)
    return filters.length ? events.filter((e) => matchFilters(filters, e)) : events
  }

  private broadcast(e: NostrEvent) {
    for (const [ws, subs] of this.subs) {
      for (const [subId, filters] of subs) {
        if (matchFilters(filters, e)) this.send(ws, ['EVENT', subId, e])
      }
    }
  }

  private send(ws: WebSocket, msg: unknown) {
    try {
      ws.send(JSON.stringify(msg))
    } catch {
      /* ws già chiuso */
    }
  }
}
