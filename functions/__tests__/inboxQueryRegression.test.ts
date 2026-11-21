import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { Inbox } from '../../workers/inbox/src/inbox'
import {buildInboxQuery} from '../../workers/inbox/src/query'
import type { Filter, NostrEvent } from '../../workers/inbox/src/nostr'

const opened: DatabaseSync[] = []
afterEach(() => { for (const db of opened.splice(0)) db.close() })

function setup() {
  const sql = new DatabaseSync(':memory:'); opened.push(sql)
  sql.exec(`CREATE TABLE events (id TEXT PRIMARY KEY, pubkey TEXT, kind INTEGER, created_at INTEGER,
    tags TEXT, raw TEXT, expires_at INTEGER)`)
  const inbox = Object.create(Inbox.prototype) as {
    sql: unknown; query(filters: Filter[]): NostrEvent[]
  }
  inbox.sql = { exec(query: string, ...args: (string | number)[]) {
    return { toArray: () => sql.prepare(query).all(...args) }
  } }
  const add = (n: number, kind = 1059, tags: string[][] = [], created_at = n, expires: number | null = null) => {
    const e: NostrEvent = { id: n.toString(16).padStart(64, '0'), pubkey: 'a'.repeat(64),
      kind, tags, created_at, content: '', sig: 'b'.repeat(128) }
    sql.prepare('INSERT INTO events VALUES (?,?,?,?,?,?,?)').run(e.id, e.pubkey, kind, created_at,
      JSON.stringify(tags), JSON.stringify(e), expires)
    return e
  }
  return { query: (filters: Filter[]) => inbox.query(filters), add }
}

describe('Inbox historical query uses filters before limits', () => {
  it('finds matching history beyond 2000 newer nonmatching events', () => {
    const h = setup(), old = h.add(1, 10050)
    for (let i = 2; i <= 2100; i++) h.add(i)
    expect(h.query([{ kinds: [10050] }]).map(e => e.id)).toEqual([old.id])
  })
  it('respects small and zero limits per filter', () => {
    const h = setup()
    for (let i = 1; i <= 600; i++) h.add(i)
    expect(h.query([{ kinds: [1059], limit: 1 }])).toHaveLength(1)
    expect(h.query([{ kinds: [1059], limit: 0 }])).toEqual([])
  })
  it('applies tag predicates, inclusive times, expiry, union dedup and ID tie order', () => {
    const h = setup(), low = h.add(1, 1059, [['p', 'chosen']], 100)
    h.add(2, 1059, [['p', 'other']], 100)
    h.add(3, 1059, [['p', 'chosen']], 100)
    h.add(4, 1059, [['p', 'chosen']], 101)
    h.add(5, 1059, [['p', 'chosen']], 100, 1)
    const filters: Filter[] = [{ '#p': ['chosen'], since: 100, until: 100, limit: 1 }, { ids: [low.id] }]
    expect(h.query(filters).map(e => e.id)).toEqual([low.id])
    expect(h.query([{ kinds: [] }])).toEqual([])
    expect(h.query([{ '#p': [] }])).toEqual([])
  })
  it('treats tag names and values as data rather than SQL', () => {
    const h = setup(), strange = "x') OR 1=1 --", hit = h.add(1, 1, [[strange, strange]])
    h.add(2)
    expect(h.query([{ [`#${strange}`]: [strange] }]).map(e => e.id)).toEqual([hit.id])
  })
  it('keeps bindings under the Durable Object limit without truncating large arrays or filter unions',()=>{
    const h=setup(),hit=h.add(1,1059,[['p','wanted']])
    const filters:Filter[]=[{ids:[...Array.from({length:150},(_,i)=>'missing-'+i),hit.id],authors:[...Array.from({length:150},(_,i)=>'author-'+i),hit.pubkey],'#p':[...Array.from({length:150},(_,i)=>'tag-'+i),'wanted']}]
    const q=buildInboxQuery(filters,2_000_000_000)!
    expect(q.bindings.length).toBeLessThanOrEqual(100)
    expect(h.query(filters).map(e=>e.id)).toEqual([hit.id])
    const union=Array.from({length:80},()=>({limit:1}))
    expect(buildInboxQuery(union,2_000_000_000)!.bindings.length).toBeLessThanOrEqual(100)
    expect(h.query(union).map(e=>e.id)).toEqual([hit.id])
  })
})
