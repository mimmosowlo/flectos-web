import { purchaseTerms, writeInvoice } from './terms'
// CRUD della tabella `entitlements` + gating (`checkEntitlement`), il cuore del
// controllo accessi dei servizi a pagamento generici. Lo usa ogni superficie
// (HTTP/Blossom/relay) dopo aver verificato la firma della pubkey.
// Spec: design interno Fase 0 (payment rail generico) §2, §6.

import { getService, getTierDef, type Service, type TierDef } from './services'

export type EntitlementStatus = 'pending' | 'active' | 'grace' | 'expired'

export interface EntitlementRow {
  pubkey_hex: string
  service: Service
  tier: string
  status: EntitlementStatus
  paid_until: number | null
  grace_until: number | null
  invoice_id: string | null
  /**
   * Bolt11 dell'invoice in `invoice_id` (migration 0016). Serve a RI-MOSTRARE la
   * stessa invoice quando reserve la riusa invece di coniarne una nuova. NULL
   * sulle righe create prima di 0016 e su quelle senza invoice.
   */
  bolt11: string | null
  payment_ref: string | null
  reserved_until: number | null
  reminded_stage: number | null
  created_at: number
  updated_at: number
}

export interface EntitlementCheck {
  /** L'accesso è consentito ora (attivo o entro il grace period). */
  active: boolean
  tier?: string
  paid_until?: number
  /** Attivo ma OLTRE paid_until, dentro il grace: il client dovrebbe invitare al rinnovo. */
  inGrace?: boolean
  quota?: TierDef['quota']
}

/**
 * Decisione di gating PURA (nessun DB): dato lo stato persistito, dice se
 * l'accesso è consentito adesso. Time-based e INDIPENDENTE dal cron: il grace
 * si calcola su `paid_until + graceSec` dal registry, così una scadenza appena
 * passata è coperta dal grace anche se la maintenance non ha ancora girato (e
 * non concede grace ai servizi con graceSec=0, es. inbox/push). Testabile da sola.
 */
export function evaluateEntitlement(
  row: EntitlementRow | null,
  service: Service,
  now: number,
): EntitlementCheck {
  // pending = invoice non ancora saldata; expired/senza paid_until = niente accesso.
  if (!row || row.status === 'pending' || row.status === 'expired' || row.paid_until == null) {
    return { active: false }
  }
  const hardUntil = row.paid_until + getService(service).graceSec
  if (now > hardUntil) {
    return { active: false, tier: row.tier, paid_until: row.paid_until }
  }
  return {
    active: true,
    tier: row.tier,
    paid_until: row.paid_until,
    inGrace: now > row.paid_until,
    quota: getTierDef(service, row.tier)?.quota,
  }
}

/** Legge l'entitlement (qualsiasi stato) per (pubkey, service), o null. */
export async function getEntitlement(
  db: D1Database,
  pubkey: string,
  service: Service,
): Promise<EntitlementRow | null> {
  return db
    .prepare('SELECT * FROM entitlements WHERE pubkey_hex = ? AND service = ?')
    .bind(pubkey, service)
    .first<EntitlementRow>()
}

/** Elenca gli entitlement di una pubkey (per la UI "i miei servizi"). */
export async function listEntitlementsByPubkey(
  db: D1Database,
  pubkey: string,
): Promise<EntitlementRow[]> {
  const res = await db
    .prepare('SELECT * FROM entitlements WHERE pubkey_hex = ? ORDER BY service')
    .bind(pubkey)
    .all<EntitlementRow>()
  return res.results ?? []
}

/**
 * Gating: la pubkey ha accesso al servizio adesso? Combina la lettura DB con la
 * decisione pura. La pubkey DEVE venire dalla firma verificata (NIP-98/BUD-11/
 * NIP-42), mai da un parametro non firmato.
 */
export async function checkEntitlement(
  db: D1Database,
  pubkey: string,
  service: Service,
  now: number,
): Promise<EntitlementCheck> {
  const row = await getEntitlement(db, pubkey, service)
  return evaluateEntitlement(row, service, now)
}

// --- scritture (reserve/renew) ---------------------------------------------
// Guardia a monte: gli endpoint verificano lo stato PRIMA di chiamare queste
// (es. reserve rifiuta un entitlement già active/grace -> non lo si declassa qui).

