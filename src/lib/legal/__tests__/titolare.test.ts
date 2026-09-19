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
import {
  bloccoDeploy,
  RAMO_DI_PRODUZIONE,
  recapitoDi,
  REVISIONATE_DA_LEGALE,
  TITOLARE,
  type Titolare,
} from '../titolare'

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

  /**
   * Il segnaposto e' il caso pericoloso, non quello innocuo.
   *
   * Con `null` la pagina TACE, e chi la legge lo vede. Con un segnaposto la
   * pagina PARLA e dice il falso: la sezione c'e', ha il titolo giusto, e
   * nomina «Nome Cognome» come titolare del trattamento. A colpo d'occhio
   * sembra a posto, ed e' per questo che deve fermare la produzione esattamente
   * come l'assenza.
   */
  it('ferma la produzione anche con un titolare segnaposto', () => {
    const messaggio = bloccoDeploy(PRODUZIONE, { ...FINTO, segnaposto: true })
    expect(messaggio).not.toBeNull()
    expect(messaggio).toContain('SEGNAPOSTO')
    // Deve dire QUALE valore e' finto: con tre campi, sapere da dove guardare
    // e' meta' del lavoro.
    expect(messaggio).toContain(FINTO.nome)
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
  /**
   * Il titolare c'e' e ha un recapito: il punto 1 e' chiuso.
   *
   * Il test resta perche' dice quale forma deve avere, non perche' aspetti
   * qualcosa: se un giorno qualcuno togliesse il recapito «tanto c'e' il
   * nome», la produzione si fermerebbe e questo direbbe subito perche'.
   */
  it('il titolare e’ dichiarato e raggiungibile', () => {
    expect(TITOLARE).not.toBeNull()
    expect(TITOLARE?.segnaposto, 'i valori non sono piu’ segnaposto').toBeUndefined()
    expect(
      recapitoDi(TITOLARE!),
      'un titolare senza recapito non e’ un titolare: l’art. 13 chiede ' +
        'l’identita’ E i dati di contatto',
    ).not.toBe('')
  })

  it('un titolare senza recapito ferma la produzione', () => {
    const senzaRecapito: Titolare = { nome: 'Nome Cognome', paese: 'IT', foro: 'Roma' }
    const messaggio = bloccoDeploy(PRODUZIONE, senzaRecapito)
    expect(messaggio).toContain('né PEC né indirizzo')
  })

  it('il recapito mostra PEC e indirizzo quando ci sono entrambi', () => {
    expect(recapitoDi({ nome: 'X', pec: 'a@pec.it', paese: 'IT', foro: 'Roma' })).toBe('a@pec.it')
    expect(recapitoDi({ nome: 'X', indirizzo: 'Via Y 1', paese: 'IT', foro: 'Roma' })).toBe('Via Y 1')
    expect(
      recapitoDi({ nome: 'X', pec: 'a@pec.it', indirizzo: 'Via Y 1', paese: 'IT', foro: 'Roma' }),
    ).toBe('a@pec.it · Via Y 1')
  })

  /**
   * Due cancelli, non uno.
   *
   * Si puo' avere l'indirizzo del titolare senza che un legale abbia letto
   * niente: legarli farebbe sparire l'avviso di bozza nel momento sbagliato,
   * cioe' mentire con l'aria di aver fatto un passo avanti.
   */
  it('l’avviso di bozza non dipende dal titolare', () => {
    expect(
      REVISIONATE_DA_LEGALE,
      'Se un legale ha letto Privacy, Termini e Sicurezza: metti true, togli i ' +
        'punti 11/12/14 da PUNTI-DA-VALIDARE-legali.md e aggiorna questo test.',
    ).toBe(false)
  })

  it('l’avviso di bozza è disegnato dal guscio delle pagine legali', () => {
    const guscio = readFileSync(
      fileURLToPath(new URL('../../../components/legal/LegalLayout.tsx', import.meta.url)),
      'utf8',
    )
    expect(guscio).toContain('REVISIONATE_DA_LEGALE')
    expect(guscio).toContain("k=\"legal.draft\"")
  })

  it('il plugin di build è agganciato in vite.config.ts', () => {
    // Senza l'aggancio la funzione qui sopra sarebbe corretta e inerte: si
    // proverebbe una regola che nessuno applica.
    const config = readFileSync(fileURLToPath(new URL('../../../../vite.config.ts', import.meta.url)), 'utf8')
    expect(config).toContain('bloccaSenzaTitolare()')
    expect(config).toContain('bloccoDeploy(process.env)')
  })
})
