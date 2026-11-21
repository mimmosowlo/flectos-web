# Invoice original terms and deletion — migration 0024

The immutable offer is `(service, tier, amount_sat, duration_sec)`, written in
one D1 batch with registration/renewal. `duration_sec = NULL` explicitly means
lifetime; a NULL duration with `terms_source='legacy_unknown'` means UNKNOWN,
not lifetime. New invoices have `terms_source='created'`. No absolute paid-until
is frozen: at settlement a finite renewal extends the current future expiry,
or starts at settlement time if it has expired. Provider received amount is
checked against the original amount, never against a future catalog.

This snapshots the financial offer, not the complete operational service
configuration. Removing a tier from sales no longer prevents settlement, but
runtime quotas still come from `getTierDef(service, row.tier)`. Keep compatible
operational definitions/aliases for paid tiers, or migrate those benefits
explicitly before deleting them. A passing removed-tier settlement test does
not prove preservation of every resource quota after a registry redesign.

The 0024 migration replaces the old 0018 receipt trigger additively: merely
clearing an active renewal invoice without changing tier/expiry is cancellation,
not credit. Account revocation also cannot create a credit receipt.

The queue is also an exact credit receipt (`credited_at`), independently of the
latest entitlement `payment_ref`. Existing current `payment_ref` values also
backfill an exact already-credited hash, without inventing historical terms;
its timestamp is the row's last update and is not an invoice issue-time proof. Triggers record credit atomically and close
an existing orphan only after actual credit. `resolved_at` in the QUEUE means
provider reconciliation was handled (including a recorded orphan), not proof
of successful credit. Outstanding money cases are `orphan_payments WHERE
resolved_at IS NULL`. Hash/received amount remain traceable until an operator
resolves the case; there is no automatic refund or reassignment policy.

## Release gate: inventory historical invoices

Apply all migrations through 0024 to isolated staging first. Migration 0024 is
additive and does not invent historical prices or periods. Old capture triggers
remain compatible, but any invoice created by an old writer remains unknown.
Pause invoice creation while coordinating payment writers/settlers for cutover.
**Do not release or change prices until the historical inventory is classified.**
No production migration/provider call has been executed by this change.

### Pause switch and preflight

Before changing a real schema, collect the read-only inventory with
`scripts/invoice-terms-inventory.mjs`. Unlike the post-0024 preflight below,
the inventory also supports the older schemas through 0019 and 0023 without
applying a migration. It defaults to local and requires an explicit database,
configuration and new private output directory. Remote access requires the
explicit `--remote` flag. See the [isolated staging runbook](../ops/staging/RUNBOOK-STAGING.md)
for the tested local recipe, privacy restrictions and remaining remote gates.

The inventory exports paginated cases and separate counters for live legacy
invoices, missing queue references, deleted accounts, open orphans and
unverified historical receipts. Historical receipt rows and current entitlement
payment references are evidence to classify, not independently verified payment
proofs. It never queries a provider, reconstructs terms, recovers an invoice or
changes data. Exit 0 means collection completed, **not release approval**.
The export is not a transactional snapshot: drain writers and investigate
changes; even stable counters cannot prove identical rows throughout collection.

Set `INVOICE_CREATION_PAUSED=1` in the Pages environment for the drain window.
`/api/entitlement/{reserve,renew}` and `/api/nip05/{reserve,renew}` return 503
with `INVOICE_CREATION_PAUSED` before creating a provider invoice. Webhooks,
cron reconciliation and settlement of invoices already issued continue to run.
Remove the variable only after the fleet has stopped minting with the old code.

The read-only preflight is:

```sh
node scripts/invoice-terms-preflight.mjs <d1-database-name> [--local]
```

It exits 1 when a `legacy_unknown` hash is still referenced by a
pending/active name or entitlement, or when a live name/entitlement invoice
reference has no `payment_reconciliation` row at all; that means the drain or
the integrity of the queue is incomplete. It prints uncredited legacy rows and
open orphans as warnings for manual classification. It never writes to D1.

Read-only inventory queries (operator access; do not put financial identities in
public logs):

```sql
SELECT terms_source, COUNT(*) AS invoices,
       SUM(credited_at IS NOT NULL) AS credited,
       SUM(resolved_at IS NULL) AS pending_lookup
FROM payment_reconciliation GROUP BY terms_source;

SELECT payment_hash, service, pubkey_hex, name, created_at,
       account_deleted, credited_at, next_attempt_at, attempts
FROM payment_reconciliation
WHERE terms_source='legacy_unknown' AND credited_at IS NULL
ORDER BY created_at, payment_hash;

SELECT payment_hash,received_sat,service,result,created_at
FROM orphan_payments WHERE resolved_at IS NULL ORDER BY created_at;
```

