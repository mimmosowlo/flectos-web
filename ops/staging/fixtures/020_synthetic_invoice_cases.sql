-- SOLO STAGING — casi sintetici per il modello fatture/crediti (0020/0024).
--
-- Ogni valore è finto: pubkey, payment hash, nomi. Nessun dato reale è stato
-- copiato e nessun importo/durata è ricostruito dal catalogo o dal ricevuto.
--
-- ORDINE IMPORTANTE: le righe in `payment_reconciliation` che devono portare
-- uno snapshot (`terms_source='created'`) vanno inserite PRIMA della riga
-- `names`/`entitlements` che le referenzia. I trigger di 0020 usano
-- INSERT OR IGNORE, quindi la riga già presente vince; il trigger di 0024
-- `immutable_invoice_terms` impedisce di aggiungere i termini dopo.
--
-- Casi coperti (vedi fixtures/README.md):
--   A  fattura nuova con snapshot .............. alpha / H1
--   B  fattura legacy con termini sconosciuti .. beta  / H2
--   C  riferimento vivo senza riga di coda ..... gamma / H3
--   D  credito già registrato .................. delta / H4
--   E  account cancellato ...................... H5
--   F  fattura scaduta ancora referenziata ..... epsilon / H6
--   G  orfano da classificare .................. H7
--   H  rinnovo con crediti precedenti .......... alice / H8 + H9

------------------------------------------------------------------ A: snapshot
INSERT OR IGNORE INTO payment_reconciliation
  (payment_hash, service, pubkey_hex, name, created_at, next_attempt_at, attempts,
   amount_sat, tier, duration_sec, terms_source)
VALUES
  ('1111111111111111111111111111111111111111111111111111111111111111',
   'nip05',
   'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
   'alpha',
   CAST(strftime('%s','now') AS INTEGER), 0, 0,
   21000, '1y', 31536000, 'created');

------------------------------------------------------------------ B: legacy
INSERT OR IGNORE INTO payment_reconciliation
  (payment_hash, service, pubkey_hex, name, created_at)
VALUES
  ('2222222222222222222222222222222222222222222222222222222222222222',
   'nip05',
   'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
   'beta',
   CAST(strftime('%s','now') AS INTEGER));

------------------------------------------------------------------ D: credito
INSERT OR IGNORE INTO payment_reconciliation
  (payment_hash, service, pubkey_hex, name, created_at, credited_at)
VALUES
  ('4444444444444444444444444444444444444444444444444444444444444444',
   'nip05',
   'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
   'delta',
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER));

INSERT OR IGNORE INTO nip05_settled_payments (payment_hash, name, settled_at)
VALUES
  ('4444444444444444444444444444444444444444444444444444444444444444',
   'delta',
   CAST(strftime('%s','now') AS INTEGER));

------------------------------------------------------------------ E: cancellato
INSERT OR IGNORE INTO payment_reconciliation
  (payment_hash, service, pubkey_hex, name, created_at, account_deleted)
VALUES
  ('5555555555555555555555555555555555555555555555555555555555555555',
   'nip05', '', NULL,
   CAST(strftime('%s','now') AS INTEGER), 1);

-------------------------------------------------------------------------- H: rinnovo
INSERT OR IGNORE INTO payment_reconciliation
  (payment_hash, service, pubkey_hex, created_at, credited_at)
VALUES
  ('8888888888888888888888888888888888888888888888888888888888888888',
   'inbox',
   'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER));

INSERT OR IGNORE INTO payment_reconciliation
  (payment_hash, service, pubkey_hex, created_at, next_attempt_at, attempts,
   amount_sat, tier, duration_sec, terms_source)
VALUES
  ('9999999999999999999999999999999999999999999999999999999999999999',
   'inbox',
   'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
   CAST(strftime('%s','now') AS INTEGER), 0, 0,
   21000, '1y', 31536000, 'created');

----------------------------------------------------- righe names / entitlements
INSERT OR IGNORE INTO names
  (name, pubkey_hex, status, tier, created_at, updated_at, reserved_until, invoice_id)
VALUES
  ('alpha',
   'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
   'pending', '1y',
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER) + 900,
   '1111111111111111111111111111111111111111111111111111111111111111');

INSERT OR IGNORE INTO names
  (name, pubkey_hex, status, tier, created_at, updated_at, expires_at)
VALUES
  ('delta',
   'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
   'active', '1y',
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER) + 31536000);

-- C: riferimento vivo, la riga di coda viene creata dal trigger e poi rimossa.
INSERT OR IGNORE INTO names
  (name, pubkey_hex, status, tier, created_at, updated_at, reserved_until, invoice_id)
VALUES
  ('gamma',
   'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
   'pending', '1y',
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER) + 900,
   '3333333333333333333333333333333333333333333333333333333333333333');

DELETE FROM payment_reconciliation
 WHERE payment_hash = '3333333333333333333333333333333333333333333333333333333333333333';

-- F: in grace, fattura legacy non accreditata ancora referenziata (BLOCKER).
INSERT OR IGNORE INTO names
  (name, pubkey_hex, status, tier, created_at, updated_at,
   expires_at, grace_until, invoice_id)
VALUES
  ('epsilon',
   'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
   'grace', '1y',
   CAST(strftime('%s','now') AS INTEGER) - 86400,
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER) - 86400,
   CAST(strftime('%s','now') AS INTEGER) + 604800,
   '6666666666666666666666666666666666666666666666666666666666666666');

-- H: entitlement attivo con credito precedente e nuovo rinnovo in volo.
INSERT OR IGNORE INTO entitlements
  (pubkey_hex, service, tier, status, paid_until, invoice_id, payment_ref,
   reserved_until, created_at, updated_at)
VALUES
  ('cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
   'inbox', '1y', 'active',
   CAST(strftime('%s','now') AS INTEGER) + 31536000,
   '9999999999999999999999999999999999999999999999999999999999999999',
   '8888888888888888888888888888888888888888888888888888888888888888',
   CAST(strftime('%s','now') AS INTEGER) + 900,
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER));

------------------------------------------------------------------ orfani
-- E: il trigger di 0024 azzera gli identificativi perché l'account è cancellato.
INSERT OR IGNORE INTO orphan_payments
  (payment_hash, received_sat, external_id, service, pubkey_hex, name, tier,
   result, created_at, resolved_at)
VALUES
  ('5555555555555555555555555555555555555555555555555555555555555555',
   5000, 'flectos:nip05:synthetic-deleted', 'nip05',
   'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
   'zeta', '1y', 'unknown',
   CAST(strftime('%s','now') AS INTEGER),
   CAST(strftime('%s','now') AS INTEGER));

-- G: orfano aperto, da classificare manualmente.
INSERT OR IGNORE INTO orphan_payments
  (payment_hash, received_sat, external_id, service, pubkey_hex, name, tier,
   result, created_at)
VALUES
  ('7777777777777777777777777777777777777777777777777777777777777777',
   3000, 'flectos:nip05:synthetic-orphan', 'nip05',
   'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
   'eta', '1y', 'ignored',
   CAST(strftime('%s','now') AS INTEGER));

------------------------------------------------------------------ riepilogo
SELECT 'names' AS tabella, COUNT(*) AS righe FROM names
UNION ALL SELECT 'entitlements', COUNT(*) FROM entitlements
UNION ALL SELECT 'payment_reconciliation', COUNT(*) FROM payment_reconciliation
UNION ALL SELECT 'orphan_payments', COUNT(*) FROM orphan_payments
UNION ALL SELECT 'nip05_settled_payments', COUNT(*) FROM nip05_settled_payments;