/**
 * Cosa fare in reserve, deciso senza DB e senza rete.
 *
 * `check` è l'esito della verifica phoenixd sull'eventuale invoice pendente:
 * `settled` = il settle l'ha appena attivata, `paid` = phoenixd ha confermato
 * l'incasso.
 */
export type ReserveOutcome =
  | { kind: 'mint' }
  | { kind: 'reuse'; invoiceId: string; bolt11: string; reservedUntil: number }
  | { kind: 'already_active' }
  | { kind: 'paid_uncredited'; invoiceId: string }

/**
 * Decisione PURA di reserve (nessun DB, nessuna rete): data la riga corrente e
 * l'esito della verifica sull'eventuale invoice pendente, dice cosa fare.
 *
 * Le tre invarianti che questa funzione esiste per bloccare (FL-02):
 *  - una `pending` con invoice ancora viva e NON pagata si RIUSA: stessa
 *    invoice, nessun conio nuovo. È l'idempotenza, ed è anche il rimedio al
 *    difetto di usabilità per cui ricaricare la pagina cambiava l'invoice sotto
 *    i piedi;
 *  - una `pending` la cui invoice risulta PAGATA non si sovrascrive MAI: quei
 *    sats sono già incassati. Se il settle non è riuscito ad accreditarla
 *    (`paid_uncredited`) la riga resta com'è e l'orfano è già stato registrato;
 *  - in ogni altro caso (nessuna riga, pending scaduta, o pending senza bolt11
 *    da ri-mostrare) si conia, ma SOLO perché la verifica ha detto che la
 *    vecchia invoice non è pagata.
 *
 * Testabile da sola: vedi `settleGenericOutcome` per la parte che parla con
 * phoenixd.
 */
export function planEntitlementReserve(
  row: EntitlementRow | null,
  now: number,
  check: { settled: boolean; paid: boolean },
): ReserveOutcome {
  // Difensivo: l'endpoint rifiuta già active/grace con 409 prima di arrivare qui.
  if (row && (row.status === 'active' || row.status === 'grace')) return { kind: 'already_active' }
  if (row && row.status === 'pending' && row.invoice_id) {
    if (check.settled) return { kind: 'already_active' }
    if (check.paid) return { kind: 'paid_uncredited', invoiceId: row.invoice_id }
    // `bolt11` non nullo: senza la stringa da mostrare il riuso non servirebbe a
    // niente (il client non avrebbe nulla da mettere nel QR).
    if (row.reserved_until !== null && row.reserved_until > now && row.bolt11) {
      return { kind: 'reuse', invoiceId: row.invoice_id, bolt11: row.bolt11, reservedUntil: row.reserved_until }
    }
  }
  return { kind: 'mint' }
}

/**
 * La riga ospita una prenotazione VIVA: pendente, con un'invoice da ri-mostrare
 * e non ancora scaduta. Sono ESATTAMENTE le condizioni di riuso di
 * [planEntitlementReserve] (riga 157), lette prima di sapere se l'invoice è
 * pagata.
 *
 * Perché esiste come funzione a sé: serve al freno dell'endpoint, non alla
 * decisione. Una richiesta con una prenotazione viva NON PUÒ coniare — qualunque
 * cosa risponda il settle, l'esito è `already_active`, `paid_uncredited` o
 * `reuse` — quindi non deve consumare il tetto sul conio, che è il tetto di
 * FL-02. Prima di questa funzione il freno stava prima della decisione e
 * consumava un gettone anche su una pura ricarica della pagina: dieci ricariche
 * in un'ora e l'utente legittimo non poteva più pagare, mentre il commento
 * dell'endpoint prometteva il contrario («una ricarica non consuma nulla»).
 *
 * L'equivalenza con il ramo di riuso è la cosa da non rompere: se una delle due
 * condizioni cambia in un posto solo, il freno torna a mordere il riuso (o,
 * peggio, smette di coprire il conio). La tiene ferma il test di proprietà in
 * `__tests__/reserve.test.ts`, che enumera gli stati della riga.
 */
export function prenotazioneViva(row: EntitlementRow | null, now: number): boolean {
  return (
    !!row &&
    row.status === 'pending' &&
    !!row.invoice_id &&
    row.reserved_until !== null &&
    row.reserved_until > now &&
    !!row.bolt11
  )
}

