// FL-02, seconda metà (emersa preparando le metriche UX di §5 del piano): il
// freno anti-conio mordeva anche il RIUSO.
//
// Il difetto era di una riga, ma di una riga nel posto sbagliato: i due tetti
// (`entitlement_reserve_pk` 10/h, `entitlement_reserve_ip` 30/h) si consumavano
// prima di sapere cosa la richiesta avrebbe fatto. Chi ricaricava la pagina di
// pagamento — cioè chi stava PAGANDO — consumava un gettone di conio a ogni
// ricarica, e alla decima si vedeva rispondere 429 su una prenotazione valida.
// Il commento dell'endpoint prometteva l'opposto («il riuso idempotente fa sì che
// una ricarica non consumi nulla»): la promessa era scritta, il codice no.
//
// La riparazione distingue due cose che non sono la stessa:
//  - una richiesta con una prenotazione VIVA non può coniare (l'esito è riuso,
//    già attivo o incasso orfano) → si applica un tetto di ricarica largo, il cui
//    scopo è solo impedire che il ripetere diventi un modo per far interrogare
//    phoenixd all'infinito;
//  - una richiesta che può coniare → i due tetti stretti, che sono il freno al
//    conio e restano quelli di prima, allo stesso valore.
//
// Qui si verifica il COMPORTAMENTO dell'handler con un D1 finto: quanti gettoni
// finiscono davvero nei bucket. La proprietà pura (`prenotazioneViva` copre
// esattamente il riuso) sta in `functions/lib/pay/__tests__/reserve.test.ts`.
import { describe, it, expect, beforeEach, vi } from 'vitest'

const { PUBKEY, verifyNip98Mock } = vi.hoisted(() => ({
  PUBKEY: 'a'.repeat(64),
  verifyNip98Mock: vi.fn(),
}))

// Stesso modulo degli handler: il mock è per path risolto. `event.id` è la firma
// stessa, quindi firme diverse sono eventi diversi (nessun falso replay).
vi.mock('../lib/nip98', () => ({ verifyNip98: verifyNip98Mock }))

// La riga che `getEntitlement` restituisce: la decide il test. Si tiene il resto
// del modulo VERO (il pianificatore e `prenotazioneViva` sono l'oggetto della
// verifica, non si sostituiscono).
const stato = vi.hoisted(() => ({ riga: null as Record<string, unknown> | null }))
vi.mock('../lib/pay/entitlement', async (importaOriginale) => {
  const vero = await importaOriginale<typeof import('../lib/pay/entitlement')>()
  return { ...vero, getEntitlement: async () => stato.riga }
})

import { onRequestPost as reservePost } from '../api/entitlement/reserve'
import { CODICI } from '../lib/codici'
import type { Env } from '../lib/db'

const SERVIZIO = 'blossom'
const TIER = '2gb_1y'
const HASH = 'b'.repeat(64)
const BOLT11 = 'lnbc1prenotazioneviva'

/** riga `pending` viva rispetto all'ORO reale (l'handler usa `nowSec()`). */
function rigaViva(): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000)
  return {
    pubkey_hex: PUBKEY,
    service: SERVIZIO,
    tier: TIER,
    status: 'pending',
    paid_until: null,
    grace_until: null,
    invoice_id: HASH,
    bolt11: BOLT11,
    payment_ref: null,
    reserved_until: now + 600,
    reminded_stage: null,
    created_at: now,
    updated_at: now,
  }
}

interface EsitoSql {
  success: boolean
  meta: { changes: number }
}

/**
 * D1 finto per questo endpoint: le sole tabelle che l'handler tocca in questo
 * percorso (`used_auth_events`, `rate_limit_log`, `entitlements`).
 *
 * Il conteggio dei bucket riproduce la semantica di `checkAndRecordRate`: la
 * decisione e la scrittura sono la stessa istruzione. E le due query sono
 * CONTROLLATE nella forma — se qualcuno cambia la SQL, il finto solleva invece di
 * far passare il test su una semantica che non è più quella vera.
 */
function fintoDb() {
  const usati = new Set<string>()
  const gettoni = new Map<string, number[]>()

  const chiave = (bucket: string, subject: string) => `${bucket}|${subject}`

  const db = {
    async batch(statements: {run:()=>Promise<unknown>}[]) { return Promise.all(statements.map(s=>s.run())) },
    gettoni,
    prepare(sql: string) {
      const q = sql.replace(/\s+/g, ' ').trim()
      return {
        bind(...args: unknown[]) {
          return {
            first: async () => {
              if (q.startsWith('SELECT * FROM payment_reconciliation')) return {payment_hash:HASH,service:SERVIZIO,pubkey_hex:PUBKEY,name:null,tier:TIER,amount_sat:20000,duration_sec:31536000,terms_source:'created',account_deleted:0}
              throw new Error(`query non prevista dal finto (first): ${q}`)
            },
            all: async () => {
              throw new Error(`query non prevista dal finto (all): ${q}`)
            },
            run: async (): Promise<EsitoSql> => {
              if (q.startsWith('INSERT OR IGNORE INTO payment_reconciliation')) return {success:true,meta:{changes:1}}
              if (q.startsWith('INSERT INTO used_auth_events')) {
                const [id] = args as [string]
                if (usati.has(id)) return { success: false, meta: { changes: 0 } }
                usati.add(id)
                return { success: true, meta: { changes: 1 } }
              }
              if (q.startsWith('DELETE FROM rate_limit_log')) {
                expect(q).toContain('WHERE bucket = ? AND subject = ? AND ts < ?')
                const [bucket, subject, since] = args as [string, string, number]
                const k = chiave(bucket, subject)
                gettoni.set(k, (gettoni.get(k) ?? []).filter((t) => t >= since))
                return { success: true, meta: { changes: 1 } }
              }
              if (q.startsWith('INSERT INTO rate_limit_log')) {
                // La forma conta: se la decisione non fosse più nella stessa
                // istruzione (FL-16), qui si vedrebbe.
                expect(q).toContain('WHERE (SELECT COUNT(*) FROM rate_limit_log')
                const [bucket, subject, ts, b2, s2, since, max] = args as [
                  string, string, number, string, string, number, number,
                ]
                expect([b2, s2]).toEqual([bucket, subject])
                const k = chiave(bucket, subject)
                const dentro = (gettoni.get(k) ?? []).filter((t) => t >= since)
                if (dentro.length >= max) return { success: true, meta: { changes: 0 } }
                gettoni.set(k, [...dentro, ts])
                return { success: true, meta: { changes: 1 } }
              }
              if (q.startsWith('INSERT INTO entitlements')) {
                return { success: true, meta: { changes: 1 } }
              }
              throw new Error(`query non prevista dal finto (run): ${q}`)
            },
          }
        },
      }
    },
  }
  return { db, gettoni, usati }
}

