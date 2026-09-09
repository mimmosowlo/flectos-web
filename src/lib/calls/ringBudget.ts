// Quante volte una stessa persona può far squillare il telefono.
//
// PERCHÉ ESISTE
//
// Non c'era alcun limite: un contatto poteva richiamare all'infinito, ogni
// volta con un `callId` nuovo — e ogni chiamata fa partire suoneria, vibrazione
// e (su Android) una notifica a schermo intero con priorità alta. Il filtro
// `callsAllowFrom: 'contacts'` non aiuta: chi molesta di solito è già in
// rubrica. Questo non è un problema di sicurezza crittografica, è molestia, e
// si risolve con un budget.
//
// COME
//
// Finestra scorrevole per-mittente: al massimo [MAX_SQUILLI] squilli in
// [FINESTRA_MS]. Esaurita, le chiamate di quella pubkey NON fanno squillare
// nulla per la durata del silenzio.
//
// Il silenzio RADDOPPIA a ogni esaurimento consecutivo (con un tetto): chi
// insiste smette di essere efficace in fretta, mentre chi ha davvero bisogno —
// tre o quattro tentativi e poi si ferma — non incontra mai il limite.
// Rispondere azzera tutto: se la chiamata era legittima, il budget non deve
// portarsi dietro nulla.
//
// COSA SUCCEDE OLTRE IL BUDGET
//
// Si ignora in SILENZIO: niente squillo, niente notifica e soprattutto nessun
// 25054 di rifiuto. Un rifiuto direbbe a chi chiama "c'è qualcuno, e il suo
// telefono è acceso" — cioè trasformerebbe il limite anti-molestia in un
// oracolo di presenza. È la stessa scelta già presa per le chiamate disattivate.
//
// PERSISTENZA
//
// In localStorage: un budget che si azzera al reload sarebbe aggirabile
// chiedendo alla vittima di ricaricare — o semplicemente aspettando che lo
// faccia da sé.

const CHIAVE = 'flectos-ring-budget'

/** Squilli consentiti da una stessa pubkey dentro la finestra. */
export const MAX_SQUILLI = 5
/** Ampiezza della finestra. */
export const FINESTRA_MS = 15 * 60 * 1000
/** Silenzio dopo il primo esaurimento; raddoppia a ogni esaurimento successivo. */
export const SILENZIO_BASE_MS = 15 * 60 * 1000
/** Tetto del silenzio: oltre, non cresce più. */
export const SILENZIO_MAX_MS = 6 * 60 * 60 * 1000
/** Pubkey ricordate al massimo, per non far crescere lo storage senza fine. */
const MAX_PUBKEY = 200

interface StatoMittente {
  /** Istanti (ms) degli squilli nella finestra corrente. */
  squilli: number[]
  /** Fino a quando le chiamate di questa pubkey non fanno squillare nulla. */
  silenzioFinoA: number
  /** Esaurimenti consecutivi, per il raddoppio. Azzerato da una risposta. */
  esaurimenti: number
}

type Stato = Record<string, StatoMittente>

// Lo stato vive IN MEMORIA ed è specchiato su localStorage.
//
// Non è un dettaglio implementativo: leggendo solo da localStorage, dove non
// c'è — navigazione privata, storage pieno, iframe con storage partizionato —
// ogni lettura tornava vuota e il budget si comportava come "sempre
// consentito". Cioè il limite anti-molestia spariva proprio nei contesti più
// ristretti, in silenzio. La memoria copre la sessione, localStorage copre il
// riavvio; se il secondo non c'è, il primo regge comunque.
let memoria: Stato | null = null

function leggi(): Stato {
  if (memoria) return memoria
  try {
    const raw = localStorage.getItem(CHIAVE)
    memoria = raw ? (JSON.parse(raw) as Stato) : {}
  } catch {
    memoria = {}
  }
  return memoria
}

function scrivi(s: Stato): void {
  memoria = s
  try {
    // Pota le pubkey più vecchie se lo stato cresce troppo: la memoria di chi
    // ha chiamato una volta sei mesi fa non serve a nessuno.
    const chiavi = Object.keys(s)
    if (chiavi.length > MAX_PUBKEY) {
      const ordinate = chiavi.sort((a, b) => ultimoTocco(s[a]) - ultimoTocco(s[b]))
      for (const k of ordinate.slice(0, chiavi.length - MAX_PUBKEY)) delete s[k]
    }
    localStorage.setItem(CHIAVE, JSON.stringify(s))
  } catch {
    /* storage pieno o non disponibile: il budget degrada a "sempre consentito" */
  }
}

function ultimoTocco(v: StatoMittente): number {
  return Math.max(v.silenzioFinoA, ...(v.squilli.length ? v.squilli : [0]))
}

/**
 * Questa chiamata può far squillare?
 *
 * Da invocare UNA volta per offer entrante, prima di far partire la suoneria:
 * consuma il budget. `false` = si ignora in silenzio.
 */
export function consumaSquillo(pubkey: string, ora: number = Date.now()): boolean {
  const stato = leggi()
  const v: StatoMittente = stato[pubkey] ?? { squilli: [], silenzioFinoA: 0, esaurimenti: 0 }

  if (ora < v.silenzioFinoA) {
    stato[pubkey] = v
    scrivi(stato)
    return false
  }

  const recenti = v.squilli.filter((t) => ora - t < FINESTRA_MS)

  if (recenti.length >= MAX_SQUILLI) {
    // Budget esaurito: si entra in silenzio, e la durata cresce se è già
    // successo. `squilli` si azzera perché la finestra riparte alla fine del
    // silenzio — tenerli renderebbe il silenzio di fatto permanente.
    const esaurimenti = v.esaurimenti + 1
    const durata = Math.min(SILENZIO_BASE_MS * 2 ** (esaurimenti - 1), SILENZIO_MAX_MS)
    stato[pubkey] = { squilli: [], silenzioFinoA: ora + durata, esaurimenti }
    scrivi(stato)
    return false
  }

  recenti.push(ora)
  stato[pubkey] = { ...v, squilli: recenti, silenzioFinoA: 0 }
  scrivi(stato)
  return true
}

/**
 * Azzera il budget di una pubkey. Da chiamare quando si RISPONDE: una chiamata
 * accettata dice che quella persona è la benvenuta, e il conto non deve
 * seguirla nella conversazione successiva.
 */
export function azzeraSquilli(pubkey: string): void {
  const stato = leggi()
  if (!stato[pubkey]) return
  delete stato[pubkey]
  scrivi(stato)
}

/** Quanto manca alla fine del silenzio (ms), 0 se non è in silenzio. Per la UI e i test. */
export function silenzioResiduo(pubkey: string, ora: number = Date.now()): number {
  const v = leggi()[pubkey]
  return v && v.silenzioFinoA > ora ? v.silenzioFinoA - ora : 0
}

/** Svuota tutto. Usato al logout e dai test. */
export function azzeraTutto(): void {
  memoria = {}
  try {
    localStorage.removeItem(CHIAVE)
  } catch {
    /* niente da fare */
  }
}
