import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { settleByPaymentHash } from '../lib/settle'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'
import type { LightningProvider } from '../lib/lightning'

const NOW = 1_700_000_000, HASH = 'b'.repeat(64)
function setup() {
  const h = sqliteD1()
  for (const file of ['0001_create_names.sql', '0003_add_reminded_stage.sql', '0017_orphan_payments.sql', '0018_nip05_settled_payments.sql']) {
    h.sqlite.exec(readFileSync(new URL(`../../migrations/${file}`, import.meta.url), 'utf8'))
  }
  h.sqlite.prepare(`INSERT INTO names(name,pubkey_hex,status,tier,invoice_id,created_at,updated_at)
    VALUES('alice',?,'pending','1y',?,0,0)`).run('a'.repeat(64), HASH)
  return h
}
const provider = { async getIncomingPayment() {
  return { isPaid: true, receivedSat: 2500, externalId: 'flectos:nip05:alice:1y' }
} } as LightningProvider

describe('R13 real SQL settlement and credit ledger', () => {
  it('concurrent webhook and cron credit once without inserting a false orphan', async () => {
    const { db, sqlite } = setup()
    const outcomes = await Promise.all([
      settleByPaymentHash(db, provider, HASH, NOW), settleByPaymentHash(db, provider, HASH, NOW),
    ])
    expect(outcomes.sort()).toEqual(['activated', 'ignored'])
    expect(sqlite.prepare('SELECT * FROM orphan_payments').all()).toEqual([])
    expect(sqlite.prepare('SELECT * FROM nip05_settled_payments').all()).toHaveLength(1)
    expect(sqlite.prepare('SELECT status FROM names').get()!.status).toBe('active')
  })

  it('a late repeat after subsequent renewal is still recognized exactly', async () => {
    const { db, sqlite } = setup()
    await settleByPaymentHash(db, provider, HASH, NOW)
    const renewal = 'c'.repeat(64)
    sqlite.prepare('UPDATE names SET invoice_id=?').run(renewal)
    expect(await settleByPaymentHash(db, provider, renewal, NOW + 1)).toBe('renewed')
    expect(await settleByPaymentHash(db, provider, HASH, NOW + 2)).toBe('ignored')
    expect(sqlite.prepare('SELECT * FROM orphan_payments').all()).toEqual([])
    expect(sqlite.prepare('SELECT * FROM nip05_settled_payments').all()).toHaveLength(2)
  })

  it('a lost reservation still records a genuinely uncredited payment', async () => {
    const { db, sqlite } = setup()
    sqlite.prepare('UPDATE names SET invoice_id=?').run('d'.repeat(64))
    expect(await settleByPaymentHash(db, provider, HASH, NOW)).toBe('ignored')
    expect(sqlite.prepare('SELECT payment_hash FROM orphan_payments').get()!.payment_hash).toBe(HASH)
    expect(sqlite.prepare('SELECT * FROM nip05_settled_payments').all()).toEqual([])
  })

  it('a paid renewal replaced while the name stays active is an orphan, never silently ignored', async () => {
    const { db, sqlite } = setup()
    sqlite.prepare("UPDATE names SET status='active', expires_at=?, invoice_id=?").run(NOW + 1000, 'd'.repeat(64))
    expect(await settleByPaymentHash(db, provider, HASH, NOW)).toBe('ignored')
    expect(sqlite.prepare('SELECT payment_hash FROM orphan_payments').get()!.payment_hash).toBe(HASH)
    expect(sqlite.prepare('SELECT * FROM nip05_settled_payments').all()).toEqual([])
    expect(sqlite.prepare('SELECT invoice_id FROM names').get()!.invoice_id).toBe('d'.repeat(64))
  })

})
