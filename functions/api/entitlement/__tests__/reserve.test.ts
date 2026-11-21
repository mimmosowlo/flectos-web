// Reserve dell'entitlement generico, alle prese con FL-02 (mint illimitato e
// perdita di sats pagati). Test a livello di HANDLER, non solo di funzione pura:
// le tre cose da dimostrare vivono nell'ordine delle chiamate, non nel calcolo.
//
//  - rate limit superato -> 429 e NESSUNA invoice coniata;
//  - seconda reserve con invoice pendente viva -> stessa invoice, nessun conio;
//  - invoice pendente PAGATA -> nessun conio, nessuna sovrascrittura, servizio
//    attivo.
//
// I confini esterni sono due e sono finti: NIP-98 (mock del modulo) e phoenixd
// (fetch globale intercettato). D1 è un fake che riconosce le query emesse e
// tiene in memoria la riga, il log del rate limit e gli orfani: non è un motore
// SQL, basta a bloccare le invarianti che contano.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { PUBKEY, verifyNip98Mock } = vi.hoisted(() => ({
  PUBKEY: 'a'.repeat(64),
  verifyNip98Mock: vi.fn(),
}))

// Stesso modulo dell'handler (`../../lib/nip98`): il mock è per path risolto,
// quindi vale anche se scritto da qui.
vi.mock('../../../lib/nip98', () => ({ verifyNip98: verifyNip98Mock }))

import { onRequestPost } from '../reserve'
import { CODICI } from '../../../lib/codici'
import type { Env } from '../../../lib/db'
import { rateLimitFinto } from '../../../lib/__tests__/fakeRatelimit'

const NOW = Math.floor(Date.now() / 1000)
const VECCHIO_HASH = 'b'.repeat(64)
const NUOVO_HASH = 'd'.repeat(64)
const VECCHIA_BOLT11 = 'lnbc1vecchia'
const TIER = '2gb_1y' // blossom: 2 GB × 10000 sat/anno = 20000 sat
const EXT = `flectos:blossom:${PUBKEY}:${TIER}`

interface Riga {
  pubkey_hex: string
  service: string
  tier: string
  status: string
  paid_until: number | null
  grace_until: number | null
  invoice_id: string | null
  bolt11: string | null
  payment_ref: string | null
  reserved_until: number | null
  reminded_stage: number | null
  created_at: number
  updated_at: number
}

function pendente(over: Partial<Riga> = {}): Riga {
  return {
    pubkey_hex: PUBKEY,
    service: 'blossom',
    tier: TIER,
    status: 'pending',
    paid_until: null,
    grace_until: null,
    invoice_id: VECCHIO_HASH,
    bolt11: VECCHIA_BOLT11,
    payment_ref: null,
    reserved_until: NOW + 600,
    reminded_stage: null,
    created_at: NOW - 60,
    updated_at: NOW - 60,
    ...over,
  }
}

