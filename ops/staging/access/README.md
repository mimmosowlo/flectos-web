# Protezione Access dello staging — piano pronto, NON applicato

**Stato: APPLIED_ACCESS_ONLY (23 ottobre 2026).** Policy e due applicazioni
create e rilette via API; **nessun deployment**. La protezione non è ancora
operativa su un servizio pubblicato e la sua efficacia resta da verificare
dopo il deploy.

## 0. Risorse create (approvate dall'utente)

| Risorsa | ID | Host / contenuto |
|---|---|---|
| Policy riutilizzabile | `0d70e28e-1505-4254-9970-3f6f56a32d8d` | `allow`, una email: `operatore@example.com` |
| App sito | `627616e7-5e11-40a0-8844-18bb0f68f219` | `flectos-staging.pages.dev` |
| App preview | `7fcd3996-363c-4e7e-bd02-11bd3feb680c` | `*.flectos-staging.pages.dev` |

IdP: `cloudflare` (id `f657513d-c93b-4a08-9624-24f652d96eca`), sessione 8h,
`auto_redirect_to_identity=true`, app launcher nascosto. Verifica
`verify-access.mjs --preflight`: **OK**. Idempotenza provata: una seconda
esecuzione ha riusato le tre risorse senza duplicati. Rollback disponibile in
anteprima (`--rollback`), eseguibile solo con `--confirm-rollback`.

## 1. Stato verificato il 23 ottobre 2026 (sola lettura)

| Voce | Valore |
|---|---|
| Account | `e73728dbe06dbd9a0813e45e11a83b14` (unico) |
| Progetto Pages | `flectos-staging`, id `8a2d7cfb-…d316f`, host `flectos-staging.pages.dev` |
| Deployment | **0** |
| App Access totali (prima di questa operazione) | 1: `openclaw.flectos.com` (estranea allo staging) |
| Policy Access | 2, entrambe `reusable`: `email mie`, `worker openclaw` |
| IdP | `cloudflare` (solo membri account), `onetimepin` |
| Gruppi | nessuno |
| Organizzazione | team domain `summer-heart-34e6.cloudflareaccess.com`, `deny_unmatched_requests=false` |
| Membri account | un solo indirizzo: `operatore@example.com` |

Conseguenza da tenere presente: `operatore-2@example.com` **non** è
membro dell'account, quindi l'IdP `cloudflare` (che ha
`restrict_to_account_members=true`) non lo farebbe entrare. Se entrambi gli
indirizzi saranno approvati, l'unico IdP utilizzabile è `onetimepin`.

## 2. Perché due applicazioni

