// Il titolare del trattamento, e il blocco che impedisce di pubblicare senza.
//
// L'art. 13 GDPR chiede che l'informativa dica CHI tratta i dati e come
// raggiungerlo. Oggi non lo dice: «infrastruttura gestita da noi» non è un
// titolare, e «chi lavora per noi» non è un indirizzo. Finché quel dato manca,
// Privacy e Termini sono incompleti — e la cosa peggiore che può succedere è
// che restino incompleti per mesi perché niente lo ricorda.
//
// Quindi lo ricorda questo file, in due modi che si tengono:
//
//  1. `TITOLARE` è `null`, e le sezioni che lo riguardano NON vengono disegnate.
//     Meglio una pagina che tace che una che scrive un segnaposto;
//  2. `bloccoDeploy` fa fallire la BUILD DI PRODUZIONE finché resta `null`.
//     Senza il punto 2 il punto 1 sarebbe un difetto invisibile: la pagina
//     uscirebbe senza quella sezione e nessuno se ne accorgerebbe.
//
// Per sbloccare: riempire l'oggetto qui sotto. Le sezioni compaiono da sole in
// entrambe le lingue e la build torna a passare. Non c'è nient'altro da
// toccare, ed è deliberato: un blocco che si rimuove modificando il blocco
// stesso è un blocco che si rimuove senza fare il lavoro.

/**
 * Il ramo che Cloudflare Pages considera produzione.
 *
 * Scritto qui e non in `bloccoDeploy` perché è l'unica cosa che cambia se un
 * giorno si rinomina il ramo principale, e va cambiata in un posto solo.
 */
export const RAMO_DI_PRODUZIONE = 'main'

/** I dati che l'art. 13 GDPR chiede di dichiarare, più il foro (Termini). */
export interface Titolare {
  /** Nome e cognome, o ragione sociale. */
  nome: string
  /** Indirizzo postale completo: deve bastare per scrivere una raccomandata. */
  indirizzo: string
  /**
   * `true` = i valori qui sopra sono SEGNAPOSTO, non dati veri.
   *
   * Serve a separare due cose che altrimenti si confondono: «voglio VEDERE le
   * sezioni disegnate» e «i dati sono quelli definitivi». Con il segnaposto le
   * sezioni compaiono — utile per rileggere impaginazione e traduzione — ma la
   * produzione resta bloccata, perché un'informativa che nomina «Nome Cognome»
   * come titolare non è una pagina incompleta: è una pagina che dice il falso,
   * e a colpo d'occhio sembra a posto.
   *
   * Si toglie insieme ai valori veri, non prima.
   */
  segnaposto?: boolean
  /** Il paese la cui legge si applica, nella lingua del lettore: vedi `LEGGE`. */
  paese: 'IT'
  /** La città del foro competente (Termini). */
  foro: string
}

/**
 * Il titolare. `null` = non ancora deciso, e la build di produzione si ferma.
 *
 * Esempio di come si riempie:
 *
 *     export const TITOLARE: Titolare | null = {
 *       nome: 'Mario Rossi',
 *       indirizzo: 'Via Example 1, 00100 Roma (RM), Italia',
 *       paese: 'IT',
 *       foro: 'Roma',
 *     }
 */
export const TITOLARE: Titolare | null = {
  nome: 'Nome Cognome',
  indirizzo: 'Indirizzo',
  paese: 'IT',
  foro: 'Città',
  // Togliere questa riga INSIEME ai valori veri: vedi `segnaposto`.
  segnaposto: true,
}

/**
 * Il messaggio con cui la build si ferma, o `null` se può proseguire.
 *
 * Prende l'ambiente come PARAMETRO invece di leggere `process.env`: così è una
 * funzione pura, si prova con ambienti inventati, e il test non deve sporcare
 * le variabili del processo che lo esegue.
 *
 * Si blocca SOLO il deploy di produzione di Cloudflare Pages. Build locali,
 * CI e deploy di anteprima passano: servono a vedere il lavoro in corso, e
 * fermarli renderebbe il blocco un ostacolo quotidiano invece di un cancello
 * all'ultimo metro — cioè qualcosa che si aggira.
 */
export function bloccoDeploy(
  env: Record<string, string | undefined>,
  titolare: Titolare | null = TITOLARE,
): string | null {
  const inProduzione = env.CF_PAGES === '1' && env.CF_PAGES_BRANCH === RAMO_DI_PRODUZIONE
  if (!inProduzione) return null
  if (titolare !== null && titolare.segnaposto !== true) return null

  const causa =
    titolare === null
      ? 'Il titolare del trattamento non è dichiarato'
      : 'Il titolare del trattamento è ancora un SEGNAPOSTO («' + titolare.nome + '»)'
  return [
    `${causa}, e questa è una build di produzione.`,
    '',
    "L'informativa privacy deve dire chi tratta i dati e a quale indirizzo (art. 13",
    'GDPR), e i Termini devono dire quale legge si applica e quale foro è competente.',
    'Con un segnaposto le sezioni ci SONO e dicono il falso, che è peggio di una',
    "pagina incompleta: a colpo d'occhio sembra a posto.",
    '',
    'Per sbloccare: metti i valori veri in `TITOLARE` (src/lib/legal/titolare.ts)',
    "e togli `segnaposto: true`. Le due cose vanno fatte insieme, e non c'è",
    'nient\'altro da toccare.',
  ].join('\n')
}

/**
 * `true` = Privacy, Termini e Sicurezza sono stati letti da un legale.
 *
 * Finche' e' `false` le tre pagine mostrano in testa che sono una BOZZA. Non
 * e' pudore: il testo cita basi giuridiche (art. 6.1.b/c/f), qualifica
 * Cloudflare e ACINQ come responsabili del trattamento e contiene una clausola
 * di prevalenza linguistica. Sono tutte affermazioni che si possono verificare
 * contro il codice — e lo sono state — ma non contro una norma: chi le legge
 * deve sapere quale dei due controlli e' stato fatto.
 *
 * SEPARATO da `TITOLARE`, e non e' una complicazione gratuita. Sono due
 * cancelli diversi: si puo' avere un indirizzo senza che un legale abbia letto
 * niente, e in quel caso legarli farebbe sparire l'avviso mentendo. Il giorno
 * in cui la revisione c'e' si mette `true` qui, e basta.
 */
export const REVISIONATE_DA_LEGALE = false
