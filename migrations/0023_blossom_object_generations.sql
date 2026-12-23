-- Immutable physical keys fence delayed R2 deletes. Public addresses remain SHA-256.
-- Apply only with legacy Blossom writers/deleters drained; see rollout document.
CREATE TABLE blob_objects (
  object_key TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
  state TEXT NOT NULL CHECK(state IN ('staging','live','retired')),
  staging_pubkey TEXT,
  created_at INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  was_published INTEGER NOT NULL DEFAULT 0 CHECK(was_published IN (0,1))
);
CREATE INDEX idx_blob_objects_work ON blob_objects(state, next_attempt_at, object_key);
CREATE INDEX idx_blob_objects_staging_time ON blob_objects(created_at,object_key) WHERE state='staging';
CREATE INDEX idx_blob_objects_hash ON blob_objects(sha256, state);
CREATE INDEX idx_blob_objects_staging_owner ON blob_objects(staging_pubkey) WHERE staging_pubkey IS NOT NULL;
CREATE TABLE blob_heads (
  sha256 TEXT PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE REFERENCES blob_objects(object_key)
);
CREATE TABLE blob_gc_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
INSERT INTO blob_gc_meta(k,v) VALUES ('scan_cursor','');

-- Existing objects keep their exact R2 key, without copying ciphertext.
INSERT INTO blob_objects(object_key,sha256,state,created_at,was_published)
 SELECT sha256,sha256,'live',MIN(created_at),1 FROM blobs GROUP BY sha256;
INSERT INTO blob_heads(sha256,object_key) SELECT sha256,object_key FROM blob_objects;

CREATE TRIGGER blob_head_insert_guard BEFORE INSERT ON blob_heads BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM blob_objects WHERE object_key=NEW.object_key AND sha256=NEW.sha256 AND state='staging'
 ) THEN RAISE(ABORT,'blob generation is not publishable') END;
END;
CREATE TRIGGER blob_head_publish AFTER INSERT ON blob_heads BEGIN
 UPDATE blob_objects SET state='live',was_published=1 WHERE object_key=NEW.object_key;
END;
CREATE TRIGGER blob_head_update_guard BEFORE UPDATE ON blob_heads BEGIN
 SELECT CASE WHEN NEW.sha256<>OLD.sha256 OR NOT EXISTS (
   SELECT 1 FROM blob_objects WHERE object_key=NEW.object_key AND sha256=NEW.sha256 AND state='staging'
 ) THEN RAISE(ABORT,'blob replacement is not publishable') END;
END;
CREATE TRIGGER blob_head_replaced AFTER UPDATE ON blob_heads BEGIN
 UPDATE blob_objects SET state='retired',staging_pubkey=NULL,next_attempt_at=0,lease_token=NULL,lease_until=0
   WHERE object_key=OLD.object_key;
 UPDATE blob_objects SET state='live',was_published=1 WHERE object_key=NEW.object_key;
END;
CREATE TRIGGER blob_head_delete_guard BEFORE DELETE ON blob_heads WHEN EXISTS (
 SELECT 1 FROM blobs WHERE sha256=OLD.sha256
) BEGIN
 SELECT RAISE(ABORT,'blob generation still has owners');
END;
CREATE TRIGGER blob_head_retire AFTER DELETE ON blob_heads BEGIN
 UPDATE blob_objects SET state='retired',staging_pubkey=NULL,next_attempt_at=0,
   lease_token=NULL,lease_until=0 WHERE object_key=OLD.object_key;
END;
CREATE TRIGGER blob_owner_insert_guard BEFORE INSERT ON blobs BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM blob_heads h JOIN blob_objects o ON o.object_key=h.object_key
   WHERE h.sha256=NEW.sha256 AND o.state='live'
 ) THEN RAISE(ABORT,'blob ownership needs a live generation') END;
END;
CREATE TRIGGER blob_owner_no_move BEFORE UPDATE OF sha256 ON blobs WHEN NEW.sha256<>OLD.sha256 BEGIN
 SELECT RAISE(ABORT,'blob ownership cannot change hash');
END;
CREATE TRIGGER blob_last_owner_removed AFTER DELETE ON blobs WHEN NOT EXISTS (
 SELECT 1 FROM blobs WHERE sha256=OLD.sha256
) BEGIN
 DELETE FROM blob_heads WHERE sha256=OLD.sha256;
END;
CREATE TRIGGER blob_object_state_guard BEFORE UPDATE OF state ON blob_objects WHEN
 (OLD.state='retired' AND NEW.state<>'retired') OR
 (NEW.state='live' AND NOT EXISTS(SELECT 1 FROM blob_heads WHERE object_key=NEW.object_key)) OR
 (NEW.state<>'live' AND EXISTS(SELECT 1 FROM blob_heads WHERE object_key=NEW.object_key)) BEGIN
 SELECT RAISE(ABORT,'invalid blob generation transition');
END;
CREATE TRIGGER blob_object_delete_guard BEFORE DELETE ON blob_objects WHEN
 OLD.state<>'retired' OR EXISTS(SELECT 1 FROM blob_heads WHERE object_key=OLD.object_key) BEGIN
 SELECT RAISE(ABORT,'only retired unreferenced blob generations can be collected');
END;

-- Repair the old nontransactional aggregate from its durable ledger; subsequent
-- increments/decrements are atomic with the row and cannot be applied twice.
UPDATE blossom_meta SET v=COALESCE((SELECT SUM(size) FROM blob_billing WHERE is_free=1),0)
 WHERE k='free_bytes';
CREATE TRIGGER blob_billing_added AFTER INSERT ON blob_billing WHEN NEW.is_free=1 BEGIN
 UPDATE blossom_meta SET v=v+NEW.size WHERE k='free_bytes';
END;
CREATE TRIGGER blob_billing_removed AFTER DELETE ON blob_billing WHEN OLD.is_free=1 BEGIN
 UPDATE blossom_meta SET v=MAX(0,v-OLD.size) WHERE k='free_bytes';
END;