function fakeDb(iniziale: Riga | null = null) {
  let row = iniziale ? { ...iniziale } : null
  const authEvents = new Set<string>()
  // Parte condivisa: la forma della query di rate limit è cambiata con FL-16.
  const fintoRate = rateLimitFinto([])
  const rateLog = fintoRate.rateLog
  const orphans: unknown[][] = []

  const db = {
    async batch(statements: {run:()=>Promise<unknown>}[]) { return Promise.all(statements.map(s=>s.run())) },
    prepare(sql: string) {
      const n = sql.replace(/\s+/g, ' ').trim()
      return {
        bind(...args: unknown[]) {
          return {
            first: async () => {
              if (n.startsWith('SELECT * FROM payment_reconciliation')) return { payment_hash: VECCHIO_HASH, service:'blossom',pubkey_hex:PUBKEY,name:null,tier:TIER,amount_sat:20000,duration_sec:31536000,terms_source:'created',account_deleted:0 }
              if (n.startsWith('SELECT * FROM entitlements')) {
                const [pk, svc] = args as [string, string]
                return row && row.pubkey_hex === pk && row.service === svc ? { ...row } : null
              }
              return fintoRate.first(n, args) ?? null
            },
            run: async () => {
              if (n.startsWith('INSERT INTO used_auth_events')) {
                const [id] = args as [string]
                if (authEvents.has(id)) return { success: false, meta: { changes: 0 } }
                authEvents.add(id)
                return { success: true, meta: { changes: 1 } }
              }
              const rate = fintoRate.run(n, args)
              if (rate) return rate
              if (n.startsWith('UPDATE entitlements')) {
                // Ordine del bind di settleGenericOutcome.
                const [tier, paidUntil, paymentRef, updatedAt, pk, svc, invoice] = args as [
                  string, number, string, number, string, string, string,
                ]
                if (row && row.pubkey_hex === pk && row.service === svc && row.invoice_id === invoice) {
                  row = {
                    ...row,
                    status: 'active',
                    tier,
                    paid_until: paidUntil,
                    grace_until: null,
                    reserved_until: null,
                    invoice_id: null,
                    payment_ref: paymentRef,
                    updated_at: updatedAt,
                  }
                  return { success: true, meta: { changes: 1 } }
                }
                return { success: true, meta: { changes: 0 } }
              }
              if (n.startsWith('INSERT OR IGNORE INTO orphan_payments')) {
                orphans.push(args)
                return { success: true, meta: { changes: 1 } }
              }
              if (n.startsWith('INSERT INTO entitlements')) {
                // Ordine del bind di reservePaidEntitlement.
                const [pk, svc, tier, invoiceId, bolt11, reservedUntil, createdAt, updatedAt, expected] = args as [
                  string, string, string, string, string | null, number, number, number, string | null,
                ]
                if (!row) {
                  row = {
                    pubkey_hex: pk,
                    service: svc,
                    tier,
                    status: 'pending',
                    paid_until: null,
                    grace_until: null,
                    invoice_id: invoiceId,
                    bolt11,
                    payment_ref: null,
                    reserved_until: reservedUntil,
                    reminded_stage: null,
                    created_at: createdAt,
                    updated_at: updatedAt,
                  }
                  return { success: true, meta: { changes: 1 } }
                }
                const cas = (row.status === 'pending' || row.status === 'expired') && row.invoice_id === expected
                if (!cas) return { success: true, meta: { changes: 0 } }
                row = {
                  ...row,
                  tier,
                  status: 'pending',
                  invoice_id: invoiceId,
                  bolt11,
                  reserved_until: reservedUntil,
                  paid_until: null,
                  grace_until: null,
                  payment_ref: null,
                  updated_at: updatedAt,
                }
                return { success: true, meta: { changes: 1 } }
              }
              return { success: true, meta: { changes: 0 } }
            },
          }
        },
      }
    },
  } as unknown as D1Database

  return { db, orphans, rateLog, get row() { return row } }
}

/** Un fetch phoenixd minimo: createinvoice e lookup di un incoming. */
function phoenixdFinto(pagato: { isPaid: boolean; receivedSat?: number; externalId?: string | null }) {
  const chiamate = { createinvoice: 0, incoming: 0 }
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/createinvoice')) {
      chiamate.createinvoice++
      return new Response(
        JSON.stringify({ paymentHash: NUOVO_HASH, serialized: 'lnbc1nuova', amountSat: 20000 }),
        { status: 200 },
      )
    }
    if (/\/payments\/incoming\//.test(url)) {
      chiamate.incoming++
      return new Response(
        JSON.stringify({
          isPaid: pagato.isPaid,
          receivedSat: pagato.receivedSat ?? 0,
          externalId: pagato.externalId ?? null,
          completedAt: NOW * 1000,
        }),
        { status: 200 },
      )
    }
    return new Response('non previsto', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return chiamate
}

