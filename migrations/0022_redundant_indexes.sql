-- Prefix lookups are covered by the composite primary keys. Invoice equality
-- is covered by the retained partial UNIQUE index from migration 0016.
-- Current invoice CAS writers also constrain the entitlement primary key.
DROP INDEX IF EXISTS idx_blobs_sha;
DROP INDEX IF EXISTS idx_push_pubkey;
DROP INDEX IF EXISTS idx_ent_invoice;
