// §5 del piano («Come dimostrare di non aver rotto l'usabilità»): la raccolta
// delle metriche UX, e il posto dove i numeri RESTANO.
//
// ── Perché un modulo a sé, e perché non esce dal dispositivo ───────────────
//
// Il prodotto ha dichiarato in pagina che non c'è nessuna analytics, nemmeno
// first-party (`privacy.cookies.body`). Una raccolta che spedisse qualcosa da
// qualche parte contraddirebbe quella frase: quindi qui non si spedisce niente.
// I campioni vivono in memoria per la durata della sessione, e chi vuole
// leggerli li legge — su un device di prova, in una build di sviluppo. È il
// modo di rispettare la dichiarazione e avere comunque i numeri.
//
// ── Cosa misura, e cosa vuol dire ──────────────────────────────────────────
//
//  - **consegna** (metrica 1 di §5): quanto ci mette un DM dal publish alla
//    risposta dei relay. Nel percorso di invio il publish verso il destinatario
//    include il suo inbox, e la risposta del Durable Object arriva DOPO lo
//    store: quindi questo tempo è una buona approssimazione di «wrap pubblicato
//    → evento nel DO». Non è il tempo fino alla notifica sul telefono del
//    destinatario: quello richiede il pezzo che manca (il timestamp di
//    ricezione sul device), ed è dichiarato in `security-metriche-ux-*.md`.
//  - **sblocco at-rest** (metrica 7), con il **tasso di degrado**: la seconda
//    metà è quella che conta davvero, perché un degrado silenzioso in chiaro è
//    peggio di un degrado lento.
//  - **esiti delle chiamate** (metrica 5): conteggi per esito, dai record che
//    l'app già salva.
//
// ── Il tetto ai campioni, e perché c'è ─────────────────────────────────────
//
// 500 campioni per serie: oltre, si tiene la finestra più recente. Non è
// prudenza sulla memoria (sarebbe poca comunque), è che un p95 su una sessione
// di otto ore mescola regimi diversi — rete domestica, roaming, un relay lento
// che si riprende — e la media di quelli non è una misura, è un numero.
export interface RiepilogoConsegna {
  n: number
  p50: number | null
  p95: number | null
}
export interface RiepilogoSblocco {
  n: number
  p95: number | null
  /** Quante volte lo sblocco NON è riuscito: da qui il tasso di degrado. */
  degrado: number
}
export interface Riepilogo {
  consegna: RiepilogoConsegna
  sblocco: RiepilogoSblocco
  chiamate: Record<string, number>
}

/** Oltre questo, si tiene la finestra recente (vedi il commento di testa). */
export const MAX_CAMPIONI = 500

const consegna: number[] = []
const sblocco: number[] = []
let sbloccoDegrado = 0
const chiamate: Record<string, number> = {}

/**
 * Il quantile con il metodo «nearest-rank»: il più piccolo valore sotto cui cade
 * almeno il `q` dei campioni. Con pochi campioni è il `massimo`, e va bene così:
 * con 3 misure il p95 NON è un p95, ed è meglio che dica il massimo invece di
 * interpolare un numero che non esiste. `null` senza campioni, perché 0 sarebbe
 * una bugia (un tempo di consegna di zero millisecondi non esiste).
 */
export function percentile(valori: number[], q: number): number | null {
  if (valori.length === 0) return null
  const ordinati = [...valori].sort((a, b) => a - b)
  const rango = Math.ceil(q * ordinati.length)
  return ordinati[Math.min(ordinati.length, Math.max(1, rango)) - 1]
}

function aggiungi(serie: number[], valore: number): void {
  serie.push(valore)
  if (serie.length > MAX_CAMPIONI) serie.splice(0, serie.length - MAX_CAMPIONI)
}

/** Un DM: millisecondi dal publish alla risposta dei relay (vedi il commento di testa). */
export function registraLatenzaConsegna(ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return
  aggiungi(consegna, ms)
}

/** Lo sblocco at-rest: millisecondi, e se è finito in chiaro. */
export function registraSbloccoAtRest(ms: number, riuscito: boolean): void {
  if (Number.isFinite(ms) && ms >= 0) aggiungi(sblocco, ms)
  if (!riuscito) sbloccoDegrado++
}

/** Un record di chiamata salvato: si contano gli esiti. */
export function registraEsitoChiamata(esito: string): void {
  chiamate[esito] = (chiamate[esito] ?? 0) + 1
}

/** I numeri raccolti finora. Non azzera: si può leggere più volte. */
export function riepilogo(): Riepilogo {
  return {
    consegna: { n: consegna.length, p50: percentile(consegna, 0.5), p95: percentile(consegna, 0.95) },
    sblocco: { n: sblocco.length, p95: percentile(sblocco, 0.95), degrado: sbloccoDegrado },
    chiamate: { ...chiamate },
  }
}

/** Azzera tutto: si usa per delimitare una finestra di misura. */
export function azzera(): void {
  consegna.length = 0
  sblocco.length = 0
  sbloccoDegrado = 0
  for (const k of Object.keys(chiamate)) delete chiamate[k]
}

// La lettura, su un device di prova: nella console di una build di SVILUPPO,
// `__flectosMetriche.riepilogo()` stampa i numeri e `azzera()` apre una finestra
// nuova. Solo in DEV: in produzione l'oggetto non esiste, perché una superficie
// che espone i dati di sessione è una superficie in più da difendere, e i numeri
// di §5 si misurano su un banco, non sul telefono di qualcuno.
if (import.meta.env.DEV) {
  ;(globalThis as unknown as Record<string, unknown>).__flectosMetriche = { riepilogo, azzera }
}
