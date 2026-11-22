import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'

describe('index cleanup preserves critical lookup coverage and invoice uniqueness', () => {
  it('keeps prefix, invoice equality and nullable CAS lookups indexed without changing data', () => {
    const { sqlite } = sqliteD1(), directory = new URL('../../migrations/', import.meta.url)
    try {
      for (const file of readdirSync(directory).filter(f => f.endsWith('.sql') && !f.startsWith('0022') && !f.startsWith('0023')).sort()) {
        sqlite.exec(readFileSync(new URL(file, directory), 'utf8'))
      }
      const pk = 'a'.repeat(64), hash = 'b'.repeat(64)
      sqlite.prepare("INSERT INTO blobs VALUES(?,?,100,'application/octet-stream',0)").run(hash, pk)
      sqlite.prepare("INSERT INTO push_subs(pubkey_hex,endpoint,p256dh,auth,created_at) VALUES(?,'https://push.example/test','key','auth',0)").run(pk)
      sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,invoice_id,created_at,updated_at) VALUES(?,'inbox','base_1y','pending','invoice',0,0)").run(pk)
      const queries: [string, (string | null)[]][] = [
        ['SELECT * FROM blobs WHERE sha256=?', [hash]],
        ['SELECT COUNT(*) FROM blobs WHERE sha256=?', [hash]],
        ['SELECT * FROM push_subs WHERE pubkey_hex=?', [pk]],
        ['SELECT * FROM entitlements WHERE invoice_id=?', ['invoice']],
        ['SELECT * FROM entitlements WHERE pubkey_hex=? AND service=? AND invoice_id IS ?', [pk, 'inbox', null]],
      ]
      const before = queries.map(([sql, args]) => sqlite.prepare(sql).all(...args))
      sqlite.exec(readFileSync(new URL('0022_redundant_indexes.sql', directory), 'utf8'))
      for (const [index, [sql, args]] of queries.entries()) {
        const plan = sqlite.prepare('EXPLAIN QUERY PLAN ' + sql).all(...args).map(row => row.detail).join(' ')
        expect(plan).toMatch(/SEARCH .*USING (?:COVERING )?INDEX/)
        expect(sqlite.prepare(sql).all(...args)).toEqual(before[index])
      }
      expect(() => sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,invoice_id,created_at,updated_at) VALUES(?,'inbox','base_1y','pending','invoice',0,0)")
        .run('c'.repeat(64))).toThrow(/UNIQUE/)
    } finally { sqlite.close() }
  })
})
