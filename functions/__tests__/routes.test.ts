// Dove Cloudflare Pages cerca `_routes.json` — e dove NON lo cerca.
//
// Pages legge `_routes.json` dalla CARTELLA DI OUTPUT della build (`dist/`).
// Nel repo ci si arriva mettendolo in `public/`, che Vite copia in `dist/` —
// ed è esattamente ciò che fanno `_headers` e `_redirects`. Un file in
// `functions/` NON viene copiato da nessuna parte: è inerte.
//
// Perché questo test esiste. Il repo aveva `functions/_routes.json` con un
// elenco di path, e /api/turn/* non era fra quelli. Sembrava la prova che
// l'endpoint TURN non venisse mai eseguito in produzione — un audit l'ha
// concluso, e ci si è messo mano. Verificato contro la produzione: quel file
// non lo legge nessuno, Pages genera le rotte da sé a partire dall'albero
// `functions/`, e l'endpoint era raggiungibile da sempre.
//
// Un file di configurazione che non configura niente è peggio che assente:
// racconta una cosa falsa a chiunque lo legga. Da qui i due controlli sotto.

import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const functionsDir = fileURLToPath(new URL('..', import.meta.url))
const repoRoot = join(functionsDir, '..')
const publicRoutes = join(repoRoot, 'public', '_routes.json')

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
  const segmenti = rel.replace(/\.ts$/, '').split('/').map((s) => (s.startsWith('[') ? 'x' : s))
  if (segmenti[segmenti.length - 1] === 'index') segmenti.pop()
  return '/' + segmenti.join('/')
}

function copre(pattern: string, path: string): boolean {
  if (pattern.endsWith('*')) return path.startsWith(pattern.slice(0, -1))
  return pattern === path
}

describe('_routes.json', () => {
  it('NON deve stare in functions/, dove Pages non lo legge', () => {
    // Se qualcuno lo rimette lì, non ha alcun effetto — e la prossima persona
    // che lo legge ne trarrà conclusioni sbagliate, come è già successo.
    expect(
      existsSync(join(functionsDir, '_routes.json')),
      'functions/_routes.json è inerte: Pages legge il file dalla cartella di output. Spostalo in public/ o rimuovilo.',
    ).toBe(false)
  })

  it('se esiste in public/, deve coprire OGNI Function', () => {
    // Oggi non esiste, e va bene: senza il file Pages genera le rotte da sé
    // dall'albero functions/, quindi tutto è raggiungibile. Ma se un giorno lo
    // si aggiunge per tenere gli asset statici fuori dal runtime, allora
    // diventa una lista di inclusione: ciò che manca smette di esistere, in
    // silenzio. Questo test è la rete.
    if (!existsSync(publicRoutes)) return

    const routes = JSON.parse(readFileSync(publicRoutes, 'utf-8')) as { include: string[] }
    const scoperte = routeFiles(functionsDir)
      .map((f) => ({ file: relative(functionsDir, f), path: urlPath(f) }))
      .filter(({ path }) => !routes.include.some((p) => copre(p, path)))

    expect(scoperte, `Function non raggiungibili: ${JSON.stringify(scoperte, null, 2)}`).toEqual([])
  })
})
