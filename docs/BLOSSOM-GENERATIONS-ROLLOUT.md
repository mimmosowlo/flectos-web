# Blossom: generazioni immutabili e pulizia riprendibile

Questa modifica richiede la migrazione **0023** e un rilascio coordinato. Non è
stata distribuita. Le migrazioni 0020–0022 del lotto precedente restano prerequisiti.

## Contratto e invarianti

Gli URL pubblici, gli hash SHA-256, gli ETag e l'autenticazione restano invariati.
I nuovi oggetti fisici R2 usano `objects/<sha256>/<uuid>`; `blob_heads` risolve
l'indirizzo pubblico. Il backfill mantiene le chiavi dei file già posseduti,
senza copiarli. Non esiste un fallback generico alle chiavi grezze: un oggetto
senza proprietà non deve tornare pubblico dopo la cancellazione.

Ogni upload registra un intento prima della scrittura R2. Dopo la verifica nativa
dell'hash, pubblicazione, proprietà e ledger di billing sono una transazione D1.
Il primo upload concorrente vince; i candidati superflui diventano lavoro di GC.
Un re-upload può riparare un oggetto mancante, sostituendo solo la generazione
precisa osservata come assente; conserva le proprietà esistenti.

La rimozione dell'ultimo proprietario ritira la generazione tramite trigger.
Solo quella chiave fisica può essere cancellata. Un timeout, un lease scaduto o
due esecuzioni sovrapposte non permettono di cancellare una generazione successiva.
Gli errori rimangono nel database con backoff; il billing si libera soltanto
dopo la pulizia delle generazioni pubblicate e in assenza di proprietari.

## Procedura di rilascio da provare prima in staging

1. Salvare un backup D1 e un inventario R2. Confrontare gli hash di `blobs` con
   gli oggetti esistenti. Inventariare separatamente le chiavi grezze R2 senza
   proprietà: la scansione automatica copre solo il nuovo prefisso `objects/`.
2. Sospendere **tutti** i vecchi upload, mirror, DELETE, cancellazione account,
   retention e relativi cron. Attendere o interrompere anche le operazioni R2
   già in corso. Verificare gli altri Worker o strumenti che scrivono nel bucket.
3. Applicare le migrazioni mancanti, inclusa 0023, con una finestra controllata.
   Su una copia realistica misurare durata, limiti D1 e spazio necessario: il
   backfill e il ricalcolo del ledger riguardano l'intero archivio.
4. Distribuire insieme i nuovi lettori e scrittori. Provare download legacy,
   nuovo upload, range, file condiviso, riparazione, cancellazione e retry GC.
   Riattivare le scritture e i cron soltanto dopo queste verifiche.
5. Osservare numero/età dei job `retired`, intenti `staging`, errori e avanzamento
   del cursore. Dimensionare frequenza dei cron e budget rispetto al carico.

**Rollback:** dopo il primo upload con chiave generazionale, il vecchio codice
non può essere rimesso in servizio da solo: i vecchi lettori cercano la chiave
grezza e i vecchi cancellatori ignorano le generazioni. Prima della riapertura
è possibile ripristinare il backup nella finestra ferma. Dopo la riapertura
servono un fix compatibile o un piano esplicito di conversione e riconciliazione
D1/R2; ripristinare solo D1 perderebbe le scritture successive al backup.

## Budget, recupero e limiti

- Retention: massimo 100 **righe di proprietà** per giro, con ricontrollo del
  rinnovo al momento della cancellazione. GC: 25 job, 25 intenti scaduti e una
  pagina di 25 chiavi per giro. Budget condiviso: 500 prenotazioni D1, 50 R2,
  15 secondi per iniziare nuovo lavoro. I trigger aggiungono lavoro SQL interno;
  questi valori non sono una misura di righe scansionate o di costo in fattura.
- Il limite temporale non interrompe una richiesta R2 già iniziata. I lease di
  120 secondi rendono recuperabile un processo interrotto; le chiavi immutabili
  rendono sicura una cancellazione che termina oltre il lease.
- Gli intenti incompleti scadono dopo un'ora. Se un put termina dopo la prima
  raccolta, il publisher scaduto non può pubblicare e la scansione persistente
  riscopre la chiave fisica. Un volume in crescita continua può allungare il
  ciclo della scansione: monitorare il backlog, senza assumere una SLA di pulizia.
- La cancellazione account revoca gli intenti esistenti e le proprietà in D1;
  restituisce `oggetti_cancellati: 0` perché la pulizia fisica è asincrona. Il
  lotto D1 dell'account continua a scalare con le sue righe: è un limite separato
  dalla GC R2. Il controllo quota concorrente resta la policy preesistente.
- GET iniziati prima di una cancellazione possono terminare; una rimozione
  definitiva o una perdita R2 fuori applicazione può produrre un 404.

## Verifica riproducibile

`functions/lib/__tests__/blobGenerations.test.ts` esegue le migrazioni e i trigger
reali su SQLite e controlla concorrenza, rinnovo durante retention, retry, lease
scaduto, put tardivo, rollback transazionale, riparazione e contratto HTTP.
I test dell'account coprono proprietà condivise e billing asincrono. Il registro
del lotto include anche il probe dei trigger nel runtime D1 locale. Queste
prove non sostituiscono la simulazione del cutover su un archivio di produzione.
