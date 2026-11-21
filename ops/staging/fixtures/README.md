# Fixture sintetiche per lo staging

Due file SQL, applicabili in quest'ordine **solo** al D1 di staging
`a44d739d-d8ca-4e00-8a2f-9e0ad6e501bd`:

| File | Scopo |
|---|---|
| `010_staging_identities.sql` | sostituisce le pubkey reali seminate da 0002/0015 con chiavi sintetiche |
| `020_synthetic_invoice_cases.sql` | 8 casi fatture/crediti, tutti con hash e pubkey finti |

Nessuna chiave privata, nessun importo ricostruito. Le righe `legacy_unknown`
restano con `amount_sat`/`tier`/`duration_sec` NULL: è il punto del modello.

## Ordine obbligatorio

`020` va applicato **dopo** tutte le migrazioni e dopo `010`. Le righe di
`payment_reconciliation` che devono avere uno snapshot (`terms_source='created'`)
sono inserite **prima** della riga `names`/`entitlements` che le referenzia,
perché i trigger di 0020 usano `INSERT OR IGNORE` e il trigger
`immutable_invoice_terms` di 0024 non permette di aggiungere i termini dopo.

## Casi coperti

| Caso | Riga | Atteso |
|---|---|---|
| A — fattura nuova con snapshot | `alpha` / hash `1111…` | `terms_source='created'`, amount 21000, tier 1y, durata 31536000 |
| B — legacy con termini sconosciuti | `beta` / `2222…` | `legacy_unknown`, termini NULL, non accreditata |
| C — riferimento vivo senza riga di coda | `gamma` / `3333…` | riga di coda creata dal trigger e poi eliminata → `missing_queue_refs` |
| D — credito già registrato | `delta` / `4444…` | `credited_at` valorizzato + ricevuta NIP-05 |
| E — account cancellato | `5555…` | `account_deleted=1`, identificativi azzerati dal trigger privacy |
| F — fattura scaduta ancora referenziata | `epsilon` / `6666…` | nome in `grace` che referenzia una legacy non accreditata → **blocker** |
| G — orfano da classificare | `7777…` | `orphan_payments.resolved_at IS NULL` |
| H — rinnovo con crediti precedenti | entitlement `inbox` | `payment_ref` = credito vecchio `8888…`, `invoice_id` = nuovo `9999…` con snapshot |

## Risultato atteso del preflight

Sul dataset completo, `scripts/invoice-terms-preflight.mjs` deve restituire
**exit 1** (bloccato):

```json
{
  "legacy_total": 5,
  "legacy_pending": 1,
  "missing_queue_refs": 1,
  "legacy_uncredited": 2,
  "legacy_credited": 2,
  "open_orphans": 1
}
```

I blocker sono voluti: dimostrano che il preflight morde sui due casi che
impediscono il cutover (riferimento vivo senza coda, legacy non accreditata
ancora referenziata). Un exit 0 su un database con questi casi sarebbe un
difetto.

## Riproduzione locale

```sh
WEB="$PWD"                             # root web
RUN=/tmp/opencode/flectos-staging-local
mkdir -p "$RUN" && cd "$RUN"
# wrangler.toml locale con database_name flectos-staging-local-only-d1
# e migrations_dir assoluto verso "$WEB/migrations"
ln -sfn "$WEB/node_modules" node_modules
export XDG_CONFIG_HOME="$WEB/ops/staging/.runtime/xdg" WRANGLER_SEND_METRICS=false

"$WEB/node_modules/.bin/wrangler" d1 migrations apply flectos-staging-local-only-d1 --local
"$WEB/node_modules/.bin/wrangler" d1 execute flectos-staging-local-only-d1 --local --file "$WEB/ops/staging/fixtures/010_staging_identities.sql"
"$WEB/node_modules/.bin/wrangler" d1 execute flectos-staging-local-only-d1 --local --file "$WEB/ops/staging/fixtures/020_synthetic_invoice_cases.sql"
node "$WEB/scripts/invoice-terms-preflight.mjs" flectos-staging-local-only-d1 --local
```

Il collegamento `node_modules` serve a impedire che `npx` scarichi una versione
diversa di Wrangler: il preflight invoca `npx wrangler` e senza il link npx
installerebbe l'ultima release in cache, falsando la riproducibilità.

## Applicazione remota (solo staging)

```sh
cf d1 query a44d739d-d8ca-4e00-8a2f-9e0ad6e501bd --body @body.json
# body.json = {"sql": "<contenuto del file>"}
```

`cf d1 query --sql` non accetta un valore che inizia con un commento `--`:
usare `--body` con il JSON, come sopra.
