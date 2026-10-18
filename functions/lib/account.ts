// Export e cancellazione di tutto ciò che l'operatore tiene su una pubkey.
//
// Perché serve un modulo dedicato: i dati di un utente sono sparsi su sei
// tabelle D1 più gli oggetti R2, e finora l'unico modo di toglierli era
// per-funzionalità (un nome, una subscription push, la proprietà di un blob).
// Nessun `/api/account/*`, nessun `/api/export`: GDPR Art. 17 e 20 non avevano
// una strada che non fosse scrivere a una casella di posta.
//
// Le due operazioni condividono l'elenco delle tabelle di proposito. Tenerle
// separate significherebbe che prima o poi si aggiunge una tabella, la si
// include nell'export e ci si dimentica della cancellazione, cioè si finisce
// per dire all'utente che un dato esiste senza dargli modo di rimuoverlo.

import type { Env } from './db'
import { countOwners } from './blossom/blobs'
import { releaseBlobBilling } from './blossom/limits'
import { CODICI } from './codici'

/** Tutto ciò che il servizio conserva su una pubkey. */
export interface AccountExport {
  pubkey_hex: string
  generato_il: number
  /** Nomi NIP-05 registrati o prenotati. */
  nip05: unknown[]
  /** Abbonamenti ai servizi (blossom/inbox/push), riferimenti di pagamento inclusi. */
  entitlements: unknown[]
  /** Blob posseduti: hash, dimensione, tipo. NON il contenuto, è ciphertext che solo tu puoi leggere. */
  blob: unknown[]
  /** Dispositivi registrati per le notifiche push. */
  push: unknown[]
  push_relays: unknown[]
  /** Promemoria di scadenza inviati. */
  reminder: unknown[]
  /** Cosa NON è qui dentro, e perché. */
  note: string[]
}

async function tutte(db: D1Database, sql: string, pubkey: string): Promise<unknown[]> {
  const res = await db.prepare(sql).bind(pubkey).all()
  return res.results ?? []
}

/**
 * Raccoglie tutto ciò che è conservato su [pubkey].
 *
 * Le colonne sono elencate a una a una e non con `SELECT *`: così una colonna
 * nuova non finisce nell'export senza che qualcuno abbia deciso che deve
 * starci, e i nomi restano stabili anche se lo schema cambia sotto.
 */
export async function esportaAccount(db: D1Database, pubkey: string, now: number): Promise<AccountExport> {
  return {
    pubkey_hex: pubkey,
    generato_il: now,
    nip05: await tutte(
      db,
      `SELECT name, status, tier, created_at, updated_at, reserved_until, expires_at,
              grace_until, invoice_id, relays_json, revoked_reason
         FROM names WHERE pubkey_hex = ? ORDER BY created_at`,
      pubkey,
    ),
    entitlements: await tutte(
      db,
      `SELECT service, tier, status, paid_until, grace_until, invoice_id, payment_ref,
              reserved_until, created_at, updated_at
         FROM entitlements WHERE pubkey_hex = ? ORDER BY service`,
      pubkey,
    ),
    blob: await tutte(
      db,
      'SELECT sha256, size, type, created_at FROM blobs WHERE pubkey_hex = ? ORDER BY created_at',
      pubkey,
    ),
    push: await tutte(
      db,
      'SELECT endpoint, created_at, last_push_at FROM push_subs WHERE pubkey_hex = ? ORDER BY created_at',
      pubkey,
    ),
    push_relays: await tutte(db, 'SELECT relays_json, updated_at FROM push_relay_snapshots WHERE pubkey_hex = ?', pubkey),
    reminder: await tutte(
      db,
      `SELECT name, stage, days_left, expires_at, relays_ok, relays_tried, sent_at
         FROM reminder_log WHERE pubkey_hex = ? ORDER BY sent_at`,
      pubkey,
    ),
    // CODICI, non frasi: l'export lo scarica anche un utente inglese, e la
    // prosa vive nel dizionario del client. Vedi `codici.ts`.
    note: [
      CODICI.ACCOUNT_EXPORT_NOTE_MESSAGES,
      CODICI.ACCOUNT_EXPORT_NOTE_BLOBS,
      CODICI.ACCOUNT_EXPORT_NOTE_PUSH,
      CODICI.ACCOUNT_EXPORT_NOTE_INBOX,
    ],
  }
}

