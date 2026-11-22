-- SOLO STAGING. Sostituisce le identità reali seminate dalle migrazioni storiche.
--
-- 0002_seed_root.sql e 0015_service_name.sql inseriscono le pubkey reali del
-- dominio flectos.com (root `_` e nome `servizio`). Su staging quei valori non
-- servono e non devono essere usati: qui vengono sostituiti con chiavi
-- sintetiche, palesemente finte, senza alcuna chiave privata corrispondente.
--
-- Applicare DOPO tutte le migrazioni e PRIMA delle fixture dei casi.
-- Idempotente: si può rieseguire senza effetti collaterali.

UPDATE names
   SET pubkey_hex = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
       updated_at = CAST(strftime('%s','now') AS INTEGER)
 WHERE name = '_';

UPDATE names
   SET pubkey_hex = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
       updated_at = CAST(strftime('%s','now') AS INTEGER)
 WHERE name = 'servizio';

-- Prova che la sostituzione è avvenuta: due righe, zero pubkey reali.
SELECT name, pubkey_hex
  FROM names
 WHERE name IN ('_','servizio')
 ORDER BY name;
