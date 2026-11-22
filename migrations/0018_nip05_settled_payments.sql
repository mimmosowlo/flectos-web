-- Il nome può essere rinnovato o riassegnato. Manteniamo la prova esatta
-- dell'accredito, atomicamente con l'UPDATE, senza dedurla dallo stato attuale.
CREATE TABLE nip05_settled_payments (
  payment_hash TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  settled_at INTEGER NOT NULL
);
CREATE TRIGGER names_record_settled_payment AFTER UPDATE ON names
WHEN NEW.status = 'active' AND NEW.invoice_id IS NULL
 AND OLD.invoice_id IS NOT NULL AND OLD.status IN ('pending', 'active', 'grace')
BEGIN
  INSERT OR IGNORE INTO nip05_settled_payments(payment_hash, name, settled_at)
  VALUES (OLD.invoice_id, NEW.name, NEW.updated_at);
END;
