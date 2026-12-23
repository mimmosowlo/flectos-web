// FL-24 — l'evento di auth NIP-98 è MONOUSO su TUTTI gli handler firmati.
//
// Il difetto, nella sua forma generale: `verifyNip98` lega la firma a URL,
// metodo e hash del body, e la freschezza è di 60 secondi. Chi entra in possesso
// di un header Authorization (proxy che termina TLS, log di un intermediario,
// estensione) può rigiocarlo per tutta la finestra. Il consumo dell'`event.id`
// in `used_auth_events` è quello che rende la firma una volta sola; gli
// endpoint di LETTURA non lo facevano, con due motivazioni diverse e nessuna
// delle due vera:
//
//   - /api/nip05/names: «è una lettura idempotente, un refresh non deve gonfiare
//     la tabella». Ma quella lettura rivela il collegamento nome <-> pubkey, che
//     è esattamente ciò che la firma serve a non mostrare a chi non ha la chiave;
//   - /api/entitlement/status: «così il client può fare polling riusando la
//     firma». Nessun client riusa la firma: il web rifirma a ogni giro
//     (`setInterval(poll, 3000)`) e Android pure (`delay(3000)`).
//
// Qui ci sono le due metà della verifica:
//
//  1. GUARDIA (scansione delle sorgenti): ogni handler che verifica un evento
//     NIP-98 deve anche consumarlo. È per HANDLER e non per FILE: `push/register`
//     ha il POST che consumava e il DELETE che non lo faceva, e una guardia per
//     file sarebbe stata verde.
//  2. COMPORTAMENTO: i quattro handler corretti rispondono 401 `AUTH_REPLAY` al
//     secondo uso della STESSA firma, e 200 a una firma nuova.
//
// Limiti dichiarati della guardia: cerca la chiamata diretta `verifyNip98(` nel
// corpo dell'handler. Un handler che verificasse tramite un wrapper (o che
// consumasse in un helper chiamato dopo) non verrebbe visto. Non pretende che il
// consumo stia PRIMA delle validazioni di merito: quello è un ordine deliberato
// (vedi account/delete.ts: una richiesta rifiutata non deve bruciare la firma,
// perché il client può ritentarla identica), e va bene finché i percorsi che
// precedono il consumo non MUTANO nulla — che è il caso di tutti quelli in
// `functions/api` (validazioni, 403/404/409 e idempotenti senza scrittura).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const { PUBKEY, verifyNip98Mock } = vi.hoisted(() => ({
  PUBKEY: 'a'.repeat(64),
  verifyNip98Mock: vi.fn(),
}))

// Stesso modulo degli handler (`../../lib/nip98`): il mock è per path risolto,
// quindi vale anche scritto da qui. Il finto restituisce come `event.id` la
// stringa dell'header: due chiamate con la stessa firma hanno lo stesso id
// (replay), due firme diverse no.
vi.mock('../lib/nip98', () => ({ verifyNip98: verifyNip98Mock }))

// Le parti di merito non c'entrano con l'autenticazione: qui interessa solo che
// l'handler non arrivi a eseguirle al secondo giro.
vi.mock('../lib/pay/entitlement', () => ({
  getEntitlement: async () => null,
  evaluateEntitlement: () => ({ active: false, tier: null, paid_until: null, inGrace: false }),
}))
vi.mock('../lib/blossom/blobs', () => ({
  getBlobUsage: async () => 0,
  resolveBlossomQuota: async () => ({ quotaBytes: 0, tier: 'free' }),
}))

import { onRequestGet as namesGet } from '../api/nip05/names'
import { onRequestPost as statusPost } from '../api/entitlement/status'
import { onRequestPost as usagePost } from '../api/blossom/usage'
import { onRequestDelete as pushDelete } from '../api/push/register'
import { CODICI } from '../lib/codici'
import type { Env } from '../lib/db'

// --- 1. La guardia sulle sorgenti -----------------------------------------

const RADICE_API = fileURLToPath(new URL('../api', import.meta.url))

/** Ogni file .ts di handler sotto functions/api (niente lib, niente test). */
function sorgentiHandler(dir: string, acc: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome)
    if (statSync(p).isDirectory()) {
      if (nome === '__tests__' || nome === 'node_modules') continue
      sorgentiHandler(p, acc)
    } else if (nome.endsWith('.ts') && !nome.endsWith('.test.ts')) {
      acc.push(p)
    }
  }
  return acc
}

/**
 * Gli handler di una sorgente che chiamano `verifyNip98(` senza consumare
 * l'evento. Un handler è il blocco che va da `export const onRequestXxx` alla
 * riga prima del prossimo handler esportato (l'ultimo arriva a fine file).
 */
