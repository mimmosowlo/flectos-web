# Prova end-to-end del relay inbox

`inbox-e2e.mjs` fa il giro completo contro un Worker vero: sfida NIP-42,
autenticazione, REQ/EOSE, EVENT, broadcast live, CLOSE, rate-limit e tetto
alle sottoscrizioni.

Esiste per l'hibernation. Da quando il Durable Object usa
`state.acceptWebSocket()`, lo stato per-connessione non vive più in memoria
ma nell'attachment della socket: il typecheck non dice nulla su quel giro, e
un errore lì non si vede finché un utente non perde le sottoscrizioni o il
rate-limit smette di contare.

## Come si esegue

Il gate dell'entitlement legge il D1, quindi il database locale va popolato
prima — altrimenti l'EVENT viene rifiutato con `restricted: inbox non attivo`.

```sh
# 1. la pubkey usata dal test (chiave fissa, deterministica)
PK=$(node test/inbox-e2e.mjs 0 --pubkey)

# 2. entitlement attivo nel D1 LOCALE (non tocca la produzione)
npx wrangler d1 execute flectos-nip05 --local --command \
  "CREATE TABLE IF NOT EXISTS entitlements (pubkey_hex TEXT NOT NULL, service TEXT NOT NULL, tier TEXT NOT NULL, status TEXT NOT NULL, paid_until INTEGER, grace_until INTEGER, invoice_id TEXT, payment_ref TEXT, reserved_until INTEGER, reminded_stage INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (pubkey_hex, service));
   INSERT OR REPLACE INTO entitlements (pubkey_hex,service,tier,status,paid_until,created_at,updated_at)
   VALUES ('$PK','inbox','inbox_1y','active',4102444800,0,0);"

# 3. worker locale, in un terminale a parte
npx wrangler dev --port 8787 --local

# 4. la prova
npm run test:e2e
```
