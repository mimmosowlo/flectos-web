// Il mapper degli errori dell'API, e il contratto che lo lega ai dizionari.
//
// La proprietà che conta non è «la funzione traduce»: è che OGNI codice di
// `codici.ts` produca una frase vera, con i suoi segnaposto sostituiti. Un
// codice con un `{min}` non sostituito non è un difetto di traduzione, è un
// codice che manca dalla tabella `VARIABILE_DEL_DETTAGLIO` — cioè la tabella che
// il tipo non può proteggere, perché `dettaglio` è una stringa per codici
// diversi e solo la frase sa se quel valore è un `kind`, un `verb` o una soglia.
//
// Il controllo è comportamentale e non strutturale: invece di esportare la
// tabella e confrontarla, si chiama il mapper con un `dettaglio` riconoscibile e
// si guarda cosa esce. Così il test resta valido anche se la tabella cambia
// forma, e verifica ciò che l'utente vede davvero.
import { describe, it, expect, afterEach } from 'vitest'
import { CODICI, TUTTI_I_CODICI } from '../../../../functions/lib/codici'
import { en as dizEn } from '../../../i18n/locales/en'
import { it as dizIt } from '../../../i18n/locales/it'
import { useLocaleStore } from '../../../store/localeStore'
import { readFileSync } from 'node:fs'
import {
  codiceNotoDaCorpo,
  erroreHttpApi,
  pendingTierFromError,
  isCodiceApi,
  messaggioErroreApi,
  traduciCodice,
  traduciNote,
  type CorpoErroreApi,
} from '../errori'

/** Un valore riconoscibile, per vedere se è finito dentro la frase. */
const PROVA = 'PROVA_1234'

/**
 * I due dizionari come mappe generiche.
 *
 * `en` ha chiavi e valori letterali, `it` è dichiarato
 * `Record<TranslationKey, TranslationValue>`: tipi diversi per la stessa cosa.
 * Qui serve confrontarli allo stesso modo, e le differenze di tipo non
 * aggiungono niente a un test che deve attraversare tutti i codici.
 */
const lingue: ['en' | 'it', Record<string, unknown>][] = [
  ['en', dizEn],
  ['it', dizIt],
]

function conLingua<T>(locale: 'en' | 'it', fn: () => T): T {
  const prima = useLocaleStore.getState().locale
  useLocaleStore.setState({ locale })
  try {
    return fn()
  } finally {
    useLocaleStore.setState({ locale: prima })
  }
}

function testoDi(diz: Record<string, unknown>, chiave: string): string {
  const valore = diz[chiave]
  if (typeof valore === 'string') return valore
  if (valore && typeof valore === 'object') {
    return Object.values(valore as Record<string, string>).join(' ')
  }
  return ''
}

const segnapostiDi = (testo: string): string[] =>
  [...testo.matchAll(/\{(\w+)\}/g)].map((m) => m[1])

afterEach(() => {
  useLocaleStore.setState({ locale: 'en' })
})

