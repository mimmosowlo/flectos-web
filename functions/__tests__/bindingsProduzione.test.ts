// FL-67 (audit 2026-09-21): i binding di produzione erano gestiti dalla dashboard
// e non verificabili dal repository.
//
// La parte che si puo' verificare da qui e' la domanda «cosa PRETENDE il codice?».
// Prima di questo file la risposta stava in tre posti diversi e in nessuno in
// modo completo: il tipo `Env` in `lib/db.ts` (25 chiavi), le estensioni locali
// sparse (`TURN_KEY_ID` e `TURN_KEY_API_TOKEN` stanno in `api/turn/credentials.ts`,
// `ASSETS` non e' dichiarato da nessuna parte perche' lo fornisce Pages), e l'uso
// reale sparso in ~90 file. Un binding usato nel codice e assente in produzione e'
// un 500 a runtime; un binding rimosso dalla dashboard lasciando il codice che lo
// usa e' lo stesso guasto, scoperto dall'utente.
//
// `bindings-produzione.json` e' l'elenco unico, e questo test lo lega al codice in
// due direzioni:
//
//  1. ogni `env.<NOME>` usato nelle Functions o nel worker inbox DEVE essere in
//     elenco — se qualcuno aggiunge un binding e non lo dichiara, e' rosso qui;
//  2. ogni voce dell'elenco DEVE essere usata dal codice (o dichiarata come
//     fornita dalla piattaforma, con la sua nota): un elenco che invecchia non
//     serve a nessuno.
//
// La seconda meta' — «la produzione ha davvero questo elenco?» — non si puo'
// verificare da un test senza credenziali: la fa `scripts/verifica-bindings.mjs`
// contro l'API di Cloudflare, con i tre esiti separati (0 combacia, 1 diverge,
// 2 non eseguito).
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const radice = fileURLToPath(new URL('../..', import.meta.url))

interface Voce {
  nome: string
  tipo: string
  richiesto: boolean
  fornitoDallaPiattaforma?: boolean
  nota?: string
}
interface Inventario {
  _nota: string
  pages: { progetto: string; binding: Voce[] }
  worker: { nome: string; binding: Voce[] }
}

const inventario = JSON.parse(readFileSync(join(radice, 'bindings-produzione.json'), 'utf8')) as Inventario
const TIPI = new Set(['d1', 'r2', 'asset', 'durable_object', 'var', 'secret'])

/** I file .ts delle Functions e del worker inbox, senza i test. */
function sorgenti(dir: string, acc: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    if (nome === 'node_modules' || nome === '__tests__' || nome === 'dist') continue
    const p = join(dir, nome)
    if (statSync(p).isDirectory()) sorgenti(p, acc)
    else if (nome.endsWith('.ts') && !nome.endsWith('.test.ts')) acc.push(p)
  }
  return acc
}

/**
 * I nomi usati come `env.<NOME>`, con i commenti RIMOSSI.
 *
 * Senza togliere i commenti si conterebbe anche una menzione come quella in
 * `_middleware.ts` («questo middleware tocca solo request e env.ASSETS»), e un
 * elenco costruito sulle chiacchiere invece che sul codice e' un elenco che
 * chiede binding che nessuno legge.
 *
 * L'elenco e' PER DEPLOYMENT, non unico: `functions/**` gira sulle Pages,
 * `workers/inbox/**` e' un worker separato con i suoi binding. Unirli lascerebbe
 * passare il caso peggiore — un binding usato dalle Functions e dichiarato solo
 * per il worker — ed e' il buco che la prima versione di questo test aveva
 * (scoperto togliendo `PUSH_NOTIFY_SECRET` dai soli Pages: restava verde, perche'
 * lo stesso nome compare anche fra i binding del worker).
 */