/**
 * Prenota un tier a pagamento: crea o SOSTITUISCE la riga `pending` con
 * l'invoice nuova. Il conflitto sulla PK avviene solo su righe pending/expired
 * (le active/grace sono già escluse dall'endpoint) → ripuliamo i campi di
 * scadenza.
 *
 * La sostituzione è una CAS. `WHERE ... invoice_id IS ?` confronta l'invoice che
 * il chiamante ha VISTO con quella che c'è ORA, e `status IN
 * ('pending','expired')` impedisce di declassare una riga che nel frattempo il
 * settle ha attivato. Un ritorno a 0 significa "qualcuno è arrivato prima": il
 * chiamante NON deve presentare come scritta un'invoice che il DB ha rifiutato.
 *
 * Ritorna il numero di righe scritte (0 = conflitto).
 */
export async function reservePaidEntitlement(
  db: D1Database,
  args: {
    pubkey: string
    service: Service
    tier: string
    invoiceId: string
    bolt11: string | null
    reservedUntil: number
    now: number
    /** L'invoice_id osservato dal chiamante prima di coniare (NULL se nessuna). */
    expectedInvoiceId: string | null
    terms?: { amountSat: number; durationSec: number | null; tier: string }
  },
): Promise<number> {
  const changes = await writeInvoice(db, { hash: args.invoiceId, service: args.service, pubkey: args.pubkey, now: args.now, terms: args.terms ?? purchaseTerms(args.service,args.tier) }, db
    .prepare(
      `INSERT INTO entitlements (pubkey_hex, service, tier, status, invoice_id, bolt11, reserved_until, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)
       ON CONFLICT(pubkey_hex, service) DO UPDATE SET
         tier=excluded.tier, status='pending', invoice_id=excluded.invoice_id, bolt11=excluded.bolt11,
         reserved_until=excluded.reserved_until, paid_until=NULL, grace_until=NULL,
         payment_ref=NULL, reminded_stage=NULL, updated_at=excluded.updated_at
       WHERE entitlements.status IN ('pending','expired') AND entitlements.invoice_id IS ?`,
    )
    .bind(
      args.pubkey,
      args.service,
      args.tier,
      args.invoiceId,
      args.bolt11,
      args.reservedUntil,
      args.now,
      args.now,
      args.expectedInvoiceId,
    ))
  return changes
}

/**
 * Concede direttamente un tier gratuito (priceSat 0): niente Lightning, riga
 * `active` con paid_until già valorizzato (retention del free tier).
 */
export async function grantFreeEntitlement(
  db: D1Database,
  args: { pubkey: string; service: Service; tier: string; paidUntil: number; now: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO entitlements (pubkey_hex, service, tier, status, paid_until, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?)
       ON CONFLICT(pubkey_hex, service) DO UPDATE SET
         tier=excluded.tier, status='active', paid_until=excluded.paid_until,
         invoice_id=NULL, bolt11=NULL, reserved_until=NULL, grace_until=NULL, payment_ref=NULL,
         reminded_stage=NULL, updated_at=excluded.updated_at`,
    )
    .bind(args.pubkey, args.service, args.tier, args.paidUntil, args.now, args.now)
    .run()
}

/**
 * Attacca l'invoice di rinnovo a una riga esistente (active/grace) SENZA toccare
 * status/paid_until: l'estensione la applica settle al pagamento. Il tier del
 * rinnovo viaggia nell'externalId, non lo si scrive qui (come per NIP-05).
 *
 * `bolt11` si scrive INSIEME a `invoice_id`: le due colonne descrivono la stessa
 * invoice, e lasciare la stringa vecchia accanto a un hash nuovo renderebbe la
 * riga incoerente (e il riuso di reserve mostrerebbe un QR sbagliato).
 */
export async function setEntitlementRenewalInvoice(
  db: D1Database,
  args: { pubkey: string; service: Service; invoiceId: string; bolt11: string | null; now: number },
): Promise<void> {
  await db
    .prepare('UPDATE entitlements SET invoice_id = ?, bolt11 = ?, updated_at = ? WHERE pubkey_hex = ? AND service = ?')
    .bind(args.invoiceId, args.bolt11, args.now, args.pubkey, args.service)
    .run()
}
