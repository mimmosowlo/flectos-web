-- Rate-limit generico a finestra scorrevole, condiviso fra endpoint.
--
-- Nasce da tre buchi che avevano la stessa forma e tre non-soluzioni diverse:
--   * /api/turn/credentials  — nessun limite, e ogni chiamata proxya verso
--     l'API a consumo di Cloudflare Realtime;
--   * /api/nip05/reserve     — nessun tetto alle prenotazioni `pending`, quindi
--     un nome resta bloccato 15 min per tutti e il blocco è ri-armabile;
--   * /api/lnurlp/callback   — non autenticato, e ogni hit crea una invoice
--     vera su phoenixd.
--
-- `blossom_upload_log` fa già questo lavoro ma solo per Blossom e solo
-- per-pubkey. Qui il soggetto è opaco (pubkey, IP, nome…) e il bucket separa
-- gli endpoint, così un limite non consuma il budget di un altro.
CREATE TABLE IF NOT EXISTS rate_limit_log (
  bucket  TEXT    NOT NULL,
  subject TEXT    NOT NULL,
  ts      INTEGER NOT NULL
);

-- L'ordine delle colonne segue la query: WHERE bucket = ? AND subject = ? AND ts >= ?
CREATE INDEX IF NOT EXISTS idx_rate_limit_log ON rate_limit_log(bucket, subject, ts);
