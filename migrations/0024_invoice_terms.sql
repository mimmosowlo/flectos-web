-- No historical catalog can prove the original amount/duration of an invoice.
-- Existing rows (including captured rolling-deploy writers) stay legacy_unknown:
-- paid invoices with unknown terms are recorded for manual reconciliation.
ALTER TABLE payment_reconciliation ADD COLUMN amount_sat INTEGER;
ALTER TABLE payment_reconciliation ADD COLUMN tier TEXT;
ALTER TABLE payment_reconciliation ADD COLUMN duration_sec INTEGER;
ALTER TABLE payment_reconciliation ADD COLUMN terms_source TEXT NOT NULL DEFAULT 'legacy_unknown';
ALTER TABLE payment_reconciliation ADD COLUMN account_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payment_reconciliation ADD COLUMN credited_at INTEGER;
ALTER TABLE payment_reconciliation ADD COLUMN terms_proof_sha256 TEXT;
ALTER TABLE orphan_payments ADD COLUMN resolved_at INTEGER;
-- Unknown is not a snapshot. One explicit evidence-backed recovery is allowed;
-- afterwards the terms and proof are immutable, just like a newly minted offer.
CREATE TRIGGER immutable_invoice_terms BEFORE UPDATE OF amount_sat,tier,duration_sec,terms_source,terms_proof_sha256 ON payment_reconciliation
WHEN NOT COALESCE((
  (OLD.amount_sat IS NEW.amount_sat AND OLD.tier IS NEW.tier AND OLD.duration_sec IS NEW.duration_sec
   AND OLD.terms_source IS NEW.terms_source AND OLD.terms_proof_sha256 IS NEW.terms_proof_sha256)
  OR (OLD.terms_source='legacy_unknown' AND OLD.amount_sat IS NULL AND OLD.tier IS NULL
      AND OLD.duration_sec IS NULL AND OLD.terms_proof_sha256 IS NULL
      AND NEW.terms_source='recovered_verified' AND typeof(NEW.amount_sat)='integer' AND NEW.amount_sat>0
      AND length(NEW.tier)>0 AND (NEW.duration_sec IS NULL OR (typeof(NEW.duration_sec)='integer' AND NEW.duration_sec>0))
      AND length(NEW.terms_proof_sha256)=64 AND NEW.terms_proof_sha256 NOT GLOB '*[^0-9a-f]*')
),0)
BEGIN SELECT RAISE(ABORT, 'invoice terms are immutable'); END;
CREATE TRIGGER deleted_account_orphan_privacy AFTER INSERT ON orphan_payments
WHEN EXISTS (SELECT 1 FROM payment_reconciliation WHERE payment_hash=NEW.payment_hash AND account_deleted=1)
BEGIN UPDATE orphan_payments SET pubkey_hex=NULL,name=NULL,external_id=NULL,result='account_deleted' WHERE payment_hash=NEW.payment_hash; END;
DROP INDEX idx_reconciliation_due;
CREATE INDEX idx_reconciliation_fresh ON payment_reconciliation(created_at DESC,payment_hash) WHERE resolved_at IS NULL AND attempts=0;
CREATE INDEX idx_reconciliation_due ON payment_reconciliation(next_attempt_at,created_at,payment_hash) WHERE resolved_at IS NULL;

-- Existing payment_ref proves one exact historical credit, even when its
-- invoice_id was cleared before the reconciliation queue existed. Capture the
-- receipt, without pretending its original price/duration can be reconstructed.
INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at,credited_at,resolved_at)
 SELECT payment_ref,service,pubkey_hex,updated_at,updated_at,updated_at FROM entitlements
 WHERE payment_ref IS NOT NULL AND payment_ref NOT LIKE 'stub_%';

-- A renewable entitlement keeps only the latest payment_ref. Preserve exact
-- credit receipts, so old webhooks cannot become false orphans after a renewal.
UPDATE payment_reconciliation SET credited_at=(SELECT settled_at FROM nip05_settled_payments s WHERE s.payment_hash=payment_reconciliation.payment_hash)
 WHERE service='nip05' AND EXISTS(SELECT 1 FROM nip05_settled_payments s WHERE s.payment_hash=payment_reconciliation.payment_hash);
UPDATE payment_reconciliation SET credited_at=(SELECT updated_at FROM entitlements e WHERE e.payment_ref=payment_reconciliation.payment_hash)
 WHERE EXISTS(SELECT 1 FROM entitlements e WHERE e.payment_ref=payment_reconciliation.payment_hash);
CREATE TRIGGER entitlements_receipt AFTER UPDATE ON entitlements
WHEN NEW.status='active' AND NEW.invoice_id IS NULL AND OLD.invoice_id IS NOT NULL AND NEW.payment_ref=OLD.invoice_id
BEGIN UPDATE payment_reconciliation SET credited_at=NEW.updated_at,resolved_at=NEW.updated_at WHERE payment_hash=OLD.invoice_id;
UPDATE orphan_payments SET resolved_at=NEW.updated_at WHERE payment_hash=OLD.invoice_id; END;
CREATE TRIGGER names_invoice_receipt AFTER UPDATE ON names
WHEN (OLD.status IN ('pending','grace') OR OLD.tier IS NOT NEW.tier OR OLD.expires_at IS NOT NEW.expires_at)
 AND NEW.status='active' AND NEW.invoice_id IS NULL AND OLD.invoice_id IS NOT NULL AND OLD.status IN ('pending','active','grace')
BEGIN UPDATE payment_reconciliation SET credited_at=NEW.updated_at,resolved_at=NEW.updated_at WHERE payment_hash=OLD.invoice_id;
UPDATE orphan_payments SET resolved_at=NEW.updated_at WHERE payment_hash=OLD.invoice_id; END;

-- A cancelled renewal clears invoice_id without purchasing a new term. The
-- legacy exact-credit ledger must use the same actual-effect condition.
DROP TRIGGER names_record_settled_payment;
CREATE TRIGGER names_record_settled_payment AFTER UPDATE ON names
WHEN NEW.status='active' AND NEW.invoice_id IS NULL AND OLD.invoice_id IS NOT NULL
 AND OLD.status IN ('pending','active','grace')
 AND (OLD.status IN ('pending','grace') OR OLD.tier IS NOT NEW.tier OR OLD.expires_at IS NOT NEW.expires_at)
BEGIN INSERT OR IGNORE INTO nip05_settled_payments(payment_hash,name,settled_at)
 VALUES(OLD.invoice_id,NEW.name,NEW.updated_at); END;
