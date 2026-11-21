import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { finalizeEvent, getPublicKey } from 'nostr-tools'
import { sqliteD1 } from '../../../lib/__tests__/sqliteDb'
import { sha256Hex } from '../../../lib/nip98'
import { settleGenericOutcome } from '../../../lib/pay/settle'
import { phoenixd } from '../../../lib/lightning'
import type { Env } from '../../../lib/db'
import { onRequestPost } from '../renew'

const NOW = 1_700_000_000, OLD = 'b'.repeat(64), SK = new Uint8Array(32).fill(1), PK = getPublicKey(SK)
let h: ReturnType<typeof sqliteD1>, env: Env, nonce: number, minted: number, lookups: number
let paid: boolean, unavailable: boolean, onCreate: ((index: number) => Promise<void>) | undefined
const hash = (index: number) => index.toString(16).padStart(64, '0')
const provider = () => phoenixd({ url: 'https://payments.example', password: 'test' })
async function call(tier = 'base_1y') {
  const url = 'https://flectos.com/api/entitlement/renew', body = JSON.stringify({ service: 'inbox', tier })
  const event = finalizeEvent({ kind: 27235, created_at: NOW, content: '', tags: [
    ['u', url], ['method', 'POST'], ['payload', await sha256Hex(body)], ['nonce', String(++nonce)],
  ] }, SK)
  const request = new Request(url, { method: 'POST', body, headers: {
    Authorization: 'Nostr ' + btoa(JSON.stringify(event)), 'CF-Connecting-IP': '203.0.113.4',
  } })
  return onRequestPost({ request, env } as never)
}
beforeEach(() => {
  h = sqliteD1()
  for (const file of readdirSync(new URL('../../../../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort()) {
    h.sqlite.exec(readFileSync(new URL(`../../../../migrations/${file}`, import.meta.url), 'utf8'))
  }
  h.sqlite.prepare(`INSERT INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at,amount_sat,tier,duration_sec,terms_source) VALUES(?,'inbox',?,0,10000,'base_1y',31536000,'created')`).run(OLD,PK)
  h.sqlite.prepare(`INSERT INTO entitlements(pubkey_hex,service,tier,status,paid_until,invoice_id,bolt11,created_at,updated_at)
    VALUES(?,'inbox','base_1y','active',?,?,'lnbc-old',0,0)`).run(PK, NOW + 1000, OLD)
  env = { DB: h.db, PHOENIXD_URL: 'https://payments.example', PHOENIXD_PASSWORD: 'test' } as Env
  nonce = 0; minted = 0; lookups = 0; paid = false; unavailable = false; onCreate = undefined
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW * 1000)
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (String(input).endsWith('/createinvoice')) {
      const index = ++minted; await onCreate?.(index)
      return Response.json({ paymentHash: hash(index), serialized: `lnbc-${index}`, amountSat: 10000 })
    }
    lookups++
    return unavailable ? new Response('', { status: 503 }) : Response.json({
      isPaid: paid, receivedSat: paid ? 10000 : 0, externalId: `flectos:inbox:${PK}:base_1y`,
    })
  }))
})
afterEach(() => { h.sqlite.close(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('generic renewal preserves paid invoices and enforces minting budgets', () => {
  it('credits a paid invoice with its actual tier and returns the existing active response without another payment', async () => {
    paid = true
    const response = await call('plus_1y')
    expect(response.status).toBe(200)
    const body = await response.json() as any
    expect(body).toMatchObject({ service: 'inbox', tier: 'base_1y', status: 'active' })
    expect(body.payment).toBeUndefined()
    expect(minted).toBe(0)
    expect(h.sqlite.prepare('SELECT payment_ref,invoice_id FROM entitlements').get()).toMatchObject({ payment_ref: OLD, invoice_id: null })
  })

  it('a previous settled payment does not prevent a subsequent real renewal', async () => {
    paid = true; await settleGenericOutcome(h.db, provider(), OLD, NOW); paid = false
    const response = await call()
    expect(response.status).toBe(201)
    expect((await response.json() as any).payment.payment_hash).toBe(hash(1))
  })

  it('provider failure leaves the current invoice intact', async () => {
    unavailable = true
    expect((await call()).status).toBe(503)
    expect(minted).toBe(0)
    expect(h.sqlite.prepare('SELECT invoice_id FROM entitlements').get()!.invoice_id).toBe(OLD)
  })

  it('concurrent renewal responses preserve the winning invoice and return 409 for the stale request', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    onCreate = async index => { if (index === 2) release(); await gate }
    const responses = await Promise.all([call(), call()])
    expect(responses.map(r => r.status).sort()).toEqual([201, 409])
    const winner = await responses.find(r => r.status === 201)!.json() as any
    expect(h.sqlite.prepare('SELECT invoice_id FROM entitlements').get()!.invoice_id).toBe(winner.payment.payment_hash)
  })

  it('settlement during invoice creation cannot be overwritten', async () => {
    onCreate = async () => { paid = true; await settleGenericOutcome(h.db, provider(), OLD, NOW) }
    expect((await call()).status).toBe(409)
    expect(h.sqlite.prepare('SELECT invoice_id,payment_ref FROM entitlements').get()).toMatchObject({ invoice_id: null, payment_ref: OLD })
  })

  it('late payment for a replaced unpaid invoice is recorded for manual reconciliation', async () => {
    expect((await call()).status).toBe(201); paid = true
    await settleGenericOutcome(h.db, provider(), OLD, NOW)
    expect(h.sqlite.prepare('SELECT payment_hash FROM orphan_payments').get()!.payment_hash).toBe(OLD)
    expect(h.sqlite.prepare('SELECT invoice_id FROM entitlements').get()!.invoice_id).toBe(hash(1))
  })

  it('the per-owner minting budget also covers renewals, before any provider work', async () => {
    for (let i = 0; i < 10; i++) expect((await call()).status).toBe(201)
    const before = lookups
    expect((await call()).status).toBe(429)
    expect(minted).toBe(10); expect(lookups).toBe(before)
  })

  it('the IP budget is shared with reserve even for a different owner', async () => {
    for (let i = 0; i < 30; i++) h.sqlite.prepare("INSERT INTO rate_limit_log(bucket,subject,ts) VALUES('entitlement_reserve_ip','203.0.113.4',?)").run(NOW)
    expect((await call()).status).toBe(429)
    expect(minted).toBe(0); expect(lookups).toBe(0)
  })
})