Il toggle **Pages → Settings → Enable access policy** protegge **solo** le
preview, non `*.pages.dev`
([documentazione](https://developers.cloudflare.com/pages/configuration/preview-deployments/)).
Per coprire anche l'hostname del progetto bisogna aggiungere una seconda
applicazione con hostname esatto
([known issues](https://developers.cloudflare.com/pages/platform/known-issues/#enable-access-on-your-pagesdev-domain)).

| App | Dominio | Copre |
|---|---|---|
| `staging-site.access-app.json` | `flectos-staging.pages.dev` | URL canonico e tutte le rotte, `/api/*` incluse |
| `staging-preview.access-app.json` | `*.flectos-staging.pages.dev` | alias di deployment e di branch |

Nessuna delle due ha `overrides` di percorso, quindi Access non lascia passare
nessun path. Le API non hanno una protezione separata: sono dietro la stessa
applicazione.

## 3. Policy: una sola, riutilizzabile, dedicata

`staging-policy.template.json` → una policy `allow` con le sole email
confermate. Viene collegata **soltanto** alle due app staging; non si riusa
`email mie` (appartiene a `openclaw`) e non si tocca nessuna policy esistente.

Regole escluse per costruzione (validate dallo script):

- nessuna `bypass`, nessuna regola `everyone`, nessun `service_token`;
- nessun `destination override` con `behaviour=public`;
- nessuna esclusione di `/api/*`.

## 4. Identità: da confermare

`identities.json` **non esiste** ed è obbligatorio per applicare. Il formato è
in `identities.example.json` (esempio, non usato):

```json
{ "confirmed": true, "confirmedBy": "…", "confirmedAt": "…",
  "idp": "onetimepin", "emails": ["…"] }
```

Gli indirizzi proposti (`operatore@example.com`,
`operatore-2@example.com`) provengono da un'altra applicazione e **non
sono approvati**.

## 5. Applicazione e rollback

```sh
# sola lettura
node ops/staging/access/apply-access.mjs --status
node ops/staging/access/verify-access.mjs --preflight

# dry-run: mostra i corpi esatti, non scrive
node ops/staging/access/apply-access.mjs

# applicazione (richiede approvazione + identità confermate)
node ops/staging/access/apply-access.mjs --apply --confirm-access

# rollback: elimina SOLO gli ID registrati nello stato privato
node ops/staging/access/apply-access.mjs --rollback --confirm-rollback
```

Prima di qualunque operazione lo script verifica che il CLI `cf` sia
autenticato **sull'account atteso e su un solo account**; altrimenti si ferma
senza leggere né scrivere.

Idempotenza con confronto **stretto** (`guards.mjs`, condiviso con la verifica):
se policy e app equivalenti esistono vengono riusate, altrimenti lo script si
ferma. Non bastano somiglianze:

- la policy deve avere lo stesso insieme di regole `Include` — che sono in **OR**,
  quindi una regola in più allarga l'accesso — e `require`/`exclude` vuoti;
- l'app deve avere lo stesso IdP (non "uno qualsiasi"), una sola destinazione
  senza override, una sola policy collegata, stessa sessione.

Gli ID creati sono registrati in `ops/staging/private/access-state.json` (0600),
usato dal rollback; i flag `created` sopravvivono alle esecuzioni successive.

Il rollback non si fida del journal: prima di cancellare verifica che ogni app
esista nell'account e sia **interamente** nel perimetro — dominio e **tutte** le
destinazioni nel piano, una sola destinazione `public` uguale al dominio, nessun
override. Una sola destinazione esterna (es. `admin.flectos.com`) blocca tutto
prima della prima cancellazione. Verifica inoltre il nome della policy e che non
sia collegata ad app fuori perimetro. Con `--state` è
possibile passare un journal diverso, ma un journal di un'altra operazione
viene **rifiutato** senza cancellare nulla.

Guardie coperte da test eseguibili:

```sh
node --test ops/staging/access/guards.test.mjs
```

## 6. Verifica dopo il deploy (non eseguibile ora)

`verify-access.mjs --postdeploy https://flectos-staging.pages.dev
--confirm-network` esegue solo richieste **non autenticate** e solo se esiste
almeno un deployment. L'URL deve appartenere allo staging: qualunque host di
produzione o esterno viene rifiutato **prima** di fare rete. Il redirect è
valido solo se punta **esattamente** al team domain Access
(`summer-heart-34e6.cloudflareaccess.com`), non a un URL che lo contiene.

Le prove con identità restano manuali (richiedono un browser): autorizzata,
non autorizzata, host principale, host preview, `/api/*`, navigazione e fetch
same-origin della SPA, pausa fatture (`503 INVOICE_CREATION_PAUSED`),
isolamento da `flectos.com` e `inbox.flectos.com`.

## 7. Se Access rifiuta gli hostname `pages.dev`

Non si pubblica nulla per “provare”. In quel caso:

1. riportare richiesta e risposta API depurate;
2. valutare le alternative gratuite: percorso dashboard (toggle Pages) o
   creazione via API con `destinations`;
3. un hostname dedicato come `staging.flectos.com` resta **solo una proposta**:
   richiede DNS, dominio personalizzato e nuova approvazione.

L'esistenza di app e policy non prova che la protezione funzioni: serve la
verifica sull'hostname pubblicato.

## 8. Costi e limiti (documentazione ufficiale)

| Limite | Valore | Fonte |
|---|---|---|
| Applicazioni per account | 500 | [account limits](https://developers.cloudflare.com/cloudflare-one/account-limits/) |
| Policy riutilizzabili | 500 | ibid. |
| Applicazioni personalizzate, piano Free | 50 | ibid. |
| Regole per applicazione | 1.000 | ibid. |
| Domini per applicazione | 50 | ibid. |

Impronta di questa operazione: 1 policy + 2 app, con 1–2 identità. Le seat Zero
Trust si consumano al primo login; il numero di seat del piano non è stato
verificato via API (manca lo scope Billing Read) e resta dichiarato
dall'utente (piano Free). Nessun servizio a pagamento viene attivato.

## 9. Non verificato

- che l'API Access accetti la creazione di app su hostname `pages.dev`
  (il `--dry-run` non valida il dominio);
- l'efficacia della protezione e il comportamento della SPA dietro Access;
- il numero di seat disponibili nel piano.
