// FL-16 (audit 2026-09-21): il rate limiter condiviso non era atomico.
//
// `checkAndRecordRate` faceva `DELETE`, poi `SELECT COUNT(*)`, poi `INSERT`: fra
// la lettura e la scrittura c'è una finestra in cui N richieste concorrenti
// leggono lo stesso conteggio — tutte sotto il limite — e inseriscono tutte. Il
// tetto si aggira con la concorrenza, che è il modo in cui arriva un attacco a un
// endpoint a consumo (l'API TURN di Cloudflare, phoenixd, il registro dei nomi).
//
// Il fix mette conteggio e inserimento in UNA istruzione. Qui il test non poteva
// essere "una query è stata emessa": serve dimostrare che la **concorrenza non
// passa**, e per farlo il finto D1 esegue la semantica di SQLite per questa
// tabella — comprese le due forme, quella atomica e quella vulnerabile. Se
// qualcuno tornasse a spezzare la decisione in due istruzioni, il primo test
// tornerebbe rosso invece di restare verde per distrazione (stesso schema del
// finto D1 in `api/push/__tests__/register.test.ts`).
import { describe, it, expect } from 'vitest'
import { checkAndRecordRate, posInt, clientIp } from '../ratelimit'

interface Riga {
  bucket: string
  subject: string
  ts: number
}

/**
 * Un D1 finto che si comporta come SQLite su `rate_limit_log`.
 *
 * Ogni operazione cede il turno una volta (`await Promise.resolve()`): è così
 * che due chiamate lanciate insieme si intrecciano come due richieste vere, senza
 * aver bisogno di thread.
 */
class D1Finto {
  righe: Riga[] = []
  /** Le istruzioni ricevute, per poter dire QUANTE ne servono per decidere. */
  istruzioni: string[] = []

  private conta(bucket: string, subject: string, since: number): number {
    return this.righe.filter((r) => r.bucket === bucket && r.subject === subject && r.ts >= since).length
  }

  private static async turno(): Promise<void> {
    await Promise.resolve()
  }

  prepare(sql: string) {
    const finto = this
    const normalizzato = sql.replace(/\s+/g, ' ').trim()
    finto.istruzioni.push(normalizzato)
    return {
      bind(...p: unknown[]) {
        return {
          async run() {
            await D1Finto.turno()
            // Potatura: non decide niente, toglie solo le righe scadute.
            if (/^DELETE/i.test(normalizzato)) {
              const [bucket, subject, since] = p as [string, string, number]
              const prima = finto.righe.length
              finto.righe = finto.righe.filter(
                (r) => !(r.bucket === bucket && r.subject === subject && r.ts < since),
              )
              return { meta: { changes: prima - finto.righe.length } }
            }
            // Forma ATOMICA: conteggio e inserimento nella stessa istruzione.
            if (/^INSERT[\s\S]*SELECT[\s\S]*COUNT/i.test(normalizzato)) {
              const [bucket, subject, ts, , , since, max] = p as [
                string, string, number, string, string, number, number,
              ]
              if (finto.conta(bucket, subject, since) >= max) return { meta: { changes: 0 } }
              finto.righe.push({ bucket, subject, ts })
              return { meta: { changes: 1 } }
            }
            // Forma VULNERABILE: inserimento nudo, senza guardia.
            if (/^INSERT/i.test(normalizzato)) {
              const [bucket, subject, ts] = p as [string, string, number]
              finto.righe.push({ bucket, subject, ts })
              return { meta: { changes: 1 } }
            }
            throw new Error(`SQL non riconosciuto dal finto D1: ${normalizzato}`)
          },
          async first<T>() {
            await D1Finto.turno()
            if (/^SELECT COUNT/i.test(normalizzato)) {
              const [bucket, subject, since] = p as [string, string, number]
              return { n: finto.conta(bucket, subject, since) } as T
            }
            throw new Error(`SQL non riconosciuto dal finto D1: ${normalizzato}`)
          },
        }
      },
    }
  }
}

const db = (f: D1Finto) => f as unknown as D1Database
const LIMITE = { bucket: 'turn', subject: 'ip-1', max: 2, windowSec: 60 }

