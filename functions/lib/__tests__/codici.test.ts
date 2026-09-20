// I codici dell'API e il dizionario devono restare allineati.
//
// È il test che rende sostenibile la decisione «l'API manda identificatori, il
// client traduce». Quella decisione elimina la possibilità che server e client
// divergano sulle FRASI, ma ne introduce una nuova: un codice emesso dal server
// a cui nessuno ha associato una voce di dizionario. Il client mostrerebbe la
// chiave grezza (`api.NIP05_NAME_TAKEN`) all'utente, e nessun test del client se
// ne accorgerebbe, perché il client non sa quali codici il server può emettere.
//
// Qui i due lati si incontrano: `functions/lib/codici.ts` da una parte, i
// dizionari dall'altra. Il test attraversa il confine apposta — è l'unico punto
// in cui è utile farlo.
import { describe, it, expect } from 'vitest'
import { CODICI, TUTTI_I_CODICI, type CodiceApi } from '../codici'
// `it`/`en` e non `it`/`en` diretti: `it` è il nome del test di vitest.
import { en as dizEn } from '../../../src/i18n/locales/en'
import { it as dizIt } from '../../../src/i18n/locales/it'

const chiaviEn = new Set(Object.keys(dizEn))
const chiaviIt = new Set(Object.keys(dizIt))

/** Le voci `api.*` presenti nel dizionario, senza il prefisso. */
function codiciNelDizionario(chiavi: Set<string>): Set<string> {
  return new Set(
    [...chiavi].filter((k) => k.startsWith('api.')).map((k) => k.slice('api.'.length)),
  )
}

describe('i codici dell’API', () => {
  it('sono tanti: la guardia sul guardiano', () => {
    // Se l'import si rompesse e `CODICI` fosse vuoto, i test sotto passerebbero
    // senza verificare niente. Un elenco vuoto non deve poter sembrare verde.
    expect(TUTTI_I_CODICI.length).toBeGreaterThan(40)
    expect(TUTTI_I_CODICI.length).toBe(Object.keys(CODICI).length)
  })

  it('hanno il valore identico al nome della costante', () => {
    // La convenzione serve a due cose: il codice che viaggia sulla rete si
    // legge nel sorgente senza risalire al valore, e la chiave del dizionario
    // (`api.<CODICE>`) si scrive a mano senza cercarla.
    const divergenti = Object.entries(CODICI)
      .filter(([nome, valore]) => nome !== valore)
      .map(([nome, valore]) => `${nome} = ${valore}`)
    expect(divergenti.join('\n')).toBe('')
  })

  it('non hanno duplicati', () => {
    // Due costanti con lo stesso valore sono due nomi per un codice solo: il
    // dizionario avrebbe due chiavi identiche, e una delle due sarebbe morta
    // senza che nessuno se ne accorga.
    const visti = new Map<string, string>()
    const doppi: string[] = []
    for (const [nome, valore] of Object.entries(CODICI)) {
      const primo = visti.get(valore)
      if (primo) doppi.push(`${valore}: ${primo} e ${nome}`)
      else visti.set(valore, nome)
    }
    expect(doppi.join('\n')).toBe('')
  })

  it('sono nell’ordine SCREAMING_SNAKE con prefisso di area', () => {
    const fuoriFormato = TUTTI_I_CODICI.filter((c) => !/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(c))
    expect(fuoriFormato.join('\n')).toBe('')
  })
})

describe('ogni codice ha la sua voce nei dizionari', () => {
  it('in inglese', () => {
    const mancanti = TUTTI_I_CODICI.filter((c) => !chiaviEn.has(`api.${c}`))
    expect(mancanti.join('\n')).toBe('')
  })

  it('in italiano', () => {
    const mancanti = TUTTI_I_CODICI.filter((c) => !chiaviIt.has(`api.${c}`))
    expect(mancanti.join('\n')).toBe('')
  })

  /**
   * L'elenco opposto: una voce `api.*` senza il suo codice.
   *
   * Succede quando un codice viene rinominato o rimosso e il dizionario resta
   * indietro. La voce diventa testo morto: non la usa nessuno, ma nessuno lo sa,
   * e chi legge il dizionario crede che quel messaggio esista ancora.
   */
  it('nessuna voce api.* orfana nel dizionario', () => {
    const codici = new Set<string>(TUTTI_I_CODICI)
    const orfane = [...codiciNelDizionario(chiaviEn)].filter((k) => !codici.has(k)).sort()
    expect(orfane.join('\n')).toBe('')
  })

  it('inglese e italiano hanno le stesse voci api.*', () => {
    expect([...codiciNelDizionario(chiaviIt)].sort()).toEqual([...codiciNelDizionario(chiaviEn)].sort())
  })

  /**
   * I segnaposto appartengono a un insieme CHIUSO.
   *
   * Ogni nome corrisponde a un `dettaglio` che l'API manda davvero. Un nome
   * inventato (`{pippo}`) non verrebbe mai sostituito e resterebbe a schermo
   * così com'è; il controllo lo prende qui invece che in produzione.
   */
  it('usano solo segnaposto che l’API sa mandare', () => {
    const ammessi = new Set(['kind', 'verb', 'stato', 'min', 'max', 'conferma', 'count'])
    const trovati = new Set<string>()
    for (const chiave of chiaviEn) {
      if (!chiave.startsWith('api.')) continue
      const valore = dizEn[chiave as keyof typeof dizEn]
      const testi = typeof valore === 'string' ? [valore] : Object.values(valore)
      for (const t of testi) {
        for (const m of t.matchAll(/\{(\w+)\}/g)) trovati.add(m[1])
      }
    }
    const ignoti = [...trovati].filter((n) => !ammessi.has(n)).sort()
    expect(ignoti.join('\n')).toBe('')
  })
})

// Il tipo `CodiceApi` deve restare un'unione di valori letterali: se qualcuno
// lo allargasse a `string`, il client perderebbe il controllo in compilazione
// sui codici che usa, e questo file continuerebbe a passare.
describe('il tipo CodiceApi', () => {
  it('accetta un codice valido e rifiuta un refuso', () => {
    const buono: CodiceApi = CODICI.PAY_UNAVAILABLE
    expect(typeof buono).toBe('string')
    // @ts-expect-error — un codice inesistente non deve compilare.
    const cattivo: CodiceApi = 'PAY_INESISTENTE'
    expect(cattivo).toBe('PAY_INESISTENTE')
  })
})
