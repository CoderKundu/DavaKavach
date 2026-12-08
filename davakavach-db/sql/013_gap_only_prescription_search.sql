BEGIN;

-- Resume any searches that were waiting for a patient to approve another stop.
UPDATE prescription_searches SET advance_at = clock_timestamp() WHERE extra_until IS NOT NULL;
ALTER TABLE prescription_searches DROP COLUMN extra_until, DROP COLUMN pickup_limit;

CREATE INDEX prescription_pending_by_place ON hold_request_targets (place_id, offer_expires_at)
  WHERE status = 'pinged';

COMMIT;
