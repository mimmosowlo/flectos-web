INSERT OR IGNORE INTO names (
  name, pubkey_hex, status, tier, created_at, updated_at, relays_json
) VALUES (
  '_',
  '2aa4c1f671ef98c83362fc317e205ea5c73e0757b99147c7ff777abbcfae8baa',
  'active',
  'lifetime',
  strftime('%s','now'),
  strftime('%s','now'),
  '["wss://nos.lol","wss://relay.primal.net","wss://relay.damus.io"]'
);
