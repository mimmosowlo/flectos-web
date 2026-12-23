-- Nome NIP-05 per la chiave di firma del servizio (B).
--
-- Da quando il root `_` punta alla chiave A (0014), la chiave che firma i
-- promemoria di scadenza e le ricevute zap (FLECTOS_SERVICE_NSEC) non ha più
-- un nome verificabile: arriverebbe come pubkey nuda, che è l'aspetto che
-- rende conveniente il phishing. `servizio@flectos.com` le restituisce
-- un'identità coerente col suo ruolo reale.
--
-- Il nome è anche in RESERVED_NAMES (functions/lib/names.ts): non è
-- claimabile via API, si assegna solo da qui.
--
-- expires_at resta NULL: il cron dei promemoria seleziona solo i nomi con
-- scadenza, e il servizio non deve ricevere promemoria su se stesso.
-- I relay sono quelli da cui il server pubblica davvero i gift wrap.

INSERT OR IGNORE INTO names (
  name, pubkey_hex, status, tier, created_at, updated_at, relays_json
) VALUES (
  'servizio',
  '2aa4c1f671ef98c83362fc317e205ea5c73e0757b99147c7ff777abbcfae8baa',
  'active',
  'lifetime',
  strftime('%s','now'),
  strftime('%s','now'),
  '["wss://nos.lol","wss://relay.primal.net","wss://relay.damus.io"]'
);