export interface EsitoCancellazione {
  nip05_revocati: number
  entitlements_rimossi: number
  blob_rimossi: number
  oggetti_cancellati: number
  push_rimossi: number
  reminder_rimossi: number
  rate_limit_rimossi: number
}

/**
 * Rimuove tutto ciò che è conservato su [pubkey].
 *
 * Sui NOMI la scelta è revocare, non cancellare la riga. Un nome NIP-05 è un
 * identificatore pubblico: qualcuno può averlo già risolto e averlo salvato.
 * Cancellarne la riga lo renderebbe immediatamente ri-registrabile da chiunque,
 * e chi ti scriveva a `nome@flectos.com` finirebbe a scrivere a un estraneo
 * credendo di parlare con te. La revoca lo disattiva e apre la finestra di
 * reclamo prevista dal ciclo di vita, che è la stessa cosa che succede quando
 * un nome scade. Il legame nome→pubkey sparisce comunque dalla riga.
 *
 * Sui BLOB si rimuove la proprietà, e l'oggetto R2 si cancella solo se non
 * resta nessun altro proprietario, la deduplica è per hash, quindi cancellare
 * l'oggetto a prescindere toglierebbe il file anche a chi ha caricato lo stesso
 * contenuto.
 */
export async function cancellaAccount(
  db: D1Database,
  bucket: R2Bucket | undefined,
  pubkey: string,
  now: number,
): Promise<EsitoCancellazione> {
  // I blob per primi: serve leggere la lista PRIMA di rimuovere le righe, e la
  // GC su R2 va fatta a proprietà già tolta per contare gli owner correttamente.
  const posseduti = (
    await db.prepare('SELECT sha256 FROM blobs WHERE pubkey_hex = ?').bind(pubkey).all<{ sha256: string }>()
  ).results ?? []

  const blobRimossi = await db.prepare('DELETE FROM blobs WHERE pubkey_hex = ?').bind(pubkey).run()

  let oggettiCancellati = 0
  for (const { sha256 } of posseduti) {
    if ((await countOwners(db, sha256)) > 0) continue // lo possiede ancora qualcun altro
    if (bucket) await bucket.delete(sha256)
    await releaseBlobBilling(db, sha256)
    oggettiCancellati++
  }

  const nomi = await db
    .prepare(
      `UPDATE names
          SET status = 'revoked', revoked_reason = 'account_deleted',
              grace_until = ?, updated_at = ?, invoice_id = NULL, relays_json = NULL
        WHERE pubkey_hex = ? AND status <> 'revoked'`,
    )
    .bind(now, now, pubkey)
    .run()

  const entitlements = await db.prepare('DELETE FROM entitlements WHERE pubkey_hex = ?').bind(pubkey).run()
  const push = await db.prepare('DELETE FROM push_subs WHERE pubkey_hex = ?').bind(pubkey).run()
  await db.prepare('DELETE FROM push_relay_snapshots WHERE pubkey_hex = ?').bind(pubkey).run()
  const reminder = await db.prepare('DELETE FROM reminder_log WHERE pubkey_hex = ?').bind(pubkey).run()
  // Le due tabelle di housekeeping non sono dati dell'utente: sono contatori
  // anti-abuso. Vanno ripulite, ma un problema qui NON deve far fallire la
  // cancellazione, che è il diritto dell'utente e la parte irreversibile
  // dell'operazione, per giunta già eseguita sopra. In particolare
  // `rate_limit_log` arriva con la migrazione 0013: se il codice va in
  // produzione prima che la migrazione sia applicata, senza questa protezione
  // una richiesta di cancellazione risponderebbe 500 dopo aver già cancellato.
  const potate = await Promise.all([
    db.prepare('DELETE FROM blossom_upload_log WHERE pubkey_hex = ?').bind(pubkey).run()
      .then(r => r.meta?.changes ?? 0).catch(() => 0),
    db.prepare('DELETE FROM rate_limit_log WHERE subject = ?').bind(pubkey).run()
      .then(r => r.meta?.changes ?? 0).catch(() => 0),
  ])

  return {
    nip05_revocati: nomi.meta?.changes ?? 0,
    entitlements_rimossi: entitlements.meta?.changes ?? 0,
    blob_rimossi: blobRimossi.meta?.changes ?? 0,
    oggetti_cancellati: oggettiCancellati,
    push_rimossi: push.meta?.changes ?? 0,
    reminder_rimossi: reminder.meta?.changes ?? 0,
    rate_limit_rimossi: potate[0] + potate[1],
  }
}

export type { Env }