describe('il mapper copre tutti i codici', () => {
  it('i codici sono tanti: la guardia sul guardiano', () => {
    // Se l'import da `functions/lib/codici` si rompesse e l'elenco fosse vuoto,
    // tutti i test sotto passerebbero senza verificare niente.
    expect(TUTTI_I_CODICI.length).toBeGreaterThan(40)
  })

  it.each(lingue)('ogni codice ha una frase in %s, mai la chiave grezza', (locale, diz) => {
    conLingua(locale, () => {
      const problemi: string[] = []
      for (const codice of TUTTI_I_CODICI) {
        const reso = traduciCodice(codice)
        if (!reso || reso.trim() === '') problemi.push(`${codice}: vuoto`)
        // La chiave grezza a schermo è ciò che questo mapper esiste per evitare.
        if (reso === `api.${codice}`) problemi.push(`${codice}: chiave grezza`)
        // E la frase deve essere quella del dizionario, non un ripiego.
        const atteso = testoDi(diz, `api.${codice}`)
        if (atteso && reso !== atteso && segnapostiDi(atteso).length === 0) {
          problemi.push(`${codice}: «${reso}» invece di «${atteso}»`)
        }
      }
      expect(problemi.join('\n')).toBe('')
    })
  })

  /**
   * Il controllo che trova una tabella incompleta.
   *
   * Per ogni codice si chiama il mapper con un `dettaglio` riconoscibile:
   *
   *  - se la frase ha un segnaposto, il valore DEVE comparire nel risultato
   *    (altrimenti il codice manca dalla tabella, o c'è con il nome sbagliato);
   *  - se non ne ha, il valore NON deve comparire (altrimenti la tabella ha una
   *    voce di troppo, e un giorno qualcuno passerà un `dettaglio` che finisce
   *    dentro una frase che non lo prevede).
   *
   * Vale in entrambe le lingue, perché i segnaposto possono divergere.
   */
  it.each(lingue)('i segnaposto combaciano con la tabella in %s', (locale, diz) => {
    conLingua(locale, () => {
      const problemi: string[] = []
      for (const codice of TUTTI_I_CODICI) {
        const testo = testoDi(diz, `api.${codice}`)
        const attesi = segnapostiDi(testo)
        const reso = traduciCodice(codice, PROVA)
        const presente = reso.includes(PROVA)

        if (attesi.length > 0 && !presente) {
          problemi.push(`${codice}: la frase usa ${attesi.join(',')} ma il dettaglio non compare`)
        }
        if (attesi.length === 0 && presente) {
          problemi.push(`${codice}: la frase non usa segnaposto ma il dettaglio è stato inserito`)
        }
        // Nessun segnaposto deve restare a schermo, in nessuno dei due casi.
        const residui = segnapostiDi(reso)
        if (residui.length > 0) problemi.push(`${codice}: segnaposto non sostituito ${residui.join(',')}`)
      }
      expect(problemi.join('\n')).toBe('')
    })
  })

  it('i codici con un dettaglio sono quelli che ci si aspetta', () => {
    // Un numero che cambia senza che nessuno se ne accorga è un numero che
    // mente. Se questo fallisce, la tabella è cambiata: va aggiornata la
    // documentazione, non il numero.
    const conDettaglio = TUTTI_I_CODICI.filter(
      (c) => segnapostiDi(testoDi(dizEn, `api.${c}`)).length > 0,
    )
    expect(conDettaglio.length).toBe(8)
    expect(conDettaglio.sort()).toEqual(
      [
        'ACCOUNT_CONFIRM_REQUIRED',
        'AUTH_BAD_KIND',
        'BLOSSOM_AUTH_BAD_KIND',
        'BLOSSOM_AUTH_VERB_MISMATCH',
        'ENTITLEMENT_STATUS_NOT_RENEWABLE',
        'NIP05_NAME_TOO_LONG',
        'NIP05_NAME_TOO_SHORT',
        'NIP05_STATUS_NOT_RENEWABLE',
      ].sort(),
    )
  })

  it('senza dettaglio, un codice che lo prevede non lascia il segnaposto', () => {
    // Caso reale: l'API dimentica il `dettaglio`. Meglio `{min}` a schermo? No:
    // la frase esce con il segnaposto, che è brutto ma diagnosticabile, e NON
    // deve diventare `undefined` né far lanciare il mapper.
    const reso = traduciCodice(CODICI.NIP05_NAME_TOO_SHORT)
    expect(reso).toContain('{min}')
    expect(reso).not.toContain('undefined')
  })

  it('un dettaglio numerico non rompe la sostituzione', () => {
    expect(traduciCodice(CODICI.NIP05_NAME_TOO_SHORT, 3)).toContain('3')
  })
})

