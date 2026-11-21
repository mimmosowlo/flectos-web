# Preparazione e prova del cutover su staging

Questa cartella prepara un ambiente **locale e sintetico**. La creazione dei
file non prova che lo staging sia stato eseguito. Le fasi remote e i pagamenti
reali restano **NOT_EXECUTED** fino a esecuzione approvata e prove raccolte.
Non sono state create risorse Cloudflare né copiati dati o segreti reali.

Riferimenti di contratto: [fatture e migrazione 0024](../../docs/INVOICE-TERMS-ROLLOUT.md),
[generazioni Blossom e migrazione 0023](../../docs/BLOSSOM-GENERATIONS-ROLLOUT.md).
I vincoli di quei documenti restano applicabili.

## 1. Isolamento prima di avviare

- Usare solo identità, hash, fatture e blob sintetici. Nessun export reale in
  questo ambiente; un inventario reale richiede un passaggio separato approvato.
- Il file `wrangler.local.toml` identifica Pages, D1 e R2 con nomi sintetici
  distinti. I nomi dei binding `DB` e `BLOSSOM_BUCKET` restano quelli richiesti
  dal codice, ma le risorse associate sono esclusivamente locali (`remote=false`).
- Non usare configurazioni, file `.dev.vars`, `.env` o segreti di produzione.
  Verificare anche le variabili ereditate dal processo prima dell'avvio; non
  stampare valori segreti nei log. Avviare senza credenziali/provider Lightning,
  VAPID, account di servizio, TURN o URL cron/notify remoti.
- Nessun Worker Inbox o cron remoto è configurato da questi file. Per prove
  Inbox complete servono un Worker e Durable Objects separati e un piano locale
  esplicito: il runtime Pages qui sotto non li crea automaticamente.
- L'isolamento dei binding non isola da solo il client Nostr: il client conserva
  relay pubblici e un Inbox predefinito in `src/store/settingsStore.ts`. Per la
  prima verifica usare i soli endpoint loopback indicati sotto. Prima di aprire
  la SPA usare un profilo browser di prova, senza chiavi/estensioni personali,
  e un harness che blocchi rete esterna o configuri esplicitamente relay/Inbox
  locali; non autenticare l'identità reale per provare lo staging.
- Non usare `--remote`, `deploy`, `d1 create`, `r2 bucket create` o comandi contro
  risorse esistenti con la configurazione locale.

## 2. Avvio locale riproducibile

Eseguire dalla directory web
`/home/jacopo/Scaricati/Progetti Github/Flectos (progetto completo)/Sito web/flectos-web-0.1.0.e`.
Usare soltanto le dipendenze già installate; non aggiornare toolchain o pacchetti.

```sh
npm run build
mkdir -p ops/staging/.wrangler/state
mkdir -p ops/staging/.runtime/xdg
export XDG_CONFIG_HOME="$PWD/ops/staging/.runtime/xdg"
export WRANGLER_SEND_METRICS=false
node_modules/.bin/wrangler d1 migrations apply flectos-staging-local-only-d1 --local --config ops/staging/wrangler.local.toml --persist-to ops/staging/.wrangler/state
```

La directory di persistenza deve coincidere fra CLI D1 e Pages. Tutte le
migrazioni sono applicate soltanto al D1 sintetico; conservare l'output e
ricontrollare che il comando riporti l'esecuzione locale.

Pages dev richiede una configurazione dal nome standard e non accetta un
percorso arbitrario `--config`. Preparare la directory isolata **solo se i tre
percorsi destinazione non esistono già**; se esistono, controllarli prima di
riusarli, senza sovrascriverli automaticamente:

```sh
cp -n ops/staging/wrangler.local.toml ops/staging/wrangler.toml
ln -s ../../functions ops/staging/functions
ln -s ../../shared ops/staging/shared
cd ops/staging
../../node_modules/.bin/wrangler pages dev ../../dist --ip 127.0.0.1 --port 4189 --persist-to .wrangler/state
```

