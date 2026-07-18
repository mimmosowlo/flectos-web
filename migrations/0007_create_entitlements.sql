-- Entitlement pubkey-scoped per i servizi a pagamento generici (blossom, inbox,
-- push). Convive con `names` (NIP-05, tabella separata con la sua semantica di
-- scarsità): qui NON c'è pool/reclaim, la chiave è (pubkey, service) e la
-- scadenza significa semplicemente "accesso negato".
-- Spec: design interno Fase 0 (payment rail generico) §2.
--
-- 'backup' NON è un service: il backup consuma la quota 'blossom' (doc §3.2).
-- Ciclo di vita (rail condiviso pay/): reserve -> pending(+invoice) -> settle ->
-- active -> [grace] -> expired. Rinnovo = UPDATE della stessa riga (PK composta).
CREATE TABLE IF NOT EXISTS entitlements (
  pubkey_hex     TEXT    NOT NULL CHECK (length(pubkey_hex) = 64),
  service        TEXT    NOT NULL CHECK (service IN ('blossom','inbox','push')),
  tier           TEXT    NOT NULL,   -- id del tier nel registry pay/services.ts
  status         TEXT    NOT NULL CHECK (status IN ('pending','active','grace','expired')),
  paid_until     INTEGER,            -- epoch sec; lifetime => LIFETIME_SENTINEL (2100)
  grace_until    INTEGER,            -- scritto dalla maintenance quando active->grace
  invoice_id     TEXT,               -- paymentHash phoenixd in attesa (NULL quando saldato)
  payment_ref    TEXT,               -- ultimo paymentHash saldato (audit/idempotenza)
  reserved_until INTEGER,            -- TTL del pending (come names.reserved_until)
  reminded_stage INTEGER,            -- dedup reminder scadenza (soglie per-periodo dal registry)
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (pubkey_hex, service)
);
CREATE INDEX IF NOT EXISTS idx_ent_status         ON entitlements(status);
CREATE INDEX IF NOT EXISTS idx_ent_paid_until     ON entitlements(paid_until);
CREATE INDEX IF NOT EXISTS idx_ent_invoice        ON entitlements(invoice_id);
-- Il worker push interroga di continuo "tutte le pubkey con push attivo": senza
-- questo indice è full scan a ogni avvio del listener (spec, nota [Database]).
CREATE INDEX IF NOT EXISTS idx_ent_service_status ON entitlements(service, status);
