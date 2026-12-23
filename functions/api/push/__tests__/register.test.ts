// Registrazione push alle prese con FL-50: chiunque poteva cancellare la
// subscription di un altro.
//
// La registrazione con `exclusive` (default) faceva
//   DELETE FROM push_subs WHERE endpoint = ? AND pubkey_hex != ?
// cioe' cancellava le righe di ALTRE pubkey che condividevano l'endpoint. La
// giustificazione era che l'endpoint e' una URL capability, ma la decisione si
// basava su un valore fornito dal RICHIEDENTE, non su una prova di proprieta'
// legata alla firma: bastava conoscere (o indovinare, o intercettare) l'endpoint
// altrui per disiscrivere la vittima.
//
// Il test e' a livello di HANDLER perche' cio' che conta e' quale SQL viene
// emesso e con quali parametri: NIP-98 e' finto (mock del modulo, il pubkey
// firmato lo decide il test) e D1 e' un fake che riconosce le query di
// `push_subs` e le ESEGUE. Il fake implementa ANCHE la forma vulnerabile
// (`pubkey_hex != ?`): se qualcuno la reintroducesse, il primo test tornerebbe
// rosso, non resterebbe verde per distrazione.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { PUBKEY_A, PUBKEY_B, verifyNip98Mock, stato } = vi.hoisted(() => ({
  PUBKEY_A: 'a'.repeat(64),
  PUBKEY_B: 'b'.repeat(64),
  verifyNip98Mock: vi.fn(),
  // Pubkey "firmata" dalla richiesta in corso: il mock di NIP-98 la restituisce.
  stato: { firmatoDa: 'a'.repeat(64), eventi: 0 },
}))

vi.mock('../../../lib/nip98', () => ({ verifyNip98: verifyNip98Mock }))

import { onRequestPost, onRequestDelete } from '../register'
import type { Env } from '../../../lib/db'

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123'
const ALTRO_ENDPOINT = 'https://updates.push.services.mozilla.com/wpush/v2/xyz'

interface Riga {
  pubkey_hex: string
  endpoint: string
  p256dh: string
  auth: string
  seen_ids: string | null
  last_push_at: number | null
  created_at: number
}

function riga(pubkey: string, endpoint: string, p256dh = 'p256dh-originale'): Riga {
  return { pubkey_hex: pubkey, endpoint, p256dh, auth: 'auth', seen_ids: null, last_push_at: null, created_at: 1 }
}

/**
 * D1 finto per la sola tabella `push_subs` (piu' il log anti-replay). Non e' un
 * motore SQL: riconosce le query che l'handler emette e le applica, cosi' la
 * prova e' su "quali righe restano", non sulla sintassi.
 */
