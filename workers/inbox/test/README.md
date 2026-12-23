# Prova end-to-end del relay inbox

## Regressioni aggiunte il 2026-10-20

`npm run test:query` verifica nel runtime workerd i limiti 0/1, l'unione
dei filtri, l'ordine a parità di timestamp, gli estremi inclusivi e il
proseguimento della ricezione live con limit 0.
`npm run test:cleanup` verifica autenticazione, scansione e cancellazione
selettiva. Entrambi sono ora inclusi nel workflow Inbox.

I test usano il titolare sintetico e il D1 locale preparati dal workflow,
come `test:e2e`. Eseguire query e cleanup prima di `test:f31`, che consuma
deliberatamente il budget di scrittura dell'inbox. Il test delle query oltre
2.100 righe vive nella suite Vitest del repository principale:
`functions/__tests__/inboxQueryRegression.test.ts`.

`inbox-e2e.mjs` fa il giro completo contro un Worker vero: sfida NIP-42,
autenticazione, REQ/EOSE, EVENT, broadcast live, CLOSE, rate-limit e tetto
alle sottoscrizioni.

Esiste per l'hibernation. Da quando il Durable Object usa
`state.acceptWebSocket()`, lo stato per-connessione non vive più in memoria
ma nell'attachment della socket: il typecheck non dice nulla su quel giro, e
un errore lì non si vede finché un utente non perde le sottoscrizioni o il
rate-limit smette di contare.

## Esito dell'esecuzione (2026-09-24): entrambe verdi

```
npm run test:e2e    → 9/9 controlli superati
  AUTH con challenge letta dall'attachment · REQ senza AUTH rifiutata (auth-required)
  REQ dopo AUTH → EOSE · EVENT accettato · l'evento torna sulla sottoscrizione live
  dopo CLOSE il live non arriva più · il rate-limit per-connessione scatta
  (finestra persistita nell'attachment) · il tetto alle sottoscrizioni scatta

npm run test:f31    → 160 inviati da 8 connessioni: 120 accettati,
                      40 rifiutati dal tetto PER-INBOX, 0 dal limite per-connessione
```

Erano l'ultima verifica mai eseguita del rimedio: il typecheck non dice niente su ciò che vive
nell'attachment della socket, ed è esattamente il pezzo che l'hibernation ha spostato.

**Cosa NON prova.** Ha girato contro `wrangler dev --local` (workerd e D1 in locale, sulla stessa
macchina), non contro Cloudflare: la logica dell'hibernation, i due tetti e il gate dell'entitlement
sono verificati; il comportamento del deploy in produzione (limiti di risorse, latenza, D1 vero) no.

## Nota per chi lo esegue: `WRANGLER_HOME` deve essere scrivibile

Se `~/.config` è in sola lettura (ambienti sandbox, container, CI con home non montata), `wrangler dev`
muore **dopo** aver stampato i binding, con:

```
EROFS: read-only file system, open '~/.config/.wrangler/registry/flectos-web'
```

Non è un errore del worker: è wrangler che vuole scrivere il proprio registro di configurazione.
Basta puntarlo dentro il progetto:

```sh
WRANGLER_HOME="$PWD/.wrangler/home" XDG_CONFIG_HOME="$PWD/.wrangler/home/xdg" \
XDG_CACHE_HOME="$PWD/.wrangler/home/cache" npx wrangler dev --port 8787 --local
```

(Lo stato locale di D1 e del Durable Object resta in `.wrangler/state`, che è già ignorato.)

## Come si esegue

Il gate dell'entitlement legge il D1, quindi il database locale va popolato
prima, altrimenti l'EVENT viene rifiutato con `restricted: inbox non attivo`.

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

## `inbox-f31.mjs`, il tetto per-inbox

Riproduce F-31: il rate-limit per-connessione si aggira aprendo più
connessioni. Il test ne apre 8, ognuna resta esattamente dentro il proprio
limite (20 eventi in 10 s), e insieme provano a scriverne 160, oltre il tetto
per-inbox di 120/minuto. I wrap sono firmati con chiavi **effimere**, come vuole
NIP-59: è per questo che una quota per-mittente non è applicabile e serve un
tetto condiviso nel Durable Object.

Esito atteso: 120 accettati, il resto rifiutato con `inbox troppo sollecitata`,
e **zero** rifiuti dal limite per-connessione, cioè la prova che da sole quelle
connessioni sarebbero passate tutte.

```sh
npx wrangler dev --port 8787 --local   # in un terminale
npm run test:f31
```

## Regressioni dell'audit del 17 ottobre 2026

Dal repository web, `npx vitest run functions/__tests__/inboxRegression.test.ts`
esegue la logica del Durable Object con SQLite reale: rifiuto per quota senza
eliminare lo storico, PURGE selettivo, scansione stabile dopo VACUUM, statistiche
e NOTICE solo autenticati, coda push finale persistita e retry dopo errore.
Il trasporto e gli alarm sono simulati: questo non misura il servizio Cloudflare.

Il protocollo di pulizia ora richiede una selezione esplicita:

- NIP-42 AUTH sulla stessa socket per tutti i verbi di lettura/pulizia.
- `["CLEANUP_SCAN", ""]` legge la prima pagina (massimo 16 wrap). Le successive
  usano il campo `cursor` della risposta; `done` indica la fine della scansione.
- `["PURGE", ["<event-id>", ...]]` elimina solo gli ID enumerati (massimo 256).
  Il vecchio `["PURGE"]` viene rifiutato.
- Il client decifra e preserva proprie copie, rubrica locale, gruppi e contenuti
  non classificabili; il server non tenta di riconoscerli dall'autore effimero.
- Quando i 64 MiB logici dei wrap sono esauriti, nuovi wrap vengono rifiutati
  con `full:`. Non esiste più eviction automatica. Il titolare autenticato
  riceve un NOTICE e vede l'avviso nell'app.

Le tabelle `pending_message_push` sono create nel DO all'avvio; non richiedono
una nuova migrazione della classe Durable Object. Le migrazioni D1 0018 e 0019
riguardano invece le Pages Functions (contabilità pagamenti e snapshot relay push)
e devono precedere la pubblicazione del relativo backend.

Il test locale `node test/inbox-cleanup.mjs 8787` verifica il nuovo protocollo
contro workerd reale: BUDGET/scansione solo autenticati, vecchio PURGE rifiutato,
scansione e cancellazione per ID che preservano tutti gli altri eventi. Usa lo
stesso entitlement sintetico preparato per `inbox-e2e.mjs`, nessun URL remoto.
