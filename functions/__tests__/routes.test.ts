// `_routes.json` decide quali path invocano il runtime Functions. Una Function
// il cui path NON è nell'include semplicemente non gira: nessun errore, nessun
// log, la richiesta cade sul fallback statico. È già successo con
// /api/turn/credentials, che è rimasto fuori dall'include mentre l'entitlement
// `calls` veniva venduto — i clienti paganti non ricevevano TURN, in silenzio.
//
// Questo test non guarda il comportamento: guarda che il file su disco e le
// Function su disco raccontino la stessa storia.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const functionsDir = fileURLToPath(new URL('..', import.meta.url))

interface Routes {
  include: string[]
  exclude: string[]
}

const routes = JSON.parse(readFileSync(join(functionsDir, '_routes.json'), 'utf-8')) as Routes

/** Ogni file .ts sotto functions/ che è un handler di rotta (non lib, non test). */
function routeFiles(dir: string, acc: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome)
    if (statSync(p).isDirectory()) {
      if (nome === 'lib' || nome === '__tests__' || nome === 'node_modules') continue
      routeFiles(p, acc)
    } else if (nome.endsWith('.ts') && !nome.endsWith('.test.ts')) {
      acc.push(p)
    }
  }
  return acc
}

/** Path URL servito da un file, secondo il routing file-based di Pages. */
function urlPath(file: string): string {
  const rel = relative(functionsDir, file).split(sep).join('/')
  const senzaExt = rel.replace(/\.ts$/, '')
  // `[hash].ts` → segmento dinamico; `index.ts` → la directory stessa.
  const segmenti = senzaExt.split('/').map((s) => (s.startsWith('[') ? 'x' : s))
  if (segmenti[segmenti.length - 1] === 'index') segmenti.pop()
  return '/' + segmenti.join('/')
}

/** Un pattern di _routes.json (con `*` finale opzionale) copre questo path? */
function copre(pattern: string, path: string): boolean {
  if (pattern.endsWith('/*')) return path.startsWith(pattern.slice(0, -1))
  if (pattern.endsWith('*')) return path.startsWith(pattern.slice(0, -1))
  return pattern === path
}

describe('_routes.json', () => {
  const files = routeFiles(functionsDir)

  it('trova le Function su disco', () => {
    expect(files.length).toBeGreaterThan(10)
  })

  it('copre OGNI Function con almeno una regola di include', () => {
    const scoperte = files
      .map((f) => ({ file: relative(functionsDir, f), path: urlPath(f) }))
      .filter(({ path }) => !routes.include.some((p) => copre(p, path)))
    expect(scoperte, `Function non raggiungibili in produzione: ${JSON.stringify(scoperte, null, 2)}`).toEqual([])
  })

  it('non ha regole di include che non servono più alcuna Function', () => {
    const paths = files.map(urlPath)
    // `/.well-known/nostr.json` è servito da nostr.json.ts: il punto nel nome è
    // parte del file, non un'estensione, quindi il match va fatto sul prefisso.
    const orfane = routes.include.filter(
      (p) => !paths.some((path) => copre(p, path) || path.startsWith(p.replace(/\*$/, ''))),
    )
    expect(orfane, `regole senza Function corrispondente: ${orfane.join(', ')}`).toEqual([])
  })
})
