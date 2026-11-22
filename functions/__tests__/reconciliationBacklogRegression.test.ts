import { afterEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'
import { handleCron } from '../lib/cron'
import { reconcilePayments } from '../lib/pay/reconciliation'
import { cancellaAccount, esportaAccount } from '../lib/account'
import type { LightningProvider } from '../lib/lightning'

const provider = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock('../lib/lightning', async original => ({
  ...await original<typeof import('../lib/lightning')>(),
  phoenixdConfigured: () => ({ url: 'fixture', password: 'fixture' }),
  phoenixd: () => ({ getIncomingPayment: provider.lookup }),
}))
const NOW = 1_800_000_000
afterEach(() => { vi.restoreAllMocks(); provider.lookup.mockReset() })

function setup(beforeQueue?: (h: ReturnType<typeof sqliteD1>) => void) {
  vi.spyOn(Date, 'now').mockReturnValue(NOW * 1000)
  const h = sqliteD1(), directory = new URL('../../migrations/', import.meta.url)
  for (const file of readdirSync(directory).filter(f => f.endsWith('.sql')).sort()) {
    if (file === '0020_payment_reconciliation.sql') beforeQueue?.(h)
    h.sqlite.exec(readFileSync(new URL(file, directory), 'utf8'))
  }
  const add = (i: number, status = 'active') => {
    const pk = i.toString(16).padStart(64, '0'), hash = (i + 1000).toString(16).padStart(64, '0')
    h.sqlite.prepare(`INSERT INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at,amount_sat,tier,duration_sec,terms_source) VALUES(?,'inbox',?,?,10000,'base_1y',31536000,'created')`).run(hash,pk,NOW-100)
    h.sqlite.prepare(`INSERT INTO entitlements(pubkey_hex,service,tier,status,paid_until,invoice_id,reserved_until,created_at,updated_at)
      VALUES(?,'inbox','base_1y',?,?,?,?,?,?)`).run(pk, status, status === 'pending' ? null : NOW + 10000, hash, status === 'pending' ? NOW - 1 : null, NOW - 100, NOW - 100)
    return { pk, hash }
  }
  const tick = () => handleCron(new Request('https://fixture/api/cron', { method: 'POST', headers: { Authorization: 'Bearer fixture' } }), { DB: h.db, CRON_SECRET: 'fixture' } as never)
  return { ...h, add, tick }
}

describe('reconciliation survives bounded cron and pending cleanup', () => {
  it('backfills old invoices and atomically preserves replaced/deleted references, excluding stubs', () => {
    const pk = 'a'.repeat(64)
    const h = setup(({ sqlite }) => {
      sqlite.prepare("INSERT INTO names(name,pubkey_hex,status,tier,invoice_id,created_at,updated_at) VALUES('alice',?,'pending','1y','old-name',0,0)").run(pk)
      sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,invoice_id,created_at,updated_at) VALUES(?,'inbox','base_1y','pending','old-inbox',0,0)").run(pk)
    })
    try {
      h.sqlite.exec("UPDATE names SET invoice_id='new-name' WHERE name='alice'; DELETE FROM names WHERE name='alice'; UPDATE entitlements SET invoice_id='new-inbox'; DELETE FROM entitlements")
      h.sqlite.prepare("INSERT INTO names(name,pubkey_hex,status,tier,invoice_id,created_at,updated_at) VALUES('stub',?,'pending','1y','stub_fixture',0,0)").run(pk)
      expect(h.sqlite.prepare('SELECT payment_hash FROM payment_reconciliation ORDER BY payment_hash').all().map(r => r.payment_hash))
        .toEqual(['new-inbox', 'new-name', 'old-inbox', 'old-name'])
    } finally { h.sqlite.close() }
  })

  it('overlapping cron runs claim an invoice once; paid invoices are not polled again', async () => {
    const h = setup(), invoice = h.add(1, 'pending')
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    provider.lookup.mockImplementation(async () => {
      await gate
      return { isPaid: true, receivedSat: 10000, externalId: `flectos:inbox:${invoice.pk}:base_1y` }
    })
    const source = { getIncomingPayment: provider.lookup } as unknown as LightningProvider
    try {
      const first = reconcilePayments(h.db, source, NOW)
      // Let the first invocation acquire its lease and enter the provider.
      await vi.waitFor(() => expect(provider.lookup).toHaveBeenCalledTimes(1))
      expect((await reconcilePayments(h.db, source, NOW)).checked).toBe(0)
      release()
      expect((await first).credited).toBe(1)
      expect((await reconcilePayments(h.db, source, NOW + 3600)).checked).toBe(0)
      expect(h.sqlite.prepare('SELECT * FROM orphan_payments').all()).toHaveLength(0)
      expect(h.sqlite.prepare('SELECT resolved_at, attempts FROM payment_reconciliation').get())
        .toMatchObject({ resolved_at: NOW, attempts: 1 })
    } finally { release(); h.sqlite.close() }
  })

  it('reclaims an abandoned lease only after expiry and retains invoices on unpaid responses', async () => {
    const h = setup()
    h.add(1)
    h.sqlite.prepare("UPDATE payment_reconciliation SET lease_token='abandoned', lease_until=?").run(NOW + 120)
    provider.lookup.mockResolvedValue({ isPaid: false })
    const source = { getIncomingPayment: provider.lookup } as unknown as LightningProvider
    try {
      expect((await reconcilePayments(h.db, source, NOW)).checked).toBe(0)
      expect((await reconcilePayments(h.db, source, NOW + 121)).checked).toBe(1)
      expect(h.sqlite.prepare('SELECT resolved_at, lease_token, attempts FROM payment_reconciliation').get())
        .toMatchObject({ resolved_at: null, lease_token: null, attempts: 1 })
    } finally { h.sqlite.close() }
  })

  it('exports only the owning queue and anonymizes it atomically after capture triggers', async () => {
    const h = setup(), owner = h.add(1), other = h.add(2)
    try {
      const exported = await esportaAccount(h.db, owner.pk, NOW)
      expect(exported.payment_reconciliation).toHaveLength(1)
      expect(exported.payment_reconciliation[0]).toMatchObject({ payment_hash: owner.hash })
      await cancellaAccount(h.db, undefined, owner.pk, NOW)
      expect(h.sqlite.prepare('SELECT payment_hash,pubkey_hex,name,account_deleted FROM payment_reconciliation ORDER BY payment_hash').all())
        .toEqual([{ payment_hash: owner.hash, pubkey_hex: '',name: null,account_deleted: 1 },{payment_hash: other.hash,pubkey_hex:other.pk,name:null,account_deleted:0}])
    } finally { h.sqlite.close() }
  })

  it('eventually checks all 125 invoices and records a paid pending beyond the first batch', async () => {
    const h = setup()
    try {
      for (let i = 0; i < 124; i++) h.add(i)
      const last = h.add(124, 'pending')
      provider.lookup.mockImplementation(async (hash: string) => ({ isPaid: hash === last.hash,
        receivedSat: 10000, externalId: `flectos:inbox:${last.pk}:base_1y` }))
      for (let i = 0; i < 3; i++) expect((await h.tick()).status).toBe(200)
      expect(new Set(provider.lookup.mock.calls.map(c => c[0])).size).toBe(125)
      expect(provider.lookup.mock.calls.some(c => c[0] === last.hash)).toBe(true)
      expect(h.sqlite.prepare('SELECT payment_hash FROM orphan_payments WHERE payment_hash=?').get(last.hash)).toBeDefined()
    } finally { h.sqlite.close() }
  })
  it('retains a retryable invoice when provider lookup fails and its pending row is freed', async () => {
    const h = setup(), last = h.add(1, 'pending')
    try {
      provider.lookup.mockRejectedValue(new Error('provider offline'))
      expect((await h.tick()).status).toBe(200)
      provider.lookup.mockResolvedValue({ isPaid: true, receivedSat: 10000, externalId: `flectos:inbox:${last.pk}:base_1y` })
      vi.spyOn(Date, 'now').mockReturnValue((NOW + 3600) * 1000)
      expect((await h.tick()).status).toBe(200)
      expect(h.sqlite.prepare('SELECT payment_hash FROM orphan_payments WHERE payment_hash=?').get(last.hash)).toBeDefined()
    } finally { h.sqlite.close() }
  })
})