function bindingUsati(cartella: string): Map<string, string> {
  const usati = new Map<string, string>()
  for (const f of sorgenti(join(radice, cartella))) {
    const codice = readFileSync(f, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')   // blocchi /* ... */
      .replace(/^\s*\/\/.*$/gm, '')       // righe // ...
    for (const m of codice.matchAll(/env\.([A-Z][A-Z0-9_]*)/g)) {
      // `context.env.ASSETS` e `this.env.PUSH_NOTIFY_URL` sono binding; quello
      // che non lo e' mai e' `process.env.*` — ed e' l'unica cosa da escludere.
      if (codice.slice(Math.max(0, m.index - 8), m.index).endsWith('process.')) continue
      if (!usati.has(m[1])) usati.set(m[1], relative(radice, f))
    }
  }
  return usati
}

describe('FL-67 — l’elenco dei binding di produzione combacia con il codice', () => {
  const usatiPages = bindingUsati('functions')
  const usatiWorker = bindingUsati('workers/inbox/src')
  const dichiarati = [...inventario.pages.binding, ...inventario.worker.binding]

  it('il codice non usa binding fuori elenco, per deployment', () => {
    const controlla = (usati: Map<string, string>, voci: Voce[], dove: string) => {
      const inElenco = new Set(voci.map((v) => v.nome))
      return [...usati.entries()]
        .filter(([nome]) => !inElenco.has(nome))
        .map(([nome, file]) => `${nome} usato in ${file} ma non è fra i binding del ${dove}`)
    }
    expect(controlla(usatiPages, inventario.pages.binding, 'sito Pages')).toEqual([])
    expect(controlla(usatiWorker, inventario.worker.binding, 'worker inbox')).toEqual([])
  })

  it('l’elenco non contiene voci morte', () => {
    const morte = [
      ...inventario.pages.binding
        .filter((v) => !usatiPages.has(v.nome) && v.fornitoDallaPiattaforma !== true)
        .map((v) => `pages:${v.nome}`),
      ...inventario.worker.binding.filter((v) => !usatiWorker.has(v.nome)).map((v) => `worker:${v.nome}`),
    ]
    expect(morte, 'voci dell’elenco che il codice non usa più').toEqual([])
  })

  it('ogni voce dice tipo, obbligatorietà e a cosa serve', () => {
    for (const v of dichiarati) {
      expect(TIPI.has(v.tipo), `${v.nome}: tipo sconosciuto «${v.tipo}»`).toBe(true)
      expect(typeof v.richiesto, `${v.nome}: manca il flag richiesto`).toBe('boolean')
      // La nota è la parte umana: un elenco di nomi non dice a chi configura la
      // dashboard cosa sta configurando, né cosa si rompe senza.
      expect((v.nota ?? '').length, `${v.nome}: la nota è troppo corta per servire a qualcosa`).toBeGreaterThan(40)
    }
    expect(inventario.pages.progetto.length).toBeGreaterThan(0)
    expect(inventario.worker.nome.length).toBeGreaterThan(0)
    expect(inventario._nota.length).toBeGreaterThan(80)
  })

  it('i binding che esistono solo perché li fornisce la piattaforma sono dichiarati tali', () => {
    // `ASSETS` non si configura: esiste perché il progetto è un sito Pages. Se
    // un domani ne comparisse un altro, va dichiarato allo stesso modo — non
    // aggiunto all'elenco come se qualcuno dovesse crearlo a mano.
    const piattaforma = dichiarati.filter((v) => v.fornitoDallaPiattaforma === true).map((v) => v.nome)
    for (const nome of piattaforma) {
      expect(usatiPages.has(nome), `${nome} è dichiarato fornito dalla piattaforma ma il codice non lo usa`).toBe(true)
    }
    expect(piattaforma).toContain('ASSETS')
  })

  it('i segreti sono separati dalle variabili', () => {
    // Chi configura la dashboard deve sapere quali valori sono segreti (mai in
    // chiaro in un file, mai nei log) e quali sono taratura.
    const segreti = dichiarati.filter((v) => v.tipo === 'secret').map((v) => v.nome)
    expect(segreti).toContain('PHOENIXD_PASSWORD')
    expect(segreti).toContain('VAPID_PRIVATE')
    expect(segreti).toContain('PUSH_NOTIFY_SECRET')
    // La chiave privata di firma VAPID e la password limitata di phoenixd sono
    // le due la cui perdita ha un effetto diretto e visibile.
    expect(segreti).not.toContain('VAPID_PUBLIC')
    expect(segreti).not.toContain('PHOENIXD_URL')
  })
})
