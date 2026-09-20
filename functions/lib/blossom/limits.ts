// #21, freni anti-abuso Blossom: cap globale del free tier (backstop) e
// rate-limit anti-churn per-pubkey. Complementano il free tier ridotto (5MB) e il
// trial a pagamento: quelli tolgono l'incentivo economico al Sybil, questi sono i
// tetti duri. Le soglie arrivano da env (default sensati) → tunabili senza redeploy.

const GB = 1024 * 1024 * 1024
const MB = 1024 * 1024

/**
 * Sotto questa dimensione un upload conta nel freno anti-churn.
 *
 * PERCHÉ UNA SOGLIA E NON UN NUMERO PIÙ ALTO. Il Drive spezza i file in chunk da
 * 32 MiB: un file da 1,55 GB sono ~50 richieste legittime, e con un tetto fisso
 * di 30/ora falliva a metà con un 429 — che il client riportava come «Troppi
 * upload, riprova più tardi», colpevolizzando l'utente per un limite pensato per
 * altro. Alzare il numero e basta non risolve: sposta il muro, perché il lavoro
 * legittimo è proporzionale ai GB comprati (chi ha 100 GB carica 3200 chunk) e
 * nessun numero fisso va bene per tutti i piani.
 *
 * Cosa ferma davvero questo freno è il CHURN: cicli upload→delete che non
 * consumano quota ma generano operazioni R2. Si fa con oggetti minuscoli, che
 * massimizzano operazioni per byte. Un chunk da decine di MiB non è churn: per
 * ripeterne tanti bisogna spedire davvero quei byte sulla propria rete, ed è la
 * banda dell'attaccante a fare da tetto. Quindi i blob piccoli restano contati a
 * richieste, i grandi no.
 */
export const LARGE_BLOB_MIN_BYTES = 4 * MB

interface LimitsEnv {
  BLOSSOM_FREE_CAP_BYTES?: string
  BLOSSOM_LARGE_RATE_MAX?: string
  BLOSSOM_RATE_MAX?: string
  BLOSSOM_RATE_WINDOW_SEC?: string
}

function posInt(v: string | undefined, def: number): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : def
}

export function globalFreeCapBytes(env: LimitsEnv): number {
  return posInt(env.BLOSSOM_FREE_CAP_BYTES, 50 * GB)
}
/**
 * Tetto orario per i blob PICCOLI (vedi [LARGE_BLOB_MIN_BYTES]).
 *
 * 300 e non 30: il vecchio valore contava anche i chunk dei file grandi, quindi
 * doveva essere basso per non strozzare il Drive. Ora che i grandi sono fuori,
 * questo è il budget di un utente normale che manda foto e allegati in chat —
 * trenta all'ora li esauriva con una conversazione. Il logorio che resta da
 * frenare è di oggetti minuscoli, e 300 operazioni R2/ora per chiave costano
 * all'operatore una frazione di centesimo.
 */
export function uploadRateMax(env: LimitsEnv): number {
  return posInt(env.BLOSSOM_RATE_MAX, 300)
}
export function uploadRateWindowSec(env: LimitsEnv): number {
  return posInt(env.BLOSSOM_RATE_WINDOW_SEC, 3600)
}

/**
 * Tetto orario per i blob GRANDI: largo, ma non assente.
 *
 * Esentare i grandi dal freno a richieste era giusto — un chunk da 32 MiB non è
 * churn — ma «non contarli» e «non avere alcun tetto» non sono la stessa cosa, e
 * il primo commit faceva il secondo. Prima della modifica qualunque chiave era
 * ferma a 30 upload/ora; dopo, un ciclo upload→delete di blob da 4 MiB non
 * incontrava più nulla, e le chiavi sono gratis: il costo per l'attaccante
 * restava solo la sua banda.
 *
 * 2000/ora è scelto per non essere MAI raggiunto da un uso reale e per esserlo
 * da un abuso: il piano più grande (100 GB) fa ~3200 chunk in TUTTO, non
 * all'ora, e un caricamento da 1,55 GB ne fa 50. Chi ne fa duemila in un'ora
 * non sta caricando file, sta ciclando.
 *
 * Il conteggio passa dal rate-limit generico (`rate_limit_log`) e non dalla
 * tabella di Blossom: distinguere lì grandi e piccoli vorrebbe dire una colonna
 * nuova, cioè una migrazione D1, per un contatore che esiste già.
 */
