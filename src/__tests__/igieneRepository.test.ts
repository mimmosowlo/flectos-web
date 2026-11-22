// Guardie di igiene del repository (FL-62) e del service worker (FL-64).
//
// Due voci del registro che NON chiedevano un fix: chiedevano di essere verificate.
//
// ── FL-62 · la cache dell'account Wrangler nel working tree ────────────────
//
// `workers/inbox/node_modules/.cache/wrangler/wrangler-account.json` contiene
// l'id e il nome dell'account Cloudflare. L'audit stesso scriveva: «Not a
// committed secret... Remediation: none in-repo; keep the tree out of shares».
// Il file è dentro `node_modules`, che è ignorato; nessun file con quel nome è
// tracciato; non contiene credenziali. Non c'è niente da correggere nel
// repository — c'è da impedire che la regola che lo tiene fuori sparisca, perché
// è l'unica cosa che separa «cache locale» da «segreto committato».
//
// ── FL-64 · il precache del service worker non si raccoglie mai ────────────
//
// Vero, ed è DELIBERATO: `src/sw.ts` salta `controller.activate()` di proposito.
// Cancellando le voci vecchie, una pagina ancora aperta che chiede un chunk con
// l'hash precedente non lo trova in cache, la richiesta cade sul server, e il
// server risponde `index.html` con `content-type: text/html` a una richiesta
// `.js`: su iOS PWA è un `SyntaxError: Unexpected EOF` e l'app non parte più. Il
// costo residuo è spazio su disco che cresce a ogni release; il beneficio è non
// rompere l'aggiornamento. Il rimedio proposto dall'audit («bound retention to
// entries referenced by an open controlled client») richiederebbe di sapere in
// anticipo quali hash una pagina vecchia chiederà — cioè di nuovo la cosa che
// non si può sapere.
//
// Il test fissa la scelta e la sua ragione: se qualcuno rimette una pulizia
// bisogna che lo faccia SAPENDO del caso iOS, e il commento nel file è dove sta
// scritto. Non è un test di comportamento (il service worker non si esegue
// qui): è il guardiano di un invariante che l'audit chiama «manual» e che senza
// una riga di test resterebbe solo nella testa di chi l'ha scritto.
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const radice = fileURLToPath(new URL('../..', import.meta.url))
const gitignore = readFileSync(join(radice, '.gitignore'), 'utf8')
const sw = readFileSync(join(radice, 'src/sw.ts'), 'utf8')

describe('FL-62 — quello che non deve finire nel repository resta fuori', () => {
  it('le regole di ignore coprono le cache e i segreti locali', () => {
    // Una regola per riga, con il perché: se sparisce una di queste, sparisce la
    // difesa. `node_modules` copre anche la cache di wrangler, che ci sta dentro.
    const regole: [RegExp, string][] = [
      [/^node_modules$/m, 'node_modules (dentro c’è la cache account di wrangler)'],
      [/^\.wrangler$/m, '.wrangler (stato locale di wrangler)'],
      [/^\.dev\.vars$/m, '.dev.vars (i secret locali di wrangler)'],
      [/^\.dev\.vars\.\*$/m, '.dev.vars.* (le varianti per ambiente)'],
      [/^\.env$/m, '.env'],
      [/^\.env\.\*$/m, '.env.*'],
      [/^\/wrangler\.toml$/m, '/wrangler.toml (la config locale della root)'],
    ]
    for (const [re, nome] of regole) {
      expect(gitignore, `manca la regola di ignore per ${nome}`).toMatch(re)
    }
  })

  it('nessun file di segreti locali esiste nell’albero (fuori da node_modules)', () => {
    // I file che CONTENGONO segreti non devono esistere affatto: se ci sono, un
    // `git add -A` li prende prima che la regola di ignore faccia il suo lavoro.
    // (`wrangler.toml` alla root invece esiste ed è voluto: è la config locale per
    // far girare il progetto, la tiene fuori dal repository la regola `/wrangler.toml`
    // verificata sopra. Contiene un `database_id`, non una credenziale.)
    const sospetti = ['.dev.vars', '.env']
    const trovati: string[] = []
    const cammina = (dir: string, prof = 0) => {
      if (prof > 6) return
      for (const nome of readdirSync(dir)) {
        if (nome === 'node_modules' || nome === '.git' || nome === 'dist') continue
        const p = join(dir, nome)
        if (statSync(p).isDirectory()) cammina(p, prof + 1)
        else if (sospetti.includes(nome)) trovati.push(relative(radice, p))
      }
    }
    cammina(radice)
    expect(trovati, 'un file di segreti locali è finito nell’albero').toEqual([])
    // E la configurazione VERA dell'inbox è tracciata: è quella che rende i
    // binding del worker verificabili dal repository.
    expect(existsSync(join(radice, 'workers/inbox/wrangler.toml'))).toBe(true)
  })
})

describe('FL-64 — il precache non si raccoglie, ed è una scelta scritta', () => {
  it('il service worker salta l’attivazione del controller, con la ragione accanto', () => {
    expect(sw).toContain('We intentionally skip controller.activate()')
    expect(sw).toMatch(/Unexpected EOF on iOS PWA/)
    // La riga sopra è un COMMENTO: qui si controlla che non ci sia una CHIAMATA.
    // Se qualcuno reintroduce la pulizia, deve farlo sapendo del caso iOS, e il
    // modo in cui ce ne accorgiamo è che il file non cita più `controller.activate()`
    // solo per dire che non lo usa.
    const codice = sw
      .split('\n')
      .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
      .filter((l) => l.includes('controller.activate('))
    expect(codice, 'il service worker ha ripreso a cancellare le cache vecchie').toEqual([])
  })

  it('la guardia compensativa resta al suo posto', () => {
    // L'audit chiama questo invariante «manual»: la bonifica delle voci
    // avvelenate e il controllo del content-type sono ciò che rende la scelta
    // sostenibile. Se spariscono, non resta niente a tenere il precache sano.
    expect(sw).toContain('function purgePoisonedAssetEntries')
    expect(sw).toContain("text/html")
    expect(sw).toMatch(/startsWith\('\/assets\/'\)/)
  })
})
