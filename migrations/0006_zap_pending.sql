-- Zap request in attesa di pagamento, per poter emettere la zap receipt
-- (kind:9735) DOPO che l'invoice è stata saldata. phoenixd conserva solo
-- l'hash della description dell'invoice, non il testo: quindi il zap request
-- va persistito qui al momento del callback e riletto sul webhook di settle.
--
-- Ciclo di vita: INSERT sul callback (se c'è il parametro `nostr`), UPDATE
-- receipt_sent=1 quando almeno un relay ha accettato la receipt. Le righe non
-- pagate scadono e vengono ripulite (housekeeping nel callback).
CREATE TABLE IF NOT EXISTS zap_pending (
  payment_hash TEXT PRIMARY KEY,      -- hash dell'invoice phoenixd (hex lowercase)
  zap_request  TEXT NOT NULL,         -- JSON grezzo dell'evento kind:9734
  amount_msat  INTEGER NOT NULL,
  bolt11       TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  receipt_sent INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_zap_pending_created ON zap_pending(created_at);
