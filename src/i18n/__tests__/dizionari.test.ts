// Rete 1: i dizionari devono restare allineati.
//
// La parità delle CHIAVI è già garantita dal compilatore (`it.ts` è tipizzato
// su `en.ts`), quindi questo test non la ripete per il gusto di ripeterla:
// verifica ciò che il tipo NON può esprimere.
//
// Il tipo dice "esiste una voce per ogni chiave". Non dice niente su:
//   - i segnaposto dentro la frase: `{name}` può sparire in traduzione, e il
//     tipo resta soddisfatto perché una stringa è una stringa;
//   - le forme plurali: una voce può dichiarare `one` senza `other`;
//   - le stringhe vuote, che compilano benissimo e a schermo sono un buco.
//
// Sono i tre difetti che una traduzione introduce davvero, e sono tutti
// invisibili al compilatore. Questo file è ciò che li rende visibili.
import { describe, it, expect } from 'vitest'
import { dictionaries, DEFAULT_LOCALE, LOCALE_LABELS, SUPPORTED_LOCALES } from '../locales'
import { nomiMarcatori } from '../Trans'
import type { PluralForms, TranslationValue } from '../types'

const RIFERIMENTO = DEFAULT_LOCALE

/**
 * Il dizionario come mappa generica.
 *
 * I dizionari veri hanno chiavi letterali e valori `TranslationValue`, e
 * indicizzarli con una chiave dinamica costringe a ginnastica di tipi che qui
 * non serve a niente: questo test deve confrontare QUALSIASI lingua con
 * qualsiasi altra, comprese quelle che il tipo non conosce ancora.
 */
const diz = (locale: string): Record<string, TranslationValue> =>
  dictionaries[locale as keyof typeof dictionaries] as Record<string, TranslationValue>

const chiaviDi = (locale: string): string[] => Object.keys(diz(locale)).sort()

/** I testi di una voce: la frase stessa, o tutte le sue forme plurali. */
function testiDi(valore: TranslationValue): string[] {
  if (typeof valore === 'string') return [valore]
  return Object.values(valore).filter((s): s is string => typeof s === 'string')
}

/** I segnaposto `{nome}` presenti in una voce, ordinati e senza duplicati. */
export function segnapostoDi(valore: TranslationValue): string[] {
  const trovati = new Set<string>()
  for (const testo of testiDi(valore)) {
    for (const m of testo.matchAll(/\{(\w+)\}/g)) trovati.add(m[1])
  }
  return [...trovati].sort()
}

const ePlurale = (v: TranslationValue): v is PluralForms => typeof v !== 'string'