Il file standard resta dentro `ops/staging`, mai nella root web. Verificare nel
riepilogo iniziale i soli binding locali sintetici e l'indirizzo loopback.
Il piccolo `package.json` fornito in questa cartella è essenziale: Wrangler
cerca il package più vicino per collocare il Worker temporaneo. Senza quel
file potrebbe riprendere la configurazione e i binding della root web, pur
mostrando il nome Pages locale. Non basta controllare il solo nome del progetto:
devono comparire D1 `flectos-staging-local-only-d1`, R2
`flectos-staging-local-only-blossom` e `INVOICE_CREATION_PAUSED="1"`.
Se Wrangler rifiuta la configurazione, fermarsi e correggere la sola ricetta
locale; non tentare un'identità D1 reale come scorciatoia. Non pubblicare il
server con tunnel. La cartella `.wrangler`, i link e il file standard generato
sono materiale locale, non parte di una configurazione remota da distribuire.

Da un secondo terminale, nella directory web, eseguire la verifica automatica
`node ops/staging/check-pause.mjs`. Il bersaglio è fisso su loopback, porta
4189. A fine prova fermare Pages e rimuovere i soli collegamenti creati:

```sh
unlink ops/staging/functions
unlink ops/staging/shared
```

Prima di rimuoverli, controllare che siano ancora link a `../../functions` e
`../../shared`. Eseguire `npm test` dopo questa pulizia: Vitest segue il link
`functions` e altrimenti conterebbe due volte gli stessi test backend.

## 3. Pausa e drenaggio: cosa dimostrare

Con `INVOICE_CREATION_PAUSED=1` tutte e quattro le rotte devono rispondere
**503**, `error=INVOICE_CREATION_PAUSED`, `Retry-After: 120`, anche con body non
JSON e senza firma. Il controllo precede lettura body, DB e provider:

```sh
curl -i -X POST http://127.0.0.1:4189/api/entitlement/reserve --data 'not-json'
curl -i -X POST http://127.0.0.1:4189/api/entitlement/renew --data 'not-json'
curl -i -X POST http://127.0.0.1:4189/api/nip05/reserve --data 'not-json'
curl -i -X POST http://127.0.0.1:4189/api/nip05/renew --data 'not-json'
```

La pausa blocca anche free tier e riuso di una fattura pendente: è una finestra
di indisponibilità intenzionale delle quattro rotte. Non spegne webhook,
settlement e riconciliazione delle fatture già emesse. Non impedisce che una
fattura precedente venga pagata dopo la scadenza della UI.

**Il flag non protegge dai vecchi writer** che non lo leggono, né annulla una
richiesta già passata dal controllo. Prima del cutover reale occorre conoscere
tutti i writer: vecchi deployment Pages/Worker, invocazioni ancora in corso,
callback, strumenti operatore e processi esterni. Fermare la creazione di nuove
fatture anche su tali percorsi e attendere il completamento delle emissioni
già avviate; mantenere il percorso di settlement necessario al drenaggio.
Registrare versione e orario dell'ultima emissione di ciascun writer. Non
riaprire finché rimane un writer vecchio attivo o una richiesta non tracciata.

Per 0023 la pausa fatture **non basta**: fermare anche vecchi upload, mirror,
DELETE, cancellazioni account, retention/GC e operazioni R2 già in volo. La
riattivazione di questi percorsi deve essere coordinata con quella dei nuovi
lettori e scrittori, secondo il runbook Blossom.

## 4. Inventario legacy e criterio di riapertura

### Raccolta read-only prima o dopo 0024

Lo script `scripts/invoice-terms-inventory.mjs` rileva le colonne disponibili e
può raccogliere casi sia prima sia dopo 0024. Non modifica schema o dati, non
contatta il provider e non ricostruisce i termini mancanti. Richiede un file
di configurazione esplicito; il default è locale e il remoto richiede un flag
separato. La raccolta salva riferimenti di pagamento privati: non pubblicarli
come allegati a un report aperto.

Esempio dalla root web, sul solo D1 sintetico già preparato:

```sh
mkdir -p ops/staging/private
node scripts/invoice-terms-inventory.mjs --database flectos-staging-local-only-d1 --config ops/staging/wrangler.local.toml --local --persist-to ops/staging/.wrangler/state --out ops/staging/private/synthetic-inventory-01
```

