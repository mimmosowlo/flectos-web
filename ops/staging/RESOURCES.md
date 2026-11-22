# Risorse remote di staging — create il 23 ottobre 2026

**Stato: PUBBLICATO su staging, protetto da Access.**
Deployment `cbe6fcc8-f1e8-4725-adb7-6d5b4e9e2147` (23 ottobre 2026) su
`flectos-staging.pages.dev`; binding staging applicati; Access attivo su host
principale e preview; verifiche non autenticate superate. Le prove con identità
richiedono un browser autenticato.
Questa è una scheda informativa, non una configurazione eseguibile.

| Campo | Valore verificato |
|---|---|
| Account | `e73728dbe06dbd9a0813e45e11a83b14` |
| Pages | `flectos-staging` |
| ID progetto Pages | `8a2d7cfb-5219-45b5-9786-aa96791d316f` |
| Sottodominio assegnato | `flectos-staging.pages.dev`; nessun sito ancora pubblicato |
| D1 | `flectos-nip05-staging` |
| UUID D1 staging | `a44d739d-d8ca-4e00-8a2f-9e0ad6e501bd` |
| Schema D1 | 24 migrazioni applicate (0001→0024); 22 tabelle; fixture sintetiche caricate |
| Fixture | 8 casi in `ops/staging/fixtures/`; identità root/servizio sostituite con chiavi finte |
| R2 | `flectos-blossom-staging` |
| Classe R2 | Standard |
| Posizione R2 | WEUR, giurisdizione default |
| Accesso pubblico R2 | Disabilitato; nessun dominio personalizzato |
| Binding / segreti Pages | Nessuno, sia Preview sia Production del nuovo progetto |
| Worker Inbox staging | Non creato |

Il database reale di produzione ha UUID
`d2aa6624-e036-4400-88d0-146c2d76133e`: **non usarlo per staging**.
Il bucket reale è `flectos-blossom`: **non usarlo per staging**.
La Preview del progetto Pages preesistente `flectos` condivide ancora quei due
binding con produzione. Le nuove risorse sono distinte e non ereditano binding.

L'utente ha approvato solo la creazione dei tre contenitori vuoti. Il seguito
dovrà definire binding esclusivamente staging, dati sintetici, protezione
dell'accesso, migrazioni, provider di prova e worker Inbox separato. Questa
scheda non autorizza un deploy o una migrazione del database reale.

Report e prove:
`audit-qualita-2026-10-20/prove/creazione-staging-2026-10-23/` nella root del
progetto completo. Credenziali e log operativi sono esclusi da Git sotto
`ops/staging/private/`.