export function handlerFailOpen(sorgente: string): string[] {
  const inizi = [...sorgente.matchAll(/^export const (onRequest[A-Za-z]*)/gm)]
  const failOpen: string[] = []
  for (let i = 0; i < inizi.length; i++) {
    const da = inizi[i].index ?? 0
    const a = i + 1 < inizi.length ? inizi[i + 1].index ?? sorgente.length : sorgente.length
    const corpo = sorgente.slice(da, a)
    if (corpo.includes('verifyNip98(') && !corpo.includes('consumeAuthEvent(')) {
      failOpen.push(inizi[i][1])
    }
  }
  return failOpen
}

/** Tutti gli handler che verificano NIP-98, in tutto l'albero. */
function handlerFirmati(): { file: string; nome: string }[] {
  const trovati: { file: string; nome: string }[] = []
  for (const file of sorgentiHandler(RADICE_API)) {
    const sorgente = readFileSync(file, 'utf8')
    const inizi = [...sorgente.matchAll(/^export const (onRequest[A-Za-z]*)/gm)]
    for (let i = 0; i < inizi.length; i++) {
      const da = inizi[i].index ?? 0
      const a = i + 1 < inizi.length ? inizi[i + 1].index ?? sorgente.length : sorgente.length
      if (sorgente.slice(da, a).includes('verifyNip98(')) {
        trovati.push({ file: relative(RADICE_API, file), nome: inizi[i][1] })
      }
    }
  }
  return trovati
}

describe('FL-24, guardia: nessun handler firmato è fail-open', () => {
  it('la guardia riconosce un handler fail-open in una sorgente finta', () => {
    // Autotest della guardia: senza questo, una guardia che non trova mai niente
    // (per esempio per una regex sbagliata) resterebbe verde per sempre.
    const finta = [
      'export const onRequestPost: PagesFunction = async ({ request }) => {',
      "  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'POST', '', 0)",
      '  return new Response(null)',
      '}',
      'export const onRequestDelete: PagesFunction = async ({ request, env }) => {',
      "  const auth = await verifyNip98(request.headers.get('Authorization'), request.url, 'DELETE', '', 0)",
      '  await consumeAuthEvent(env.DB, auth.event.id, 0)',
      '  return new Response(null)',
      '}',
    ].join('\n')
    expect(handlerFailOpen(finta)).toEqual(['onRequestPost'])
  })

  it('ogni handler che verifica NIP-98 consuma anche l’evento', () => {
    const failOpen = sorgentiHandler(RADICE_API).flatMap((file) =>
      handlerFailOpen(readFileSync(file, 'utf8')).map((nome) => `${relative(RADICE_API, file)}:${nome}`),
    )
    expect(failOpen).toEqual([])
  })

  it('la scansione copre tutti gli handler firmati (non è vuota)', () => {
    // Se domani un handler smettesse di chiamare verifyNip98, il conteggio
    // scende: è un cambio di autenticazione, e va visto, non subito.
    expect(handlerFirmati().length).toBeGreaterThanOrEqual(15)
  })
})

// --- 2. Il comportamento: la firma vale una volta --------------------------

interface EsitoSql {
  success: boolean
  meta: { changes: number }
}

/**
 * D1 finto con la sola tabella `used_auth_events` (piu' la DELETE di push_subs
 * per l'ultimo endpoint). Non e' un motore SQL: riconosce le query emesse e le
 * esegue. Una query NON prevista solleva invece di rispondere "niente righe":
 * un finto accomodante farebbe passare il test anche se l'handler non arrivasse
 * mai al consumo.
 */
function fintoDb() {
  const usati = new Set<string>()
  const db = {
    usati,
    prepare(sql: string) {
      const q = sql.replace(/\s+/g, ' ').trim()
      return {
        bind(...args: unknown[]) {
          return {
            first: async () => {
              throw new Error(`query non prevista dal finto (first): ${q}`)
            },
            all: async () => {
              if (q.startsWith('SELECT * FROM names')) return { results: [] }
              throw new Error(`query non prevista dal finto (all): ${q}`)
            },
            run: async (): Promise<EsitoSql> => {
              if (q.startsWith('INSERT INTO used_auth_events')) {
                const [id] = args as [string]
                if (usati.has(id)) return { success: false, meta: { changes: 0 } }
                usati.add(id)
                return { success: true, meta: { changes: 1 } }
              }
              if (q.startsWith('DELETE FROM push_subs')) return { success: true, meta: { changes: 1 } }
              throw new Error(`query non prevista dal finto (run): ${q}`)
            },
          }
        },
      }
    },
  }
  return { usati, db }
}

type Finto = ReturnType<typeof fintoDb>

function env(db: Finto['db']): Env {
  return { DB: db } as unknown as Env
}

/** Due header Authorization diversi: due firme, due event.id. */
const FIRMA_A = 'ZmlybWEtQQ=='
const FIRMA_B = 'ZmlybWEtQg=='

function conFirma(request: Request, firma: string): Request {
  request.headers.set('Authorization', `Nostr ${firma}`)
  return request
}

