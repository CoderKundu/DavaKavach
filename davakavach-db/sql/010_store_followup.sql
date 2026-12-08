BEGIN;

ALTER TABLE holds DROP CONSTRAINT IF EXISTS holds_status_check;
ALTER TABLE holds ADD CONSTRAINT holds_status_check
  CHECK (status IN ('active', 'collected', 'expired', 'unfulfilled'));

ALTER TABLE hold_requests DROP CONSTRAINT IF EXISTS hold_requests_status_check;
ALTER TABLE hold_requests ADD CONSTRAINT hold_requests_status_check
  CHECK (status IN ('waiting', 'held', 'no_answer', 'not_in_stock', 'cancelled', 'unfulfilled'));

CREATE TABLE IF NOT EXISTS store_push_subscriptions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  place_id bigint NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL
);
CREATE INDEX IF NOT EXISTS store_push_by_place ON store_push_subscriptions (place_id);

CREATE TABLE IF NOT EXISTS store_push_deliveries (
  subscription_id bigint NOT NULL REFERENCES store_push_subscriptions(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES hold_requests(id) ON DELETE CASCADE,
  attempts integer NOT NULL DEFAULT 0,
  retry_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  PRIMARY KEY (subscription_id, request_id)
);

COMMIT;