La directory di output deve essere nuova; per un secondo passaggio usare un
nuovo nome e non cancellare/sovrascrivere la prova precedente. L'output è una
directory con permessi 0700, `summary.json` e `cases.jsonl` con permessi 0600.
Il dettaglio omette nomi, owner ed external ID, ma gli hash di pagamento restano
dati privati collegabili ad altre evidenze. Leggere `capabilities`, `blockers`,
`manualReviewRequired` e `consistency`, non soltanto l'ultimo messaggio stampato.

**Exit 0 significa raccolta completata, non via libera al cutover**; exit 2
significa raccolta fallita. Prima di 0024 `schema_before_or_incomplete_0024` è
atteso e non autorizza ad applicare la migrazione remota. Le pagine non sono uno
snapshot transazionale: un conteggio stabile non dimostra assenza di scritture.
Per decisioni operative serve il drenaggio dei writer e una raccolta coerente;
schema cambiato, conteggi cambiati o export incompleto richiedono nuova prova.

### Preflight di blocco dopo 0024

Usare l'inventario read-only adatto allo schema realmente presente. Il preflight
`scripts/invoice-terms-preflight.mjs` richiede lo schema fino a 0024: non usarlo
prima per dedurre che un database vecchio sia vuoto. Il suo default è remoto;
nelle prove locali passare sempre `--local`, dal contesto isolato corretto e con
la stessa persistenza dell'ambiente. Dopo aver preparato `wrangler.toml` come
al punto 2, eseguire dalla directory web:

```sh
cd ops/staging
node ../../scripts/invoice-terms-preflight.mjs flectos-staging-local-only-d1 --local
```

Wrangler trova qui il file standard e usa per default `.wrangler/state`, lo
stesso archivio indicato nei comandi di migrazione e avvio. Non presumere che un
comando lanciato dalla root web legga automaticamente la configurazione isolata.

Il preflight deve bloccare riferimenti vivi senza riga in queue e fatture
`legacy_unknown` non accreditate ancora referenziate da righe pending, active o
grace. Gli unknown senza riferimento vivo e gli orfani aperti restano casi da
classificare, anche se il solo exit code non blocca. Non interpretare
`resolved_at` della queue come prova di credito: la prova esatta è `credited_at`.

Non inventare importo, durata o lifetime dal catalogo attuale, da `receivedSat`
o dalla sola scadenza corrente. Le fatture storiche restano `legacy_unknown`;
un recupero one-shot richiede evidenza indipendente di **tutti** i termini
originali e digest della prova privata. In mancanza di prova, gestione manuale
del credito/rimborso, senza riassociare automaticamente identità cancellate.

