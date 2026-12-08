BEGIN;

ALTER TABLE prescription_searches
  ADD COLUMN queued_recovery_codes int[] NOT NULL DEFAULT '{}',
  ADD COLUMN active_recovery_codes int[] NOT NULL DEFAULT '{}';

CREATE TABLE prescription_checked_medicines (
  request_id uuid NOT NULL REFERENCES prescription_searches(request_id) ON DELETE CASCADE,
  place_id bigint NOT NULL REFERENCES places(id),
  drug_code int NOT NULL,
  PRIMARY KEY (request_id, place_id, drug_code)
);

COMMIT;
