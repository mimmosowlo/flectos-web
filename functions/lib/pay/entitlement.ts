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
 * Prenota un tier a pagamento: crea/sovrascrive una riga `pending` con l'invoice
 * in attesa. Il conflitto sulla PK avviene solo su righe pending/expired (le
 * active/grace sono già escluse dall'endpoint) → ripuliamo i campi di scadenza.
 */
export async function reservePaidEntitlement(
  db: D1Database,
  args: { pubkey: string; service: Service; tier: string; invoiceId: string; reservedUntil: number; now: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO entitlements (pubkey_hex, service, tier, status, invoice_id, reserved_until, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)
       ON CONFLICT(pubkey_hex, service) DO UPDATE SET
         tier=excluded.tier, status='pending', invoice_id=excluded.invoice_id,
         reserved_until=excluded.reserved_until, paid_until=NULL, grace_until=NULL,
         payment_ref=NULL, reminded_stage=NULL, updated_at=excluded.updated_at`,
    )
    .bind(args.pubkey, args.service, args.tier, args.invoiceId, args.reservedUntil, args.now, args.now)
    .run()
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
         invoice_id=NULL, reserved_until=NULL, grace_until=NULL, payment_ref=NULL,
         reminded_stage=NULL, updated_at=excluded.updated_at`,
    )
    .bind(args.pubkey, args.service, args.tier, args.paidUntil, args.now, args.now)
    .run()
}

/**
 * Attacca l'invoice di rinnovo a una riga esistente (active/grace) SENZA toccare
 * status/paid_until: l'estensione la applica settle al pagamento. Il tier del
 * rinnovo viaggia nell'externalId, non lo si scrive qui (come per NIP-05).
 */
export async function setEntitlementRenewalInvoice(
  db: D1Database,
  args: { pubkey: string; service: Service; invoiceId: string; now: number },
): Promise<void> {
  await db
    .prepare('UPDATE entitlements SET invoice_id = ?, updated_at = ? WHERE pubkey_hex = ? AND service = ?')
    .bind(args.invoiceId, args.now, args.pubkey, args.service)
    .run()
}
