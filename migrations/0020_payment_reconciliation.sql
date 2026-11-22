-- Invoice references outlive reservations: cleanup or a competing renewal must
-- not erase the only way for cron to discover a payment whose webhook was lost.
CREATE TABLE payment_reconciliation (
  payment_hash TEXT PRIMARY KEY NOT NULL,
  service TEXT NOT NULL,
  pubkey_hex TEXT NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  resolved_at INTEGER
);
CREATE INDEX idx_reconciliation_due ON payment_reconciliation(next_attempt_at, payment_hash)
  WHERE resolved_at IS NULL;
CREATE INDEX idx_reconciliation_owner ON payment_reconciliation(pubkey_hex);

INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,name,created_at)
  SELECT invoice_id,'nip05',pubkey_hex,name,updated_at FROM names
  WHERE invoice_id IS NOT NULL AND invoice_id NOT LIKE 'stub_%';
INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at)
  SELECT invoice_id,service,pubkey_hex,updated_at FROM entitlements
  WHERE invoice_id IS NOT NULL AND invoice_id NOT LIKE 'stub_%';

-- Triggers make capture atomic with every existing writer, including old code
-- during a rolling deploy. OLD also protects overwritten invoices and deletions.
CREATE TRIGGER names_queue_invoice_insert AFTER INSERT ON names
WHEN NEW.invoice_id IS NOT NULL AND NEW.invoice_id NOT LIKE 'stub_%'
BEGIN
  INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,name,created_at)
    VALUES(NEW.invoice_id,'nip05',NEW.pubkey_hex,NEW.name,NEW.updated_at);
END;
CREATE TRIGGER names_queue_invoice_update BEFORE UPDATE OF invoice_id ON names
BEGIN
  INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,name,created_at)
    SELECT OLD.invoice_id,'nip05',OLD.pubkey_hex,OLD.name,OLD.updated_at
    WHERE OLD.invoice_id IS NOT NULL AND OLD.invoice_id NOT LIKE 'stub_%';
  INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,name,created_at)
    SELECT NEW.invoice_id,'nip05',NEW.pubkey_hex,NEW.name,NEW.updated_at
    WHERE NEW.invoice_id IS NOT NULL AND NEW.invoice_id NOT LIKE 'stub_%';
END;
CREATE TRIGGER names_queue_invoice_delete BEFORE DELETE ON names
WHEN OLD.invoice_id IS NOT NULL AND OLD.invoice_id NOT LIKE 'stub_%'
BEGIN
  INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,name,created_at)
    VALUES(OLD.invoice_id,'nip05',OLD.pubkey_hex,OLD.name,OLD.updated_at);
END;
CREATE TRIGGER entitlements_queue_invoice_insert AFTER INSERT ON entitlements
WHEN NEW.invoice_id IS NOT NULL AND NEW.invoice_id NOT LIKE 'stub_%'
BEGIN
  INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at)
    VALUES(NEW.invoice_id,NEW.service,NEW.pubkey_hex,NEW.updated_at);
END;
CREATE TRIGGER entitlements_queue_invoice_update BEFORE UPDATE OF invoice_id ON entitlements
BEGIN
  INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at)
    SELECT OLD.invoice_id,OLD.service,OLD.pubkey_hex,OLD.updated_at
    WHERE OLD.invoice_id IS NOT NULL AND OLD.invoice_id NOT LIKE 'stub_%';
  INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at)
    SELECT NEW.invoice_id,NEW.service,NEW.pubkey_hex,NEW.updated_at
    WHERE NEW.invoice_id IS NOT NULL AND NEW.invoice_id NOT LIKE 'stub_%';
END;
CREATE TRIGGER entitlements_queue_invoice_delete BEFORE DELETE ON entitlements
WHEN OLD.invoice_id IS NOT NULL AND OLD.invoice_id NOT LIKE 'stub_%'
BEGIN
  INSERT OR IGNORE INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at)
    VALUES(OLD.invoice_id,OLD.service,OLD.pubkey_hex,OLD.updated_at);
END;
