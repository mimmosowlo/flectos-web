// I codici stabili dei messaggi d'errore dell'API. FONTE UNICA.
//
// Perché esistono. Prima l'API rispondeva `{ error: 'rate_limited', message:
// 'Troppe richieste di export, riprova più tardi.' }`: la frase italiana
// finiva a schermo anche per un utente inglese. Con un codice, `src/i18n/locales`
// resta l'UNICA tabella di traduzioni: il server manda un identificatore, il
// client lo rende nella lingua dell'utente. Nessuna possibilità di divergenza
// fra due elenchi di frasi che dicono la stessa cosa.
//
// NIENTE IMPORT in questo file. Lo importa anche il client, che non ha i tipi di
// Cloudflare: un `import type { Env }` qui dentro lo renderebbe inutilizzabile
// dal lato browser, e la fonte unica smetterebbe di essere unica.
//
// CONVENZIONE: SCREAMING_SNAKE_CASE, prefissato per area. Il valore della
// costante è identico al nome della costante: così il codice che viaggia sulla
// rete si legge nel codice sorgente senza dover risalire al valore, e la chiave
// del dizionario (`api.<CODICE>`) si può scrivere a mano senza cercarla.
//
// UN CODICE = UN MESSAGGIO. Due punti dell'API che dicono la stessa cosa
// condividono il codice (`REQUEST_BODY_INVALID` vale per tutti gli endpoint);
// due messaggi diversi hanno codici diversi anche se prima condividevano lo
// stesso `error` generico — è il caso di `NIP05_RENEW_NOT_OWNER` e
// `NIP05_REVOKE_NOT_OWNER`, che erano entrambi `forbidden` con due frasi
// diverse. Un codice che copre due frasi non è traducibile.
//
// PERIMETRO — cosa NON sta qui, e perché. Questo file raccoglie i codici che il
// CLIENT deve tradurre: ognuno ha una voce `api.<CODICE>` nei dizionari.
// Restano fuori, deliberatamente, i codici che nessun utente legge come frase:
//
//  - gli endpoint server-a-server (`api/*/ln-webhook`, `api/lnurlp/settled`,
//    `api/push/{tick,notify}`, `lib/cron.ts`): li legge un webhook, non una
//    persona, e non hanno mai avuto una frase da tradurre;
//  - gli errori di protocollo Blossom senza prosa (`quota_exceeded`,
//    `too_large`, `storage_unavailable`, …): il client li mappa su un messaggio
//    generico, e rinominarli cambierebbe il contratto verso client di terzi.
//
// Non è una dimenticanza: è la differenza fra «codice che il client traduce» e
// «codice che legge una macchina». Allargare questo file a quelli vorrebbe dire
// o rinominarli (rompendo i client che li confrontano) o rinunciare alla
// convenzione valore = nome. Se un giorno uno di quegli errori dovrà avere un
// messaggio per l'utente, il codice si aggiunge QUI e la voce al dizionario: due
// righe, e il test di completezza (`codici.test.ts`) obbliga a farle entrambe.
export const CODICI = {
  ENTITLEMENT_PENDING_TIER_CONFLICT: 'ENTITLEMENT_PENDING_TIER_CONFLICT',
  // ── Forma della richiesta (condivisi fra più endpoint) ───────────────────
  REQUEST_BODY_INVALID: 'REQUEST_BODY_INVALID',
  REQUEST_NAME_REQUIRED: 'REQUEST_NAME_REQUIRED',
  REQUEST_NAME_AND_PUBKEY_REQUIRED: 'REQUEST_NAME_AND_PUBKEY_REQUIRED',
  REQUEST_ENDPOINT_REQUIRED: 'REQUEST_ENDPOINT_REQUIRED',

  // ── Autenticazione NIP-98 (kind:27235) ──────────────────────────────────
  /** L'evento di auth è già stato speso: la firma vale una volta sola. */
  AUTH_REPLAY: 'AUTH_REPLAY',
  AUTH_MISSING_HEADER: 'AUTH_MISSING_HEADER',
  AUTH_MALFORMED: 'AUTH_MALFORMED',
  AUTH_EVENT_UNDECODABLE: 'AUTH_EVENT_UNDECODABLE',
  /** Il `kind` dell'evento non è quello atteso. `dettaglio` = kind atteso. */
  AUTH_BAD_KIND: 'AUTH_BAD_KIND',
  AUTH_BAD_SIGNATURE: 'AUTH_BAD_SIGNATURE',
  AUTH_STALE: 'AUTH_STALE',
  AUTH_URL_MISMATCH: 'AUTH_URL_MISMATCH',
  AUTH_METHOD_MISMATCH: 'AUTH_METHOD_MISMATCH',
  AUTH_PAYLOAD_MISMATCH: 'AUTH_PAYLOAD_MISMATCH',
  /** La firma è valida ma di un'altra pubkey rispetto a quella dichiarata. */
  AUTH_PUBKEY_MISMATCH: 'AUTH_PUBKEY_MISMATCH',

  // ── Account (export e cancellazione) ────────────────────────────────────
  /** `dettaglio` = la stringa di conferma attesa. */
  ACCOUNT_CONFIRM_REQUIRED: 'ACCOUNT_CONFIRM_REQUIRED',
  /** Avviso allegato alla richiesta di conferma, reso dal client. */
  ACCOUNT_CONFIRM_WARNING: 'ACCOUNT_CONFIRM_WARNING',
  ACCOUNT_EXPORT_RATE_LIMITED: 'ACCOUNT_EXPORT_RATE_LIMITED',
  // Note della cancellazione: identificatori, non frasi. Stanno nell'array
  // `note` della risposta 200 e il client le rende una per una.
  ACCOUNT_NOTE_NIP05_REVOKED: 'ACCOUNT_NOTE_NIP05_REVOKED',
  ACCOUNT_NOTE_BLOBS_SHARED: 'ACCOUNT_NOTE_BLOBS_SHARED',
  ACCOUNT_NOTE_INBOX_EXPIRY: 'ACCOUNT_NOTE_INBOX_EXPIRY',
  // Note dell'export: stesso meccanismo, array `note`.
  ACCOUNT_EXPORT_NOTE_MESSAGES: 'ACCOUNT_EXPORT_NOTE_MESSAGES',
  ACCOUNT_EXPORT_NOTE_BLOBS: 'ACCOUNT_EXPORT_NOTE_BLOBS',
  ACCOUNT_EXPORT_NOTE_PUSH: 'ACCOUNT_EXPORT_NOTE_PUSH',
  ACCOUNT_EXPORT_NOTE_INBOX: 'ACCOUNT_EXPORT_NOTE_INBOX',

  // ── NIP-05 (registrazione @flectos.com) ─────────────────────────────────
  NIP05_NAME_NOT_FOUND: 'NIP05_NAME_NOT_FOUND',
  NIP05_NAME_TAKEN: 'NIP05_NAME_TAKEN',
  NIP05_TIER_INVALID: 'NIP05_TIER_INVALID',
  NIP05_PUBKEY_INVALID: 'NIP05_PUBKEY_INVALID',
  NIP05_RENEW_NOT_OWNER: 'NIP05_RENEW_NOT_OWNER',
  NIP05_REVOKE_NOT_OWNER: 'NIP05_REVOKE_NOT_OWNER',
  NIP05_RESTORE_NOT_OWNER: 'NIP05_RESTORE_NOT_OWNER',
  NIP05_ADMIN_ONLY: 'NIP05_ADMIN_ONLY',
  NIP05_NOT_RENEWABLE_LIFETIME: 'NIP05_NOT_RENEWABLE_LIFETIME',
  /** `dettaglio` = lo stato corrente del nome. */
  NIP05_STATUS_NOT_RENEWABLE: 'NIP05_STATUS_NOT_RENEWABLE',
  NIP05_NOT_REVOKED: 'NIP05_NOT_REVOKED',
  NIP05_RECLAIM_EXPIRED: 'NIP05_RECLAIM_EXPIRED',
  NIP05_RESERVE_RATE_LIMITED: 'NIP05_RESERVE_RATE_LIMITED',
  NIP05_TOO_MANY_PENDING: 'NIP05_TOO_MANY_PENDING',
  // Validazione della local-part (lib/names.ts). `dettaglio` = la soglia.
  NIP05_NAME_EMPTY: 'NIP05_NAME_EMPTY',
  NIP05_NAME_TOO_SHORT: 'NIP05_NAME_TOO_SHORT',
  NIP05_NAME_TOO_LONG: 'NIP05_NAME_TOO_LONG',
  NIP05_NAME_CHARSET: 'NIP05_NAME_CHARSET',
  NIP05_NAME_RESERVED: 'NIP05_NAME_RESERVED',

  // ── Entitlement (piani a pagamento) ─────────────────────────────────────
  ENTITLEMENT_SERVICE_INVALID: 'ENTITLEMENT_SERVICE_INVALID',
  ENTITLEMENT_TIER_INVALID: 'ENTITLEMENT_TIER_INVALID',
  ENTITLEMENT_NOT_FOUND: 'ENTITLEMENT_NOT_FOUND',
  ENTITLEMENT_NOT_RENEWABLE_FREE: 'ENTITLEMENT_NOT_RENEWABLE_FREE',
  /** `dettaglio` = lo stato corrente dell'entitlement. */
  ENTITLEMENT_STATUS_NOT_RENEWABLE: 'ENTITLEMENT_STATUS_NOT_RENEWABLE',
  ENTITLEMENT_ALREADY_ACTIVE: 'ENTITLEMENT_ALREADY_ACTIVE',
  ENTITLEMENT_RESERVE_RATE_LIMITED: 'ENTITLEMENT_RESERVE_RATE_LIMITED',

  // ── Pagamento (condiviso fra NIP-05 ed entitlement) ─────────────────────
  PAY_UNAVAILABLE: 'PAY_UNAVAILABLE',
  PAY_TIER_NOT_PURCHASABLE: 'PAY_TIER_NOT_PURCHASABLE',
  /** Finestra di cutover: non si creano nuove invoice, il settlement continua. */
  INVOICE_CREATION_PAUSED: 'INVOICE_CREATION_PAUSED',

  // ── Chiamate (credenziali TURN) ─────────────────────────────────────────
  TURN_CREDENTIALS_RATE_LIMITED: 'TURN_CREDENTIALS_RATE_LIMITED',
  PUSH_REGISTER_RATE_LIMITED: 'PUSH_REGISTER_RATE_LIMITED',
  ACCOUNT_DELETE_RATE_LIMITED: 'ACCOUNT_DELETE_RATE_LIMITED',

  // ── Blossom (archiviazione blob) ────────────────────────────────────────
  BLOSSOM_UPLOAD_RATE_LIMITED: 'BLOSSOM_UPLOAD_RATE_LIMITED',
  BLOSSOM_FREE_TIER_FULL: 'BLOSSOM_FREE_TIER_FULL',
  BLOSSOM_AUTH_MISSING_HEADER: 'BLOSSOM_AUTH_MISSING_HEADER',
  BLOSSOM_AUTH_MALFORMED: 'BLOSSOM_AUTH_MALFORMED',
  BLOSSOM_AUTH_EVENT_UNDECODABLE: 'BLOSSOM_AUTH_EVENT_UNDECODABLE',
  /** `dettaglio` = kind atteso. */
  BLOSSOM_AUTH_BAD_KIND: 'BLOSSOM_AUTH_BAD_KIND',
  BLOSSOM_AUTH_BAD_SIGNATURE: 'BLOSSOM_AUTH_BAD_SIGNATURE',
  BLOSSOM_AUTH_MISSING_EXPIRATION: 'BLOSSOM_AUTH_MISSING_EXPIRATION',
  BLOSSOM_AUTH_EXPIRED: 'BLOSSOM_AUTH_EXPIRED',
  BLOSSOM_AUTH_EXPIRATION_TOO_FAR: 'BLOSSOM_AUTH_EXPIRATION_TOO_FAR',
  /** `dettaglio` = il verbo atteso. */
  BLOSSOM_AUTH_VERB_MISMATCH: 'BLOSSOM_AUTH_VERB_MISMATCH',
  BLOSSOM_AUTH_BLOB_MISMATCH: 'BLOSSOM_AUTH_BLOB_MISMATCH',
  /** Il token è legato (tag `server`) a un altro dominio. */
  BLOSSOM_AUTH_SERVER_MISMATCH: 'BLOSSOM_AUTH_SERVER_MISMATCH',

  // ── Notifiche push ──────────────────────────────────────────────────────
  PUSH_SUBSCRIPTION_INVALID: 'PUSH_SUBSCRIPTION_INVALID',
  PUSH_FCM_NOT_CONFIGURED: 'PUSH_FCM_NOT_CONFIGURED',
} as const

/**
 * L'unione dei codici validi.
 *
 * Il client la importa per tipizzare le proprie chiavi: un codice che non esiste
 * in `CODICI` è un errore di compilazione, non una scritta vuota a schermo.
 */
export type CodiceApi = (typeof CODICI)[keyof typeof CODICI]

/** Tutti i codici, per i test e per le verifiche di completezza. */
export const TUTTI_I_CODICI: CodiceApi[] = Object.values(CODICI)