function richiesta(): Request {
  return new Request('https://flectos.test/api/entitlement/reserve', {
    method: 'POST',
    body: JSON.stringify({ service: 'blossom', tier: TIER }),
  })
}

async function chiama(db: D1Database): Promise<Response> {
  const env = { DB: db, PHOENIXD_URL: 'https://ln.test', PHOENIXD_PASSWORD: 'pw' } as unknown as Env
  return onRequestPost({ request: richiesta(), env } as unknown as Parameters<typeof onRequestPost>[0])
}

let contatoreEventi = 0

beforeEach(() => {
  contatoreEventi = 0
  // Ogni chiamata spende una firma diversa: riusare lo stesso evento farebbe
  // scattare l'anti-replay, che è un altro test.
  verifyNip98Mock.mockImplementation(async () => ({
    ok: true,
    pubkey: PUBKEY,
    event: { id: `evento-${++contatoreEventi}` },
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('reserve: rate limit (FL-02)', () => {
  it('superato -> 429 con il codice dedicato e NESSUNA invoice coniata', async () => {
    const { db, rateLog } = fakeDb(null)
    // Budget della pubkey già consumato nella finestra.
    for (let i = 0; i < 10; i++) rateLog.push({ bucket: 'entitlement_reserve_pk', subject: PUBKEY, ts: NOW })
    const chiamate = phoenixdFinto({ isPaid: false })

    const res = await chiama(db)
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: CODICI.ENTITLEMENT_RESERVE_RATE_LIMITED })
    expect(chiamate.createinvoice).toBe(0)
    expect(chiamate.incoming).toBe(0)
  })
})

describe('reserve: idempotenza (FL-02)', () => {
  it('seconda reserve con invoice pendente viva -> STESSA invoice, nessun conio', async () => {
    const f = fakeDb(pendente())
    const chiamate = phoenixdFinto({ isPaid: false })

    const res = await chiama(f.db)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { status: string; payment: { payment_hash: string; bolt11: string } }
    expect(body.status).toBe('pending')
    expect(body.payment.payment_hash).toBe(VECCHIO_HASH)
    expect(body.payment.bolt11).toBe(VECCHIA_BOLT11)
    // Nessuna invoice nuova; l'unica chiamata a phoenixd è la verifica del pagato.
    expect(chiamate.createinvoice).toBe(0)
    expect(chiamate.incoming).toBe(1)
    // E la riga non è stata toccata.
    expect(f.row?.invoice_id).toBe(VECCHIO_HASH)
  })
})

describe('reserve: invoice pendente pagata (FL-02)', () => {
  it('non viene sovrascritta: nessun conio, entitlement attivo', async () => {
    const f = fakeDb(pendente())
    const chiamate = phoenixdFinto({ isPaid: true, receivedSat: 20000, externalId: EXT })

    const res = await chiama(f.db)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { status: string; paid_until: number }
    expect(body.status).toBe('active')
    expect(body.paid_until).toBeGreaterThan(NOW)
    expect(chiamate.createinvoice).toBe(0)
    expect(f.row?.status).toBe('active')
    expect(f.row?.invoice_id).toBeNull()
    // Pagamento accreditato: nessun orfano.
    expect(f.orphans).toEqual([])
  })
})

describe('R08: pending tier conflict', () => {
  it('never describes an old invoice as a different requested plan', async () => {
    const f = fakeDb(pendente({ tier: '1gb_1m' }))
    const calls = phoenixdFinto({ isPaid: false })
    const res = await chiama(f.db)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: CODICI.ENTITLEMENT_PENDING_TIER_CONFLICT,
      pending_tier: '1gb_1m', reserved_until: NOW + 600 })
    expect(calls.createinvoice).toBe(0)
    expect(f.row?.tier).toBe('1gb_1m')
    expect(f.row?.invoice_id).toBe(VECCHIO_HASH)
  })
})