function fakeDb(iniziale: Riga[] = []) {
  const chiave = (pk: string, ep: string) => `${pk}\u0000${ep}`
  const righe = new Map<string, Riga>()
  for (const r of iniziale) righe.set(chiave(r.pubkey_hex, r.endpoint), { ...r })
  const usati = new Set<string>()

  const db = {
    prepare(sql: string) {
      const q = sql.replace(/\s+/g, ' ').trim()
      return {
        bind(...args: unknown[]) {
          return {
            first: async () => null,
            all: async () => ({ results: [] }),
            run: async () => {
              if (q.startsWith('INSERT INTO used_auth_events')) {
                const [id] = args as [string]
                if (usati.has(id)) return { success: false, meta: { changes: 0 } }
                usati.add(id)
                return { success: true, meta: { changes: 1 } }
              }
              if (q.startsWith('INSERT INTO push_subs')) {
                const [pk, ep, p256dh, auth, created] = args as [string, string, string, string, number]
                const precedente = righe.get(chiave(pk, ep))
                // ON CONFLICT(pubkey_hex, endpoint) DO UPDATE SET p256dh, auth,
                // created_at: seen_ids e last_push_at non vengono toccati.
                righe.set(chiave(pk, ep), {
                  pubkey_hex: pk, endpoint: ep, p256dh, auth,
                  seen_ids: precedente?.seen_ids ?? null,
                  last_push_at: precedente?.last_push_at ?? null,
                  created_at: created,
                })
                return { success: true, meta: { changes: 1 } }
              }
              // Rate-limit (W-SEC-3): sempre sotto il tetto in questi test, che
              // misurano altro. Il tetto vero ha il suo test su SQLite reale.
              if (q.includes('rate_limit_log')) return { success: true, meta: { changes: 1 } }
              // Tetto ai dispositivi per pubkey (W-SEC-3): si tengono i più recenti.
              if (q.startsWith('DELETE FROM push_subs WHERE pubkey_hex = ? AND endpoint NOT IN')) {
                // Prima chi si registra adesso, poi l'attività più recente.
                const [pk, , appena, limite] = args as [string, string, string, number]
                const attivita = (r: { created_at?: number | null; last_push_at?: number | null }) =>
                  Math.max(r.last_push_at ?? 0, r.created_at ?? 0)
                const tenute = [...righe.values()].filter(r => r.pubkey_hex === pk)
                  .sort((x, y) => Number(y.endpoint === appena) - Number(x.endpoint === appena) ||
                    attivita(y) - attivita(x) || x.endpoint.localeCompare(y.endpoint))
                  .slice(0, limite).map(r => r.endpoint)
                let changes = 0
                for (const [k, r] of [...righe]) {
                  if (r.pubkey_hex === pk && !tenute.includes(r.endpoint)) { righe.delete(k); changes++ }
                }
                return { success: true, meta: { changes } }
              }
              if (q.startsWith('DELETE FROM push_subs')) {
                let ep: string
                let pk: string
                let altre = false
                if (q.includes('endpoint = ? AND pubkey_hex != ?')) {
                  // La forma VULNERABILE di FL-50: colpisce le altre pubkey.
                  [ep, pk] = args as [string, string]
                  altre = true
                } else if (q.includes('endpoint = ? AND pubkey_hex = ?')) {
                  [ep, pk] = args as [string, string]
                } else if (q.includes('pubkey_hex = ? AND endpoint = ?')) {
                  [pk, ep] = args as [string, string]
                } else {
                  throw new Error(`DELETE push_subs inattesa: ${q}`)
                }
                let changes = 0
                for (const [k, r] of [...righe]) {
                  if (r.endpoint !== ep) continue
                  if (altre ? r.pubkey_hex !== pk : r.pubkey_hex === pk) { righe.delete(k); changes++ }
                }
                return { success: true, meta: { changes } }
              }
              return { success: true, meta: { changes: 0 } }
            },
          }
        },
      }
    },
  } as unknown as D1Database

  return { db, righe, get: (pk: string, ep: string) => righe.get(chiave(pk, ep)) }
}

function richiestaPost(endpoint: string, extra: Record<string, unknown> = {}): Request {
  return new Request('https://flectos.test/api/push/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subscription: { endpoint, keys: { p256dh: 'p256dh-nuovo', auth: 'auth' } },
      ...extra,
    }),
  })
}

function richiestaDelete(endpoint: string): Request {
  return new Request('https://flectos.test/api/push/register', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  })
}

function env(db: D1Database): Env {
  return { DB: db } as unknown as Env
}

async function chiamaPost(db: D1Database, req: Request): Promise<Response> {
  return onRequestPost({ request: req, env: env(db) } as unknown as Parameters<typeof onRequestPost>[0])
}

async function chiamaDelete(db: D1Database, req: Request): Promise<Response> {
  return onRequestDelete({ request: req, env: env(db) } as unknown as Parameters<typeof onRequestDelete>[0])
}

