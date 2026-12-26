// Rete 3: il guardiano del testo italiano hardcoded.
//
// Le altre due reti proteggono i dizionari. Questa protegge il CODICE, e
// risponde a una domanda diversa: «è rimasto testo italiano scritto dentro un
// componente?».
//
// Serve perché una traduzione non finisce mai davvero. Si traduce il pannello
// principale, il tempo passa, qualcuno aggiunge una modale nuova e ci scrive
// «Salva» dentro. Nessun test se ne accorge: il dizionario è completo, le
// chiavi combaciano, la build è verde. L'unico modo di accorgersene è un
// utente che segnala una stringa italiana in mezzo all'interfaccia inglese.
//
// Con la fine del lavoro l'elenco unico è diventato QUATTRO categorie, perché
// «manca» e «non si farà mai» sono cose diverse e mescolarle rendeva impossibile
// capire se il lavoro fosse finito:
//
//   - `ESCLUSI`      → il file CONTIENE la traduzione (i dizionari, la tabella SEO);
//   - `NON_TRADURRE` → prosa italiana che non si tradurrà mai, con la ragione;
//   - `ECCEZIONI`    → stringhe strutturali dentro file per il resto sorvegliati;
//   - `DA_TRADURRE`  → il lavoro che manca. Oggi è VUOTA.
//
// `DA_TRADURRE` vuota è il traguardo, e il test pretende che resti tale. Era
// l'unica categoria capace di ZITTIRE il guardiano: bastava aggiungerci un file
// per smettere di controllarlo, e nessun test se ne accorgeva. Le due vie di
// fuga che restano — `NON_TRADURRE` ed `ECCEZIONI` — sono entrambe esplicite e
// obbligate a motivarsi, una per file e una per stringa.
//
// La seconda direzione è anche la rete di sicurezza del rilevatore stesso: se
// il mascheratore di commenti smettesse di funzionare e mangiasse il file, il
// rilevatore non troverebbe più italiano da nessuna parte, e il test «la lista
// non contiene file già tradotti» fallirebbe subito, perché tutti i file in
// lista risulterebbero tradotti. Un guardiano che si rompe ad alta voce.
//
// Stesso schema di navigazioniLetterali.test.ts: si legge il sorgente come
// testo, perché la proprietà da controllare è sintattica.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Le radici da controllare.
 *
 * Tre radici: `src` (l'app), `functions` (l'API) e `workers` (l'inbox relay).
 * Le ultime due sono entrate con lo Step 6, quando l'API ha smesso di mandare
 * frasi e ha cominciato a mandare codici: un messaggio d'errore scritto là
 * dentro non lo vedeva nessuno, e il perimetro lo doveva coprire.
 */
const RADICI = ['src', 'functions', 'workers']

/** Cartelle da non attraversare: dipendenze, build, artefatti di wrangler. */
const IGNORATE = new Set(['node_modules', 'dist', 'build', '.wrangler', '__tests__', 'migrations'])

/** Estensioni che possono contenere testo utente. */
const ESTENSIONI = /\.(tsx?|ts)$/

/**
 * File che contengono testo italiano PER COSTRUZIONE e non sono un difetto.
 *
 * `it.ts` è il dizionario italiano: il suo contenuto È la traduzione, quindi
 * segnalarlo significherebbe segnalare il lavoro fatto bene.
 */
const ESCLUSI = new Set([
  // Il dizionario italiano: il suo contenuto È la traduzione.
  'src/i18n/locales/it.ts',
  // Dizionario italiano lazy dedicato alla pagina tecnica (/how-it-works).
  'src/i18n/technical/it.ts',
  // La tabella della `<head>` per lingua: le voci italiane sono DATI, come
  // quelle di `it.ts`. Non è testo da tradurre, è la traduzione.
  'functions/lib/seo.ts',
])

// ── Il rilevatore ───────────────────────────────────────────────────────────

/** Caratteri accentati che esistono in italiano: il segnale più affidabile. */
const ACCENTI = /[àèéìòùÀÈÉÌÒÙ]/

/** Parole funzionali: da sole non bastano, in coppia sono una firma. */
const PAROLE_FUNZIONE =
  /\b(il|lo|la|le|gli|un|una|uno|del|della|dei|delle|dello|che|non|per|con|sono|tuo|tua|tuoi|tue|questo|questa|questi|queste|puoi|deve|devi|essere|già|anche|solo|tutti|tutte|mai|senza|nella|nel|al|alla|dal|dalla|come|quando|dove|più|meno|adesso|suo|sua|quel|quella|quello|tra|fra|oppure|sul|sulla|agli|dai|dallo|sia|viene|vengono|quindi|però|dopo|prima|sempre|niente|nulla|qualcosa|chi|cosa|cui)\b/gi

/**
 * Parole di dominio: da sole bastano, perché in una stringa tecnica non
 * compaiono.
 *
 * Due vincoli imparati sbagliando:
 *
 * 1. FORME ESPLICITE, mai un `\w*` finale. La prima versione aveva
 *    `notifica\w*`, che riconosce anche l'inglese `notifications` — e ha
 *    segnalato `nostr-notifications` (chiave di localStorage) e
 *    `notificationclick` (nome di evento del service worker) come testo
 *    italiano. Con `\b...\b` e le forme elencate una per una, `notifications`
 *    non contiene la parola `notifica` e non viene segnalato.
 *
 * 2. `\b` a ENTRAMBI i lati. Senza quello finale, `salva` riconoscerebbe
 *    `salvation`, `crea` riconoscerebbe `create`, `apri` riconoscerebbe
 *    `april`. Sono parole inglesi comuni che iniziano come verbi italiani.
 *
 * `file` è deliberatamente ASSENTE: è identica in inglese e segnalarla
 * riempirebbe la lista di falsi positivi.
 *
 * I verbi all'imperativo sono qui perché sono etichette di pulsante di una
 * parola sola ("Elimina", "Riprova"), che nessun'altra regola intercetta.
 */
const PAROLE_DOMINIO =
  /\b(messaggi|messaggio|utente|utenti|cartella|cartelle|impostazioni|impostazione|chiave|chiavi|identità|gruppo|gruppi|nome|nomi|giorno|giorni|settimana|settimane|mese|mesi|anno|anni|minuto|minuti|secondo|secondi|errore|errori|avviso|avvisi|attenzione|sicurezza|rubrica|rubriche|soprannome|soprannomi|allegato|allegati|allegata|allegate|notifica|notifiche|chiamata|chiamate|dispositivo|dispositivi|profilo|profili|copia|copiato|copiata|salva|salvato|salvata|chiudi|chiuso|annulla|elimina|eliminare|eliminato|conferma|confermare|caricamento|caricato|anteprima|destinatario|destinatari|mittente|mittenti|consegna|consegnato|consegnata|sostegno|donazione|donazioni|sessione|sessioni|accesso|verifica|verificare|registrazione|esposto|esposta|espone|cifratura|cifrato|cifrata|cifrati|cifrate|blocca|bloccare|bloccato|sblocca|silenzia|silenziare|archivia|archiviare|rimuovi|rimuovere|riprova|invia|inviare|inviato|inoltra|inoltrare|inoltro|reazione|reazioni|scadenza|scadenze|scaduto|scaduta|consenso|quota|disponibile|impossibile|fallito|fallita|falliti|riuscito|riuscita|valido|valida|richiesto|richiede|necessario|necessaria|configurato|configurata|configurazione|attivato|attivata|disattivato|disattivata|nascondi|mostra|apri|crea|aggiungi|modifica|gestisci|seleziona|condividi|scarica|carica|sostituisci|ripristina|annullare|chiudere|accettare|rifiutare|ignorare|suggerimento|benvenuto|nessuno|nessuna|nessun|cerca|cercare|cercato|pubblico|pubblica|pubblici|pubbliche|indipendente|indipendenti|nuovo|nuova|nuovi|nuove|pronto|pronta|connessione|connesso|disconnesso|ricevuto|ricevuta|letto|letta|attesa|salvataggio|incolla|condiviso|visibile|nascosto|nascosta|attivo|attiva|sicuro|sicura|torna|sposta|azioni|azione|elenco|elemento|elementi|titolo|soglia|esito|colonna|colonne|ordinare|ordina|deseleziona|selezionati|selezionato|scatta|esporta|tocca|toccare|premi|premere|clicca|cliccare|trascina|trascinare|scorri|registrare|fermare|avviare|avvia|ferma|riprendere|riprendi|ricarica|ricaricare)\b/i

/**
 * Riconosce una stringa che sembra testo utente italiano.
 *
 * Deliberatamente CONSERVATIVO: meglio lasciarsi sfuggire una stringa rara che
 * segnalare un falso positivo. Un guardiano che grida al lupo viene disattivato
 * dopo la terza volta, e allora non protegge più niente. Le stringhe che
 * sfuggono le prende la rilettura a schermo dello Step 7.
 */
export function sembraItaliano(testo: string): boolean {
  if (testo.trim().length < 3) return false
  // Deve contenere lettere: esclude numeri, hex, percorsi, simboli.
  if (!/[a-zA-ZàèéìòùÀÈÉÌÒÙ]/.test(testo)) return false
  if (ACCENTI.test(testo)) return true
  if (PAROLE_DOMINIO.test(testo)) return true
  const funzioni = new Set((testo.match(PAROLE_FUNZIONE) ?? []).map((w) => w.toLowerCase()))
  return funzioni.size >= 2
}

/**
 * Caratteri dopo i quali una `/` apre un letterale regex invece di dividere.
 * Elenco standard dei lexer JavaScript: dopo un operatore o una parentesi
 * aperta una divisione non avrebbe senso, quindi la `/` è un regex.
 */
const PRIMA_DI_REGEX = new Set('(,=:[!&|?{};+-*%~^<>'.split(''))

/** Parole chiave dopo le quali una `/` apre un regex (`return /x/`). */
const PAROLA_PRIMA_DI_REGEX =
  /^(return|typeof|case|in|of|new|delete|void|instanceof|do|else|yield|await)$/

/**
 * Se una `/` alla posizione `inizio` apre un letterale regex, restituisce
 * l'indice subito dopo il regex (comprese le flag); altrimenti -1.
 *
 * Serve perché un apostrofo DENTRO un regex — `/... can't perform auth .../` in
 * main.tsx — faceva entrare il mascheratore in stato "stringa", e da lì in poi
 * il file non veniva più interpretato correttamente: `main.tsx` produceva una
 * "stringa italiana" da 1708 caratteri contenente mezza funzione. Il difetto
 * non era teorico, era già nel progetto.
 *
 * Se il regex non si chiude entro fine riga non lo era (un regex non può
 * andare a capo): si torna -1 e la `/` resta una divisione. Meglio non
 * riconoscere un regex che mangiare il resto del file.
 */
export function fineRegex(src: string, inizio: number): number {
  let i = inizio + 1
  let inClasse = false
  while (i < src.length) {
    const c = src[i]
    if (c === '\n') return -1
    if (c === '\\') {
      i += 2
      continue
    }
    if (c === '[') inClasse = true
    else if (c === ']') inClasse = false
    else if (c === '/' && !inClasse) {
      i++
      while (i < src.length && /[a-z]/.test(src[i])) i++ // flag
      return i
    }
    i++
  }
  return -1
}

/**
 * Sostituisce con spazi tutto ciò che non è testo utente: commenti e letterali
 * regex. Conserva lunghezza e a capo.
 *
 * Senza questo, ogni commento italiano del progetto (7.224 righe) finirebbe
 * nel conteggio, e i commenti NON si traducono: sono fuori ambito per scelta.
 *
 * I regex vanno mascherati e non solo "saltati": il solo saltarli lasciava le
 * loro virgolette visibili al passo successivo, e in `AdminRemindersPage.tsx`
 * la `"` dentro `/[",\n]/` veniva scambiata per l'apertura di una stringa. Da
 * lì il file veniva letto male e produceva un match da 2597 caratteri.
 *
 * Conservare la lunghezza non è pignoleria: serve a calcolare il numero di
 * riga di un ritrovamento dall'indice del match sulla stringa mascherata.
 */
export function mascheraNonTesto(src: string): string {
  const out: string[] = []
  let i = 0
  // Ultimo carattere significativo e ultima parola emessi: servono a decidere
  // se una `/` apre un regex. Si aggiornano solo sui caratteri veri, non sugli
  // spazi, perché `return   /x/` è un regex e `a   / b` è una divisione.
  let precedente: string | undefined
  let parola = ''
  const emetti = (s: string) => {
    out.push(s)
    for (const ch of s) {
      if (/\s/.test(ch)) continue
      precedente = ch
      parola = /[A-Za-z0-9_$]/.test(ch) ? parola + ch : ''
    }
  }

  while (i < src.length) {
    const c = src[i]
    // Commento di riga: fino a fine riga, l'a capo resta.
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') {
        out.push(' ')
        i++
      }
      // Dopo un commento di riga si è a inizio riga: la prossima `/` può
      // aprire un regex. Non aggiornare questo stato farebbe decidere
      // "divisione o regex" in base a un carattere di un'altra riga.
      precedente = undefined
      parola = ''
      continue
    }
    // Commento di blocco: anche `{/* ... */}` di JSX.
    if (c === '/' && src[i + 1] === '*') {
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        out.push(src[i] === '\n' ? '\n' : ' ')
        i++
      }
      out.push(' ', ' ')
      i += 2
      precedente = undefined
      parola = ''
      continue
    }
    // Letterale regex: si azzera. Un apostrofo al suo interno non deve aprire
    // una stringa, e una virgoletta dentro una classe di caratteri non deve
    // essere letta come delimitatore.
    if (c === '/' && (precedente === undefined || PRIMA_DI_REGEX.has(precedente) || PAROLA_PRIMA_DI_REGEX.test(parola))) {
      const fine = fineRegex(src, i)
      if (fine > 0) {
        // Un regex non può andare a capo: solo spazi, nessun a capo da salvare.
        for (let j = i; j < fine; j++) out.push(' ')
        // Il risultato di un regex è un valore: una `/` che segue è divisione.
        precedente = ')'
        parola = ''
        i = fine
        continue
      }
    }
    // Stringa: si copia intatta, ma serve a NON interpretare come commento un
    // `//` che sta dentro (es. «https://flectos.com»).
    if (c === "'" || c === '"' || c === '`') {
      const apice = c
      out.push(c)
      i++
      while (i < src.length) {
        if (src[i] === '\\') {
          out.push(src[i], src[i + 1] ?? '')
          i += 2
          continue
        }
        out.push(src[i])
        const chiude = src[i] === apice
        i++
        if (chiude) break
      }
      // Una stringa è un valore: la `/` che segue è una divisione, e comunque
      // non può aprire un regex. Senza questo, `'abc' / 2` verrebbe letto come
      // l'inizio di un regex e la riga verrebbe mangiata fino alla `/`
      // successiva.
      precedente = apice
      parola = ''
      continue
    }
    emetti(c)
    i++
  }
  return out.join('')
}