/** Esegue la stessa richiesta due volte con la STESSA firma, poi con una nuova. */
async function dueVolte(
  chiama: (req: Request, db: Finto['db']) => Promise<Response>,
  costruisci: (firma: string) => Request,
): Promise<{ primo: number; replay: number; nuova: number; corpoReplay: unknown }> {
  const f = fintoDb()
  const primo = await chiama(costruisci(FIRMA_A), f.db)
  const replay = await chiama(costruisci(FIRMA_A), f.db)
  const nuova = await chiama(costruisci(FIRMA_B), f.db)
  return { primo: primo.status, replay: replay.status, nuova: nuova.status, corpoReplay: await replay.json() }
}

beforeEach(() => {
  verifyNip98Mock.mockImplementation(async (header: string | null) => {
    if (!header) return { ok: false, code: CODICI.AUTH_MISSING_HEADER }
    return { ok: true, pubkey: PUBKEY, event: { id: header } }
  })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('FL-24, la firma vale una volta anche sulle letture', () => {
  it('GET /api/nip05/names', async () => {
    const esito = await dueVolte(
      (req, db) => namesGet({ request: req, env: env(db) } as unknown as Parameters<typeof namesGet>[0]),
      (firma) => conFirma(new Request('https://flectos.com/api/nip05/names'), firma),
    )
    expect(esito.primo).toBe(200)
    expect(esito.replay).toBe(401)
    expect(esito.corpoReplay).toMatchObject({ error: CODICI.AUTH_REPLAY })
    // La firma NUOVA passa: il 401 e' il consumo di QUELLA firma, non un blocco.
    expect(esito.nuova).toBe(200)
  })

  it('POST /api/entitlement/status', async () => {
    const corpo = JSON.stringify({ service: 'inbox' })
    const richiesta = () =>
      new Request('https://flectos.com/api/entitlement/status', {
        method: 'POST',
        body: corpo,
        headers: { 'Content-Type': 'application/json' },
      })
    const esito = await dueVolte(
      (req, db) => statusPost({ request: req, env: env(db) } as unknown as Parameters<typeof statusPost>[0]),
      (firma) => conFirma(richiesta(), firma),
    )
    expect(esito.primo).toBe(200)
    expect(esito.replay).toBe(401)
    expect(esito.corpoReplay).toMatchObject({ error: CODICI.AUTH_REPLAY })
    expect(esito.nuova).toBe(200)
  })

  it('POST /api/blossom/usage', async () => {
    const richiesta = () =>
      new Request('https://flectos.com/api/blossom/usage', { method: 'POST', body: '{}' })
    const esito = await dueVolte(
      (req, db) => usagePost({ request: req, env: env(db) } as unknown as Parameters<typeof usagePost>[0]),
      (firma) => conFirma(richiesta(), firma),
    )
    expect(esito.primo).toBe(200)
    expect(esito.replay).toBe(401)
    expect(esito.corpoReplay).toMatchObject({ error: CODICI.AUTH_REPLAY })
    expect(esito.nuova).toBe(200)
  })

  it('DELETE /api/push/register (il POST lo faceva, il DELETE no)', async () => {
    const corpo = JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc' })
    const richiesta = () =>
      new Request('https://flectos.com/api/push/register', { method: 'DELETE', body: corpo })
    const esito = await dueVolte(
      (req, db) => pushDelete({ request: req, env: env(db) } as unknown as Parameters<typeof pushDelete>[0]),
      (firma) => conFirma(richiesta(), firma),
    )
    expect(esito.primo).toBe(200)
    expect(esito.replay).toBe(401)
    expect(esito.corpoReplay).toMatchObject({ error: CODICI.AUTH_REPLAY })
    expect(esito.nuova).toBe(200)
  })
})

// Il nonce lato client e' l'altra meta' dello stesso finding: senza, due
// richieste identiche nello stesso secondo avrebbero lo stesso id e la seconda
// sarebbe un falso replay. Vedi src/lib/nostr/__tests__/nip98Nonce.test.ts.
describe("FL-24, il finto D1 non e' accomodante", () => {
  it('una query non prevista solleva invece di rispondere vuoto', async () => {
    const f = fintoDb()
    await expect(
      (f.db.prepare('SELECT 1 FROM altra_tabella').bind() as { run: () => Promise<unknown> }).run(),
    ).rejects.toThrow(/query non prevista/)
  })

  it('la seconda firma diversa non e’ un replay', async () => {
    const f = fintoDb()
    expect(await chiamaNames(f.db, FIRMA_A)).toBe(200)
    expect(await chiamaNames(f.db, FIRMA_B)).toBe(200)
    expect(await chiamaNames(f.db, FIRMA_A)).toBe(401)
  })
})

async function chiamaNames(db: Finto['db'], firma: string): Promise<number> {
  const req = conFirma(new Request('https://flectos.com/api/nip05/names'), firma)
  const res = await namesGet({ request: req, env: env(db) } as unknown as Parameters<typeof namesGet>[0])
  return res.status
}
