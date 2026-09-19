// Il blocco deve fermare la produzione, e SOLO la produzione.
//
// Due modi di sbagliare, opposti e speculari: un blocco troppo largo ferma
// anche le build locali e la CI, diventa un fastidio quotidiano e finisce
// rimosso; un blocco troppo stretto non scatta proprio nel caso per cui
// esiste, e nessuno se ne accorge finché la pagina incompleta non è online.
//
// Per questo il criterio è una funzione pura con l'ambiente come parametro:
// così i due casi si provano entrambi, senza toccare `process.env` e senza far
// girare Vite.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bloccoDeploy, RAMO_DI_PRODUZIONE, TITOLARE, type Titolare } from '../titolare'

const PRODUZIONE = { CF_PAGES: '1', CF_PAGES_BRANCH: RAMO_DI_PRODUZIONE }

const FINTO: Titolare = {
  nome: 'Nome Cognome',
  indirizzo: 'Via Example 1, 00100 Roma (RM), Italia',
  paese: 'IT',
  foro: 'Roma',
}

describe('il blocco scatta dove deve', () => {
  it('ferma la produzione quando il titolare manca', () => {
    const messaggio = bloccoDeploy(PRODUZIONE, null)
    expect(messaggio).not.toBeNull()
    // Il messaggio deve dire COSA fare: un errore di build che non lo dice
    // costa mezz'ora a chiunque lo incontri, compreso chi l'ha scritto.
    expect(messaggio).toContain('src/lib/legal/titolare.ts')
    expect(messaggio).toContain('art. 13')
  })

  it('lascia passare la produzione quando il titolare c’è', () => {
    expect(bloccoDeploy(PRODUZIONE, FINTO)).toBeNull()
  })
})

describe('il blocco NON scatta dove non deve', () => {
  it.each([
    ['build locale', {}],
    ['CI senza Pages', { CI: 'true' }],
    ['anteprima di un branch', { CF_PAGES: '1', CF_PAGES_BRANCH: 'feat/qualcosa' }],
    ['Pages senza branch noto', { CF_PAGES: '1' }],
  ])('%s passa anche senza titolare', (_nome, env) => {
    expect(bloccoDeploy(env, null)).toBeNull()
  })
})

describe('lo stato dichiarato e quello reale coincidono', () => {
  /**
   * Il giorno in cui `TITOLARE` viene riempito, questo test smette di
   * descrivere il presente. Che è il punto: fallisce, si legge la riga qui
   * sotto, e si scopre che va aggiornato ANCHE l'elenco dei punti legali
   * aperti — che altrimenti resterebbe a dire che manca una cosa che c'è.
   */
  it('finché TITOLARE è null, il punto 1 resta aperto', () => {
    expect(
      TITOLARE,
      'Se hai riempito TITOLARE: togli il punto 1 da PUNTI-DA-VALIDARE-legali.md ' +
        'e aggiorna questo test, che ora descrive uno stato che non esiste più.',
    ).toBeNull()
  })

  it('il plugin di build è agganciato in vite.config.ts', () => {
    // Senza l'aggancio la funzione qui sopra sarebbe corretta e inerte: si
    // proverebbe una regola che nessuno applica.
    const config = readFileSync(fileURLToPath(new URL('../../../../vite.config.ts', import.meta.url)), 'utf8')
    expect(config).toContain('bloccaSenzaTitolare()')
    expect(config).toContain('bloccoDeploy(process.env)')
  })
})
