-- Registrazioni Web Push per il gateway (Fase 3). Una pubkey può avere più device
-- (una subscription per endpoint del browser). Il push è VUOTO ("sveglia"): qui NON
-- c'è nulla del contenuto, solo il routing verso il device. Classe B (metadata).
-- Spec: design interno Fase 3 (push gateway) §3.1.
--
-- Dedup del cron-poll: `seen_ids` = JSON degli ultimi event id (kind:1059) per cui
-- si è già svegliato il device. Necessario perché il created_at dei gift wrap è
-- randomizzato (NIP-59), quindi non si può deduplicare per tempo.
CREATE TABLE IF NOT EXISTS push_subs (
  pubkey_hex   TEXT    NOT NULL CHECK (length(pubkey_hex) = 64),
  endpoint     TEXT    NOT NULL,   -- URL push del browser (opaco)
  p256dh       TEXT    NOT NULL,   -- chiave pubblica della subscription (Web Push)
  auth         TEXT    NOT NULL,   -- secret auth della subscription (Web Push)
  seen_ids     TEXT,               -- JSON array degli ultimi event id notificati (dedup)
  last_push_at INTEGER,            -- epoch dell'ultimo push inviato (housekeeping)
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (pubkey_hex, endpoint)
);
CREATE INDEX IF NOT EXISTS idx_push_pubkey ON push_subs(pubkey_hex);
