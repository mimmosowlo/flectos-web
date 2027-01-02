// Dove Cloudflare Pages cerca `_routes.json`, e dove NON lo cerca.
//
// Pages legge `_routes.json` dalla CARTELLA DI OUTPUT della build (`dist/`).
// Nel repo ci si arriva mettendolo in `public/`, che Vite copia in `dist/` - 
// ed è esattamente ciò che fanno `_headers` e `_redirects`. Un file in
// `functions/` NON viene copiato da nessuna parte: è inerte.
//
// Perché questo test esiste. Il repo aveva `functions/_routes.json` con un
// elenco di path, e /api/turn/* non era fra quelli. Sembrava la prova che
// l'endpoint TURN non venisse mai eseguito in produzione, un audit l'ha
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
    // Se qualcuno lo rimette lì, non ha alcun effetto, e la prossima persona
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

// `_redirects`: il fallback SPA, per-rotta e non catch-all (il motivo sta scritto
// in testa al file stesso).
//
// Il guasto che questo test previene non da' nessun segnale in sviluppo: `vite
// dev` serve index.html per qualunque path, quindi una rotta nuova funziona
// perfettamente in locale. In produzione, senza la sua riga qui, la stessa rotta
// torna 404 a freddo, cioe' esattamente quando qualcuno ci arriva da un link
// condiviso o ricarica la pagina.
//
// E' successo aggiungendo /security: la rotta c'era, il link nel footer pure, e
// il 404 si sarebbe visto solo dopo il deploy.
describe('_redirects', () => {
  const appTsx = join(repoRoot, 'src', 'App.tsx')
  const redirects = join(repoRoot, 'public', '_redirects')

  /** I path dichiarati in App.tsx, esclusa la catch-all. */
  function rotteDichiarate(): string[] {
    const src = readFileSync(appTsx, 'utf8')
    return [...src.matchAll(/path="([^"]+)"/g)]
      .map((m) => m[1])
      .filter((p) => p !== '/*' && p !== '/' && p !== '/repo/*')
  }

  /** I source delle regole di `_redirects`, ignorando commenti e righe vuote. */
  function regole(): string[] {
    return readFileSync(redirects, 'utf8')
      .split('\n')
      .map((r) => r.trim())
      .filter((r) => r && !r.startsWith('#'))
      .map((r) => r.split(/\s+/)[0])
  }

  it('ogni rotta di App.tsx ha il suo fallback', () => {
    const dichiarate = rotteDichiarate()
    // Guardia sul guardiano: se il parsing smette di trovare rotte, il test
    // passerebbe senza verificare niente.
    expect(dichiarate.length).toBeGreaterThan(4)

    const coperte = new Set(regole())
    const scoperte = dichiarate.filter((p) => !coperte.has(p))
    expect(scoperte, `rotte senza fallback in _redirects (404 a freddo): ${scoperte.join(', ')}`).toEqual([])
  })

  it('nessuna regola catch-all', () => {
    // Cloudflare rileva `/*  /index.html  200` come loop e SCARTA l'intero file:
    // zero regole valide, ogni rotta 404. Il commento in `_redirects` lo spiega;
    // qui si impedisce che qualcuno ce la rimetta "per semplificare".
    for (const r of regole()) {
      expect(r.includes('*'), `regola con splat: ${r}`).toBe(false)
    }
  })

  it('non copre /assets, che deve poter dare 404', () => {
    // Un chunk con hash morto DEVE tornare 404: 200+index.html verrebbe parsato
    // come JS e avvelenerebbe la cache del service worker su iOS.
    for (const r of regole()) {
      expect(r.startsWith('/assets'), `regola su /assets: ${r}`).toBe(false)
    }
  })
})

// Il typecheck delle Functions deve stare NELLA build, non in un commento.
//
// `tsconfig.json` include soltanto `src`: per tutta la vita del repo
// `npm run build` non ha mai controllato una riga di `functions/`.
// `tsconfig.functions.json` esisteva, con le istruzioni per eseguirlo scritte
// in un campo `//`, e non lo eseguiva nessuno, ne' lo script di build ne' la
// CI. Un file di configurazione che non configura niente: esattamente il caso
// che ha fatto nascere questo file di test.
//
// Il conto e' arrivato con un `const now` dichiarato due volte nello stesso
// handler: tsc e vite passavano, i test passavano, e il guasto e' comparso
// nello step "Uploading Functions" del deploy, a build gia' fatta.
describe('typecheck delle Functions', () => {
  it('e\' agganciato allo script di build', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
    expect(
      pkg.scripts.build,
      'lo script build deve eseguire tsc -p tsconfig.functions.json',
    ).toContain('tsconfig.functions.json')
  })

  it('il config esiste e punta a functions/', () => {
    const raw = readFileSync(join(repoRoot, 'tsconfig.functions.json'), 'utf8')
    const cfg = JSON.parse(raw)
    expect(cfg.include).toContain('functions')
    expect(cfg.compilerOptions.strict).toBe(true)
  })
})
