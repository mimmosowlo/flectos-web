# Contratto NIP-05: policy nomi e catalogo

`shared/nip05-policy.json` è l'unica fonte mantenuta a mano per lunghezze,
pattern ASCII, nomi riservati, prezzi e durate della registrazione. Valori
commerciali invariati: 2.500 sat/365 giorni, 10.000 sat/5×365 giorni,
30.000 sat/lifetime. La versione iniziale è `2026-10-21.1`, schema 1.

Il server usa il dataset in `names.ts`, `lightning.ts` e `lifecycle.ts`;
`GET /api/nip05/policy` pubblica lo stesso oggetto con cache HTTP di 300 secondi.
La validazione e l'importo della fattura server restano definitivi: il controllo
pubblico dei nomi non può promettere che un nome sia ancora prenotabile.

Web e Android validano lo schema ricevuto, le soglie numeriche, i prezzi,
le durate, gli ID duplicati e il pattern. Uno schema non supportato non viene
interpretato parzialmente. I tier nuovi sconosciuti possono essere conservati
nel catalogo ma non vengono offerti da client che non ne conoscono le label;
un catalogo senza alcun tier conosciuto è rifiutato. Un tier mancante non viene
presentato con un prezzo inventato.

Entrambi i client tentano il caricamento del server; in caso di errore usano
l'ultima policy valida salvata, oppure il fallback incorporato. La UI espone la
versione del fallback e un comando di aggiornamento; con fallback non dichiara
un nome disponibile. Rimane possibile chiedere una fattura al server usando il
formato valido locale: il server ricontrolla disponibilità e prezzo. Un lookup
malformato o fallito non viene trasformato in disponibilità.

Gli importi già restituiti nelle fatture non vengono aggiornati caricando una
policy nuova. La migrazione D1 0024 e il percorso di creazione registrano ora
importo/tier/durata originali, immutabili, e il settlement usa lo snapshot.
Le fatture anteriori senza prova restano `legacy_unknown`: non vanno reinterpretate
con il catalogo corrente. Prima del rilascio seguire l'inventario e il recupero
verificato descritti in [INVOICE-TERMS-ROLLOUT.md](INVOICE-TERMS-ROLLOUT.md).

## Generazione e controllo

Dopo una modifica deliberata al dataset, incrementare `version` ed eseguire:

```
node scripts/sync-nip05-policy.mjs
node scripts/sync-nip05-policy.mjs --check --android-repo '/percorso/flectos-android'
```

Il generatore non contiene liste/prezzi propri. Copia il JSON negli asset
Android, produce il fallback Kotlin dallo stesso contenuto e registra versione
e SHA-256 in entrambi i repository. Il web importa direttamente il dataset.
Il comando `--android-repo` richiede quel checkout; il controllo web isolato
può verificare solo i propri artefatti quando l'altro repository non esiste.

Il workflow web esegue `npm run check:nip05-policy`. I test Android verificano
byte/digest, provenienza e uguaglianza tra asset JSON e fallback Kotlin e sono
inclusi nel normale job di test. La verifica incrociata con entrambi i checkout
è il controllo di rilascio delle due copie: nessun CI isolato può dimostrare
che un repository privato non presente sia all'ultima revisione.

L'endpoint del catalogo può precedere i client. Il nuovo codice di pagamento
richiede invece la migrazione D1 0024 prima del rilascio.
Un client nuovo contro un backend senza endpoint usa il fallback dichiarato e
continua a sottoporre al server le prenotazioni effettive. Non è stato eseguito
alcun deploy.

## Prove e limiti

Test web: endpoint uguale al dataset server, liste/pricing/durate coerenti,
fixture aggiornata che cambia feedback/prezzi, schema sconosciuto e malformed,
cache/fallback e lookup fallito. Test Android: provenienza identica, parser,
nuovi riservati/prezzi e tier sconosciuti. Le interazioni visive e la cache su
un dispositivo reale richiedono ancora smoke test; la convalida dello schema
non prova l'assenza di ogni possibile differenza futura tra regex Java e JS.

Il polling Android usa ora il loop `pollNip05Payment`, testato su taken/unknown,
errori di rete, target di rinnovo, upgrade lifetime, timeout e cancellazione.
Il ViewModel traduce il timeout nel messaggio esistente; non è una misura di
latenza reale di phoenixd o una prova visiva dello schermo Android.
