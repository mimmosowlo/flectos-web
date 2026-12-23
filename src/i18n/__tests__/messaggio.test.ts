// La parte pura dell'astrazione dei messaggi.
//
// Il hook non si prova qui (servirebbe un DOM, e proverebbe che React
// ridisegna): si prova la risoluzione, che è dove stanno le decisioni — quale
// variante, cosa fare con `null`, cosa fare con un testo vuoto, e soprattutto
// che il testo non venga mai deciso al momento del `set`.
import { describe, it, expect } from 'vitest'
import { daErrore, risolviMessaggio, type Traduttore } from '../messaggio'
import type { TranslationKey } from '../locales'

/** Un traduttore finto: rende visibile quale chiave è stata chiesta. */
const fintoT: Traduttore = (chiave, vars) =>
  vars ? `${chiave}|${JSON.stringify(vars)}` : `${chiave}`

describe('risoluzione di un messaggio', () => {
  it('null significa nessun messaggio', () => {
    expect(risolviMessaggio(null, fintoT)).toBeNull()
  })

  it('assente significa nessun messaggio', () => {
    expect(risolviMessaggio(undefined, fintoT)).toBeNull()
  })

  it('una chiave passa dal traduttore', () => {
    expect(risolviMessaggio({ chiave: 'chat.error.notSent' }, fintoT)).toBe('chat.error.notSent')
  })

  it('le variabili arrivano al traduttore', () => {
    expect(risolviMessaggio({ chiave: 'drive.kept', vars: { name: 'a.pdf' } }, fintoT)).toBe(
      'drive.kept|{"name":"a.pdf"}',
    )
  })

  it('un testo già pronto non viene tradotto', () => {
    // La variante `testo` esiste per ciò che non è nostro: un `e.message`, una
    // risposta del server. Se passasse dal traduttore, un errore di rete
    // diventerebbe una chiave inesistente.
    const t: Traduttore = () => {
      throw new Error('non deve essere chiamato')
    }
    expect(risolviMessaggio({ testo: 'fetch failed' }, t)).toBe('fetch failed')
  })

  it('un testo vuoto resta vuoto, e resta falsy', () => {
    // `e.message` può essere stringa vuota. Il comportamento di prima era
    // `{errore && <p>…}`, e una stringa vuota non mostra niente: identico.
    const vuoto = risolviMessaggio({ testo: '' }, fintoT)
    expect(vuoto).toBe('')
    expect(vuoto && 'mostrato').toBeFalsy()
  })

  /**
   * Il punto di tutta l'astrazione: la stessa chiave, due lingue, due testi.
   * Se la risoluzione avvenisse al `set`, questo test non potrebbe esistere.
   */
  it('la stessa chiave segue la lingua del traduttore', () => {
    const it: Traduttore = () => 'Nessun contatto trovato'
    const en: Traduttore = () => 'No contact found'
    const m = { chiave: 'chat.resolve.notFoundRetry' as TranslationKey }
    expect(risolviMessaggio(m, it)).toBe('Nessun contatto trovato')
    expect(risolviMessaggio(m, en)).toBe('No contact found')
  })
})

describe('messaggio composto da più parti', () => {
  it('unisce le parti risolte, con il separatore di default', () => {
    // È il caso dell'esito di un upload in DrivePage: «3 caricati · 1 troppo
    // grande · errore del server». Il pezzo grezzo non è traducibile, gli altri
    // sì, e il risultato deve seguire la lingua viva.
    expect(
      risolviMessaggio(
        { parti: [{ chiave: 'drive.uploaded' }, { testo: '- errore del server' }] },
        fintoT,
      ),
    ).toBe('drive.uploaded · - errore del server')
  })

  it('accetta un separatore diverso', () => {
    expect(
      risolviMessaggio({ parti: [{ testo: 'a' }, { testo: 'b' }], sep: ', ' }, fintoT),
    ).toBe('a, b')
  })

  it('senza parti non è un messaggio', () => {
    // Come il `parts.join(' · ') || null` che sostituisce: nessun pezzo utile
    // significa nessun messaggio, non una stringa vuota.
    expect(risolviMessaggio({ parti: [] }, fintoT)).toBeNull()
  })

  it('scarta i pezzi vuoti senza lasciare separatori orfani', () => {
    expect(risolviMessaggio({ parti: [{ testo: '' }, { testo: 'a' }] }, fintoT)).toBe('a')
    expect(risolviMessaggio({ parti: [{ testo: 'a' }, { testo: '' }] }, fintoT)).toBe('a')
  })

  it('compone parti a loro volta composte', () => {
    expect(
      risolviMessaggio({ parti: [{ parti: [{ testo: 'a' }, { testo: 'b' }] }, { testo: 'c' }] }, fintoT),
    ).toBe('a · b · c')
  })
})

describe('da un errore al messaggio', () => {
  it('un Error porta il suo messaggio, come testo grezzo', () => {
    expect(daErrore(new Error('relay offline'), 'chat.error.notSent')).toEqual({
      testo: 'relay offline',
    })
  })

  it('ciò che non è un Error ricade sulla chiave', () => {
    expect(daErrore('stringa', 'chat.error.notSent')).toEqual({
      chiave: 'chat.error.notSent',
    })
    expect(daErrore(null, 'chat.error.notSent')).toEqual({ chiave: 'chat.error.notSent' })
    expect(daErrore(undefined, 'chat.error.notSent')).toEqual({ chiave: 'chat.error.notSent' })
  })

  it('le variabili si conservano nel ripiego', () => {
    expect(daErrore(42, 'drive.kept', { name: 'a.pdf' })).toEqual({
      chiave: 'drive.kept',
      vars: { name: 'a.pdf' },
    })
  })

  it('un Error con messaggio vuoto resta un testo vuoto, non una chiave', () => {
    // Comportamento identico al ternario che sostituisce: se `e.message` è
    // vuoto, il messaggio a schermo è vuoto. Cambiarlo qui sarebbe un cambio di
    // comportamento mascherato da refactoring.
    expect(daErrore(new Error(''), 'chat.error.notSent')).toEqual({ testo: '' })
  })

  it('un errore con messaggio passa dal percorso grezzo, non dal traduttore', () => {
    const m = daErrore(new Error('boom'), 'chat.error.notSent')
    expect(risolviMessaggio(m, fintoT)).toBe('boom')
  })
})
