-- Proprietà e accounting dei blob Blossom (Fase 1). I BYTE vivono su R2 (una
-- copia per SHA-256, content-addressed); questa tabella tiene chi possiede cosa
-- e la dimensione, per /list e per il conteggio quota per pubkey.
-- Spec: design interno Fase 1 (Blossom server) §3.
--
-- Un blob (stesso sha256) può avere PIÙ owner: R2 lo memorizza una volta, qui c'è
-- una riga per (sha256, pubkey). La quota di una pubkey = SUM(size) sulle sue righe.
-- Delete = rimuove la riga owner; l'oggetto R2 si GC quando sparisce l'ultimo owner.
-- I blob sono ciphertext E2EE: `type` è opaco (dichiarato dal client, non fidato).
CREATE TABLE IF NOT EXISTS blobs (
  sha256     TEXT    NOT NULL CHECK (length(sha256) = 64),
  pubkey_hex TEXT    NOT NULL CHECK (length(pubkey_hex) = 64),
  size       INTEGER NOT NULL,
  type       TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (sha256, pubkey_hex)
);
-- Accounting quota + /list per pubkey (owner).
CREATE INDEX IF NOT EXISTS idx_blobs_pubkey ON blobs(pubkey_hex);
-- Lookup owner di un dato blob (GC: esistono altri owner?) e retrieval.
CREATE INDEX IF NOT EXISTS idx_blobs_sha    ON blobs(sha256);
