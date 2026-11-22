-- Fair polling by device. A tick has a fixed device budget even when one user
-- owns many subscriptions. Devices selected for the same user share one scan.
CREATE TABLE push_poll_schedule (
  pubkey_hex TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  last_polled_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  PRIMARY KEY (pubkey_hex, endpoint)
);
CREATE INDEX idx_push_poll_due ON push_poll_schedule(last_polled_at, pubkey_hex, endpoint);
INSERT INTO push_poll_schedule(pubkey_hex,endpoint) SELECT pubkey_hex,endpoint FROM push_subs;
CREATE TRIGGER push_schedule_insert AFTER INSERT ON push_subs
BEGIN
  INSERT OR IGNORE INTO push_poll_schedule(pubkey_hex,endpoint) VALUES(NEW.pubkey_hex,NEW.endpoint);
END;
CREATE TRIGGER push_schedule_delete AFTER DELETE ON push_subs
BEGIN
  DELETE FROM push_poll_schedule WHERE pubkey_hex=OLD.pubkey_hex AND endpoint=OLD.endpoint;
END;
