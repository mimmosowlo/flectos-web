// Rete 2: il motore. Rilevamento della lingua, scelta della forma plurale,
// sostituzione dei segnaposto.
//
// Il test sui plurali vale più di tutti gli altri messi insieme, e per una
// ragione precisa: oggi il progetto ha DUE lingue e ZERO chiavi plurali. Il
// codice dei plurali è quindi già in produzione senza che niente lo esegua. Se
// non lo si prova adesso con voci inventate, la prima chiave plurale vera sarà
// anche il primo collaudo — cioè il posto sbagliato dove scoprire un difetto.
import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import {
  detectLocale,
  interpolate,
  resolveValue,
  selectPluralForm,
  translate,
  type Locale,
  type PluralForms,
} from '../index'
import { dictionaries } from '../locales'

describe('rilevamento della lingua dal browser', () => {
  it('riconosce la lingua esatta', () => {
    expect(detectLocale(['it'])).toBe('it')
    expect(detectLocale(['en'])).toBe('en')
  })

  it('riconosce la variante regionale', () => {
    expect(detectLocale(['it-IT'])).toBe('it')
    expect(detectLocale(['it-CH'])).toBe('it')
    expect(detectLocale(['en-US'])).toBe('en')
    expect(detectLocale(['en-GB'])).toBe('en')
  })

  it('ignora le maiuscole', () => {
    expect(detectLocale(['IT-it'])).toBe('it')
    expect(detectLocale(['EN'])).toBe('en')
  })

  /**
   * Il comportamento che conta di più, e quello che sbaglia quasi tutti:
   * si prende la prima lingua SUPPORTATA, non la prima lingua in assoluto.
   *
   * Guardare solo `languages[0]` manderebbe in inglese un utente tedesco che
   * ha l'italiano come seconda scelta — cioè la maggior parte delle persone
   * che vivono fuori dal proprio paese.
   */
  it('salta le lingue non supportate e prende la prima che lo è', () => {
    expect(detectLocale(['de-DE', 'it-IT', 'en-US'])).toBe('it')
    expect(detectLocale(['fr-FR', 'nl-NL', 'en-GB'])).toBe('en')
  })

  it('ripiega sull’inglese quando non c’è niente di supportato', () => {
    expect(detectLocale(['de-DE'])).toBe('en')
    expect(detectLocale(['zh-Hans-CN', 'ja-JP'])).toBe('en')
  })

  it('ripiega sull’inglese su una lista vuota', () => {
    // Il caso di un browser senza `navigator.languages` e senza
    // `navigator.language`: deve degradare, non lanciare.
    expect(detectLocale([])).toBe('en')
  })

  it('non si rompe su una voce vuota o malformata', () => {
    expect(detectLocale([''])).toBe('en')
    expect(detectLocale(['-IT'])).toBe('en')
    expect(detectLocale(['it'])).toBe('it')
  })
})

describe('scelta della forma plurale', () => {
  const enGiorni: PluralForms = { one: '{count} day', other: '{count} days' }
  const itGiorni: PluralForms = { one: '{count} giorno', other: '{count} giorni' }

  it('inglese: singolare e plurale', () => {
    expect(selectPluralForm(enGiorni, 'en', 1)).toBe('{count} day')
    expect(selectPluralForm(enGiorni, 'en', 2)).toBe('{count} days')
  })

  it('inglese: lo zero è plurale', () => {
    expect(selectPluralForm(enGiorni, 'en', 0)).toBe('{count} days')
  })

  it('italiano: singolare e plurale', () => {
    expect(selectPluralForm(itGiorni, 'it', 1)).toBe('{count} giorno')
    expect(selectPluralForm(itGiorni, 'it', 2)).toBe('{count} giorni')
    expect(selectPluralForm(itGiorni, 'it', 0)).toBe('{count} giorni')
  })

  /**
   * Le lingue che il progetto non ha ancora, e la ragione per cui i plurali
   * non sono un `if (n === 1)`.
   *
   * Il codice di oggi non conosce né il russo né l'arabo, ma `Intl.PluralRules`
   * sì: legge i dati CLDR del browser. Questo test gira su `Locale` allargato
   * con un cast proprio per dimostrare che il MOTORE è già pronto — l'unica
   * cosa che manca per aggiungere una lingua è il file del dizionario.
   */
  it('russo: tre forme, quelle che un if non saprebbe distinguere', () => {
    const ru: PluralForms = { one: 'one', few: 'few', many: 'many', other: 'other' }
    const ru_ = 'ru' as Locale
    expect(selectPluralForm(ru, ru_, 1)).toBe('one')
    expect(selectPluralForm(ru, ru_, 2)).toBe('few')
    expect(selectPluralForm(ru, ru_, 5)).toBe('many')
  })

  it('arabo: cinque forme, compreso lo zero', () => {
    const ar: PluralForms = {
      zero: 'zero',
      one: 'one',
      two: 'two',
      few: 'few',
      many: 'many',
      other: 'other',
    }
    const ar_ = 'ar' as Locale
    expect(selectPluralForm(ar, ar_, 0)).toBe('zero')
    expect(selectPluralForm(ar, ar_, 1)).toBe('one')
    expect(selectPluralForm(ar, ar_, 2)).toBe('two')
    expect(selectPluralForm(ar, ar_, 3)).toBe('few')
    expect(selectPluralForm(ar, ar_, 11)).toBe('many')
  })

  /**
   * Una voce che dichiara meno forme di quelle che la lingua usa non deve
   * lasciare un buco nell'interfaccia: si ripiega su `other`.
   */
  it('una forma mancante ripiega su "other"', () => {
    const soloOther: PluralForms = { other: 'sempre {count}' }
    expect(selectPluralForm(soloOther, 'en', 1)).toBe('sempre {count}')
    expect(selectPluralForm(soloOther, 'it', 1)).toBe('sempre {count}')
  })
})

