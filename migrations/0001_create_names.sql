CREATE TABLE IF NOT EXISTS names (
  name           TEXT PRIMARY KEY NOT NULL,
  pubkey_hex     TEXT NOT NULL CHECK (length(pubkey_hex) = 64),
  status         TEXT NOT NULL CHECK (status IN ('pending','active','grace','revoked')),
  tier           TEXT CHECK (tier IN ('1y','5y','lifetime')),
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  reserved_until INTEGER,
  expires_at     INTEGER,
  grace_until    INTEGER,
  invoice_id     TEXT,
  relays_json    TEXT,
  revoked_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_names_pubkey   ON names(pubkey_hex);
CREATE INDEX IF NOT EXISTS idx_names_status   ON names(status);
CREATE INDEX IF NOT EXISTS idx_names_expires  ON names(expires_at);
CREATE INDEX IF NOT EXISTS idx_names_reserved ON names(reserved_until);
CREATE INDEX IF NOT EXISTS idx_names_grace    ON names(grace_until);
CREATE TABLE IF NOT EXISTS used_auth_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  used_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_used_auth_used_at ON used_auth_events(used_at);
