# Verifica autenticata dello staging

**Procedura riutilizzabile + stato delle prove.** Le verifiche autenticate di
SPA e pausa sono state eseguite il 24 ottobre 2026 con
`operatore@example.com`; il **controllo Network completo** (WebSocket
e service worker) è ancora da eseguire con la procedura in `VERIFY-NETWORK.md`.
Nessuna credenziale, cookie o token va condiviso in chat: gli script non li
leggono e non li stampano.

## Stato delle prove

| Prova | Stato |
|---|---|
| SPA dietro Access | **eseguita**: `#root` popolato, titolo atteso |
| Fetch same-origin | **eseguita**: `200 application/json` |
| Pausa reserve/renew | **eseguita**: 4 × `503`, `Retry-After: 120`, `INVOICE_CREATION_PAUSED` |
| Host di produzione (Resource Timing + hook) | **eseguita**: nessuno osservato nella cattura disponibile |
| WebSocket e traffico service worker | **da eseguire** (`VERIFY-NETWORK.md`) |
| Identità non autorizzata | **da eseguire** (serve un secondo account Access) |

> Le evidenze 503/200 sono state raccolte con la **versione precedente** dello
> snippet. I valori restano validi; per la riproducibilità conviene rieseguire
> lo snippet aggiornato, che include `quando`, `origin` e `buildId` e valida
> l'origine prima di qualunque richiesta.

## Aggiornamento del verificatore (24 ottobre 2026)

- **guardia di origine prima della rete**: su host non ammesso zero richieste e
  hook non installati;
- **normalizzazione input** per `fetch`/XHR/WebSocket/EventSource/`sendBeacon`:
  stringhe, `URL`, `Request`;
- **ripristino** delle API con i riferimenti originali (incluso `sendBeacon`);
- **21 test** del gate (più 12 delle guardie Access).

## Cosa NON è ancora verificato

Le verifiche anonime hanno dimostrato che Access intercetta host principale,
preview, path arbitrari e `/api/*`. Restano da provare **dopo il login**:

1. la SPA si carica e resta utilizzabile dietro Access;
2. le chiamate same-origin del browser non vengono bloccate;
3. le quattro rotte in pausa rispondono **503 `INVOICE_CREATION_PAUSED`** con
   `Retry-After: 120`;
4. il client non contatta `flectos.com` né `inbox.flectos.com` — verificato solo
   parzialmente: Resource Timing e hook live non coprono WebSocket preesistenti
   e traffico del service worker (vedi `VERIFY-NETWORK.md`);
5. un'identità **non** autorizzata viene bloccata.

## Opzione A — script con browser (consigliata)

```sh
# dalla root web
node ops/staging/access/verify-browser.mjs
```

- apre una finestra Chromium **temporanea** (profilo usa-e-getta);
- attende che l'utente completi il login Access (default 5 minuti, `--timeout`);
- esegue i controlli nella sessione autenticata;
- scrive il report in `ops/staging/private/verify-browser-*.json` (0600), con il
  solo booleano `cookieAccess`, mai il valore del cookie.

## Opzione B — console del browser

Dopo il login, apri la console su `https://flectos-staging.pages.dev` e incolla
`ops/staging/access/verify-console.js`. Restituisce un JSON con soli stati e
codici. È utile se preferisci non lanciare processi.

## Risultati attesi

| Controllo | Atteso |
|---|---|
| SPA | `#root` con nodi, titolo dell'app, nessun loop di redirect |
| `GET /api/push/vapid-public` | `200`, `application/json` (non HTML di Access) |
| `POST` sulle 4 rotte reserve/renew | `503`, header `retry-after: 120`, body con `INVOICE_CREATION_PAUSED` |
| Host contattati | nessuno tra `flectos.com`, `*.flectos.com`, `inbox.flectos.com` |
| Identità non autorizzata | blocco Access (prova manuale con un altro account) |

La pausa è deliberata: `INVOICE_CREATION_PAUSED=1` è una finestra di
indisponibilità delle quattro rotte, non un errore del deploy.

## Note

- I relay pubblici (`nos.lol`, `relay.damus.io`, `relay.primal.net`) non sono
  host di produzione Flectos: sono contattati dal client per il protocollo.
- L'ambiente `preview` del progetto staging è privo di binding: una preview su
  un branch diverso da `staging` non avrebbe `DB`/`R2`.
- Non usare questa sessione per test di scrittura su produzione: l'inbox di
  default nel bundle staging è vuota, ma verificare comunque la tabella degli
  host contattati.
