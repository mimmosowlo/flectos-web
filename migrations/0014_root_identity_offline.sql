-- Separazione dell'identità root `_@flectos.com` (RUNBOOK-compromissione-chiavi.md §0).
--
-- Fino al 2026-09-12 la riga `_` puntava alla stessa chiave che firma i
-- promemori sul server (FLECTOS_SERVICE_NSEC) ed era in ADMIN_PUBKEYS: un solo
-- secret online valeva tutti e tre i poteri. L'admin è già stato separato
-- (chiave C); qui si completa il quadro assegnando al root la chiave A,
-- generata offline e mai transitata su un server.
--
-- La A non firma nulla e non pubblica nulla: `_` è solo l'identificatore del
-- dominio in NIP-05. Per questo può stare offline — ruotarla però costa
-- comunicazione (ogni client che ha risolto la vecchia pubkey va ricondotto
-- alla nuova), quindi è la chiave meno rimpiazzabile delle tre.
--
-- I relay restano invariati: per NIP-05 sono solo un hint di discoverability,
-- mantenere la lista non espone nulla né impegna la chiave.

UPDATE names SET
  pubkey_hex = '9e767a63a1d3d471a16312132f3528aefec20e82dbb46d0f094ebd7684ebdbe3',
  updated_at = strftime('%s','now')
WHERE name = '_';
