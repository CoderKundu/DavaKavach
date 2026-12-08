BEGIN;
ALTER TABLE hold_request_targets
  ADD COLUMN IF NOT EXISTS offer_rank smallint,
  ADD COLUMN IF NOT EXISTS offer_expires_at timestamptz;
ALTER TABLE hold_request_targets DROP CONSTRAINT IF EXISTS hold_request_targets_status_check;
ALTER TABLE hold_request_targets ADD CONSTRAINT hold_request_targets_status_check
  CHECK (status IN ('queued', 'pinged', 'yes', 'not_in_stock', 'cancelled', 'timeout'));
CREATE UNIQUE INDEX IF NOT EXISTS hold_target_offer_rank
  ON hold_request_targets (request_id, offer_rank) WHERE offer_rank IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS hold_target_current_offer
  ON hold_request_targets (request_id) WHERE offer_rank IS NOT NULL AND status = 'pinged';
COMMIT;
