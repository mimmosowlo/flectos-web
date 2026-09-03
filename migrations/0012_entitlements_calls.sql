-- Aggiunge 'calls' ai service ammessi in `entitlements` (chiamate voce/video
-- NIP-AC: sblocca il TURN Cloudflare — fallback e modalità "instrada sempre via
-- relay"). Registry: functions/lib/pay/services.ts.
--
-- SQLite non sa modificare un CHECK: va ricreata la tabella e ricopiati i dati.
-- Senza questa migrazione ogni reserve/renew su `calls` fallirebbe a runtime con
-- una violazione di CHECK, e il guasto si vedrebbe solo al primo acquisto —
-- cioè al primo utente pagante.
--
-- Niente BEGIN/COMMIT espliciti: D1 applica ogni migrazione nella propria
-- transazione, e un BEGIN annidato viene rifiutato. Lo stesso vale per le
-- PRAGMA. Il resto delle migrazioni di questo repo segue la stessa convenzione.
--
-- Verificata su SQLite 3.45 con dati preesistenti: righe preservate, 'calls'
-- accettato, servizi sconosciuti ancora rifiutati, quattro indici ricreati.

CREATE TABLE entitlements_new (
  pubkey_hex     TEXT    NOT NULL CHECK (length(pubkey_hex) = 64),
  service        TEXT    NOT NULL CHECK (service IN ('blossom','inbox','push','calls')),
  tier           TEXT    NOT NULL,
  status         TEXT    NOT NULL CHECK (status IN ('pending','active','grace','expired')),
  paid_until     INTEGER,
  grace_until    INTEGER,
  invoice_id     TEXT,
  payment_ref    TEXT,
  reserved_until INTEGER,
  reminded_stage INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (pubkey_hex, service)
);

INSERT INTO entitlements_new
  SELECT pubkey_hex, service, tier, status, paid_until, grace_until, invoice_id,
         payment_ref, reserved_until, reminded_stage, created_at, updated_at
  FROM entitlements;

DROP TABLE entitlements;
ALTER TABLE entitlements_new RENAME TO entitlements;

-- Gli indici seguono la tabella vecchia nel DROP: vanno ricreati identici a
-- 0007, altrimenti il worker push torna a fare full scan a ogni avvio.
CREATE INDEX IF NOT EXISTS idx_ent_status         ON entitlements(status);
CREATE INDEX IF NOT EXISTS idx_ent_paid_until     ON entitlements(paid_until);
CREATE INDEX IF NOT EXISTS idx_ent_invoice        ON entitlements(invoice_id);
CREATE INDEX IF NOT EXISTS idx_ent_service_status ON entitlements(service, status);
