-- Audit log degli avvisi di scadenza NIP-05 effettivamente inviati.
-- Un record per ogni reminder che è uscito (almeno un relay ha accettato il
-- gift wrap). Serve all'operatore per vedere "cosa è partito, a chi, quando":
-- la mailbox cifrata dell'account di servizio NON lo mostra (nessuna self-copy).
-- A differenza di names.reminded_stage (che tiene solo l'ultima soglia e viene
-- sovrascritto), qui la storia è completa e immutabile.
CREATE TABLE IF NOT EXISTS reminder_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  pubkey_hex   TEXT NOT NULL,
  stage        INTEGER NOT NULL,   -- soglia: 30 | 7 | 1 (giorni)
  days_left    INTEGER NOT NULL,   -- giorni reali alla scadenza al momento dell'invio
  expires_at   INTEGER NOT NULL,
  relays_ok    INTEGER NOT NULL,   -- quanti relay hanno accettato il wrap
  relays_tried INTEGER NOT NULL,   -- quanti relay sono stati tentati
  sent_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminder_log_sent_at ON reminder_log(sent_at);
CREATE INDEX IF NOT EXISTS idx_reminder_log_name    ON reminder_log(name);