type Finto = ReturnType<typeof fintoDb>

function env(db: Finto['db']): Env {
  return { DB: db } as unknown as Env
}

/**
 * Una richiesta di prenotazione con la sua firma. La firma è il contatore: firme
 * distinte = eventi di auth distinti (l'anti-replay di FL-24 non interferisce).
 */
function richiesta(n: number): Request {
  return new Request('https://flectos.com/api/entitlement/reserve', {
    method: 'POST',
    body: JSON.stringify({ service: SERVIZIO, tier: TIER }),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Nostr firma-${n}`,
      'CF-Connecting-IP': '203.0.113.7',
    },
  })
}

async function chiama(n: number, f: Finto): Promise<number> {
  const res = await reservePost({
    request: richiesta(n),
    env: env(f.db),
  } as unknown as Parameters<typeof reservePost>[0])
  return res.status
}

/** Quanti gettoni sono stati consumati in un bucket (sommati su tutti i soggetti). */
function consumati(f: Finto, bucket: string): number {
  let n = 0
  for (const [k, ts] of f.gettoni) {
    if (k.startsWith(`${bucket}|`)) n += ts.length
  }
  return n
}

beforeEach(() => {
  stato.riga = null
  verifyNip98Mock.mockImplementation(async (header: string | null) => {
    if (!header) return { ok: false, code: CODICI.AUTH_MISSING_HEADER }
    return { ok: true, pubkey: PUBKEY, event: { id: header.replace(/^Nostr /, '') } }
  })
})

describe('FL-02, il freno sul conio non blocca chi ricarica la pagina di pagamento', () => {
  it('dodici richieste su una prenotazione viva: nessun 429, e zero gettoni di conio', async () => {
    const f = fintoDb()
    stato.riga = rigaViva()

    const esiti: number[] = []
    for (let n = 1; n <= 12; n++) esiti.push(await chiama(n, f))

    // Tutte 200: l'invoice pendente viene ri-mostrata, non si conia (il provider
    // non è configurato, quindi `provider` è null e il settle è saltato).
    expect(esiti).toEqual(Array(12).fill(200))
    // E il tetto del CONIO è rimasto intatto: 0 consumi da 10.
    expect(consumati(f, 'entitlement_reserve_pk')).toBe(0)
    expect(consumati(f, 'entitlement_reserve_ip')).toBe(0)
    // Il tetto di ricarica invece si consuma: il ripetere resta limitato.
    expect(consumati(f, 'entitlement_reserve_reload_ip')).toBe(12)
  })

  it('il tetto di ricarica ferma comunque il ciclo, molto dopo una persona', async () => {
    const f = fintoDb()
    stato.riga = rigaViva()
    let ultimo = 0
    for (let n = 1; n <= 301; n++) ultimo = await chiama(n, f)
    // 300 ricariche passano; la 301ª no. Cinque al minuto per un'ora: nessuna
    // persona lo fa, un ciclo sì.
    expect(ultimo).toBe(429)
    // E il 429 della 301ª viene dal tetto di RICARICA, non dal tetto del conio:
    // senza questa riga il test sarebbe verde anche col difetto, perché il 429
    // arriverebbe comunque — dal freno sbagliato.
    expect(consumati(f, 'entitlement_reserve_reload_ip')).toBe(300)
    expect(consumati(f, 'entitlement_reserve_pk')).toBe(0)
  })

  it('senza prenotazione viva il freno sul conio morde ancora, allo stesso valore di prima', async () => {
    const f = fintoDb()
    stato.riga = null
    const esiti: number[] = []
    for (let n = 1; n <= 11; n++) esiti.push(await chiama(n, f))
    // Le prime dieci coniano (percorso stub senza phoenixd: 201), l'undicesima no.
    expect(esiti.slice(0, 10)).toEqual(Array(10).fill(201))
    expect(esiti[10]).toBe(429)
    expect(consumati(f, 'entitlement_reserve_pk')).toBe(10)
    expect(consumati(f, 'entitlement_reserve_ip')).toBe(10)
  })

  it('una prenotazione scaduta non è "viva": si conia, e il conio consuma il tetto', async () => {
    const f = fintoDb()
    const scaduta = rigaViva()
    scaduta.reserved_until = Math.floor(Date.now() / 1000) - 1
    stato.riga = scaduta
    expect(await chiama(1, f)).toBe(201)
    expect(consumati(f, 'entitlement_reserve_pk')).toBe(1)
  })
})