/**
 * Sostituisce con spazi le chiamate `console.*`, parentesi comprese.
 *
 * I log non sono testo utente: `console.*` è soppresso in produzione (vedi il
 * commento in vite.config.ts), quindi una frase italiana lì dentro non la legge
 * nessuno. Escluderli evita di tradurre per il nulla.
 *
 * Si maschera la chiamata INTERA e non la singola riga perché un log su più
 * righe non contiene la parola `console.` sulla riga della stringa, e la
 * stringa passerebbe il filtro per riga.
 *
 * Oltre a `console.*` si mascherano i LOGGER INTERNI del progetto — `traccia()`
 * in callStore, `nip46log()` in remoteSigner, `log()` di debugStore — che
 * scrivono solo su un log e che il filtro su `console.` non vedeva, perché non
 * sono chiamate dirette a `console`.
 *
 * Perché i log restano in italiano, e non è pigrizia: un messaggio di log si
 * cerca VERBATIM in un bug report, in un issue, in una ricerca nel codice. Se
 * cambiasse con la lingua dell'interfaccia, la stessa riga di log avrebbe due
 * testi diversi a seconda di chi l'ha prodotta, e chi indaga non la troverebbe.
 * È lo stesso motivo per cui restano in italiano le colonne dell'export CSV
 * (vedi `ECCEZIONI`): sono DATI, e i dati non si traducono.
 *
 * Il limite: una frase utente scritta dentro una chiamata a `log()` non viene
 * segnalata. Accettabile, perché un `log()` è un log per nome — e il nome è
 * l'unica cosa che il rilevatore può leggere.
 */