export function largeUploadRateMax(env: LimitsEnv): number {
  return posInt(env.BLOSSOM_LARGE_RATE_MAX, 2000)
}

// --- Rate-limit per-pubkey (anti-churn) --------------------------------------
// Conta gli upload PICCOLI della pubkey nella finestra; se sotto il limite
// registra il nuovo upload e consente. Pota le righe scadute della pubkey nella
// stessa query.
// NB: la pubkey è identità debole (chiavi gratis) → NON è un anti-Sybil, ma
// evita che una singola chiave logori R2/D1 con upload/delete a raffica.

/**
 * Esito del controllo: `retryAfterSec` è quanto manca al primo slot libero.
 *
 * Non è un dettaglio di comodo. Il 429 senza `Retry-After` costringeva il client
 * a scegliere fra riprovare subito (fallendo) e aspettare a caso; con il numero
 * esatto il client può aspettare e riprendere lo stesso chunk invece di
 * dichiarare fallito un file da GB che era a metà.
 */
export type UploadRateVerdict = { ok: true } | { ok: false; retryAfterSec: number }

export async function checkAndRecordUploadRate(
  db: D1Database,
  pubkey: string,
  now: number,
  max: number,
  windowSec: number,
): Promise<UploadRateVerdict> {
  const since = now - windowSec
  await db.prepare('DELETE FROM blossom_upload_log WHERE pubkey_hex = ? AND ts < ?').bind(pubkey, since).run()
  const row = await db
    .prepare('SELECT COUNT(*) AS n, MIN(ts) AS oldest FROM blossom_upload_log WHERE pubkey_hex = ? AND ts >= ?')
    .bind(pubkey, since)
    .first<{ n: number; oldest: number | null }>()
  if ((row?.n ?? 0) >= max) {
    // Il primo slot si libera quando la riga più VECCHIA esce dalla finestra:
    // aspettare la fine della finestra intera farebbe perdere fino a un'ora per
    // niente. Con `oldest` assente (finestra vuota ma conteggio al tetto: non
    // dovrebbe accadere) si ripiega sulla finestra piena, che è prudente.
    const oldest = row?.oldest ?? now
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil(oldest + windowSec - now)) }
  }
  await db.prepare('INSERT INTO blossom_upload_log (pubkey_hex, ts) VALUES (?, ?)').bind(pubkey, now).run()
  return { ok: true }
}

// --- Cap globale del free tier -----------------------------------------------
export async function getFreeBytesTotal(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT v FROM blossom_meta WHERE k = 'free_bytes'").first<{ v: number }>()
  return row?.v ?? 0
}

// Registra un blob DISTINTO appena memorizzato (chiamare SOLO quando era nuovo:
// countOwners == 0 prima dell'insert). Idempotente per sha256. Se il blob è del
// pool free, incrementa il contatore globale.
export async function recordBlobBilling(
  db: D1Database,
  sha256: string,
  size: number,
  isFree: boolean,
): Promise<void> {
  const existing = await db.prepare('SELECT 1 AS x FROM blob_billing WHERE sha256 = ?').bind(sha256).first()
  if (existing) return // già contato (race di due primi-upload): non ricontare
  await db
    .prepare('INSERT OR IGNORE INTO blob_billing (sha256, is_free, size) VALUES (?, ?, ?)')
    .bind(sha256, isFree ? 1 : 0, size)
    .run()
  if (isFree) {
    await db.prepare("UPDATE blossom_meta SET v = v + ? WHERE k = 'free_bytes'").bind(size).run()
  }
}

// Al GC (ultimo owner rimosso): se il blob era del pool free, decrementa il
// contatore; rimuove la riga di billing. No-op se non tracciato.
export async function releaseBlobBilling(db: D1Database, sha256: string): Promise<void> {
  const row = await db
    .prepare('SELECT is_free, size FROM blob_billing WHERE sha256 = ?')
    .bind(sha256)
    .first<{ is_free: number; size: number }>()
  if (!row) return
  if (row.is_free) {
    await db.prepare("UPDATE blossom_meta SET v = MAX(0, v - ?) WHERE k = 'free_bytes'").bind(row.size).run()
  }
  await db.prepare('DELETE FROM blob_billing WHERE sha256 = ?').bind(sha256).run()
}