describe('un codice sconosciuto non sparisce', () => {
  /**
   * È il requisito centrale del ramo di ripiego. Un codice che il client non
   * conosce è un difetto vero, e l'unico modo di accorgersene è che quel codice
   * arrivi a schermo: sostituirlo con una frase generica cancellerebbe la
   * diagnosi, e l'utente vedrebbe la stessa frase per un rate limit e per un
   * guasto.
   */
  it.each(lingue)('conserva il codice fra parentesi (%s)', (locale) => {
    conLingua(locale, () => {
      const reso = traduciCodice('CODICE_MAI_VISTO')
      expect(reso).toContain('CODICE_MAI_VISTO')
      expect(reso).toContain('(')
      expect(reso).toContain(')')
      // E la parte generica è tradotta, non una chiave.
      expect(reso).not.toContain('errors.unknown')
    })
  })

  it.each([
    'codice_minuscolo',
    'NIP05_NAME_TAKEN_MA',
    'nip05_name_taken',
    ' ',
    'api.NIP05_NAME_TAKEN',
  ])('non è un codice valido: %s', (valore) => {
    expect(isCodiceApi(valore)).toBe(false)
  })

  it.each(TUTTI_I_CODICI)('è un codice valido: %s', (codice) => {
    expect(isCodiceApi(codice)).toBe(true)
  })

  it('un codice valido ma non-stringa non passa', () => {
    expect(isCodiceApi(undefined)).toBe(false)
    expect(isCodiceApi(null)).toBe(false)
    expect(isCodiceApi(42)).toBe(false)
    expect(isCodiceApi({ error: 'NIP05_NAME_TAKEN' })).toBe(false)
  })
})

describe('il messaggio per una risposta d’errore', () => {
  it('usa il codice quando c’è', () => {
    const corpo: CorpoErroreApi = { error: CODICI.NIP05_NAME_TAKEN }
    expect(messaggioErroreApi(corpo)).toBe(dizEn['api.NIP05_NAME_TAKEN'])
  })

  it('interpola il dettaglio quando c’è', () => {
    const corpo: CorpoErroreApi = { error: CODICI.AUTH_BAD_KIND, dettaglio: '27235' }
    const reso = messaggioErroreApi(corpo)
    expect(reso).toContain('27235')
    expect(reso).not.toContain('{kind}')
  })

  it('un codice noto CON dettaglio ma senza campo resta leggibile', () => {
    const reso = messaggioErroreApi({ error: CODICI.BLOSSOM_AUTH_VERB_MISMATCH })
    expect(reso).toContain('{verb}')
    expect(reso).not.toContain('undefined')
  })

  it('un corpo illeggibile ripiega sullo stato HTTP', () => {
    // `res.json()` può fallire su una pagina HTML o su un corpo vuoto: il
    // chiamante passa `null` e lo stato.
    expect(messaggioErroreApi(null, 502)).toBe('Error 502')
    expect(messaggioErroreApi(undefined, 500)).toBe('Error 500')
    // Un oggetto senza `error` è lo stesso caso.
    expect(messaggioErroreApi({}, 404)).toBe('Error 404')
    expect(messaggioErroreApi({ error: '' }, 400)).toBe('Error 400')
    expect(messaggioErroreApi({ error: null }, 401)).toBe('Error 401')
  })

  it('senza stato e senza codice non lascia un {status} a schermo', () => {
    // Il difetto che questo ramo evita: `t('errors.http')` senza il numero
    // produrrebbe «Error {status}» in mezzo all'interfaccia.
    const reso = messaggioErroreApi(null)
    expect(reso).toBe(dizEn['errors.unknown'])
    expect(reso).not.toContain('{status}')
  })

  it('un error che non è un codice conserva il valore', () => {
    // API vecchia o endpoint di terzi: la frase generica più il valore grezzo,
    // che è l'unica traccia di cosa è andato storto.
    expect(messaggioErroreApi({ error: 'quota_exceeded' })).toContain('quota_exceeded')
    expect(messaggioErroreApi({ error: 'Troppe richieste' })).toContain('Troppe richieste')
  })

  it('regge un corpo che non è nemmeno un oggetto', () => {
    expect(messaggioErroreApi('errore testuale', 500)).toBe('Error 500')
    expect(messaggioErroreApi([1, 2], 500)).toBe('Error 500')
  })
})

