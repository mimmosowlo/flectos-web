-- Estende reminder_log per tracciare anche gli invii FALLITI, non solo i
-- riusciti. `outcome`='sent' (consegnato, almeno un relay OK) | 'failed'
-- (nessun relay ha accettato). `attempts` conta i ritentativi di una riga
-- 'failed' (una sola riga per name+stage, aggiornata ad ogni giro del cron).
-- Le righe 'failed' vengono rimosse quando l'invio poi riesce.
ALTER TABLE reminder_log ADD COLUMN outcome TEXT NOT NULL DEFAULT 'sent';
ALTER TABLE reminder_log ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_reminder_log_outcome ON reminder_log(outcome);
