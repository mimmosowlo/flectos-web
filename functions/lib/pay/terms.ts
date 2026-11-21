import { NIP05_POLICY } from '../../../shared/nip05Policy'
import { getTierDef, type Service } from './services'

export interface InvoiceTerms {
  payment_hash: string; service: string; pubkey_hex: string; name: string | null
  amount_sat: number | null; tier: string | null; duration_sec: number | null
  terms_source: string; account_deleted: number; credited_at?: number | null
}
export function purchaseTerms(service: Service | 'nip05', tier: string) {
  const def = service === 'nip05' ? NIP05_POLICY.tiers.find(t => t.id === tier) : getTierDef(service, tier)
  if (!def) throw new Error('Unknown invoice tier')
  return { amountSat: def.priceSat, durationSec: def.durationSec, tier }
}
export async function getInvoiceTerms(db: D1Database, hash: string): Promise<InvoiceTerms | null> {
  return db.prepare('SELECT * FROM payment_reconciliation WHERE payment_hash=?').bind(hash).first<InvoiceTerms>()
}
export function knownTerms(t: InvoiceTerms | null): t is InvoiceTerms & { amount_sat: number; tier: string } {
  return !!t && (t.terms_source === 'created' || t.terms_source === 'recovered_verified') && Number.isSafeInteger(t.amount_sat) && t.amount_sat! > 0 &&
    typeof t.tier === 'string' && !!t.tier && (t.duration_sec === null || (Number.isSafeInteger(t.duration_sec) && t.duration_sec > 0))
}
/** The invoice and its immutable offer are one D1 transaction. A rejected CAS
 * still retains the minted hash for late-payment/orphan reconciliation. */
export async function writeInvoice(db: D1Database, args: {
  hash: string; service: Service | 'nip05'; pubkey: string; name?: string; now: number
  terms: { amountSat: number; durationSec: number | null; tier: string }
}, mutation: D1PreparedStatement): Promise<number> {
  const results = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO payment_reconciliation
      (payment_hash,service,pubkey_hex,name,created_at,next_attempt_at,amount_sat,tier,duration_sec,terms_source)
      SELECT ?,?,?,?,?,?,?,?,?, 'created' WHERE ? NOT LIKE 'stub_%'`)
      .bind(args.hash,args.service,args.pubkey,args.name ?? null,args.now,args.now,
        args.terms.amountSat,args.terms.tier,args.terms.durationSec,args.hash),
    mutation,
  ])
  return results[1].meta.changes ?? 0
}
export function nip05Expiry(terms: InvoiceTerms, base: number): number | null {
  return terms.duration_sec === null ? null : base + terms.duration_sec
}

/** Operator-only primitive, deliberately not exposed through an HTTP endpoint.
 * Evidence must establish the ORIGINAL offer (receivedSat alone is not proof).
 * A SHA-256 reference identifies the private archived evidence, not its contents.
 * Returns 0 for already-known/deleted/credited invoices; never overwrites terms.
 */
export async function recoverInvoiceTerms(db: D1Database, args: {
  hash: string; amountSat: number; tier: string; durationSec: number | null
  proofSha256: string; now: number
}): Promise<number> {
  if (!Number.isSafeInteger(args.amountSat) || args.amountSat <= 0 || !args.tier ||
      (args.durationSec !== null && (!Number.isSafeInteger(args.durationSec) || args.durationSec <= 0)) ||
      !/^[0-9a-f]{64}$/.test(args.proofSha256)) throw new Error('Verified original invoice terms and evidence are required')
  const result = await db.prepare(`UPDATE payment_reconciliation
    SET amount_sat=?,tier=?,duration_sec=?,terms_source='recovered_verified',terms_proof_sha256=?,
        resolved_at=NULL,next_attempt_at=?,lease_token=NULL,lease_until=0
    WHERE payment_hash=? AND terms_source='legacy_unknown' AND account_deleted=0 AND credited_at IS NULL`)
    .bind(args.amountSat,args.tier,args.durationSec,args.proofSha256,args.now,args.hash).run()
  return result.meta.changes ?? 0
}
