// Nessun acquisto può partire senza la dichiarazione sul recesso.
//
// Non è una regola di stile: è la condizione che rende vera l'eccezione
// dell'art. 59(1)(o) del Codice del consumo. Senza quella dichiarazione il
// diritto di recesso di quattordici giorni resta in piedi, e l'informativa che
// dice «i servizi già pagati si perdono» descriverebbe una cosa che non è.
//
// Perché un test e non una rilettura. I flussi d'acquisto sono quattro, in
// quattro file diversi, e ne nascerà un quinto. Una precondizione legale che
// vive in quattro copie sparisce da una sola di esse senza che nessuno se ne
// accorga — e sparirebbe proprio dal flusso nuovo, quello che nessuno ricorda
// di controllare.
//
// Il test guarda la FORMA del codice, non il comportamento: non monta React,
// quindi non prova che la spunta funzioni. Prova che esista e che sia
// collegata, che è ciò che si può perdere per distrazione. Il comportamento lo
// coprono `e2e/piani.mjs` e la prova a mano.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * I file che contengono un percorso d'acquisto.
 *
 * Elenco esplicito e non una ricerca per pattern: una ricerca troverebbe i
 * file che ci sono oggi, e il punto è accorgersi di quello che arriva domani.
 * Un flusso nuovo va aggiunto QUI, e aggiungerlo costringe a leggere questo
 * commento.
 */
const FLUSSI = [
  'src/components/inbox/InboxUpgradeModal.tsx',
  'src/components/blossom/BlossomUpgradeModal.tsx',
  'src/components/calls/CallsUpgradeModal.tsx',
  'src/components/nip05/Nip05Page.tsx',
] as const

function leggi(rel: string): string {
  return readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), 'utf8')
}

describe('la dichiarazione sul recesso precede ogni acquisto', () => {
  it.each(FLUSSI)('%s mostra la spunta', (rel) => {
    const src = leggi(rel)
    expect(src).toContain('<RinunciaRecesso')
    expect(src).toContain("from '../ui/RinunciaRecesso'")
  })

  /**
   * Il pulsante disabilitato non basta.
   *
   * `disabled` è un aiuto visivo: si aggira con gli strumenti di sviluppo, e
   * soprattutto non dice niente a chi legge il codice fra un anno. La
   * condizione deve stare anche nella funzione che avvia il pagamento, dove è
   * una regola e non una decorazione.
   */
  it.each(FLUSSI)('%s blocca anche nella logica, non solo sul pulsante', (rel) => {
    const src = leggi(rel)
    expect(src, 'manca la guardia `if (!rinuncia) return` o equivalente').toMatch(
      /if \([^)]*!rinuncia[^)]*\) return/,
    )
  })

  it.each(FLUSSI)('%s parte da NON accettata', (rel) => {
    // Una spunta pre-accettata non è una dichiarazione dell'utente: è una nota
    // travestita da scelta, ed è esattamente ciò che la norma non accetta.
    expect(leggi(rel)).toContain('useState(false)')
  })
})

describe('il testo della dichiarazione dice entrambe le cose', () => {
  /**
   * L'art. 59(1)(o) chiede DUE dichiarazioni, non una: la richiesta di
   * esecuzione immediata E il riconoscimento di perdere il recesso. Una sola
   * delle due non fa scattare l'eccezione.
   */
  it.each(['it', 'en'])('in %s nomina attivazione immediata e perdita del recesso', (lingua) => {
    const dizionario = leggi(`src/i18n/locales/${lingua}.ts`)
    const riga = dizionario.split('\n').find((r) => r.includes("'acquisto.rinuncia'"))
    expect(riga, 'la chiave `acquisto.rinuncia` non esiste').toBeDefined()
    const valore = dizionario.slice(dizionario.indexOf("'acquisto.rinuncia'")).split('\n').slice(0, 3).join(' ')
    const attese = lingua === 'it'
      ? [/attivato subito/i, /perdo il diritto di recesso/i]
      : [/activated immediately/i, /lose the 14-day right of withdrawal/i]
    for (const a of attese) expect(valore).toMatch(a)
  })
})
