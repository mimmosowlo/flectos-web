-- #18 (TOCTOU pagamento NIP-05): un invoice_id (paymentHash phoenixd) non deve
-- MAI essere legato a due nomi diversi. Indice UNIQUE PARZIALE: vincola solo gli
-- invoice in volo (invoice_id non-NULL); i nomi già saldati hanno invoice_id=NULL
-- e restano molteplici (SQLite conta i NULL come distinti, ma il predicato li
-- esclude comunque). Rende impossibile, a livello DB, che una race o un bug
-- assegni lo stesso pagamento a due prenotazioni.
--
-- L'idempotenza dell'attivazione è già garantita nel codice (settleByPaymentHash:
-- UPDATE ... WHERE name=? AND invoice_id=? poi invoice_id=NULL → una seconda
-- esecuzione, webhook ritentato o cron, non riapplica). Questo indice è la
-- barriera DB complementare.
--
-- Stesso vincolo utile su entitlements.invoice_id (Blossom/inbox a pagamento):
-- vedi 0007; qui restiamo sui nomi NIP-05 (target del finding).
CREATE UNIQUE INDEX IF NOT EXISTS idx_names_invoice_unique
  ON names(invoice_id) WHERE invoice_id IS NOT NULL;
