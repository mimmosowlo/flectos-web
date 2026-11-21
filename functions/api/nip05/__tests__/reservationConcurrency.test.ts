import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { finalizeEvent, getPublicKey } from 'nostr-tools'
import { sqliteD1 } from '../../../lib/__tests__/sqliteDb'
import { sha256Hex } from '../../../lib/nip98'
import { settleByPaymentHash } from '../../../lib/settle'
import { phoenixd } from '../../../lib/lightning'
import type { Env } from '../../../lib/db'
import { onRequestPost as reserve } from '../reserve'
import { onRequestPost as renew } from '../renew'

// Actual NIP-98 signatures, SQL constraints/CAS, triggers and provider adapter.
// The only fake boundary is phoenixd's HTTP transport.
const NOW = 1_700_000_000, OLD = 'b'.repeat(64)
const SK = new Uint8Array(32).fill(1), PK = getPublicKey(SK)
let h: ReturnType<typeof sqliteD1>, env: Env, nonce: number, minted: number
let paid: boolean, providerFails: boolean
let onCreate: ((index: number) => Promise<void>) | undefined
let lookupCount: number
const invoiceHash = (index: number) => index.toString(16).padStart(64, '0')

async function request(kind: 'reserve' | 'renew', tier = '1y') {
  const url = `https://flectos.com/api/nip05/${kind}`
  const body = JSON.stringify({ name: 'alice', tier, ...(kind === 'reserve' ? { pubkey_hex: PK } : {}) })
  const event = finalizeEvent({ kind: 27235, created_at: NOW, content: '', tags: [
    ['u', url], ['method', 'POST'], ['payload', await sha256Hex(body)], ['nonce', String(++nonce)],
  ] }, SK)
  return new Request(url, { method: 'POST', body, headers: {
    Authorization: 'Nostr ' + btoa(JSON.stringify(event)), 'CF-Connecting-IP': '203.0.113.4',
  } })
}
async function call(kind: 'reserve' | 'renew', tier = '1y') {
  return (kind === 'reserve' ? reserve : renew)({ request: await request(kind, tier), env } as never)
}
function active() {
  h.sqlite.prepare(`INSERT INTO payment_reconciliation(payment_hash,service,pubkey_hex,name,created_at,amount_sat,tier,duration_sec,terms_source) VALUES(?,'nip05',?,'alice',0,2500,'1y',31536000,'created')`).run(OLD,PK)
  h.sqlite.prepare(`INSERT INTO names(name,pubkey_hex,status,tier,invoice_id,expires_at,created_at,updated_at)
    VALUES('alice',?,'active','1y',?,?,?,?)`).run(PK, OLD, NOW + 1000, NOW - 100, NOW - 100)
}
function twoCreatesMeet() {
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })
  onCreate = async index => { if (index === 2) release(); await ready }
}
beforeEach(() => {
  h = sqliteD1()
  for (const file of readdirSync(new URL('../../../../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort()) {
    h.sqlite.exec(readFileSync(new URL(`../../../../migrations/${file}`, import.meta.url), 'utf8'))
  }
  h.sqlite.exec('DELETE FROM names')
  env = { DB: h.db, PHOENIXD_URL: 'https://payments.example', PHOENIXD_PASSWORD: 'test' } as Env
  nonce = 0; minted = 0; paid = false; providerFails = false; onCreate = undefined; lookupCount = 0
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW * 1000)
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = String(input)
    if (url.endsWith('/createinvoice')) {
      const index = ++minted
      await onCreate?.(index)
      return Response.json({ paymentHash: invoiceHash(index), serialized: `lnbc-test-${index}`, amountSat: 2500 })
    }
    if (url.includes('/payments/incoming/')) {
      lookupCount++
      return providerFails ? new Response('', { status: 503 }) : Response.json({
        isPaid: paid, receivedSat: paid ? 2500 : 0, externalId: 'flectos:nip05:alice:1y',
      })
    }
    throw new Error(`Unexpected fetch: ${url}`)
  }))
})
afterEach(() => { h.sqlite.close(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('NIP-05 reservation/renewal races use real SQL', () => {
  it('two fresh reservations return 201/409 and preserve the winning invoice instead of throwing UNIQUE', async () => {
    twoCreatesMeet()
    const responses = await Promise.all([call('reserve'), call('reserve')])
    expect(responses.map(r => r.status).sort()).toEqual([201, 409])
    const winner = await responses.find(r => r.status === 201)!.json() as any
    const loser = await responses.find(r => r.status === 409)!.json() as any
    expect(loser.error).toBe('NIP05_NAME_TAKEN')
    expect(h.sqlite.prepare('SELECT invoice_id FROM names').get()!.invoice_id).toBe(winner.payment.payment_hash)
  })

  it('reconciles an already paid renewal without minting or charging another term', async () => {
    active(); paid = true
    const response = await call('renew', '5y')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ settled: true, status: 'active', tier: '1y' })
    expect(minted).toBe(0)
    expect(h.sqlite.prepare('SELECT invoice_id FROM names').get()!.invoice_id).toBeNull()
    expect(h.sqlite.prepare('SELECT payment_hash FROM nip05_settled_payments').get()!.payment_hash).toBe(OLD)
    expect(h.sqlite.prepare('SELECT * FROM orphan_payments').all()).toEqual([])
  })

  it('a previous activation in the ledger does not block a genuine subsequent renewal', async () => {
    active()
    h.sqlite.prepare("UPDATE names SET status='pending', expires_at=NULL").run()
    paid = true
    expect(await settleByPaymentHash(h.db, phoenixd({ url: 'https://payments.example', password: 'test' }), OLD, NOW)).toBe('activated')
    expect(h.sqlite.prepare('SELECT payment_hash FROM nip05_settled_payments').get()!.payment_hash).toBe(OLD)
    expect(h.sqlite.prepare('SELECT invoice_id FROM names').get()!.invoice_id).toBeNull()
    paid = false
    const response = await call('renew')
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ payment: { payment_hash: invoiceHash(1) } })
    expect(h.sqlite.prepare('SELECT invoice_id FROM names').get()!.invoice_id).toBe(invoiceHash(1))
    expect(minted).toBe(1)
  })

  it('provider failure preserves the old invoice and never mints blindly', async () => {
    active(); providerFails = true
    const response = await call('renew')
    expect(response.status).toBe(503)
    expect(minted).toBe(0)
    expect(h.sqlite.prepare('SELECT invoice_id FROM names').get()!.invoice_id).toBe(OLD)
  })

  it('concurrent renewals cannot overwrite the successful renewal invoice', async () => {
    active(); twoCreatesMeet()
    const responses = await Promise.all([call('renew'), call('renew')])
    expect(responses.map(r => r.status).sort()).toEqual([201, 409])
    const winner = await responses.find(r => r.status === 201)!.json() as any
    expect(h.sqlite.prepare('SELECT invoice_id FROM names').get()!.invoice_id).toBe(winner.payment.payment_hash)
  })

  it('a settlement during invoice creation cannot be overwritten by the stale renewal', async () => {
    active()
    onCreate = async () => {
      paid = true
      await settleByPaymentHash(h.db, phoenixd({ url: 'https://payments.example', password: 'test' }), OLD, NOW)
    }
    expect((await call('renew')).status).toBe(409)
    expect(h.sqlite.prepare('SELECT invoice_id FROM names').get()!.invoice_id).toBeNull()
    expect(h.sqlite.prepare('SELECT payment_hash FROM nip05_settled_payments').get()!.payment_hash).toBe(OLD)
  })

  it('a late payment for a replaced unpaid renewal remains visible for manual reconciliation', async () => {
    active()
    expect((await call('renew')).status).toBe(201)
    paid = true
    await settleByPaymentHash(h.db, phoenixd({ url: 'https://payments.example', password: 'test' }), OLD, NOW)
    expect(h.sqlite.prepare('SELECT payment_hash FROM orphan_payments').get()!.payment_hash).toBe(OLD)
    expect(h.sqlite.prepare('SELECT invoice_id FROM names').get()!.invoice_id).toBe(invoiceHash(1))
  })

  it('rate limits renewals before provider calls with the same owner budget as reserve', async () => {
    active()
    for (let i = 0; i < 10; i++) expect((await call('renew')).status).toBe(201)
    const lookups = lookupCount
    const response = await call('renew')
    expect(response.status).toBe(429)
    expect(minted).toBe(10)
    expect(lookupCount).toBe(lookups)
    expect((await response.json() as any).error).toBe('NIP05_RESERVE_RATE_LIMITED')
  })
})
