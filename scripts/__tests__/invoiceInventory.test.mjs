import { afterEach, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { collectInvoiceInventory, inventoryQueries, parseInventoryArgs, parseWranglerResult } from '../invoice-terms-inventory.mjs'

const opened = []
afterEach(() => { for (const db of opened.splice(0)) db.close() })
function fixture(through = 24) {
  const db = new DatabaseSync(':memory:'); opened.push(db)
  const dir = new URL('../../migrations/', import.meta.url)
  for (const f of readdirSync(dir).filter(f => /^\d+.*\.sql$/.test(f) && Number(f.slice(0, 4)) <= through).sort()) db.exec(readFileSync(new URL(f, dir), 'utf8'))
  db.exec('DELETE FROM names')
  const query = async sql => db.prepare(sql).all()
  return { db, query }
}
const PK = 'a'.repeat(64)
function name(db, hash, status = 'active') {
  db.prepare(`INSERT INTO names(name,pubkey_hex,status,tier,created_at,updated_at,invoice_id) VALUES(?,?,?,'1y',1,1,?)`).run('name-' + hash, PK, status, hash)
}

it.each([19, 23, 24])('reads real schema through migration %s without writing', async through => {
  const { db, query } = fixture(through)
  name(db, 'legacy-live')
  db.exec('PRAGMA query_only=ON')
  const pages = []
  const report = await collectInvoiceInventory(query, { pageSize: 1, onPage: page => pages.push(...page) })
  expect(report.capabilities.terms0024).toBe(through === 24)
  expect(report.capabilities.queue).toBe(through >= 20)
  expect(report.summary.live_references).toBe(1)
  expect(report.summary.missing_queue_refs).toBe(through < 20 ? 1 : 0)
  expect(report.deploymentApproved).toBe(false)
  expect(report.exportedCases).toBe(report.summary.case_count)
  expect(pages).toHaveLength(report.exportedCases)
  expect(JSON.stringify(pages)).not.toContain(PK)
  expect(pages.every(row => !('name' in row) && !('pubkey_hex' in row) && !('external_id' in row))).toBe(true)
})

it('counts missing queue references in both rails and keeps historical receipts separate', async () => {
  const { db, query } = fixture()
  name(db, 'missing-name')
  db.prepare(`INSERT INTO entitlements(pubkey_hex,service,tier,status,created_at,updated_at,invoice_id,payment_ref) VALUES(?,'inbox','base_1y','grace',1,1,'missing-ent','old-credit')`).run(PK)
  db.exec(`DELETE FROM payment_reconciliation; INSERT INTO nip05_settled_payments VALUES('historical-receipt','private-name',2)`)
  const report = await collectInvoiceInventory(query)
  expect(report.summary.missing_queue_refs).toBe(2)
  expect(report.summary.current_entitlement_credit_refs).toBe(1)
  expect(report.summary.historical_nip05_receipts).toBe(1)
  expect(report.blockers).toContain('live_references_without_queue')
  expect(report.manualReviewRequired).toContain('historical_nip05_receipts_not_independently_validated')
})

it('does not reconstruct terms or erase deleted-account and orphan evidence', async () => {
  const { db, query } = fixture()
  name(db, 'unknown')
  db.exec(`UPDATE payment_reconciliation SET pubkey_hex='',name=NULL,account_deleted=1;
    INSERT INTO orphan_payments(payment_hash,received_sat,service,result,created_at) VALUES('orphan',123,'nip05','account_deleted',3)`)
  const pages = []
  const report = await collectInvoiceInventory(query, { onPage: rows => pages.push(...rows) })
  expect(report.summary.deleted_account_queue_rows).toBe(1)
  expect(report.summary.open_orphans).toBe(1)
  expect(report.summary.legacy_live_pending).toBe(0)
  expect(pages.find(row => row.category === 'deleted_account')).toMatchObject({ amount_sat: null, duration_sec: null, terms_source: 'legacy_unknown' })
  expect(db.prepare('SELECT COUNT(*) AS n FROM orphan_payments').get().n).toBe(1)
})

it('exports every page once and does not assume unreferenced means never presented', async () => {
  const { db, query } = fixture()
  const insert = db.prepare(`INSERT INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at) VALUES(?,'inbox',?,1)`)
  for (let i = 0; i < 27; i++) insert.run('hash-' + String(i).padStart(3, '0'), PK)
  const cases = []
  const report = await collectInvoiceInventory(query, { pageSize: 5, onPage: rows => cases.push(...rows) })
  expect(new Set(cases.map(row => row.case_key)).size).toBe(27)
  expect(report.exportedCases).toBe(27)
  expect(report.manualReviewRequired).toContain('unreferenced_queue_rows_not_proven_unpresented')
})

it('detects concurrent count changes and incomplete export', async () => {
  const { db, query } = fixture()
  name(db, 'changing')
  let modified = false
  const report = await collectInvoiceInventory(query, { onPage() {
    if (!modified) { modified = true; db.exec(`INSERT INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at) VALUES('later','inbox','',1)`) }
  } })
  expect(report.consistency.countersChanged).toBe(true)
  expect(report.blockers).toContain('data_changed_or_export_incomplete')
  expect(report.consistency.transactionalSnapshot).toBe(false)
})

it('rejects schema changes during the collection', async () => {
  const { db, query } = fixture()
  name(db, 'schema-changing')
  await expect(collectInvoiceInventory(query, { onPage() { db.exec('ALTER TABLE names ADD COLUMN review_changed TEXT') } })).rejects.toThrow('Schema changed')
})

it('fails closed on missing inventory counters and wrong database', async () => {
  const { query } = fixture()
  await expect(collectInvoiceInventory(async sql => sql.includes('AS live_references') ? [{}] : query(sql))).rejects.toThrow('Malformed inventory counters')
  expect(() => inventoryQueries(new Map())).toThrow('names table missing')
})

it('parses actual Wrangler envelope and rejects failed or multiple query results', () => {
  expect(parseWranglerResult('[{"success":true,"results":[{"n":1}],"meta":{}}]')).toEqual([{ n: 1 }])
  for (const value of ['{"success":false,"results":[]}', '[{"success":true,"results":[]},{"success":true,"results":[]}]', '{"results":[]}']) expect(() => parseWranglerResult(value)).toThrow()
})

it('defaults to local and requires explicit target/config/output', () => {
  const args = ['--database', 'review', '--config', 'local.toml', '--out', 'private/new']
  expect(parseInventoryArgs(args).remote).toBe(false)
  expect(parseInventoryArgs([...args, '--remote']).remote).toBe(true)
  for (const tail of [['--remote', '--local'], ['--page-size', '0'], ['--page-size', '1001'], ['--unknown'], ['--database', 'other']]) expect(() => parseInventoryArgs([...args, ...tail])).toThrow()
  expect(() => parseInventoryArgs(['--database', 'review'])).toThrow()
})
