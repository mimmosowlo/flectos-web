-- Rete di sicurezza per gli incassi che non trovano la riga corrispondente
-- (FL-02, "perdita di sats pagati").
--
-- Il caso che la genera. phoenixd conferma un pagamento, ma la riga che lo
-- aspettava non lo riconosce più: l'invoice_id è stato sovrascritto da una
-- prenotazione successiva, oppure la riga è sparita (maintenance). Il webhook è
-- solo un trigger e non ci si fida del suo body: la verità è phoenixd, e
-- phoenixd dice "pagato". Prima di questa tabella quei sats sparivano in
-- silenzio: attivazione mai avvenuta, nessuna traccia, nessuno che potesse
-- accorgersene e chiudere il caso.
--
-- Una riga per payment_hash: è la chiave naturale dell'incasso e rende
-- l'inserimento idempotente rispetto ai webhook ritentati (INSERT OR IGNORE).
--
-- RICONCILIAZIONE AUTOMATICA: NON implementata qui, di proposito. Chiudere un
-- orfano vuol dire accreditare denaro a una riga che nel frattempo è cambiata (o
-- non esiste più): è una decisione di policy, non una query. Il perché esteso
-- sta nel TODO di functions/lib/pay/orphans.ts. Meglio un orfano registrato e
-- non ancora risolto che una riconciliazione approssimativa su denaro.
CREATE TABLE IF NOT EXISTS orphan_payments (
  payment_hash TEXT PRIMARY KEY NOT NULL,
  received_sat INTEGER NOT NULL,
  external_id  TEXT,            -- flectos:<service>:... quando phoenixd lo riporta
  service      TEXT,            -- dedotto dall'externalId: 'nip05' o service generico
  pubkey_hex   TEXT,            -- rail generico: la pubkey attesa
  name         TEXT,            -- NIP-05: il nome atteso
  tier         TEXT,            -- tier richiesto dall'externalId
  result       TEXT NOT NULL,   -- esito del settle che l'ha scartato (ignored/unknown)
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orphan_created ON orphan_payments(created_at);