An old invoice cannot be reconstructed reliably from `receivedSat`: overpayment,
underpayment and fees do not prove the requested amount, and the current tier
catalog does not prove the originally purchased duration. Consult the original
invoice/provider metadata AND archived original offer/version; only evidence
establishing all original terms is sufficient. If no evidence exists, keep the
case unknown and resolve the financial claim manually. Missing rows predating
migration 0020 cannot be recovered from this database alone.

## Evidence-backed one-time recovery

`recoverInvoiceTerms` in `functions/lib/pay/terms.ts` is an operator primitive,
not a public endpoint. It requires explicit original amount, tier, duration
(including explicit NULL for proven lifetime) and the SHA-256 digest of private
archived evidence. There is no automatic catalog-based backfill.

Equivalent prepared SQL, to review on staging with a verified evidence file:

```sql
UPDATE payment_reconciliation
SET amount_sat = :original_amount_sat,
    tier = :original_tier,
    duration_sec = :original_duration_sec,
    terms_source = 'recovered_verified',
    terms_proof_sha256 = :private_evidence_sha256,
    resolved_at = NULL,
    next_attempt_at = :now_sec,
    lease_token = NULL,
    lease_until = 0
WHERE payment_hash = :payment_hash
  AND terms_source = 'legacy_unknown'
  AND account_deleted = 0
  AND credited_at IS NULL;
```

Check exactly one affected row and independently compare the proof. The trigger
rejects absent/invalid terms or proof and prevents later edits to the snapshot.
An application helper validates safe integers as well. The digest/reference is
operator metadata; private evidence is not stored in the public catalog or
account export. Actual credit still requires a fresh paid provider response,
matching ownership/invoice and a valid pending/renewable row. A replaced/expired
reservation is still an orphan requiring a manual decision. Recovery alone does
not mark an orphan resolved. Anonymous deleted-account cases are deliberately
excluded from automatic credit/recovery; retain their financial evidence for
manual claims without recreating the account or the original identity link.

## Account deletion and concurrent settlement

One D1 batch unlinks name/entitlement invoices, clears names' owner to the
64-zero sentinel required by the legacy schema, removes identity/external-id
from matching orphan rows and anonymizes the queue (`pubkey_hex=''`, `name=NULL`,
`account_deleted=1`). Historical NIP-05 credit receipts lose their name but keep
the payment hash. Financial amount/tier/duration are retained without identity.
The provider still holds its own external metadata; this does not purport to
anonymize a separate provider database.

Credit SQL checks that the queue is not marked deleted. The orphan insert checks
exact credit receipts atomically; a trigger strips identifiers even if a caller
read old data before deletion. A paid invoice discovered after deletion becomes
an anonymous outstanding orphan, never resurrects the account, and stays visible
in the operator inventory. Already credited invoices stay credited on repeats.
Anonymous hashes may remain linkable to original invoices held outside this
service; this is minimization of local identity links, not a claim that payment
references are irreversibly anonymous in every context. A separate operator
retention/refund policy is still required; no unsafe age purge is introduced.

## Bounded reconciliation and UI deadlines

At most 50 due rows per tick: up to 25 never-checked recent invoices, then oldest
due work, so fresh invoices get a lane while an old backlog still progresses.
Each invoice has a 120-second lease and retry backoff. Scheduling budget is 15
seconds; provider lookups abort after at most 5 seconds/the remaining budget.
The production HTTP adapter also applies a 10-second timeout, including response
body reads; no provider call is assumed permanently hung. An in-flight D1 write
may finish beyond the scheduling budget. Errors/timeouts never resolve invoices.
The NIP-05 settlement delegation reuses the verified provider response, avoiding
a second lookup with potentially different state.

Both renewal endpoints now return `reserved_until = request_now + 900`, matching
the requested invoice TTL. The provider creates it slightly later, so this UI
stop deadline is conservative; a later genuine payment is still reconciled.
Stopping the UI poll is not proof an old invoice cannot ever be paid.

Tests use actual SQLite migrations/triggers and actual signed HTTP handlers
with a fake provider transport. Staging/provider integration, policy proof
inventory, and a clean coordinated deployment remain release requirements.
