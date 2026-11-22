# Scheda staging remoto — NON CONFIGURAZIONE ESEGUIBILE

Stato iniziale: **NOT_EXECUTED / BLOCCATO: dati operativi mancanti**.
Questo documento non è un file Wrangler e non contiene un comando di deploy.
Non sostituire automaticamente i campi con nomi o binding di produzione.

| Campo da confermare | Valore | Stato |
|---|---|---|
| Account Cloudflare dedicato/approvato e titolare dell'accesso | DA_FORNIRE | NOT_EXECUTED |
| Nome nuovo progetto Pages staging, distinto da produzione | DA_FORNIRE | NOT_EXECUTED |
| Dominio staging e protezione dell'accesso | DA_FORNIRE | NOT_EXECUTED |
| Nome e ID del D1 staging, senza binding verso D1 produzione | DA_FORNIRE | NOT_EXECUTED |
| Bucket R2 staging, senza binding verso R2 produzione | DA_FORNIRE | NOT_EXECUTED |
| Worker Inbox staging e Durable Objects separati | DA_FORNIRE | NOT_EXECUTED |
| Provider Lightning di prova e destinazione dei suoi webhook | DA_FORNIRE | NOT_EXECUTED |
| Limite economico, proprietario dei fondi e approvazione dei pagamenti | DA_FORNIRE | NOT_EXECUTED |
| Segreti dedicati staging e responsabile della loro gestione | DA_FORNIRE | NOT_EXECUTED |
| Endpoint cron/notify/tick staging e finestra di attivazione | DA_FORNIRE | NOT_EXECUTED |
| Eventuali relay di prova, signer NIP-46 e device dedicati | DA_FORNIRE | NOT_EXECUTED |
| Backup ripristinabile, inventario R2 e finestra di fermo | DA_FORNIRE | NOT_EXECUTED |
| Tutti i vecchi writer/settler e responsabile del loro arresto | DA_FORNIRE | NOT_EXECUTED |
| Responsabile delle decisioni legacy, ricevute ambigue e rimborsi | DA_FORNIRE | NOT_EXECUTED |

Creazione risorse, caricamento segreti, accesso ai dati reali, deployment,
migrazioni remote e pagamenti devono essere approvati separatamente su un
piano concreto. Prima di preparare una configurazione remota valida, verificare
indipendentemente account, ID D1, bucket, domini e destinazioni dei webhook.
Non usare il presente schema o il file locale come configurazione di produzione.