describe('checkAndRecordRate: il tetto regge anche con richieste concorrenti', () => {
  it('due richieste INSIEME con `max: 1`: una sola passa', async () => {
    // È il finding, in una riga. Con `DELETE` + `SELECT` + `INSERT` separati
    // entrambe leggono 0 e entrambe inseriscono: due richieste passano dove il
    // tetto ne ammette una.
    const f = new D1Finto()
    const esiti = await Promise.all([
      checkAndRecordRate(db(f), { ...LIMITE, max: 1 }, 1000),
      checkAndRecordRate(db(f), { ...LIMITE, max: 1 }, 1000),
    ])
    expect(esiti.filter(Boolean)).toHaveLength(1)
    expect(f.righe).toHaveLength(1)
  })

  it('dieci richieste insieme con `max: 3`: ne passano tre', async () => {
    const f = new D1Finto()
    const esiti = await Promise.all(
      Array.from({ length: 10 }, () => checkAndRecordRate(db(f), { ...LIMITE, max: 3 }, 1000)),
    )
    expect(esiti.filter(Boolean)).toHaveLength(3)
    expect(f.righe).toHaveLength(3)
  })

  it('sequenziale: il tetto si raggiunge e poi si smette', async () => {
    const f = new D1Finto()
    expect(await checkAndRecordRate(db(f), LIMITE, 1000)).toBe(true)
    expect(await checkAndRecordRate(db(f), LIMITE, 1001)).toBe(true)
    expect(await checkAndRecordRate(db(f), LIMITE, 1002)).toBe(false)
  })

  it('la finestra scorre: dopo la scadenza si riparte', async () => {
    const f = new D1Finto()
    await checkAndRecordRate(db(f), LIMITE, 1000)
    await checkAndRecordRate(db(f), LIMITE, 1001)
    expect(await checkAndRecordRate(db(f), LIMITE, 1002)).toBe(false)
    // Oltre i 60 s le prime due sono scadute: la potatura le toglie e c'è spazio.
    expect(await checkAndRecordRate(db(f), LIMITE, 1061)).toBe(true)
  })

  it('soggetti e bucket NON si consumano a vicenda', async () => {
    const f = new D1Finto()
    await checkAndRecordRate(db(f), LIMITE, 1000)
    await checkAndRecordRate(db(f), LIMITE, 1000)
    expect(await checkAndRecordRate(db(f), LIMITE, 1000)).toBe(false)
    // Stesso bucket, altro soggetto: budget suo.
    expect(await checkAndRecordRate(db(f), { ...LIMITE, subject: 'ip-2' }, 1000)).toBe(true)
    // Altro bucket, stesso soggetto: budget suo.
    expect(await checkAndRecordRate(db(f), { ...LIMITE, bucket: 'nip05' }, 1000)).toBe(true)
  })

  it('la decisione costa UNA istruzione, oltre alla potatura', async () => {
    // Non è pignoleria: se la decisione tornasse a due istruzioni, la finestra
    // fra le due riaprirebbe il buco. Qui si fissa il numero.
    const f = new D1Finto()
    await checkAndRecordRate(db(f), LIMITE, 1000)
    const decisione = f.istruzioni.filter((s) => !/^DELETE/i.test(s))
    expect(decisione).toHaveLength(1)
    expect(decisione[0]).toMatch(/^INSERT[\s\S]*SELECT[\s\S]*COUNT/i)
  })

  it('se il database non risponde si CONSENTE: è un freno, non un\'autorizzazione', async () => {
    // Fail-open deliberato e documentato: far cadere le chiamate di tutti perché
    // D1 ha un singhiozzo sarebbe un danno maggiore dell'abuso che previene. Chi
    // DEVE essere fermato (auth, entitlement, quota) è fermato altrove, chiuso.
    const rotto = {
      prepare() {
        throw new Error('D1 non raggiungibile')
      },
    } as unknown as D1Database
    expect(await checkAndRecordRate(rotto, LIMITE, 1000)).toBe(true)
  })
})

describe('gli helper del modulo', () => {
  it('clientIp non legge X-Forwarded-For, che il client può scrivere', () => {
    // `CF-Connecting-IP` lo mette l'edge; `X-Forwarded-For` è input del
    // chiamante, e leggerlo permetterebbe di cambiare soggetto a piacere.
    const req = new Request('https://x/y', {
      headers: { 'CF-Connecting-IP': '1.2.3.4', 'X-Forwarded-For': '9.9.9.9' },
    })
    expect(clientIp(req)).toBe('1.2.3.4')
    expect(clientIp(new Request('https://x/y'))).toBe('ip-sconosciuto')
  })

  it('posInt accetta solo numeri positivi e altrimenti usa il default', () => {
    expect(posInt('10', 5)).toBe(10)
    expect(posInt('0', 5)).toBe(5)
    expect(posInt('-3', 5)).toBe(5)
    expect(posInt('abc', 5)).toBe(5)
    expect(posInt(undefined, 5)).toBe(5)
  })
})