describe('le note di export e cancellazione', () => {
  it('traduce i codici', () => {
    const reso = traduciNote([CODICI.ACCOUNT_EXPORT_NOTE_MESSAGES])
    expect(reso).toEqual([dizEn['api.ACCOUNT_EXPORT_NOTE_MESSAGES']])
    expect(reso[0]).not.toContain('ACCOUNT_EXPORT_NOTE_MESSAGES')
  })

  it('traduce tutti e sette i codici delle note', () => {
    // Sono le prose che l'utente legge nel JSON scaricato: senza questo
    // passaggio aprirebbe il proprio export e troverebbe codici in maiuscolo.
    const codiciNota = TUTTI_I_CODICI.filter((c) => c.includes('_NOTE_'))
    expect(codiciNota.length).toBe(7)
    const reso = traduciNote(codiciNota)
    expect(reso.length).toBe(7)
    for (const testo of reso) {
      expect(testo).not.toMatch(/^[A-Z_]+$/)
      expect(testo.length).toBeGreaterThan(20)
    }
  })

  it('un elemento che non è un codice non sparisce', () => {
    expect(traduciNote(['ACCOUNT_NOTE_BLOBS_SHARED', 'nota grezza'])[1]).toContain('nota grezza')
  })

  it('una lista assente o vuota non lancia', () => {
    expect(traduciNote(undefined)).toEqual([])
    expect(traduciNote([])).toEqual([])
  })
})

describe('l’errore da lanciare per una risposta non-ok', () => {
  /**
   * Il corpo si legge UNA volta qui, e l'errore porta lo stato.
   *
   * `res.json()` consuma lo stream: se questo helper non lo leggesse, nessun
   * altro potrebbe farlo dopo. E `status` non è decorativo — `BlossomUpgradeModal`
   * legge `status === 409` per distinguere «servizio già attivo» dagli altri
   * errori, quindi perderlo cambierebbe il comportamento della UI.
   */
  it('usa il codice tradotto e allega lo stato', async () => {
    const res = new Response(JSON.stringify({ error: CODICI.NIP05_NAME_TAKEN }), { status: 409 })
    const e = await erroreHttpApi(res)
    expect(e).toBeInstanceOf(Error)
    expect(e.message).toBe(dizEn['api.NIP05_NAME_TAKEN'])
    expect(e.status).toBe(409)
  })

  it('interpola il dettaglio', async () => {
    const res = new Response(
      JSON.stringify({ error: CODICI.AUTH_BAD_KIND, dettaglio: '27235' }),
      { status: 401 },
    )
    expect((await erroreHttpApi(res)).message).toContain('27235')
  })

  /**
   * Il difetto che il `.catch(() => null)` evita: una risposta che non è JSON.
   *
   * Un proxy, una pagina d'errore HTML, un corpo troncato. Senza il catch,
   * `res.json()` lancerebbe un `SyntaxError` e l'utente vedrebbe quello al posto
   * di un messaggio comprensibile — con lo stato HTTP perso per strada.
   */
  it('non lancia su un corpo non JSON', async () => {
    const res = new Response('<html>502 Bad Gateway</html>', { status: 502 })
    const e = await erroreHttpApi(res)
    expect(e.message).toBe('Error 502')
    expect(e.status).toBe(502)
  })

  it('non lancia su un corpo vuoto', async () => {
    const res = new Response('', { status: 500 })
    expect((await erroreHttpApi(res)).message).toBe('Error 500')
  })

  it('conserva un codice sconosciuto invece di nasconderlo', async () => {
    const res = new Response(JSON.stringify({ error: 'MAI_VISTO' }), { status: 400 })
    expect((await erroreHttpApi(res)).message).toContain('MAI_VISTO')
  })
})

