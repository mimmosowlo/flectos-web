# Controllo Network completo (WebSocket e service worker)

Il controllo da console (`verify-console.js`) copre **Resource Timing + hook
installati all'avvio**: non vede i WebSocket già aperti prima dell'esecuzione né
le richieste originate dal service worker. Per chiudere l'isolamento serve una
cattura dal pannello Network con ricarica.

Non serve condividere cookie, token o HAR: bastano i **nomi degli host**
contattati.

## Procedura (sessione già autenticata)

1. Apri `https://flectos-staging.pages.dev` e completa il login Access.
2. F12 → **Network**.
3. Attiva **Preserve log** e **Disable cache**.
4. Ricarica (Ctrl+R) e lascia lavorare l'app per ~30 secondi.
5. Filtro **WS**: annota gli host delle connessioni WebSocket.
6. Torna su **All**:
   - cerca `flectos.com` → deve essere assente;
   - controlla la colonna **Size/Initiator**: le voci con `(ServiceWorker)` sono
     il traffico del service worker;
   - annota gli host unici che restano.
7. (Opzionale) Apri una conversazione o le impostazioni e ripeti il punto 5-6:
   serve a esercitare i flussi, non solo l'avvio.

## Cosa riportare

Solo questo, in testo:

```
HTTP host unici: ...
WS host unici: ...
risposte servite da ServiceWorker: sì/no (quante)
richieste originate dal worker: visibili/non visibili
presenza di flectos.com / inbox.flectos.com: ...
```

## Service worker: due cose diverse

- **Risposta servita dal SW** = voce con `(ServiceWorker)` nella colonna
  Size/Initiator: il worker ha risposto a una richiesta della pagina.
- **Richiesta originata dal worker** = `fetch()` eseguito dentro il service
  worker (es. background sync, precache, aggiornamenti). Può avvenire in un
  contesto che il pannello Network della pagina non elenca.

Contare le voci `(ServiceWorker)` **non** dimostra la copertura delle seconde:
nel report vanno tenute separate.

## Atteso

- host `flectos-staging.pages.dev` (e `*.flectos-staging.pages.dev`);
- relay pubblici Nostr via `wss://` (es. `nos.lol`, `relay.damus.io`,
  `relay.primal.net`): sono terze parti del protocollo, non produzione Flectos;
- **nessun** host `flectos.com` o `inbox.flectos.com`.

Se compare un host di produzione: fermati e riportalo, senza proseguire con
altri test. Non è necessario esportare l'HAR.

## Perché non basta `prod=[]`

`performance.getEntriesByType('resource')` ha buffer limitati e non elenca i
WebSocket; inoltre la timeline del documento non descrive tutte le richieste
interne di un service worker
([Resource Timing](https://www.w3.org/TR/resource-timing/)). Quindi `prod=[]`
significa "nessun host di produzione nelle voci disponibili", non "nessun
traffico verso la produzione".

Lo script Playwright (`verify-browser.mjs`) cattura anche i WebSocket via
`page.on('websocket')`, ma il login Access in un browser automatizzato non è
stato completabile: per questo la chiusura passa dal browser dell'utente.
