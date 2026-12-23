// L'unico punto in cui il corpo d'errore dell'API diventa una frase per l'utente.
//
// L'API risponde `{ error: <CODICE>, dettaglio?: <valore> }`: identificatori, non
// frasi. La frase vive nei dizionari (`api.<CODICE>`), e quindi il server smette
// di avere un'opinione sulla lingua di chi legge. Vedi `functions/lib/codici.ts`.
//
// Perché un mapper e non `t()` sparsi nei chiamanti. Prima ogni punto che
// leggeva una risposta faceva `err?.message || t('errors.http')`: il campo
// `message` non esiste più, e quella riga sarebbe diventata un tradimento
// silenzioso — ogni errore dell'API ridotto a «Errore 400», con il codice
// accanto buttato via. Con un punto solo, il comportamento è uno: si sa dove
// guardare, e un test lo copre una volta invece di N volte.
import { CODICI, type CodiceApi } from '../../../functions/lib/codici'
import { t, type TranslationKey } from '../../i18n'

/**
 * La forma del corpo d'errore dell'API.
 *
 * Il gemello server è `functions/lib/errore.ts`, e i due devono restare
 * d'accordo. Qui i campi sono `unknown` di proposito: questo oggetto arriva da
 * `res.json()`, cioè da fuori. Dichiararli `string` sarebbe una promessa che il
 * codice non può mantenere — un proxy, una pagina d'errore HTML o una versione
 * futura dell'API possono mandare qualunque cosa, e il tipo non lo impedisce.
 */
export interface CorpoErroreApi {
  error?: unknown
  dettaglio?: unknown
}

/**
 * I codici validi, in un `Set` per una verifica a runtime.
 *
 * Il tipo `CodiceApi` protegge il codice che SCRIVIAMO; questo `Set` protegge il
 * codice che RICEVIAMO, che è una stringa qualsiasi finché non lo si controlla.
 * Le due cose servono entrambe: la prima è un errore di compilazione, la seconda
 * è un ramo che si può testare.
 */
const CODICI_NOTI = new Set<string>(Object.values(CODICI))

/**
 * Il nome della variabile che ogni codice si aspetta dal `dettaglio`.
 *
 * È una tabella scritta a mano perché il nome non è deducibile: `dettaglio` è
 * una stringa sola per codici diversi, e solo la frase sa se quel valore è un
 * `kind`, un `verb` o una soglia. Il commento in `codici.ts` lo dichiara per
 * ciascun codice, e `errori.test.ts` confronta questa tabella con i dizionari in
 * entrambe le direzioni: un codice con un segnaposto e senza voce qui non
 * compila i test, e una voce qui senza segnaposto nemmeno.
 */
const VARIABILE_DEL_DETTAGLIO: Partial<Record<CodiceApi, string>> = {
  [CODICI.AUTH_BAD_KIND]: 'kind',
  [CODICI.ACCOUNT_CONFIRM_REQUIRED]: 'conferma',
  [CODICI.NIP05_NAME_TOO_SHORT]: 'min',
  [CODICI.NIP05_NAME_TOO_LONG]: 'max',
  [CODICI.NIP05_STATUS_NOT_RENEWABLE]: 'stato',
  [CODICI.ENTITLEMENT_STATUS_NOT_RENEWABLE]: 'stato',
  [CODICI.BLOSSOM_AUTH_BAD_KIND]: 'kind',
  [CODICI.BLOSSOM_AUTH_VERB_MISMATCH]: 'verb',
}

/** Un codice è valido se è una stringa non vuota presente in `CODICI`. */
export function isCodiceApi(valore: unknown): valore is CodiceApi {
  return typeof valore === 'string' && CODICI_NOTI.has(valore)
}

/**
 * Traduce un codice, con il suo `dettaglio` quando la frase lo prevede.
 *
 * Il ramo del codice SCONOSCIUTO è il punto delicato, ed è deliberato: non
 * restituisce una frase generica e basta. Un codice che il client non conosce è
 * un difetto vero — l'API ha emesso qualcosa che il dizionario non copre — e
 * l'unico modo di accorgersene è che quel codice arrivi a schermo, o in una
 * segnalazione dell'utente. Sostituirlo con «si è verificato un errore» lo
 * cancellerebbe: l'utente vedrebbe la stessa frase per un rate limit e per un
 * guasto, e nessuno saprebbe mai quale dei due.
 *
 * `errors.unknown` e non una chiave nuova: i dizionari non si toccano in questo
 * passo, e la frase esiste già in entrambe le lingue.
 */
export function traduciCodice(codice: string, dettaglio?: unknown): string {
  if (!isCodiceApi(codice)) {
    return `${t('errors.unknown')} (${codice})`
  }

  const variabile = VARIABILE_DEL_DETTAGLIO[codice]
  // `as TranslationKey`: il tipo non sa comporre una chiave da un'unione di
  // stringhe. La sicurezza non viene dal cast ma da `codici.test.ts`, che
  // pretende una voce `api.<CODICE>` per ogni codice in entrambe le lingue: se
  // mancasse, quel test fallirebbe prima che questo cast possa mentire.
  const chiave = `api.${codice}` as TranslationKey

  // Il `dettaglio` si passa solo se la frase lo prevede E c'è: passare una
  // variabile che la frase non usa non fa danno, ma passarne una che usa un
  // valore assente lascerebbe `{kind}` a schermo.
  if (variabile === undefined || dettaglio === undefined || dettaglio === null) {
    return t(chiave)
  }
  return t(chiave, { [variabile]: String(dettaglio) })
}