describe('il codice portato da un corpo testuale', () => {
  /**
   * Distingue i NOSTRI codici da quelli di protocollo di un server di terzi.
   *
   * È la differenza che permette a Blossom di mostrare «Free space exhausted»
   * quando risponde il nostro server e di conservare il corpo grezzo quando
   * risponde un server Blossom qualunque: i suoi `quota_exceeded` non hanno una
   * frase nel nostro dizionario, e non devono averla.
   */
  it('riconosce un codice nostro', () => {
    const c = codiceNotoDaCorpo(JSON.stringify({ error: CODICI.BLOSSOM_FREE_TIER_FULL }))
    expect(c).not.toBeNull()
    expect(c?.error).toBe(CODICI.BLOSSOM_FREE_TIER_FULL)
  })

  it('conserva il dettaglio quando c’è', () => {
    const c = codiceNotoDaCorpo(
      JSON.stringify({ error: CODICI.BLOSSOM_AUTH_VERB_MISMATCH, dettaglio: 'upload' }),
    )
    expect(c?.dettaglio).toBe('upload')
  })

  it.each([
    JSON.stringify({ error: 'quota_exceeded' }),
    JSON.stringify({ error: 'too_large' }),
    JSON.stringify({ error: 'storage_unavailable' }),
    JSON.stringify({ message: 'senza campo error' }),
    'non è json',
    '',
    '<html></html>',
  ])('non riconosce: %s', (corpo) => {
    expect(codiceNotoDaCorpo(corpo)).toBeNull()
  })
})

/**
 * Il cablaggio, non la funzione.
 *
 * `traduciNote` è testata sopra, ma niente la obbliga a essere CHIAMATA: se
 * qualcuno togliesse `conNoteTradotte` da `accountClient`, i test di sopra
 * resterebbero verdi e l'export ricomincerebbe a contenere codici in maiuscolo.
 * È esattamente il difetto silenzioso che questa guardia impedisce.
 */
describe('l’export dell’account traduce le sue note', () => {
  const sorgente = readFileSync('src/lib/nostr/accountClient.ts', 'utf8')

  it('usa traduciNote', () => {
    expect(sorgente).toContain('traduciNote')
  })

  it('la applica sia all’export sia alla copia finale', () => {
    // Due punti distinti: `esportaAccount` e il `copia_finale` dentro
    // `eliminaAccount`. Coprirne uno solo lascerebbe l'altro con i codici.
    const occorrenze = sorgente.match(/traduciNote\(/g) ?? []
    expect(occorrenze.length).toBeGreaterThanOrEqual(2)
  })
})

describe('pending plan conflict metadata', () => {
  it('preserves the actual pending tier without opening an invoice for the new request', async () => {
    const error = await erroreHttpApi(new Response(JSON.stringify({
      error: CODICI.ENTITLEMENT_PENDING_TIER_CONFLICT, pending_tier: 'base_1m', reserved_until: 1234,
    }), { status: 422, headers: { 'Content-Type': 'application/json' } }))
    expect(pendingTierFromError(error)).toBe('base_1m')
    expect(error.reservedUntil).toBe(1234)
    expect(error.message).not.toBe('Error 422')
  })
  it('ordinary errors and invalid tiers cannot trigger the resume-payment flow', () => {
    expect(pendingTierFromError({ status: 409, code: CODICI.ENTITLEMENT_PENDING_TIER_CONFLICT, pendingTier: 'base_1m' })).toBeNull()
    expect(pendingTierFromError({ status: 422, code: CODICI.ENTITLEMENT_PENDING_TIER_CONFLICT, pendingTier: '<invalid>' })).toBeNull()
    expect(pendingTierFromError(new Error('network'))).toBeNull()
  })
})