describe('sostituzione dei segnaposto', () => {
  // L'avviso di sviluppo è comportamento, non rumore: si intercetta e si
  // verifica. Lasciarlo stampare e basta renderebbe l'output dei test sporco
  // proprio nei casi che contano, e un output sporco è un output che si
  // smette di leggere.
  let avviso: MockInstance
  beforeEach(() => {
    avviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    avviso.mockRestore()
  })

  it('sostituisce un segnaposto', () => {
    expect(interpolate('Ciao {name}', { name: 'Ada' })).toBe('Ciao Ada')
  })

  it('sostituisce più segnaposto, anche ripetuti', () => {
    expect(interpolate('{a} e {b} e {a}', { a: '1', b: '2' })).toBe('1 e 2 e 1')
  })

  it('accetta numeri', () => {
    expect(interpolate('{count} file', { count: 3 })).toBe('3 file')
  })

  it('lascia intatto un segnaposto senza valore', () => {
    // Non deve diventare "undefined" a schermo: la chiave resta visibile.
    expect(interpolate('Ciao {name}', {})).toBe('Ciao {name}')
  })

  it('senza variabili restituisce la frase così com’è', () => {
    expect(interpolate('Nessun segnaposto')).toBe('Nessun segnaposto')
  })

  /**
   * Il difetto che la versione a `split`/`join` aveva: un valore che contiene
   * una graffa veniva risostituito, e l'esito dipendeva dall'ordine delle
   * chiavi. Con una passata sola il valore inserito è testo definitivo.
   */
  it('non riscansiona il valore appena inserito', () => {
    expect(interpolate('{a}', { a: '{b}', b: 'X' })).toBe('{b}')
  })

  it('non pesca le proprietà ereditate da Object.prototype', () => {
    // `{constructor}` non deve stampare il codice sorgente di Object.
    expect(interpolate('{constructor}')).toBe('{constructor}')
    expect(interpolate('{toString}', { name: 'x' })).toBe('{toString}')
  })

  it('avvisa in sviluppo quando un segnaposto resta', () => {
    interpolate('Ciao {name}', {})
    expect(avviso).toHaveBeenCalledOnce()
    expect(String(avviso.mock.calls[0][0])).toContain('{name}')
  })

  it('non avvisa quando tutti i segnaposto sono sostituiti', () => {
    interpolate('Ciao {name}', { name: 'Ada' })
    expect(avviso).not.toHaveBeenCalled()
  })
})

describe('risoluzione di una voce', () => {
  it('una frase fissa passa dritta', () => {
    expect(resolveValue('Lingua', 'it')).toBe('Lingua')
  })

  it('una voce plurale sceglie la forma col numero', () => {
    const forme: PluralForms = { one: '{count} giorno', other: '{count} giorni' }
    expect(resolveValue(forme, 'it', { count: 1 })).toBe('1 giorno')
    expect(resolveValue(forme, 'it', { count: 5 })).toBe('5 giorni')
  })

  it('una voce plurale senza count usa "other"', () => {
    // Caso di errore del chiamante: non deve lanciare, e non deve mostrare
    // "{count}" scegliendo una forma che il numero non ce l'ha.
    const forme: PluralForms = { one: 'un giorno', other: 'alcuni giorni' }
    expect(resolveValue(forme, 'it')).toBe('alcuni giorni')
  })

  it('un count non numerico non sceglie una forma', () => {
    const forme: PluralForms = { one: 'un giorno', other: 'alcuni giorni' }
    expect(resolveValue(forme, 'it', { count: 'due' })).toBe('alcuni giorni')
  })
})

describe('traduzione di una chiave reale', () => {
  it('traduce la stessa chiave nelle due lingue', () => {
    expect(translate('en', 'settings.language.title')).toBe('Language')
    expect(translate('it', 'settings.language.title')).toBe('Lingua')
  })

  it('le due lingue danno risultati diversi, non due copie', () => {
    // Se le traduzioni fossero identiche, il cambio lingua non si vedrebbe e
    // ogni test sopra passerebbe ugualmente: è il caso in cui un test verde
    // non dimostra che la funzione fa qualcosa.
    const en = translate('en', 'settings.language.subtitle')
    const it = translate('it', 'settings.language.subtitle')
    expect(en).not.toBe(it)
  })

  it('una chiave inesistente restituisce la chiave, non una stringa vuota', () => {
    // Irraggiungibile dal codice tipizzato: è la rete per un dizionario che
    // arrivi da fuori. Meglio diagnosticabile che muto.
    expect(translate('en', 'chiave.che.non.esiste' as never)).toBe('chiave.che.non.esiste')
  })

  it('ogni chiave del dizionario si traduce in entrambe le lingue', () => {
    const mute: string[] = []
    for (const chiave of Object.keys(dictionaries.en)) {
      for (const locale of ['en', 'it'] as Locale[]) {
        const reso = translate(locale, chiave as never)
        if (!reso || reso === chiave) mute.push(`${locale}:${chiave}`)
      }
    }
    expect(mute.join(', ')).toBe('')
  })
})
