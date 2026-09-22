// Webhook phoenixd del rail NIP-05 alle prese con FL-08: endpoint pubblico
// senza freno, dove ogni POST con un hash valido costringe una lookup verso il
// nodo dell'operatore.
//
// Il test e' a livello di HANDLER perche' le due cose da dimostrare vivono
// nell'ordine delle chiamate, non nel calcolo:
//  - burst oltre il tetto -> 429 e NESSUNA chiamata al nodo;
//  - un webhook legittimo passa e risponde 200.
//
// phoenixd e' finto: il fetch globale intercettato conta le lookup. D1 e' un
// fake minimo che tiene in memoria il solo log del rate limit (il settle non
// tocca tabelle quando il pagamento non risulta pagato).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import { onRequestPost } from '../ln-webhook'
import type { Env } from '../../../lib/db'

const NOW = Math.floor(Date.now() / 1000)
const IP = '203.0.113.7'
const NODO_IP = '192.0.2.50'
const HASH = 'a'.repeat(64)
const BUCKET = 'nip05_ln_webhook_ip'

function fakeDb() {
  const rateLog: { bucket: string; subject: string; ts: number }[] = []

  const db = {
    prepare(sql: string) {
      const n = sql.replace(/\s+/g, ' ').trim()
      return {
        bind(...args: unknown[]) {
          return {
            first: async () => {
              if (n.startsWith('SELECT COUNT(*) AS n FROM rate_limit_log')) {
                const [bucket, subject, since] = args as [string, string, number]
                return {
                  n: rateLog.filter((r) => r.bucket === bucket && r.subject === subject && r.ts >= since).length,
                }
              }
              return null
            },
            run: async () => {
              if (n.startsWith('DELETE FROM rate_limit_log')) {
                const [bucket, subject, since] = args as [string, string, number]
                for (let i = rateLog.length - 1; i >= 0; i--) {
                  if (rateLog[i].bucket === bucket && rateLog[i].subject === subject && rateLog[i].ts < since) {
                    rateLog.splice(i, 1)
                  }
                }
                return { success: true, meta: { changes: 1 } }
              }
              if (n.startsWith('INSERT INTO rate_limit_log')) {
                const [bucket, subject, ts] = args as [string, string, number]
                rateLog.push({ bucket, subject, ts })
                return { success: true, meta: { changes: 1 } }
              }
              return { success: true, meta: { changes: 0 } }
            },
          }
        },
      }
    },
  } as unknown as D1Database

  return { db, rateLog }
}

/** Fetch phoenixd minimo: conta le lookup di un incoming payment. */
function phoenixdFinto(paid: boolean) {
  const chiamate = { incoming: 0 }
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (/\/payments\/incoming\//.test(url)) {
      chiamate.incoming++
      return new Response(
        JSON.stringify({ isPaid: paid, receivedSat: paid ? 2500 : 0, externalId: null, completedAt: NOW * 1000 }),
        { status: 200 },
      )
    }
    return new Response('non previsto', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return chiamate
}

function richiesta(hash = HASH, ip = IP): Request {
  return new Request('https://flectos.test/api/nip05/ln-webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify({ paymentHash: hash }),
  })
}

async function chiama(db: D1Database, req: Request, extra: Record<string, string> = {}): Promise<Response> {
  const env = { DB: db, PHOENIXD_URL: 'https://ln.test', PHOENIXD_PASSWORD: 'pw', ...extra } as unknown as Env
  return onRequestPost({ request: req, env } as unknown as Parameters<typeof onRequestPost>[0])
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('nip05/ln-webhook: rate limit per IP (FL-08)', () => {
  it('burst oltre il tetto -> 429, codice rate_limited e NESSUNA lookup sul nodo', async () => {
    const f = fakeDb()
    // Budget dell'IP gia' consumato nella finestra.
    for (let i = 0; i < 600; i++) f.rateLog.push({ bucket: BUCKET, subject: IP, ts: NOW })
    const chiamate = phoenixdFinto(false)

    const res = await chiama(f.db, richiesta())

    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: 'rate_limited' })
    expect(chiamate.incoming).toBe(0)
  })

  it('con PHOENIXD_WEBHOOK_IP il nodo e esentato dal freno', async () => {
    const f = fakeDb()
    // Il tetto dell'IP del nodo e' esaurito: senza esenzione sarebbe un 429.
    for (let i = 0; i < 600; i++) f.rateLog.push({ bucket: BUCKET, subject: NODO_IP, ts: NOW })
    const chiamate = phoenixdFinto(false)

    const res = await chiama(f.db, richiesta(HASH, NODO_IP), { PHOENIXD_WEBHOOK_IP: NODO_IP })

    expect(res.status).toBe(200)
    expect(chiamate.incoming).toBe(1)
  })

  it('un IP diverso dal nodo resta frenato anche con PHOENIXD_WEBHOOK_IP', async () => {
    const f = fakeDb()
    for (let i = 0; i < 600; i++) f.rateLog.push({ bucket: BUCKET, subject: IP, ts: NOW })
    const chiamate = phoenixdFinto(false)

    const res = await chiama(f.db, richiesta(HASH, IP), { PHOENIXD_WEBHOOK_IP: NODO_IP })

    expect(res.status).toBe(429)
    expect(chiamate.incoming).toBe(0)
  })

  it('un webhook legittimo passa, consuma un gettone e risponde 200', async () => {
    const f = fakeDb()
    const chiamate = phoenixdFinto(false)

    const res = await chiama(f.db, richiesta())

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, result: 'not_paid' })
    expect(chiamate.incoming).toBe(1)
    expect(f.rateLog).toHaveLength(1)
    expect(f.rateLog[0]).toMatchObject({ bucket: BUCKET, subject: IP })
  })

  it('hash malformato -> 400, nessuna lookup e nessun gettone consumato', async () => {
    const f = fakeDb()
    const chiamate = phoenixdFinto(false)

    const res = await chiama(f.db, richiesta('non-hex'))

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'bad_payment_hash' })
    expect(chiamate.incoming).toBe(0)
    expect(f.rateLog).toHaveLength(0)
  })
})