describe('i dizionari sono allineati', () => {
  it('c’è più di una lingua da allineare', () => {
    // Con una sola lingua il selettore non ha niente da offrire e tutto questo
    // file non controlla niente: meglio accorgersene qui.
    expect(SUPPORTED_LOCALES.length).toBeGreaterThan(1)
  })

  it('la lingua di riferimento è fra quelle supportate', () => {
    expect(SUPPORTED_LOCALES).toContain(RIFERIMENTO)
  })

  it.each(SUPPORTED_LOCALES)('%s ha esattamente le chiavi di riferimento', (locale) => {
    expect(chiaviDi(locale)).toEqual(chiaviDi(RIFERIMENTO))
  })

  it.each(SUPPORTED_LOCALES)('%s non ha traduzioni vuote', (locale) => {
    const vuote: string[] = []
    for (const [chiave, valore] of Object.entries(diz(locale))) {
      for (const testo of testiDi(valore)) {
        if (testo.trim() === '') vuote.push(chiave)
      }
    }
    expect(vuote.join(', ')).toBe('')
  })

  // Il difetto classico: si traduce "1 giorno"/"2 giorni" e si dimentica che
  // l'inglese ha bisogno di `other`. Senza, `selectPluralForm` non ha niente
  // su cui ripiegare e restituisce `undefined`.
  it.each(SUPPORTED_LOCALES)('%s: ogni voce plurale ha la forma "other"', (locale) => {
    const senzaOther: string[] = []
    for (const [chiave, valore] of Object.entries(diz(locale))) {
      if (ePlurale(valore) && typeof valore.other !== 'string') senzaOther.push(chiave)
    }
    expect(senzaOther.join(', ')).toBe('')
  })

  /**
   * Il controllo che vale di più: un segnaposto perso in traduzione.
   *
   * `"Ciao {name}"` tradotto `"Hello"` compila, non è vuoto, ha le chiavi
   * giuste — e a schermo mostra "Hello" senza il nome, per sempre, senza che
   * nessuno se ne accorga finché un utente non lo segnala.
   */
  it.each(SUPPORTED_LOCALES)('%s usa gli stessi segnaposto della lingua di riferimento', (locale) => {
    const divergenze: string[] = []
    for (const chiave of chiaviDi(RIFERIMENTO)) {
      const attesi = segnapostoDi(diz(RIFERIMENTO)[chiave])
      const trovati = segnapostoDi(diz(locale)[chiave])
      if (attesi.join(',') !== trovati.join(',')) {
        divergenze.push(`${chiave}: attesi [${attesi}], trovati [${trovati}]`)
      }
    }
    expect(divergenze.join('\n')).toBe('')
  })

  it.each(SUPPORTED_LOCALES)('%s dichiara un endonimo', (locale) => {
    // L'endonimo non passa da `t()`: è il nome della lingua nella lingua
    // stessa, e serve proprio a chi la lingua attiva non la capisce.
    expect(LOCALE_LABELS[locale]?.trim()).toBeTruthy()
  })

  /**
   * I marcatori di elemento inline (`[[NIP-17]]`) devono combaciare.
   *
   * È il vincolo che il compilatore NON può più controllare: una frase con
   * elementi dentro resta una chiave sola, e gli elementi si marcano nel testo
   * (vedi `src/i18n/Trans.tsx`). Se in traduzione un marcatore sparisce, la
   * frase perde un pezzo — o, peggio, resta con le doppie quadre a schermo.
   *
   * Il conteggio deve combaciare, non la posizione: il traduttore è libero di
   * spostare il marcatore dove la sua lingua lo vuole. È esattamente il motivo
   * per cui i marcatori esistono.
   */
  it.each(SUPPORTED_LOCALES)('%s ha gli stessi marcatori inline della lingua di riferimento', (locale) => {
    const divergenze: string[] = []
    for (const chiave of chiaviDi(RIFERIMENTO)) {
      const conta = (valore: TranslationValue) =>
        testiDi(valore).reduce((n, t) => n + (t.match(/\[\[/g) ?? []).length, 0)
      const attesi = conta(diz(RIFERIMENTO)[chiave])
      const trovati = conta(diz(locale)[chiave])
      if (attesi !== trovati) divergenze.push(`${chiave}: attesi ${attesi}, trovati ${trovati}`)
    }
    expect(divergenze.join('\n')).toBe('')
  })

  /**
   * Il conteggio non basta: `[[b]]x[[/b]]` e `[[m]]x[[/m]]` hanno lo stesso
   * numero di marcatori e rendono con componenti DIVERSI — in una lingua il
   * grassetto, nell'altra il monospace. A schermo la frase si legge, ma con lo
   * stile sbagliato, e nessun test se ne accorge.
   */
  it.each(SUPPORTED_LOCALES)('%s usa gli stessi TIPI di marcatore della lingua di riferimento', (locale) => {
    const divergenze: string[] = []
    for (const chiave of chiaviDi(RIFERIMENTO)) {
      const attesi = testiDi(diz(RIFERIMENTO)[chiave]).flatMap(nomiMarcatori)
      const trovati = testiDi(diz(locale)[chiave]).flatMap(nomiMarcatori)
      if (attesi.join(',') !== trovati.join(',')) {
        divergenze.push(`${chiave}: attesi [${attesi}], trovati [${trovati}]`)
      }
    }
    expect(divergenze.join('\n')).toBe('')
  })

  it.each(SUPPORTED_LOCALES)('%s non ha marcatori inline sbilanciati', (locale) => {
    const rotti: string[] = []
    for (const [chiave, valore] of Object.entries(diz(locale))) {
      for (const testo of testiDi(valore)) {
        const aperti = (testo.match(/\[\[/g) ?? []).length
        const chiusi = (testo.match(/\]\]/g) ?? []).length
        if (aperti !== chiusi) rotti.push(`${chiave} (${aperti} aperti, ${chiusi} chiusi)`)
      }
    }
    expect(rotti.join('\n')).toBe('')
  })
})

// Il guardiano messo alla prova. Se `segnapostoDi` smettesse di vedere un
// segnaposto perso, il test sopra continuerebbe a passare per il motivo
// sbagliato: un guardiano che non si sa rompere non dimostra niente.
describe('il rilevatore di segnaposto si sa rompere', () => {
  it('vede un segnaposto presente', () => {
    expect(segnapostoDi('Ciao {name}, hai {count} messaggi')).toEqual(['count', 'name'])
  })

  it('vede che un segnaposto è sparito', () => {
    expect(segnapostoDi('Hello')).toEqual([])
    expect(segnapostoDi('Hello')).not.toEqual(segnapostoDi('Hello {name}'))
  })

  it('guarda dentro le forme plurali, non solo la frase principale', () => {
    const forme: PluralForms = { one: '{count} day', other: '{count} days' }
    expect(segnapostoDi(forme)).toEqual(['count'])
    expect(segnapostoDi({ one: 'un giorno', other: '{count} giorni' })).toEqual(['count'])
  })

  it('non conta due volte lo stesso segnaposto', () => {
    expect(segnapostoDi('{a} e ancora {a}')).toEqual(['a'])
  })
})
