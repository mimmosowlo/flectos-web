CREATE TABLE push_relay_snapshots (
  pubkey_hex TEXT PRIMARY KEY,
  relays_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
