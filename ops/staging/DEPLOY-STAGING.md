# Deploy staging — procedura

**Stato: non pubblicato.** Questo documento descrive come si pubblicherebbe,
dopo approvazione. Nulla qui è stato eseguito.

## Perché non si lancia `wrangler` a mano

Due fatti verificati su questa macchina:

1. **Wrangler è autenticato su un altro account** (`sitopersonale@jm23`,
   `1ccdd356…`), non su Flectos. `cf` e Wrangler sono contesti diversi.
2. **Una config in una directory superiore può prevalere** sul `wrangler.toml`
   locale: verificato con un `wrangler.json` nel parent, nome di staging e UUID
   D1 di produzione — il TOML del figlio veniva ignorato, e il riepilogo mostrava
   comunque il nome staging.

Per questo il deploy passa da `deploy-staging.mjs`, che:

- impone `CLOUDFLARE_API_TOKEN` (dal CLI `cf`) e
  `CLOUDFLARE_ACCOUNT_ID=e73728…`;
- materializza la configurazione in una directory temporanea **fuori dal repo**
  (`/tmp/flectos-staging-deploy-*`), dove nessuna directory antenata contiene
  `wrangler.*`;
- esegue il preflight e non prosegue se non è `GO`;
- senza `--confirm` si ferma dopo il preflight;
- dopo il deploy verifica che il deployment esista sul progetto.

## Prerequisito: Access

Prima di pubblicare, lo staging deve essere protetto. Piano e stato in
`ops/staging/access/README.md`: due applicazioni (host principale e preview) con
una policy riutilizzabile dedicata, identità da confermare. La creazione delle
risorse Access è un'azione separata e richiede approvazione; senza Access
applicato il deploy non va eseguito.

## Sequenza

```sh
# 0. Access: verifica del piano (sola lettura)
node ops/staging/access/verify-access.mjs --preflight

# 1. build di staging (flag di compilazione, inbox vuota, marcatura legata al bundle)
npm run build:staging

# 2. preflight + stop (nessun deploy)
node ops/staging/deploy-staging.mjs

# 3. deploy, solo con approvazione esplicita
node ops/staging/deploy-staging.mjs --confirm
```

## Cosa controlla il preflight (20 controlli, read-only)

Contesto (`cf` **e** Wrangler effettivo), progetto e ID, D1 per UUID e nome,
R2 privato, catena di config pulita, config risolta, assenza di identificativi di
produzione, variabili ammesse, segreti, link, artefatti, marcatura di staging,
**buildId dell'HTML uguale a quello della marcatura**, **service worker
compilato** (niente `self.__WB_MANIFEST`), freschezza ricorsiva dei sorgenti,
inbox iniziale vuota nel bundle, binding risolti da Wrangler con marker di
configurazione.

Prove negative registrate: build di produzione, marcatura manomessa, service
worker incompleto, build fallita (nessuna marcatura), config nel parent,
sorgente annidato toccato dopo la build, Wrangler su un altro account.

## Limiti noti

- L'accettazione delle app Access su `pages.dev` non è verificata.
- L'efficacia della protezione si prova solo dopo il deploy.
- Il progetto Pages staging ha ancora `compatibility_date 2026-10-23` lato
  Cloudflare finché il primo deploy applica `2026-05-18` dalla config.
- Worker Inbox e Durable Objects non esistono.
