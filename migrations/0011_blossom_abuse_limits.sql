-- #21 anti-abuso Blossom: cap globale del free tier (backstop) + rate-limit
-- anti-churn per-pubkey. Complementano il free tier ridotto a 5MB e il trial a
-- pagamento (services.ts): quelli tolgono l'incentivo al Sybil, questi mettono i
-- tetti duri.

-- Contatore a riga singola: byte totali dei blob DISTINTI (per sha256) attribuiti
-- al free tier. Backstop: oltre il cap globale, niente nuovi upload free.
CREATE TABLE IF NOT EXISTS blossom_meta (
  k TEXT PRIMARY KEY,
  v INTEGER NOT NULL
);
INSERT OR IGNORE INTO blossom_meta (k, v) VALUES ('free_bytes', 0);

-- Classe di billing per blob DISTINTO: se contato nel pool free e la sua size,
-- così al GC (ultimo owner rimosso) si decrementa il contatore correttamente.
-- Una riga per sha256 (l'oggetto R2 è uno per hash, a prescindere dagli owner).
CREATE TABLE IF NOT EXISTS blob_billing (
  sha256  TEXT PRIMARY KEY CHECK (length(sha256) = 64),
  is_free INTEGER NOT NULL,
  size    INTEGER NOT NULL
);

-- Log upload per il rate-limit per-pubkey a finestra scorrevole (anti-churn).
CREATE TABLE IF NOT EXISTS blossom_upload_log (
  pubkey_hex TEXT    NOT NULL,
  ts         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_upload_log_pk_ts ON blossom_upload_log(pubkey_hex, ts);