export function mascheraConsole(src: string): string {
  const char = src.split('')
  const apertura = /console\.\w+\s*\(|\b(traccia|nip46log|log|debugLog)\s*\(/g
  for (const m of src.matchAll(apertura)) {
    let i = m.index + m[0].length
    let profondita = 1
    while (i < src.length && profondita > 0) {
      const c = src[i]
      if (c === "'" || c === '"' || c === '`') {
        const apice = c
        i++
        while (i < src.length) {
          if (src[i] === '\\') {
            i += 2
            continue
          }
          const chiude = src[i] === apice
          i++
          if (chiude) break
        }
        continue
      }
      if (c === '(') profondita++
      else if (c === ')') profondita--
      i++
    }
    for (let j = m.index; j < i; j++) {
      if (char[j] !== '\n') char[j] = ' '
    }
  }
  return char.join('')
}

/** Il testo mascherato: commenti e log non contano come testo utente. */
const maschera = (src: string) => mascheraConsole(mascheraNonTesto(src))

/**
 * Letterali di stringa. Il template può andare a capo, gli apici no: è la
 * sintassi di JavaScript, non una scelta.
 *
 * Ogni alternativa accetta una sequenza di "carattere normale oppure sequenza
 * di escape". La versione precedente escludeva il backslash e basta
 * (`[^'\\\n]`), e questo aveva una conseguenza che non si vedeva: un template
 * contenente `\n` — cioè quasi tutti — non veniva riconosciuto come letterale,
 * e il motore accoppiava la backtick di CHIUSURA di un template con quella di
 * APERTURA del successivo. In `main.tsx` questo produceva una "stringa
 * italiana" da 1718 caratteri che conteneva mezza funzione. Non era un difetto
 * di sensibilità del rilevatore: era il lexer che leggeva male il file.
 */
/**
 * Le parti letterali di un template, senza le espressioni `${...}`.
 *
 * In `` `${Math.min(100, (n / quota) * 100)}%` `` la parola «quota» è il nome di
 * una variabile, non testo: leggerla come prosa segnalava
 * `StorageSection.tsx` per un nome di variabile. Il difetto vale nei due sensi,
 * perché il testo VERO di un template sta proprio nelle parti fuori dalle
 * graffe: `` `${name} è ora il tuo NIP-05.` `` contiene «è ora il tuo NIP-05»,
 * che è testo utente e va tradotto.
 *
 * I limiti di questa approssimazione: `${ {a: 1} }` con graffe annidate viene
 * tagliato alla prima `}`, e resta un pezzo di codice nella parte letterale.
 * Non produce falsi negativi — il testo utente non vive lì dentro — e nel caso
 * peggiore produce un falso positivo visibile, non un guardiano cieco.
 */
export function partiLetterali(testo: string): string[] {
  return testo.split(/\$\{[^}]*\}/g).filter((p) => p.trim() !== '')
}

/**
 * Letterali di stringa, di QUALSIASI lunghezza — e la lunghezza è il punto.
 *
 * Filtrare qui le stringhe corte (`{3,}`) sembrava un'ottimizzazione innocua, e
 * invece produceva un difetto che rende il guardiano cieco: con `case '1d':
 * return '1 giorno'`, il letterale `'1d'` non veniva riconosciuto, e allora la
 * sua virgoletta di CHIUSURA diventava l'apertura del letterale successivo, che
 * veniva inghiottito. Ogni stringa corta sposta l'accoppiamento di uno, e
 * `'1 settimana'`, `'1 mese'`, `'1 anno'` sparivano dal conteggio.
 *
 * Nel progetto ci sono 1855 occorrenze di `': '` da sole: il difetto non era
 * raro, era la norma. Trovato da un subagent che ha confrontato il conteggio del
 * guardiano (101 violazioni) con una scansione indipendente della prosa JSX,
 * che ne trovava 42 in più.
 *
 * La lunghezza minima si filtra in `sembraItaliano`, dove non può far danno:
 * lì una stringa corta viene semplicemente scartata, senza toccare le altre.
 */
const LETTERALE = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*?)`/g

/**
 * Testo fra tag JSX: `>Salva<`.
 *
 * È la forma in cui vive la MAGGIORANZA del testo dell'interfaccia, e non ha
 * virgolette: un rilevatore che guarda solo i letterali di stringa ne manca
 * più della metà. La prima versione di questo test aveva esattamente quel
 * buco, e sarebbe stato verde a lavoro finito.
 *
 * Si ferma a `<`, `{` e `}`: `<` è il tag successivo, `{` è un'espressione
 * (e il testo dopo di essa è un altro segmento, che questo stesso pattern
 * ritrova più avanti).
 *
 * Il lookbehind esclude `=>` e `->`: in un `.tsx` il carattere `>` compare
 * anche nelle arrow function, e senza questa condizione il pattern partiva dal
 * `>` di un `=>` e catturava il corpo della funzione come se fosse testo.
 */
const TESTO_JSX = /(?<![=-])>([^<>{}]+)/g

/**
 * Segnali che il testo catturato è codice, non prosa.
 *
 * Il lookbehind sopra non basta: dal `>` di un `=>` che non è seguito da `{`
 * (es. `(e) =>` seguito da un'espressione) si cattura comunque il corpo. Qui
 * si scartano i frammenti che contengono punteggiatura di codice.
 *
 * Le parentesi NON sono nell'elenco di proposito: la prosa dell'interfaccia le
 * usa davvero ("Flectos (PWA)", "NIP-05 (kind:0)"), e scartarle perderebbe
 * testo vero per guadagnare poco.
 */
const SEGNALE_CODICE = /;|=>|&&|\|\|| = |\$\{|`|<[a-zA-Z/]/

/**
 * Attributi il cui valore NON è testo utente.
 *
 * `id="sostegno-titolo"` è un'ancora per `aria-labelledby`, non una frase: non
 * si traduce, e segnalarla è un falso positivo — trovato traducendo la landing,
 * dove il solo residuo "italiano" erano due id DOM.
 *
 * Restano FUORI da questo elenco, di proposito, `aria-label`, `alt`, `title` e
 * `placeholder`: quelli l'utente li legge (uno screen reader il primo, una
 * matita il secondo, un tooltip il terzo, un campo vuoto il quarto) e vanno
 * tradotti. È la distinzione che questo elenco esiste per fare, quindi un test
 * la verifica in entrambe le direzioni.
 */
const ATTRIBUTO_STRUTTURALE =
  /(?:^|[\s{,])(?:id|href|name|className|class|to|key|htmlFor|role|type|src|target|rel|transform|viewBox|preserveAspectRatio|aria-labelledby|aria-controls|aria-describedby|data-[a-zA-Z-]+)\s*=\s*\{?\s*$/

/**
 * Un percorso di modulo: `from './Impostazioni'`, `import(...)`, `require(...)`.
 *
 * Un percorso non è testo utente. Se un domani un file venisse chiamato con un
 * nome italiano, questo caso eviterebbe di segnalarlo — ed è il tipo di falso
 * positivo che, ripetendosi, porta a disattivare il guardiano.
 */
const CONTESTO_IMPORT = /(?:^|[\s(])(?:from|import|require)\s*\(?\s*$/

export interface Violazione {
  riga: number
  testo: string
}

/**
 * Un indirizzo email o un URL.
 *
 * `donazioni@flectos.com` contiene la parola «donazioni» ed è stato segnalato
 * come testo italiano. Ma un indirizzo non si traduce: è un dato, e riscriverlo
 * romperebbe il recapito.
 */
/**
 * Un identificatore PUNTATO: una chiave di traduzione (`identity.field.nome`),
 * un dominio (`inbox.flectos.com`), un percorso di modulo.
 *
 * Senza questa regola `identity.field.nome` finiva nel conteggio: contiene la
 * parola «nome», e il punto prima di essa è un confine di parola. Ma un
 * identificatore non si traduce, è un NOME. Il riconoscimento è stretto — solo
 * lettere, cifre, trattini e punti, nessuno spazio — quindi una frase non ci
 * cade mai dentro: «Fine dell'elenco.» ha uno spazio e un punto finale senza
 * seguito, e resta segnalata.
 */
const IDENTIFICATORE = /^[A-Za-z][\w-]*(\.[\w-]+)+$/

/**
 * Un accesso per indice: `TierDef['quota']`, `obj['campo']`.
 *
 * La stringa fra parentesi quadre è un IDENTIFICATORE, non testo: in
 * TypeScript è il tipo di una proprietà, a runtime è la chiave di un oggetto.
 * Nessuno dei due si traduce. Il tipo `TierDef['quota']` ha fatto segnalare
 * `functions/lib/pay/entitlement.ts` e `services.ts` per la parola «quota».
 */
const CONTESTO_INDICE = /(?:^|[\s{,;=(])(?:[\w$]+\.)*[\w$]+\[\s*$/

const EMAIL_O_URL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$|^[a-z][a-z0-9+.-]*:\/\//i

/** Numero di riga (1-based) di un indice nella stringa. */
function rigaDi(src: string, indice: number): number {
  let riga = 1
  for (let i = 0; i < indice && i < src.length; i++) {
    if (src[i] === '\n') riga++
  }
  return riga
}

/**
 * Tutto il testo utente italiano di un file.
 *
 * Due sorgenti, perché il testo utente vive in due posti diversi: dentro una
 * stringa (`setError('...')`, `aria-label="..."`) e nel corpo di un tag JSX.
 */
export function violazioniDiFile(src: string, tsx: boolean): Violazione[] {
  const testo = maschera(src)
  const trovate: Violazione[] = []

  const considera = (valore: string, indice: number, contesto: string) => {
    if (!sembraItaliano(valore)) return
    // Il contesto è ciò che precede la stringa sulla riga: serve a riconoscere
    // l'attributo che la introduce, e quindi a distinguere `id="x"` (struttura)
    // da `aria-label="x"` (testo che l'utente legge).
    if (ATTRIBUTO_STRUTTURALE.test(contesto) || CONTESTO_IMPORT.test(contesto)) return
    if (EMAIL_O_URL.test(valore.trim())) return
    if (CONTESTO_INDICE.test(contesto)) return
    if (IDENTIFICATORE.test(valore.trim())) return
    // La riga si calcola dal primo carattere NON bianco: il testo di un tag
    // JSX inizia con l'a capo e l'indentazione del tag stesso, e segnalare
    // quella riga manderebbe a leggere la riga sbagliata.
    const scarto = valore.length - valore.trimStart().length
    trovate.push({ riga: rigaDi(testo, indice + scarto), testo: valore.trim() })
  }

  for (const m of testo.matchAll(LETTERALE)) {
    const contesto = testo.slice(Math.max(0, m.index - 40), m.index)
    const semplice = m[1] ?? m[2]
    if (semplice !== undefined) {
      considera(semplice, m.index, contesto)
    } else if (m[3] !== undefined) {
      // Template: solo le parti fuori da `${...}`, e l'indice si sposta di
      // quanto è lungo il prefisso scartato.
      let scartato = 0
      for (const parte of m[3].split(/(\$\{[^}]*\})/g)) {
        if (parte.startsWith('${')) {
          scartato += parte.length
          continue
        }
        // +1 per la backtick di apertura del letterale.
        considera(parte, m.index + 1 + scartato, contesto)
        scartato += parte.length
      }
    }
  }
  if (tsx) {
    for (const m of testo.matchAll(TESTO_JSX)) {
      if (SEGNALE_CODICE.test(m[1])) continue
      considera(m[1], m.index + 1, '')
    }
  }

  // Un file può avere più violazioni sulla stessa riga: si tiene una riga sola
  // per non gonfiare l'elenco di segnalazioni identiche.
  const viste = new Set<string>()
  return trovate.filter((v) => {
    const chiave = `${v.riga}:${v.testo}`
    if (viste.has(chiave)) return false
    viste.add(chiave)
    return true
  })
}

/** Percorsi dei file da controllare, sotto le radici indicate. */
function fileDaControllare(radici: string[]): string[] {
  const out: string[] = []
  const scendi = (dir: string) => {
    if (!existsSync(dir)) return
    for (const nome of readdirSync(dir)) {
      const p = join(dir, nome)
      if (statSync(p).isDirectory()) {
        if (IGNORATE.has(nome)) continue
        scendi(p)
      } else if (ESTENSIONI.test(nome) && !/\.test\.tsx?$/.test(nome)) {
        out.push(p)
      }
    }
  }
  for (const r of radici) scendi(r)
  return out
}

// ── Il lavoro rimasto ───────────────────────────────────────────────────────

/**
 * I file che contengono ANCORA testo utente italiano.
 *
 * Si accorcia a ogni step fino a restare vuota. Aggiungere un file qui è la
 * scorciatoia che questo test esiste per impedire: significa dichiarare che
 * del testo italiano in interfaccia è accettabile, e non lo è.
 */
const DA_TRADURRE = new Set<string>([])

/**
 * Prosa italiana che NON si tradurrà mai, con la ragione di ciascun file.
 *
 * Sono otto file FUORI da `src`, e la ragione è la stessa in tre gruppi: la loro
 * prosa non la legge un utente di Flectos. Non è lavoro mancante — è una
 * decisione, ed è per questo che sono qui e non in `DA_TRADURRE`, che misura il
 * lavoro.
 *
 * La differenza conta al momento di rileggere questo file fra un anno: un file
 * in `DA_TRADURRE` significa «da fare», uno qui significa «fatto, e la risposta
 * è no». Senza la distinzione, l'elenco del lavoro sembra eternamente incompleto.
 *
 * La motivazione è OBBLIGATORIA e un test la pretende non vuota: una voce senza
 * ragione è una voce che nessuno potrà mai rivalutare.
 */
const NON_TRADURRE: Record<string, string> = {
  // ── LUD-06: la risposta la legge il wallet di CHI DONA ────────────────────
  // Il campo `reason` non lo mostra Flectos: lo mostra il wallet Lightning del
  // donatore, che può essere qualsiasi cosa — un'app di terzi, un nodo, un
  // client desktop. Tradurlo con un codice farebbe leggere `LNURL_AMOUNT_INVALID`
  // a chi non ha nessun dizionario per interpretarlo: peggio della frase
  // italiana. Tradurlo davvero richiede negoziazione `Accept-Language` lato
  // server e una tabella di frasi separata, che non è il dizionario del client.
  'functions/.well-known/lnurlp/[name].ts':
    'LUD-06: il campo `reason` lo rende il wallet del donatore, non Flectos, e può essere qualunque wallet Lightning. Un codice sarebbe illeggibile per chi lo riceve. Serve negoziazione Accept-Language lato server con una tabella sua.',
  'functions/api/lnurlp/callback.ts':
    'LUD-06, stesso caso della metadata LNURL-pay: `reason` viaggia verso il wallet del donatore, che non è nostro. La verifica del pagamento è server-a-server.',
  'functions/lib/donations.ts':
    'LUD-06, più un vincolo che non è di lingua: la descrizione del metadata entra nella `descriptionHash` dell\'invoice, quindi cambiarne il testo invalida il pagamento. È un contratto crittografico, non una stringa.',

  // ── Il protocollo Nostr: risposte che leggono i CLIENT DI TERZI ──────────
  // L'inbox relay parla con qualunque client Nostr. I motivi dei messaggi `OK`
  // e il documento NIP-11 sono parte della risposta di protocollo: chi li legge
  // non è un utente di Flectos, e la lingua la dovrebbe negoziare il relay.
  'workers/inbox/src/inbox.ts':
    'Motivi dei messaggi `OK` di NIP-01: li legge qualunque client Nostr che pubblica sull\'inbox, non solo Flectos. Un codice non è previsto dal protocollo e un client di terzi non saprebbe tradurlo.',
  'workers/inbox/src/index.ts':
    'Documento NIP-11 (`/` del relay) e risposte di servizio: sono metadati di protocollo, letti da client di terzi.',

  // ── Messaggi che il server MANDA all\'utente ─────────────────────────────
  // I promemoria di scadenza sono DM in uscita. Il server non conosce la lingua
  // del destinatario: non è nel database, vive nel `localStorage` del browser.
  // Un codice qui non servirebbe a niente, perché non c\'è nessun client che lo
  // tradurrebbe al momento della consegna.
  'functions/lib/reminders.ts':
    'DM in uscita (promemoria di scadenza NIP-05): il server non sa in che lingua leggerà il destinatario, perché la lingua vive nel localStorage del client. Tradurli richiede prima decidere DOVE tenerla (una colonna in `names`, o il kind:10002).',
  'functions/lib/pay/reminders.ts':
    'Stesso caso dei promemoria NIP-05, per gli abbonamenti: DM in uscita verso una lingua che il server non conosce.',

  // ── File per le macchine, e guasti di build ──────────────────────────────
  // Il messaggio con cui la build di produzione si ferma quando il titolare del
  // trattamento non e' dichiarato: lo legge chi sta compilando, nel terminale o
  // nel log di Cloudflare Pages. Non esiste un percorso che lo porti a schermo,
  // e tradurlo vorrebbe dire tradurre un errore per un pubblico di una persona.
  'src/lib/legal/titolare.ts':
    'Messaggio dell\'errore con cui la build di PRODUZIONE si ferma finche\' il titolare del trattamento e\' `null`. Lo legge chi compila (terminale o log di Pages), mai un utente: nessun percorso dell\'app lo mostra.',

  // La sitemap non la legge un utente: la legge un crawler, e il commento che
  // porta dentro è rivolto a chi manutiene il repository. L'unica frase
  // «utente» del file è il messaggio dell'eccezione, che scatta durante la
  // build e finisce nel log di chi sta compilando.
  'functions/lib/sitemap.ts':
    'Commento del file XML generato (lo leggono i crawler e chi manutiene, non gli utenti) e messaggio di un\'eccezione che scatta a build time. Nessuna delle due stringhe raggiunge un browser.',

  // ── Errori interni, mai mostrati ─────────────────────────────────────────
  'functions/lib/push/webpush.ts':
    'Errore di configurazione dell\'operatore (chiave VAPID malformata): nessun percorso lo porta a schermo, e se comparisse sarebbe un guasto da leggere nei log, non da tradurre per l\'utente.',
}

/**
 * Stringhe italiane che NON sono testo utente, dichiarate una per una.
 *
 * Un file intero esonerato è un buco nel guardiano: `SettingsPanel.tsx` è il
 * file più grande dell'app, e tenerlo in `DA_TRADURRE` per tre id interni
 * significherebbe che una frase italiana aggiunta domani lì dentro non la
 * segnala più nessuno. Un'eccezione puntuale lascia il file sotto controllo per
 * tutto il resto.
 *
 * Sono tutti valori STRUTTURALI: id di tab confrontati con `===`, id di
 * esposizione, un nome di variabile dentro un template. Tradurli romperebbe il
 * codice, e il guardiano non può distinguerli da un'etichetta: sintatticamente
 * sono la stessa cosa, una stringa fra apici.
 */
const ECCEZIONI: Record<string, string[]> = {
  // Il testo che il client INVIA al server per confermare la cancellazione
  // dell'account: sta in `src/lib/nostr/accountClient.ts`, e il server ne ha una
  // copia in `functions/api/account/delete.ts` per confrontarla. È il contratto
  // dell'API, non un'etichetta: tradurlo romperebbe la chiamata. Non viene mai
  // mostrato.
  'functions/api/account/delete.ts': ['ELIMINA IL MIO ACCOUNT'],
  // Il NOME del campo del corpo JSON che l'API si aspetta
  // (`{conferma: "..."}`), e insieme il nome della variabile che i dizionari
  // interpolano (`{conferma}`). È un contratto a tre — server, dizionario,
  // client — e il valore che viaggia è una stringa italiana perché il campo si
  // chiama così in `functions/api/account/delete.ts`. Non è un'etichetta: non
  // compare in nessuna interfaccia, e tradurlo romperebbe la chiamata.
  'src/lib/api/errori.ts': ['conferma'],
  // Il messaggio inglese che dice al client QUALE campo mandare. Cita alla
  // lettera il nome del campo (`conferma`) perché è il formato del corpo JSON:
  // è la documentazione di un contratto, e il nome del campo non si traduce.
  // Il guardiano lo legge come italiano perché «conferma» è una parola italiana.
  'src/i18n/locales/en.ts': ['To proceed, the body must contain {"conferma":"{conferma}"}.'],
  // Il service worker non può importare `src/i18n` (nei worker non esistono né
  // `localStorage` né React) e non può leggere la lingua dal DOM, quindi tiene
  // una tabella di due voci in linea. La voce italiana è un DATO di quella
  // tabella, come lo è il contenuto di `locales/it.ts`: non è testo da tradurre.
  // L'eccezione è puntuale e il file resta sorvegliato per tutto il resto.
  'src/sw.ts': ['Nuovo messaggio'],
  // ── Valori di protocollo, di dati o di stato ─────────────────────────────
  // Il percorso della cartella degli allegati nel Drive: un valore di
  // archiviazione, confrontato e usato per costruire percorsi. Tradurlo
  // renderebbe irraggiungibile la cartella esistente.
  'src/lib/drive/manifest.ts': ['/allegati'],
  // Il testo che il client INVIA al server per confermare la cancellazione
  // dell'account. Fa parte del contratto dell'API: tradurlo romperebbe la
  // chiamata. Non viene mai mostrato (nessun componente lo legge).
  'src/lib/nostr/accountClient.ts': ['ELIMINA IL MIO ACCOUNT'],
  // Valori di una unionType (`motivo`): stati, non etichette.
  'src/lib/nostr/inbox.ts': ['verifica-fallita'],
  // Id interni delle tab e delle esposizioni di privacy, confrontati con `===`
  // e passati come stato. Le etichette sono già chiavi (`labelKey`).
  'src/lib/settings/privacyPosture.ts': [
    'chiamate',
    'anteprima-elenco',
    'notifica-testo',
    'chiamate-chiunque',
    'chiamate-ip',
  ],
  'src/components/settings/SettingsPanel.tsx': ['chiamate'],
  // Membro di una unionType e valore che la popola: `campo: 'nome'` è uno stato.
  // L'etichetta vive nel dizionario (`identity.field.*`).
  'src/lib/nostr/profileChange.ts': ['nome'],

  // ── Diagnostica interna che non arriva a schermo ─────────────────────────
  // Validazione di protocollo di chiamata. I messaggi risalgono solo come
  // SUFFISSO tecnico dentro un messaggio di `callSession` già tradotto
  // (`String(e)`), e leggerli in inglese non aiuterebbe nessuno: sono
  // frammenti tipo «candidate: sdpMid non valido». La correzione giusta non è
  // tradurli, è smettere di incollare `String(e)` dentro un testo per l'utente:
  // è un cambio di comportamento, non di lingua, e va deciso a parte.
  'src/lib/calls/nipAC.ts': [
    ': contenuto non è un SDP',
    ": nessuna m-line nell'SDP",
    'candidate: contenuto non è JSON',
    'candidate: JSON non è un oggetto',
    'candidate: sdpMid non valido',
    'candidate: sdpMLineIndex non valido',
    'pubkey mittente non valida',
    'call-id assente o non valido',
    'offer: call-type assente o non valido',
  ],
  'src/lib/calls/ephemeralWrap.ts': [
    'wrap: contenuto decifrato non è JSON',
    ', non è signaling',
    'wrap: evento interno con id o firma non validi',
  ],
  // Controlli di integrità di NIP-59: un fallimento qui significa un evento
  // manomesso o corrotto, e chi lo raccoglie lo registra e scarta il messaggio.
  // Non esiste un percorso che li porti a schermo.
  'src/lib/nostr/nip17.ts': [
    'Rumor kind non valido:',
    'Rumor hash non valido',
    'Firma Seal non valida',
  ],
  // Stesso caso, per l'envelope del Tipo B (NIP-44 con chiave simmetrica): la
  // chiave arriva anche da un ripristino o da un client vecchio, quindi va
  // validata, e l'errore nomina il DATO (FL-63). Chi lo raccoglie lo registra e
  // scarta il messaggio: nessun percorso lo porta a schermo.
  'src/lib/nostr/nip17Group.ts': [
    'Chiave di gruppo non valida: attesi 64 caratteri esadecimali',
  ],
  // Errore di programmazione: scatta solo se un modulo chiede uno script
  // cross-origin, cioè mai in condizioni normali.
  'src/lib/trustedTypes.ts': ['TrustedScriptURL cross-origin bloccato:'],

  // ── Descrizioni interne di una tabella ───────────────────────────────────
  // `KIND_FIRMATI` è documentazione-in-dati: il PROTOCOLLO usa solo il numero
  // (`sign_event:1059`), la descrizione la legge unicamente un test, che
  // pretende sia più lunga di tre caratteri. Nessun componente la mostra.
  'src/lib/nostr/remoteSigner.ts': [
    'profilo (kind:0)',
    'messaggio di gruppo Tipo B',
    'chiamata: offer',
    'chiamata: answer',
    'chiamata: ICE candidate',
    'chiamata: hangup',
    'chiamata: reject',
    'chiamata: rinegoziazione',
    'rubrica NIP-51',
    'NIP-78: puntatori Drive e backup, soprannomi, escrow DB-key',
    'metadati di gruppo',
    'elenco membri di gruppo',
  ],

  // ── Log ──────────────────────────────────────────────────────────────────
  // Queste tre costruiscono l'etichetta di una riga di LOG, e i log restano in
  // italiano di proposito: si cercano verbatim in un bug report, e se
  // cambiassero con la lingua la stessa riga avrebbe due testi diversi a
  // seconda di chi l'ha prodotta. Stesso motivo delle colonne CSV qui sotto.

  // ── Componenti (step precedenti) ─────────────────────────────────────────
  // Messaggio di un `throw` che il chiamante cattura e SOLO logga: non esiste
  // un percorso che lo porti a schermo (il catch fa `console.error` e basta, e
  // in produzione i log sono soppressi).
  'src/components/chat/ChatWindow.tsx': ['Nessuna group key disponibile'],
  // Stesso caso: il `catch` che lo raccoglie fa solo `console.warn`.
  'src/components/chat/ChatLayout.tsx': ["nessuna versione di chiave decifra l'evento"],
  // Colonne e valori dell'export CSV: uno SCHEMA DI DATI, non interfaccia. Se
  // cambiassero con la lingua, due export degli stessi dati avrebbero colonne
  // diverse e qualunque script a valle si romperebbe.
  'src/components/nip05/AdminRemindersPage.tsx': ['nome', 'esito', 'inviato', 'scadenza', 'fallito'],
}

/** I file esonerati per decisione: la loro prosa non si tradurrà mai. */
const CON_NON_TRADURRE = new Set(Object.keys(NON_TRADURRE))

/** I file con almeno un'eccezione dichiarata: restano sorvegliati per il resto. */
const CON_ECCEZIONI = new Set(Object.keys(ECCEZIONI))

// ── I test ──────────────────────────────────────────────────────────────────

const file = fileDaControllare(RADICI).filter((f) => !ESCLUSI.has(f.split('\\').join('/')))

const violazioniPerFile = (f: string): Violazione[] =>
  violazioniDiFile(readFileSync(f, 'utf8'), f.endsWith('.tsx'))

/**
 * Le violazioni di un file, meno le eccezioni dichiarate per quel file.
 *
 * `percorso` è la chiave di `ECCEZIONI` (percorso relativo con `/`), `f` è il
 * percorso su disco: possono differire per il separatore su Windows.
 */
function violazioniNonEccepite(percorso: string, f: string = percorso): Violazione[] {
  const eccepite = new Set(ECCEZIONI[percorso] ?? [])
  return violazioniPerFile(f).filter((v) => !eccepite.has(v.testo))
}

describe('nessun testo utente italiano scritto nel codice', () => {
  it('ci sono file da controllare', () => {
    expect(file.length).toBeGreaterThan(50)
  })

  it('nessun file NON in lista contiene testo italiano', () => {
    const violazioni: string[] = []
    for (const f of file) {
      const rel = f.split('\\').join('/')
      if (DA_TRADURRE.has(rel) || CON_NON_TRADURRE.has(rel)) continue
      for (const v of violazioniNonEccepite(rel, f)) {
        violazioni.push(`${rel}:${v.riga}: ${v.testo.slice(0, 80)}`)
      }
    }
    expect(violazioni.join('\n')).toBe('')
  })

  it('la lista del lavoro rimasto non contiene file già tradotti', () => {
    // Se un file è stato tradotto e resta in lista, la lista mente sul lavoro
    // che manca. Va tolto nello stesso commit che lo traduce.
    const giaFatti: string[] = []
    for (const rel of DA_TRADURRE) {
      if (!existsSync(rel)) {
        giaFatti.push(`${rel} (non esiste più)`)
        continue
      }
      if (violazioniNonEccepite(rel).length === 0) giaFatti.push(rel)
    }
    expect(giaFatti.join('\n')).toBe('')
  })

  /**
   * Le eccezioni dichiarate devono continuare a esistere.
   *
   * Senza questo controllo la lista diventa un cimitero: si traduce il file, la
   * stringa eccepita sparisce, e l'eccezione resta lì a esonerare per sempre una
   * stringa che non c'è più. Chi la legge crede che quel testo esista ancora.
   */
  it('le eccezioni dichiarate esistono ancora nei loro file', () => {
    const stantie: string[] = []
    for (const [rel, testi] of Object.entries(ECCEZIONI)) {
      if (!existsSync(rel)) {
        stantie.push(`${rel} (non esiste più)`)
        continue
      }
      const presenti = new Set(violazioniPerFile(rel).map((v) => v.testo))
      for (const testo of testi) {
        if (!presenti.has(testo)) stantie.push(`${rel}: «${testo}»`)
      }
    }
    expect(stantie.join('\n')).toBe('')
  })

  /**
   * `DA_TRADURRE` vuota, e deve restare vuota.
   *
   * Era l'unica categoria capace di far tacere il guardiano: bastava aggiungerci
   * un file per smettere di controllarlo, e nessun test se ne accorgeva — il
   * primo lo saltava, il secondo verificava solo che contenesse italiano.
   *
   * Il messaggio di questo test è la procedura, perché chi lo incontra sta
   * cercando una via d'uscita e deve sapere quali esistono:
   *
   *  - la stringa è testo utente → si traduce, e il test passa da solo;
   *  - la stringa è un valore strutturale (un id, un nome di campo, uno stato) →
   *    va in `ECCEZIONI`, con la sua motivazione;
   *  - l'intero file non si tradurrà mai → va in `NON_TRADURRE`, con la sua
   *    motivazione.
   *
   * Riempire `DA_TRADURRE` non è una di queste: è l'unica che non chiede di
   * spiegarsi.
   */
  it('la lista del lavoro rimasto è vuota, e resta vuota', () => {
    const riempita = [...DA_TRADURRE].sort().join('\n')
    expect(
      riempita,
      'Se un file compare qui, il guardiano ha smesso di controllarlo. ' +
        'Traduci la stringa, oppure dichiarala in ECCEZIONI (una stringa) o ' +
        'NON_TRADURRE (un file intero): entrambe pretendono una motivazione.',
    ).toBe('')
  })

  /**
   * Ogni file esonerato per decisione deve esistere, avere una motivazione, e
   * contenere davvero dell'italiano.
   *
   * Il terzo controllo è quello che di solito non si fa, ed è il più utile: se
   * un file di `NON_TRADURRE` non contiene più una riga di italiano, l'esenzione
   * non serve più a niente e sta lì solo a togliere sorveglianza. Una voce
   * inutile in un elenco di eccezioni è una voce che insegna a non leggerlo.
   */
  it('ogni voce di NON_TRADURRE esiste, è motivata e serve ancora', () => {
    const problemi: string[] = []
    for (const [rel, motivo] of Object.entries(NON_TRADURRE)) {
      if (!existsSync(rel)) {
        problemi.push(`${rel}: il file non esiste più`)
        continue
      }
      // Una motivazione deve spiegare, non ripetere il nome del file.
      if (!motivo || motivo.trim().length < 40) {
        problemi.push(`${rel}: motivazione assente o troppo breve`)
      }
      if (violazioniNonEccepite(rel).length === 0) {
        problemi.push(`${rel}: non contiene più testo italiano, l'esenzione è inutile`)
      }
    }
    expect(problemi.join('\n')).toBe('')
  })

  it('NON_TRADURRE non si sovrappone alle altre categorie', () => {
    // Le categorie dicono cose diverse e in parte opposte: `ESCLUSI` contiene la
    // traduzione, `DA_TRADURRE` è lavoro da fare, `ECCEZIONI` esonera stringhe
    // dentro un file sorvegliato, `NON_TRADURRE` esonera un file intero. Un file
    // in due categorie rende impossibile sapere quale valga, e l'ambiguità qui
    // significa un pezzo di codice che nessuno controlla.
    const doppie: string[] = []
    for (const rel of CON_NON_TRADURRE) {
      if (ESCLUSI.has(rel)) doppie.push(`${rel}: anche in ESCLUSI`)
      if (DA_TRADURRE.has(rel)) doppie.push(`${rel}: anche in DA_TRADURRE`)
      if (CON_ECCEZIONI.has(rel)) doppie.push(`${rel}: anche in ECCEZIONI`)
    }
    expect(doppie.join('\n')).toBe('')
  })

  /**
   * L'elenco delle esenzioni non deve poter crescere in silenzio.
   *
   * `NON_TRADURRE` è comodo — esonera un file intero — ed è per questo che il
   * suo conteggio è fissato: aggiungere una voce è una decisione, e una
   * decisione si prende aggiornando un numero, non lasciando che l'elenco si
   * allunghi di una riga mentre nessuno guarda.
   */
  it('il numero di file mai traducibili è quello deciso, non uno di più', () => {
    expect([...CON_NON_TRADURRE].sort()).toEqual([
      'functions/.well-known/lnurlp/[name].ts',
      'functions/api/lnurlp/callback.ts',
      'functions/lib/donations.ts',
      'functions/lib/pay/reminders.ts',
      'functions/lib/push/webpush.ts',
      'functions/lib/reminders.ts',
      'functions/lib/sitemap.ts',
      'src/lib/legal/titolare.ts',
      'workers/inbox/src/inbox.ts',
      'workers/inbox/src/index.ts',
    ])
  })

  it('nessun file è insieme escluso e in lista', () => {
    // `ESCLUSI` dice «questo file contiene italiano per costruzione», `DA_TRADURRE`
    // dice «questo file va tradotto»: sono affermazioni opposte. Averlo in
    // entrambe rende impossibile sapere se il file è a posto o no — ed è
    // successo davvero con `functions/lib/seo.ts`, che è la tabella della
    // `<head>` per lingua, cioè dati, come `locales/it.ts`.
    const doppie = [...ESCLUSI].filter(
      (f) => DA_TRADURRE.has(f) || CON_NON_TRADURRE.has(f) || CON_ECCEZIONI.has(f),
    )
    expect(doppie.join('\n')).toBe('')
  })

  it('nessun file con eccezioni è anche nella lista del lavoro rimasto', () => {
    // Sarebbe una doppia esenzione: tutto il file esonerato E alcune stringhe
    // dichiarate. Con quale delle due valga è ambiguo, e l'ambiguità qui
    // significa un pezzo di codice che nessuno sorveglia più.
    const doppie = [...CON_ECCEZIONI].filter((f) => DA_TRADURRE.has(f))
    expect(doppie.join('\n')).toBe('')
  })
})

// ── Il rilevatore messo alla prova ──────────────────────────────────────────
// Se il rilevatore smettesse di vedere il testo italiano, i test sopra
// resterebbero verdi per il motivo sbagliato: la lista si svuoterebbe e
// sembrerebbe lavoro finito. Questi casi sono ciò che lo impedisce.
describe('il rilevatore di testo italiano si sa rompere', () => {
  it.each([
    'Salva',
    'Elimina',
    'Riprova',
    'Nessun contatto salvato.',
    "Impossibile leggere l'elenco dei blob.",
    'La scelta resta su questo dispositivo',
    'Con una postura di privacy stretta',
    'Cartella vuota',
    'Chiamata in arrivo',
    'Il messaggio compare sulla schermata di blocco.',
  ])('riconosce: %s', (testo) => {
    expect(sembraItaliano(testo)).toBe(true)
  })

  it.each([
    'Save',
    'Delete',
    'Loading...',
    'No contacts yet',
    'https://flectos.com/blossom',
    'nostr-theme',
    'kind:10050',
    'vite.config.ts',
    'text-gray-500 dark:text-gray-400',
    'NIP-05',
    'wss://inbox.flectos.com',
    'beforeEach',
    'Date.now()',
  ])('non riconosce: %s', (testo) => {
    expect(sembraItaliano(testo)).toBe(false)
  })

  /**
   * I falsi positivi trovati davvero, non inventati: ognuno di questi è
   * comparso nella prima scansione del progetto e ha richiesto una correzione
   * al rilevatore. Restano come test perché la correzione non si annulli da
   * sola al primo ritocco della lista delle parole.
   */
  it.each([
    // `notifica\w*` riconosceva l'inglese `notifications`: chiave di
    // localStorage e nome di evento del service worker.
    'nostr-notifications',
    'notificationclick',
    'notifications',
    // Senza `\b` finale, i verbi italiani riconoscevano parole inglesi.
    'salvation',
    'create',
    'created',
    'april',
    'modification',
    'verification',
    'caricature',
    // Codice e identificatori, non prosa.
    'wipeInCorso',
    'showConversationPreview',
    'PERMESSO_NEGATO',
  ])('non riconosce (falso positivo già visto): %s', (testo) => {
    expect(sembraItaliano(testo)).toBe(false)
  })

  it('ignora i commenti, di riga e di blocco', () => {
    expect(violazioniDiFile('// Salva il messaggio nella cartella', false)).toEqual([])
    expect(violazioniDiFile('/* il gruppo non esiste */', false)).toEqual([])
    expect(violazioniDiFile('{/* Nessun contatto salvato */}', true)).toEqual([])
  })

  it('ignora i log, anche su più righe', () => {
    // Non sono testo utente: `console.*` è soppresso in produzione.
    expect(violazioniDiFile("console.warn('messaggio non valido')", false)).toEqual([])
    expect(violazioniDiFile("console.warn(\n  'messaggio non valido'\n)", false)).toEqual([])
  })

  it('vede il testo in un letterale di stringa', () => {
    expect(violazioniDiFile("setError('Il gruppo non esiste')", false)).toEqual([
      { riga: 1, testo: 'Il gruppo non esiste' },
    ])
  })

  it('vede il testo in un attributo che l’utente legge', () => {
    expect(violazioniDiFile('aria-label="Copia la chiave pubblica"', false)).toEqual([
      { riga: 1, testo: 'Copia la chiave pubblica' },
    ])
  })

  /**
   * La distinzione che conta, e che va verificata in ENTRAMBE le direzioni.
   *
   * Un valore strutturale non è testo utente: tradurre `id="sostegno-titolo"`
   * romperebbe il collegamento con `aria-labelledby` e non cambierebbe una
   * parola a schermo. Un valore che l'utente legge è l'opposto: non tradurlo
   * lascia una frase italiana in un'interfaccia inglese — e `placeholder` e
   * `aria-label` sono proprio i due che si dimenticano, perché non si vedono
   * nel markup come testo.
   */
  it('ignora i valori strutturali: id, href, className, key, data-*', () => {
    expect(violazioniDiFile('<section aria-labelledby="sostegno-titolo">', true)).toEqual([])
    expect(violazioniDiFile('<a href="#come-iniziare">x</a>', true)).toEqual([])
    expect(violazioniDiFile('<div id="contenuto" />', true)).toEqual([])
    expect(violazioniDiFile("import x from './Impostazioni'", false)).toEqual([])
    expect(violazioniDiFile('{items.map((v) => <li key="riga-gruppo" />)}', true)).toEqual([])
    expect(violazioniDiFile('<div data-etichetta="messaggio" />', true)).toEqual([])
  })

  it('ignora le stringhe usate come chiave o come tipo di proprietà', () => {
    // `TierDef['quota']` è un tipo, `obj['campo']` è una chiave: identificatori,
    // non testo. Segnalarli rendeva «da tradurre» due file di sole definizioni.
    expect(violazioniDiFile("quota?: TierDef['quota']", false)).toEqual([])
    expect(violazioniDiFile("const x = riga['messaggio']", false)).toEqual([])
  })

  it('NON ignora gli attributi che l’utente legge', () => {
    // Il rischio opposto, e più grave: un elenco troppo largo renderebbe il
    // guardiano cieco proprio sul testo che sfugge più facilmente. Questi due
    // non si vedono nel markup come testo, quindi sono i primi a essere
    // dimenticati — e `placeholder="Cerca un contatto"` non veniva rilevato
    // finché `cerca` non è entrato nell'elenco: l'ha trovato questo test.
    expect(violazioniDiFile('placeholder="Cerca un contatto"', false)).toHaveLength(1)
    expect(violazioniDiFile('aria-label="Copia la chiave"', false)).toHaveLength(1)
    expect(violazioniDiFile('title="Salva il messaggio"', false)).toHaveLength(1)
    expect(violazioniDiFile('alt="Copia la chiave"', false)).toHaveLength(1)
  })

  /**
   * Il buco che la prima versione aveva: il testo dentro un tag JSX non è un
   * letterale di stringa, e un rilevatore che guarda solo le virgolette non lo
   * vede. Su questo progetto è la maggioranza del testo.
   */
  it('vede il testo dentro un tag JSX', () => {
    expect(violazioniDiFile('<button>Salva</button>', true)).toEqual([
      { riga: 1, testo: 'Salva' },
    ])
  })

  it('vede il testo JSX su più righe', () => {
    const src = [
      '<p className="mt-5">',
      '  I messaggi vengono cifrati sul tuo dispositivo.',
      '</p>',
    ].join('\n')
    expect(violazioniDiFile(src, true)).toEqual([
      { riga: 2, testo: 'I messaggi vengono cifrati sul tuo dispositivo.' },
    ])
  })

  it('vede il segmento di testo prima di un’espressione JSX', () => {
    expect(violazioniDiFile('<div>Il tuo nome è {name}</div>', true)).toEqual([
      { riga: 1, testo: 'Il tuo nome è' },
    ])
  })

  /**
   * Il `>` di una arrow function non apre un blocco di testo JSX.
   *
   * Nella prima scansione del progetto questo difetto ha prodotto, in
   * `main.tsx`, una "stringa italiana" che conteneva mezza funzione. Il file
   * era da tradurre davvero, quindi il test non falliva: falliva solo la
   * diagnosi, che indicava la riga e il contenuto sbagliati.
   */
  it('non scambia il corpo di una arrow function per testo JSX', () => {
    const src = "(e) => { return String(e.reason) }\nconst x = a >= b"
    expect(violazioniDiFile(src, true)).toEqual([])
  })

  it('non scambia per testo un frammento con punteggiatura di codice', () => {
    const src = 'const f = (e) => e.name === "x"\nif (a && b) { return c }'
    expect(violazioniDiFile(src, true)).toEqual([])
  })

  it('accetta la prosa che contiene parentesi', () => {
    // Le parentesi sono nell'elenco di SEGNALE_CODICE? No, di proposito: la
    // prosa dell'interfaccia le usa davvero e scartarle perderebbe testo vero.
    expect(violazioniDiFile('<p>Il gruppo (PWA) non esiste</p>', true)).toEqual([
      { riga: 1, testo: 'Il gruppo (PWA) non esiste' },
    ])
  })

  /**
   * Il difetto vero, trovato in main.tsx e già presente nel progetto: una
   * regex con un apostrofo dentro (`/... can't perform auth .../`).
   *
   * Senza riconoscere i letterali regex, l'apostrofo apriva una stringa e da lì
   * in poi il file non veniva più letto correttamente: `main.tsx` produceva una
   * singola "stringa italiana" da 1708 caratteri contenente mezza funzione.
   * Il file andava tradotto lo stesso, quindi il test non falliva: falliva la
   * diagnosi, che indicava riga e contenuto sbagliati.
   */
  it('non si perde su un apostrofo dentro un letterale regex', () => {
    const src = [
      "const rumoroso = /can't perform auth|auth-required/i.test(msg)",
      "const x = a / b",
      "<b>Salva</b>",
    ].join('\n')
    expect(violazioniDiFile(src, true)).toEqual([{ riga: 3, testo: 'Salva' }])
  })

  it('distingue la divisione dal letterale regex', () => {
    // Dopo un valore una `/` divide; dopo un operatore apre un regex.
    const src = 'const a = b / c / d\nconst r = x.replace(/[\\/]/g, "-")'
    expect(violazioniDiFile(src, false)).toEqual([])
  })

  it('legge un template che contiene \\n e apici', () => {
    // Il difetto da cui viene questo test: escludendo il backslash dal
    // template, un `\n` lo rendeva irriconoscibile e le backtick si
    // accoppiavano male — la chiusura di un template con l'apertura del
    // successivo. Il testo italiano finiva dentro un match che conteneva
    // codice, con riga e contenuto sbagliati.
    const src = [
      'const where = `riga uno\\nriga due`',
      'const msg = `errore: ${where}`',
      '<b>Salva</b>',
    ].join('\n')
    // Il testo riportato è SOLO la parte letterale: `${where}` è
    // un'espressione, non prosa. Leggerla come tale è ciò che segnalava un
    // nome di variabile italiana in `StorageSection.tsx`.
    expect(violazioniDiFile(src, true)).toEqual([
      { riga: 2, testo: 'errore:' },
      { riga: 3, testo: 'Salva' },
    ])
  })

  /**
   * Il caso che il fix dei template protegge, preso dal progetto vero: in
   * `StorageSection.tsx` la parola «quota» era il nome di una variabile dentro
   * un'espressione, e il file risultava da tradurre per quello.
   */
  it('non legge il codice dentro un’espressione come se fosse prosa', () => {
    const src = 'const p = `${Math.min(100, (n / quota) * 100)}%`'
    expect(violazioniDiFile(src, false)).toEqual([])
  })

  it('legge invece il testo vero accanto all’espressione', () => {
    // Il rovescio: `${name}` taciuto, ma «è ora il tuo NIP-05» è testo utente e
    // deve restare visibile al guardiano.
    const src = 'setNotice(`${name} è ora il tuo NIP-05.`)'
    expect(violazioniDiFile(src, false)).toEqual([{ riga: 1, testo: 'è ora il tuo NIP-05.' }])
  })

  it('legge una stringa con una sequenza di escape', () => {
    expect(violazioniDiFile("setError('Errore: \\'grave\\' nel gruppo')", false)).toEqual([
      { riga: 1, testo: "Errore: \\'grave\\' nel gruppo" },
    ])
  })

  /**
   * Il difetto che rendeva il guardiano cieco a tratti interi di file.
   *
   * `'1d'` ha due caratteri. Con un regex che chiedeva una lunghezza minima, il
   * letterale non veniva riconosciuto e la sua virgoletta di CHIUSURA diventava
   * l'apertura di quello successivo: `'1 giorno'` spariva dal conteggio. In un
   * `switch` sui tempi di ritenzione, è esattamente il caso in cui spariscono
   * tutte le etichette che contano.
   *
   * Nel progetto ci sono 1855 occorrenze di `': '` da sole, quindi non era un
   * caso di laboratorio: era la norma. La lunghezza minima si filtra in
   * `sembraItaliano`, dove una stringa corta viene scartata senza spostare
   * l'accoppiamento delle virgolette.
   */
  it('non perde le stringhe che seguono un letterale corto', () => {
    expect(violazioniDiFile("case '1d': return '1 giorno'", false)).toEqual([
      { riga: 1, testo: '1 giorno' },
    ])
    // E il caso più realistico: un elenco di etichette dopo chiavi corte.
    const src = [
      "switch (unita) {",
      "  case '1d': return '1 giorno'",
      "  case '1w': return '1 settimana'",
      "  default: return 'Per sempre'",
      "}",
    ].join('\n')
    expect(violazioniDiFile(src, false).map((v) => v.testo)).toEqual([
      '1 giorno',
      '1 settimana',
      'Per sempre',
    ])
  })

  it('una stringa corta non è testo utente, ma non nasconde le altre', () => {
    expect(sembraItaliano('1d')).toBe(false)
    expect(sembraItaliano(': ')).toBe(false)
    // Il punto: è esclusa LEI, non ciò che segue.
    expect(violazioniDiFile("const a = ': '; setError('Errore di rete')", false)).toEqual([
      { riga: 1, testo: 'Errore di rete' },
    ])
  })

  it('non si fa ingannare da un // dentro una stringa', () => {
    // «https://...» contiene `//`: senza lo stato delle stringhe, tutto ciò che
    // segue verrebbe scartato come commento — e la stringa sparirebbe dal
    // conteggio invece di essere segnalata.
    expect(violazioniDiFile("const u = 'https://flectos.com'", false)).toEqual([])
    expect(violazioniDiFile("setError('Errore // non è un commento')", false)).toEqual([
      { riga: 1, testo: 'Errore // non è un commento' },
    ])
  })

  it('numera le righe correttamente', () => {
    const src = ['const a = 1', '', '// commento', "<b>Salva</b>"].join('\n')
    expect(violazioniDiFile(src, true)).toEqual([{ riga: 4, testo: 'Salva' }])
  })
})
