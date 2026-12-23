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
import { CODICI } from './codici'
import { REVOKE_GRACE_SEC } from './lifecycle'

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
  blob_uploads: unknown[]
  /** Dispositivi registrati per le notifiche push. */
  push: unknown[]
  push_relays: unknown[]
  push_poll: unknown[]
  payment_reconciliation: unknown[]
  orphan_payments: unknown[]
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
    blob_uploads: await tutte(db,
      "SELECT sha256, created_at FROM blob_objects WHERE staging_pubkey = ? AND state = 'staging' ORDER BY created_at", pubkey),
    push: await tutte(
      db,
      'SELECT endpoint, created_at, last_push_at FROM push_subs WHERE pubkey_hex = ? ORDER BY created_at',
      pubkey,
    ),
    push_relays: await tutte(db, 'SELECT relays_json, updated_at FROM push_relay_snapshots WHERE pubkey_hex = ?', pubkey),
    push_poll: await tutte(db, 'SELECT endpoint, last_polled_at FROM push_poll_schedule WHERE pubkey_hex = ?', pubkey),
    payment_reconciliation: await tutte(db,
      'SELECT payment_hash, service, name, amount_sat, tier, duration_sec, terms_source, credited_at, created_at, next_attempt_at, attempts, resolved_at FROM payment_reconciliation WHERE pubkey_hex = ? ORDER BY created_at', pubkey),
    orphan_payments: await tutte(db,
      `SELECT o.payment_hash,o.received_sat,o.external_id,o.service,o.name,o.tier,o.result,o.created_at,o.resolved_at
       FROM orphan_payments o LEFT JOIN payment_reconciliation p USING(payment_hash)
       WHERE ? IN (o.pubkey_hex,p.pubkey_hex) ORDER BY o.created_at`, pubkey),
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
  /** Logical erasure succeeded; physical unshared generations are durable GC jobs. */
  pulizia_fisica: 'not_needed' | 'pending'
  pulizia_fisica_bloccata: boolean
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
  // Cancel uncommitted writers and remove ownership atomically. Triggers
  // retire exact physical generations into the durable GC queue. No array of
  // every hash or unbounded R2 loop in this HTTP request. The D1 deletion still
  // scales with the number of ownership rows; very large accounts need a job.
  const cleanup = await db.batch([
    db.prepare(`SELECT COUNT(*) AS n FROM blob_objects o WHERE
      (o.state='staging' AND o.staging_pubkey=?) OR
      (o.state='live' AND EXISTS(SELECT 1 FROM blobs b WHERE b.sha256=o.sha256 AND b.pubkey_hex=?)
       AND NOT EXISTS(SELECT 1 FROM blobs b WHERE b.sha256=o.sha256 AND b.pubkey_hex<>?))`)
      .bind(pubkey,pubkey,pubkey),
    db.prepare("UPDATE blob_objects SET state='retired',staging_pubkey=NULL,next_attempt_at=0 WHERE staging_pubkey=? AND state='staging'").bind(pubkey),
    db.prepare('DELETE FROM blobs WHERE pubkey_hex = ?').bind(pubkey),
  ])
  const blobRimossi = cleanup[2]
  // This is a conservative receipt: another GC may finish before the response.
  // Never advertise physical completion while this request merely queued work.
  const pendingPhysical=Number((cleanup[0].results?.[0] as {n:number}|undefined)?.n ?? 0)>0
  const oggettiCancellati = 0

  // Triggers capture the final invoice references before unlinking. Keep only
  // anonymous financial evidence; the entire unlink+anonymize operation is atomic
  // against settlements, including a provider lookup already in flight.
  const paymentDeletion = await db.batch([
    db.prepare(`UPDATE nip05_settled_payments SET name='' WHERE name IN (SELECT name FROM names WHERE pubkey_hex=?)`).bind(pubkey),
    // Il nome NON torna libero subito (audit 2026-12-05, W-SEC-6): con
    // grace_until=now chiunque poteva prenotare `nome@flectos.com` un istante
    // dopo la cancellazione, e i contatti che avevano in cache la verifica
    // avrebbero visto il nome giusto accanto alla chiave di un altro. La pubkey
    // è già azzerata (GDPR), quindi nella finestra nessuno può riprenderlo, nemmeno
    // chi l'aveva: è una quarantena, poi torna libero per tutti.
    db.prepare(`UPDATE names SET status='revoked', revoked_reason='account_deleted',
      grace_until=?,updated_at=?,invoice_id=NULL,relays_json=NULL,pubkey_hex=lower(hex(zeroblob(32)))
      WHERE pubkey_hex=?`).bind(now + REVOKE_GRACE_SEC,now,pubkey),
    db.prepare('DELETE FROM entitlements WHERE pubkey_hex=?').bind(pubkey),
    db.prepare(`UPDATE orphan_payments SET pubkey_hex=NULL,name=NULL,external_id=NULL
      WHERE pubkey_hex=? OR payment_hash IN (SELECT payment_hash FROM payment_reconciliation WHERE pubkey_hex=?)`).bind(pubkey,pubkey),
    db.prepare(`UPDATE payment_reconciliation SET pubkey_hex='',name=NULL,account_deleted=1
      WHERE pubkey_hex=?`).bind(pubkey),
  ])
  const [, nomi, entitlements] = paymentDeletion
  const push = await db.prepare('DELETE FROM push_subs WHERE pubkey_hex = ?').bind(pubkey).run()
  await db.prepare('DELETE FROM push_relay_snapshots WHERE pubkey_hex = ?').bind(pubkey).run()
  await db.prepare('DELETE FROM push_poll_schedule WHERE pubkey_hex = ?').bind(pubkey).run()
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
    pulizia_fisica: pendingPhysical ? 'pending' : 'not_needed',
    pulizia_fisica_bloccata: pendingPhysical && !bucket,
    push_rimossi: push.meta?.changes ?? 0,
    reminder_rimossi: reminder.meta?.changes ?? 0,
    rate_limit_rimossi: potate[0] + potate[1],
  }
}

export type { Env }
