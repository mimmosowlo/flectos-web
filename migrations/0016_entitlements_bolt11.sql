-- Bolt11 dell'invoice pendente su `entitlements` (FL-02).
--
-- Perché serve. reserve coniava una invoice nuova a ogni richiesta e ne
-- sovrascriveva una precedente ancora in volo; la correzione riusa l'invoice
-- pendente quando `reserved_until` è ancora nel futuro. Per restituirla al
-- client però serve la stringa bolt11 (il QR e il link del wallet), che prima
-- viveva solo nella risposta HTTP e non veniva mai persistita: senza questa
-- colonna la ricarica della pagina non potrebbe ritrovare la STESSA invoice, e
-- il difetto di usabilità (l'invoice che cambia sotto i piedi) resterebbe.
--
-- La colonna non decide chi ha diritto a cosa: l'idempotenza dell'attivazione
-- resta in settle (WHERE ... AND invoice_id = ?). Qui si aggiunge solo il dato
-- da mostrare.
ALTER TABLE entitlements ADD COLUMN bolt11 TEXT;

-- Complemento a livello DB della guardia di idempotenza, come
-- idx_names_invoice_unique (0010) per NIP-05: un paymentHash non deve MAI
-- essere legato a due righe diverse. Indice parziale perché invoice_id è NULL
-- quando la riga è saldata (e SQLite conta i NULL come distinti, ma il
-- predicato li esclude comunque).
CREATE UNIQUE INDEX IF NOT EXISTS idx_ent_invoice_unique
  ON entitlements(invoice_id) WHERE invoice_id IS NOT NULL;
