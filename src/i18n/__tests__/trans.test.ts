// Il divisore dei tratti marcati di `Trans`.
//
// Il rendering non si prova qui (non c'è un DOM nei test, e montare React per
// controllare che due `<span>` siano nell'ordine giusto proverebbe poco): si
// prova la parte che può sbagliare davvero — dove finisce un tratto e dove
// comincia il successivo, e quale tipo ha ciascuno.
import { describe, it, expect } from 'vitest'
import { spezzaPezzi } from '../Trans'

/** Forma compatta per l'assert: `[nome]` per un tratto, il testo nudo per il resto. */
const resa = (testo: string) =>
  spezzaPezzi(testo).map((p) => (p.marcato ? `[${p.nome ?? ''}:${p.testo}]` : p.testo))

// Il controllo che i nomi usati nei test corrispondano ai marcatori contati dal
// test di parità dei dizionari.
describe('divisione dei tratti marcati', () => {
  it('una frase senza marcatori resta intera', () => {
    expect(spezzaPezzi('Niente da marcare')).toEqual([
      { nome: null, marcato: false, testo: 'Niente da marcare' },
    ])
  })

  it('un tratto senza tipo in mezzo alla frase', () => {
    expect(resa('il file [[NIP-17]] per i messaggi')).toEqual([
      'il file ',
      '[:NIP-17]',
      ' per i messaggi',
    ])
  })

  it('più tratti senza tipo', () => {
    expect(resa('[[a]] e [[b]] e [[c]]')).toEqual(['[:a]', ' e ', '[:b]', ' e ', '[:c]'])
  })

  it('un tratto tipizzato', () => {
    expect(resa('vai su [[b]]Flectos[[/b]] ora')).toEqual(['vai su ', '[b:Flectos]', ' ora'])
  })

  /**
   * Il caso che ha reso necessaria la forma tipizzata: due generi di elemento
   * nella STESSA frase. Era il limite di `Trans` prima di questa estensione, e
   * costringeva a perdere lo stile di uno dei due.
   */
  it('due tratti di tipo diverso nella stessa frase', () => {
    expect(resa('scrivi a [[b]]npub[[/b]], per esempio [[m]]nome@dominio.it[[/m]]')).toEqual([
      'scrivi a ',
      '[b:npub]',
      ', per esempio ',
      '[m:nome@dominio.it]',
    ])
  })

  it('tratti tipizzati e senza tipo nella stessa frase', () => {
    expect(resa('[[b]]grassetto[[/b]] e [[codice]]')).toEqual(['[b:grassetto]', ' e ', '[:codice]'])
  })

  it('non produce tratti vuoti', () => {
    expect(spezzaPezzi('[[a]][[b]]').every((p) => p.testo !== '')).toBe(true)
  })

  /**
   * La forma tipizzata deve avere la PRIMA possibilità nel regex, altrimenti
   * `[[b]]x[[/b]]` viene letto come un tratto senza tipo che finisce alla prima
   * `]]`, e a schermo resta `x[[/b]]`.
   */
  it('la forma tipizzata non viene scambiata per quella senza tipo', () => {
    expect(resa('[[b]]x[[/b]]')).toEqual(['[b:x]'])
    expect(resa('[[b]]x[[/b]]')).not.toEqual(['[:b]]x[[/b]'])
  })

  it('una chiusura con nome diverso non è un tratto tipizzato', () => {
    // `[[b]]x[[/m]]`: il backreference pretende lo stesso nome. Il tratto
    // diventa quello senza tipo di `[[b]]`, e la chiusura resta testo: un errore
    // di battitura si vede a schermo invece di sparire.
    expect(resa('[[b]]x[[/m]]')).toEqual(['[:b]', 'x[[/m]]'])
  })

  it('lascia intatto un marcatore non chiuso', () => {
    expect(resa('nomi [[NIP-05 nomi')).toEqual(['nomi [[NIP-05 nomi'])
    expect(resa('nomi NIP-05]] nomi')).toEqual(['nomi NIP-05]] nomi'])
  })

  it('non fonde due marcatori in uno solo', () => {
    // Con un `.+` greedy, `[[a]] e [[b]]` diventerebbe un unico tratto da
    // `a]] e [[b`, cioè un elemento che inghiotte mezza frase.
    expect(resa('[[a]] e [[b]]')).toEqual(['[:a]', ' e ', '[:b]'])
  })

  it('un marcatore vuoto resta testo letterale', () => {
    // «[[]]» non è un marcatore: non c'è niente da rendere come elemento. Il
    // regex chiede almeno un carattere, quindi non lo riconosce e il testo
    // resta com'è. Lasciarlo visibile è la scelta giusta: un marcatore scritto
    // male deve vedersi a schermo, non sparire portandosi via la frase.
    expect(resa('[[]]')).toEqual(['[[]]'])
  })
})