Controllare separatamente crediti entitlement anteriori all'ultimo rinnovo
(il vecchio `payment_ref` corrente non ricostruisce l'intera storia), ricevute
NIP-05 storiche eventualmente generate da cancellazioni e fatture create prima
di una CAS fallita. Non eliminare queste righe solo per età o perché non furono
mostrate al client: conservano la possibilità di un pagamento tardivo.

Riapertura ammessa solo dopo: inventario classificato con decisione responsabile,
zero riferimenti vivi mancanti, zero legacy pendenti non gestite, nessun vecchio
writer, verifica dei nuovi snapshot e percorso di settlement disponibile.
Rimuovere la pausa in modo coordinato; osservare nuove fatture `terms_source=created`
e riconciliazione prima di cambiare prezzi o rimuovere definizioni operative tier.

## 5. Prove e raccolta evidenze

Salvare versione del working tree/hash dei file verificati, schema applicato,
configurazione priva di segreti, orari, comando, exit code e risultato atteso/
osservato. Un risultato storico non diventa una nuova esecuzione. Non conservare
chiavi private, token, identità reali o metadati di pagamento nei log pubblici.

| Prova | Accettazione | Stato iniziale |
|---|---|---|
| Pausa quattro rotte locali | 503/codice/Retry-After prima degli effetti | NOT_EXECUTED |
| Test automatici snapshot/settlement sintetici | Cambio catalogo non cambia offerta; legacy non attiva | NOT_EXECUTED |
| Schema 0023/0024 nel runtime D1 locale | Migrazioni, trigger, vincoli e inventario coerenti | NOT_EXECUTED |
| Pagamento pendente durante pausa | Settlement procede, nessuna nuova emissione | NOT_EXECUTED |
| Rinnovo finito/lifetime e webhook ripetuti | Durata snapshot, ownership e idempotenza | NOT_EXECUTED |
| Cancellazione account durante pagamento | Nessuna resurrezione, traccia finanziaria minimizzata | NOT_EXECUTED |
| Blossom locale condiviso/staging/GC | Ultimo owner, retry e generazioni rispettati | NOT_EXECUTED |
| Push oltre 200 device, errori e cron concorrente | Avanzamento senza starvation e dedup verificato | NOT_EXECUTED |
| Signer NIP-46 e rinnovo NIP-05 | Target prima della lista firmata, backoff/deadline | NOT_EXECUTED |
| Delete identità durante rebuild | Chiusura prima della delete e nessun dato ripristinato | NOT_EXECUTED |
| Copia realistica autorizzata D1/R2 su staging | Tempi/volumi/backlog e ripristino misurati | NOT_EXECUTED |
| Provider Lightning separato, webhook e importi reali | Approvazione, limite spesa, prova completa | NOT_EXECUTED |
| Android nativo/device, Windows CI | Risultati della versione effettiva candidata | NOT_EXECUTED |

Per la prima prova automatica sintetica, dalla **root web**, usare:

```sh
npm test -- functions/__tests__/invoiceCutover.test.ts functions/__tests__/invoiceTermsRegression.test.ts functions/__tests__/settlementConcurrencyRegression.test.ts
```

Senza provider configurato il runtime può emettere stub quando si toglie la
pausa. Queste emissioni non verificano né snapshot di fatture reali né callback
del provider. I test automatici sintetici usano un trasporto controllato; non
costituiscono un pagamento Lightning reale. Un provider locale simulato, se
necessario per nuove prove end-to-end, va predisposto e verificato separatamente.
Un provider remoto o pagamenti reali richiedono approvazione esplicita, valori
dedicati staging e limiti economici concordati prima della prima operazione.

## 6. Rollback e arresto della prova

In locale conservare gli artefatti di prova; fermare il server prima di
reinizializzare stato sintetico. Non eliminare automaticamente cartelle con dati
non riconosciuti e non usare un reset locale come ricetta per la produzione.

Per 0024 non esiste qui una migrazione inversa automatica: ripristinare soltanto
il vecchio codice non annulla snapshot, trigger o pagamenti già avvenuti. Prima
di riaprire occorre un backup verificato e coordinare ogni writer/settler. Dopo
nuovi pagamenti, un restore cieco può perdere crediti e creare doppi trattamenti;
servono un fix compatibile o una riconciliazione esplicita dei movimenti successivi.

Per 0023, dopo il primo upload generazionale i vecchi lettori/cancellatori non
sono compatibili con il nuovo layout. Prima della riapertura un ripristino va
provato nella finestra ferma; dopo la riapertura non basta ripristinare D1:
inventario/byte R2 e scritture successive devono essere riconciliati. Non
applicare DROP/rollback di schema o cancellazioni R2 per tentativi.

## 7. Dati operativi ancora mancanti

L'ispezione del repository non ha identificato un ambiente cloud staging
separato già configurato: i riferimenti esistenti a risorse/domini attivi non
devono essere copiati in questa configurazione. Non è stato verificato il
dashboard Cloudflare. La sessione non dispone di credenziali Cloudflare
esplicite nell'ambiente; questo non dimostra che non esista un login salvato.
L'eventuale verifica di file di autenticazione fuori dalla cartella del
progetto richiede prima l'approvazione dell'utente. Non cercare né stampare
credenziali come parte di questa ricetta.

Compilare [la scheda remota non eseguibile](REMOTE-STAGING.template.md) con:
risorse e domini staging dedicati, credenziali autorizzate, identità di tutti i
writer, stato/schema effettivi di D1, inventario R2, backup ripristinabile,
evidenze delle fatture legacy, provider di prova e responsabilità sui casi
finanziari. Finché mancano questi dati, non convertire la scheda in una
configurazione remota valida e non dichiarare completato il rilascio.