beforeEach(() => {
  stato.firmatoDa = PUBKEY_A
  stato.eventi = 0
  // Ogni chiamata spende una firma diversa: riusare lo stesso evento farebbe
  // scattare l'anti-replay, che qui non c'entra.
  verifyNip98Mock.mockImplementation(async () => ({
    ok: true,
    pubkey: stato.firmatoDa,
    event: { id: `evento-${++stato.eventi}` },
  }))
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('push/register POST: la DELETE tocca solo la pubkey firmata (FL-50)', () => {
  it('una richiesta firmata da A non cancella la subscription di B sullo stesso endpoint', async () => {
    const f = fakeDb([riga(PUBKEY_B, ENDPOINT)])
    stato.firmatoDa = PUBKEY_A

    const res = await chiamaPost(f.db, richiestaPost(ENDPOINT))

    expect(res.status).toBe(201)
    // La riga di B e' intatta, con le sue chiavi originali: e' il cuore di FL-50.
    expect(f.get(PUBKEY_B, ENDPOINT)).toMatchObject({ p256dh: 'p256dh-originale', auth: 'auth' })
    // E la registrazione di A e' andata a buon fine.
    expect(f.get(PUBKEY_A, ENDPOINT)).toMatchObject({ p256dh: 'p256dh-nuovo' })
    expect(f.righe.size).toBe(2)
  })

  it('vale anche con exclusive:false e con exclusive esplicito', async () => {
    for (const exclusive of [false, true]) {
      const f = fakeDb([riga(PUBKEY_B, ENDPOINT)])
      const res = await chiamaPost(f.db, richiestaPost(ENDPOINT, { exclusive }))
      expect(res.status).toBe(201)
      expect(f.get(PUBKEY_B, ENDPOINT)).toBeTruthy()
    }
  })

  it('il flusso legittimo (stessa pubkey) continua a funzionare e aggiorna le chiavi', async () => {
    const f = fakeDb([riga(PUBKEY_A, ENDPOINT)])
    stato.firmatoDa = PUBKEY_A

    const res = await chiamaPost(f.db, richiestaPost(ENDPOINT))

    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ ok: true, exclusive: true })
    expect(f.get(PUBKEY_A, ENDPOINT)).toMatchObject({ p256dh: 'p256dh-nuovo' })
    expect(f.righe.size).toBe(1)
  })

  it('exclusive non tocca gli altri device della stessa pubkey', async () => {
    const f = fakeDb([riga(PUBKEY_A, ALTRO_ENDPOINT)])
    stato.firmatoDa = PUBKEY_A

    const res = await chiamaPost(f.db, richiestaPost(ENDPOINT))

    expect(res.status).toBe(201)
    expect(f.get(PUBKEY_A, ALTRO_ENDPOINT)).toBeTruthy()
    expect(f.get(PUBKEY_A, ENDPOINT)).toBeTruthy()
  })
})

describe('push/register DELETE: si rimuove solo la propria riga (FL-50)', () => {
  it('A con l\'endpoint di B non cancella la riga di B', async () => {
    const f = fakeDb([riga(PUBKEY_A, ENDPOINT), riga(PUBKEY_B, ENDPOINT)])
    stato.firmatoDa = PUBKEY_A

    const res = await chiamaDelete(f.db, richiestaDelete(ENDPOINT))

    expect(res.status).toBe(200)
    expect(f.get(PUBKEY_A, ENDPOINT)).toBeUndefined()
    expect(f.get(PUBKEY_B, ENDPOINT)).toBeTruthy()
  })
})

describe('push/register POST: token FCM dell\'app Android Play', () => {
  const TOKEN = 'dGVzdA:APA91b' + 'y'.repeat(140)
  const ACCOUNT = JSON.stringify({ project_id: 'flectos-test', client_email: 'p@flectos-test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nAA==\n-----END PRIVATE KEY-----\n' })
  function postFcm(db: D1Database, body: unknown, conAccount = true): Promise<Response> {
    const request = new Request('https://flectos.test/api/push/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const e = { DB: db, ...(conAccount ? { FCM_SERVICE_ACCOUNT: ACCOUNT } : {}) } as unknown as Env
    return onRequestPost({ request, env: e } as unknown as Parameters<typeof onRequestPost>[0])
  }

  it('registra il token come endpoint fcm: per la pubkey firmata', async () => {
    const f = fakeDb()
    const res = await postFcm(f.db, { fcm: { token: TOKEN } })
    expect(res.status).toBe(201)
    expect(f.get(PUBKEY_A, 'fcm:' + TOKEN)).toMatchObject({ p256dh: '', auth: '' })
  })

  it('token malformato: 422, niente scritto', async () => {
    const f = fakeDb()
    for (const token of ['corto', 'https://127.0.0.1/' + 'x'.repeat(40), undefined]) {
      expect((await postFcm(f.db, { fcm: { token } })).status).toBe(422)
    }
    expect(f.righe.size).toBe(0)
  })

  it('server senza service account: 503 col codice dedicato, cosi\' l\'app ripiega', async () => {
    const f = fakeDb()
    const res = await postFcm(f.db, { fcm: { token: TOKEN } }, false)
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ error: 'PUSH_FCM_NOT_CONFIGURED' })
    expect(f.righe.size).toBe(0)
  })

  it('il DELETE con l\'endpoint fcm: rimuove la riga', async () => {
    const f = fakeDb([riga(PUBKEY_A, 'fcm:' + TOKEN)])
    expect((await chiamaDelete(f.db, richiestaDelete('fcm:' + TOKEN))).status).toBe(200)
    expect(f.righe.size).toBe(0)
  })
})
