import { afterEach, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'
import { onRequestPost as entitlementReserve } from '../api/entitlement/reserve'
import { onRequestPost as entitlementRenew } from '../api/entitlement/renew'
import { onRequestPost as nip05Reserve } from '../api/nip05/reserve'
import { onRequestPost as nip05Renew } from '../api/nip05/renew'
import {
  invoiceCreationPaused,
  invoiceCutoverBlockers,
  invoicePausedResponse,
  readInvoiceCutoverInventory,
} from '../lib/pay/cutover'

const opened: ReturnType<typeof sqliteD1>[] = []
afterEach(() => { for (const h of opened.splice(0)) h.sqlite.close() })
function migrated() {
  const h = sqliteD1(); opened.push(h)
  const dir = new URL('../../migrations/', import.meta.url)
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    h.sqlite.exec(readFileSync(new URL(f, dir), 'utf8'))
  }
  return h
}

it('recognizes only explicit truthy pause values', () => {
  expect(invoiceCreationPaused({ INVOICE_CREATION_PAUSED: '1' })).toBe(true)
  expect(invoiceCreationPaused({ INVOICE_CREATION_PAUSED: ' true ' })).toBe(true)
  expect(invoiceCreationPaused({ INVOICE_CREATION_PAUSED: 'on' })).toBe(true)
  expect(invoiceCreationPaused({ INVOICE_CREATION_PAUSED: '0' })).toBe(false)
  expect(invoiceCreationPaused({ INVOICE_CREATION_PAUSED: 'false' })).toBe(false)
  expect(invoiceCreationPaused({})).toBe(false)
})

it('stops all four invoice-minting endpoints before touching the body or DB', async () => {
  const env = { INVOICE_CREATION_PAUSED: 'yes' }
  const handlers = [
    ['entitlement reserve', entitlementReserve],
    ['entitlement renew', entitlementRenew],
    ['nip05 reserve', nip05Reserve],
    ['nip05 renew', nip05Renew],
  ] as const
  for (const [name, handler] of handlers) {
    const response = await handler({
      env,
      request: new Request('https://example.com/api/pay', { method: 'POST', body: 'not-json' }),
    } as never)
    expect(response.status, name).toBe(503)
    expect(response.headers.get('Retry-After'), name).toBe('120')
    expect(await response.json(), name).toEqual({ error: 'INVOICE_CREATION_PAUSED' })
  }
  expect((await invoicePausedResponse().json())).toEqual({ error: 'INVOICE_CREATION_PAUSED' })
})

it('distinguishes a live legacy pending invoice from historical unknowns and open orphans', async () => {
  const h = migrated()
  const pk = 'a'.repeat(64)
  h.sqlite.prepare(`INSERT INTO names
    (name,pubkey_hex,status,tier,created_at,updated_at,reserved_until,invoice_id)
    VALUES('legacy-live',?,'pending','1y',1,1,9999999999,'legacy-live-hash')`).run(pk)
  // The names insert trigger creates the legacy queue row.
  h.sqlite.prepare(`INSERT INTO payment_reconciliation
    (payment_hash,service,pubkey_hex,name,created_at,next_attempt_at,terms_source,credited_at)
    VALUES('legacy-credited-hash','nip05',?,'legacy-credited',1,1,'legacy_unknown',10)`).run(pk)
  h.sqlite.prepare(`INSERT INTO payment_reconciliation
    (payment_hash,service,pubkey_hex,name,created_at,next_attempt_at,terms_source)
    VALUES('legacy-old-hash','nip05',?,'legacy-old',1,1,'legacy_unknown')`).run(pk)
  h.sqlite.prepare(`INSERT INTO orphan_payments
    (payment_hash,received_sat,service,result,created_at)
    VALUES('orphan-open',123,'nip05','ignored',1)`).run()
  h.sqlite.prepare(`INSERT INTO orphan_payments
    (payment_hash,received_sat,service,result,created_at,resolved_at)
    VALUES('orphan-closed',123,'nip05','ignored',1,2)`).run()

  const inventory = await readInvoiceCutoverInventory(h.db)
  expect(inventory).toEqual({
    legacy_pending: 1,
    missing_queue_refs: 0,
    legacy_uncredited: 2,
    legacy_credited: 1,
    open_orphans: 1,
  })
  expect(invoiceCutoverBlockers(inventory)).toHaveLength(1)

  // A live reference whose queue row vanished is an integrity failure: the
  // preflight must still block, even though there is no legacy row to count.
  h.sqlite.prepare("DELETE FROM payment_reconciliation WHERE payment_hash='legacy-live-hash'").run()
  const missing = await readInvoiceCutoverInventory(h.db)
  expect(missing.missing_queue_refs).toBe(1)
  expect(invoiceCutoverBlockers(missing)).toHaveLength(1)
})