/**
 * Il messaggio da mostrare per una risposta d'errore dell'API.
 *
 * Tre casi, in ordine:
 *
 * 1. c'è un codice → la sua frase, tradotta;
 * 2. c'è un `error` che non è un codice (API vecchia, endpoint di terzi, un
 *    proxy che riscrive il corpo) → la frase generica PIÙ il valore ricevuto,
 *    perché è l'unica traccia di cosa è andato storto;
 * 3. non c'è niente di leggibile (corpo vuoto, HTML, JSON malformato) → lo
 *    stato HTTP, che è l'ultima informazione disponibile.
 *
 * `stato` è opzionale perché alcuni chiamanti lo hanno e altri no: quando manca
 * e non c'è nemmeno un codice, la frase non deve contenere un `{status}` non
 * sostituito — si usa la stessa frase generica senza numero.
 */
export function messaggioErroreApi(corpo: unknown, stato?: number): string {
  const c = corpo as CorpoErroreApi | null | undefined
  const codice = c?.error

  if (typeof codice === 'string' && codice !== '') {
    return traduciCodice(codice, c?.dettaglio)
  }

  if (stato !== undefined) return t('errors.http', { status: stato })
  return t('errors.unknown')
}

/**
 * Traduce una lista di codici — le `note` di export e cancellazione account.
 *
 * L'API manda CODICI anche lì (`ACCOUNT_EXPORT_NOTE_MESSAGES`, …): sono prose
 * per chi legge, e il server non sa in che lingua leggerà. Il chiamante le
 * scarica in un file JSON, quindi senza questo passaggio l'utente aprirebbe il
 * proprio export e troverebbe `ACCOUNT_EXPORT_NOTE_MESSAGES` al posto di una
 * spiegazione — un codice grezzo in un documento pensato per una persona.
 *
 * Un elemento che non è un codice passa dallo stesso ramo di `traduciCodice`, e
 * ne esce con il valore originale fra parentesi: non sparisce.
 */
export function traduciNote(note: readonly string[] | undefined): string[] {
  if (!note) return []
  return note.map((n) => traduciCodice(n))
}

/**
 * L'errore da lanciare per una risposta non-ok.
 *
 * Il corpo si legge UNA volta qui: `res.json()` consuma lo stream, quindi un
 * chiamante che lo rileggesse dopo troverebbe un corpo vuoto. Il
 * `.catch(() => null)` copre il caso reale di una risposta che non è JSON — una
 * pagina d'errore HTML messa lì da un proxy, un corpo troncato — che senza
 * diventerebbe un `SyntaxError` al posto del messaggio.
 *
 * `status` si allega all'errore perché alcuni chiamanti lo leggono per decidere
 * cosa mostrare: `BlossomUpgradeModal` distingue il 409 «servizio già attivo»
 * dagli altri errori, e toglierlo cambierebbe il comportamento della UI. La
 * versione precedente lo faceva in un file solo (`entitlementClient`); averlo
 * qui rende la cosa una regola invece di un caso.
 */
export interface ErroreApi extends Error {
  status: number
  code?: string
  pendingTier?: string
  reservedUntil?: number
}

export function pendingTierFromError(error: unknown): string | null {
  const e = error as Partial<ErroreApi> | null
  return e?.status === 422 && e.code === CODICI.ENTITLEMENT_PENDING_TIER_CONFLICT &&
    typeof e.pendingTier === 'string' && /^[a-z0-9_]+$/.test(e.pendingTier) ? e.pendingTier : null
}

export async function erroreHttpApi(res: Response): Promise<ErroreApi> {
  const corpo = await res.json().catch(() => null)
  const errore = new Error(messaggioErroreApi(corpo, res.status)) as ErroreApi
  errore.status = res.status
  if (isCodiceApi(corpo?.error)) errore.code = corpo.error
  if (typeof corpo?.pending_tier === 'string') errore.pendingTier = corpo.pending_tier
  if (typeof corpo?.reserved_until === 'number') errore.reservedUntil = corpo.reserved_until
  return errore
}

/**
 * Il codice portato dal corpo testuale di una risposta, se ce n'è uno noto.
 *
 * Serve ai chiamanti che leggono il corpo come TESTO invece che come JSON, e che
 * devono convivere con due server diversi sotto lo stesso percorso. Il caso
 * concreto è Blossom: l'endpoint di default è il nostro (`{error: <CODICE>}`),
 * ma l'utente può puntarne uno di terzi, che risponde con i codici di protocollo
 * (`quota_exceeded`, `too_large`) che il dizionario non copre e non deve coprire.
 *
 * `null` quando il corpo non è JSON o non porta un codice NOSTRO: il chiamante
 * decide cosa farne, e non gli si impone un ripiego.
 */
export function codiceNotoDaCorpo(testo: string): CorpoErroreApi | null {
  let analizzato: unknown
  try {
    analizzato = JSON.parse(testo)
  } catch {
    return null
  }
  const c = analizzato as CorpoErroreApi | null
  if (c && typeof c === 'object' && isCodiceApi(c.error)) return c
  return null
}
