BEGIN;

ALTER TABLE places ADD COLUMN accepting_searches_until timestamptz;

CREATE TABLE prescription_searches (
  request_id uuid PRIMARY KEY REFERENCES hold_requests(id) ON DELETE CASCADE,
  origin geography(Point, 4326) NOT NULL,
  pickup_limit smallint NOT NULL CHECK (pickup_limit BETWEEN 1 AND 3),
  wave smallint NOT NULL DEFAULT 0 CHECK (wave BETWEEN 0 AND 3),
  advance_at timestamptz NOT NULL DEFAULT now(),
  extra_until timestamptz,
  offers_sent integer NOT NULL DEFAULT 0,
  attempts smallint NOT NULL DEFAULT 1
);
CREATE INDEX prescription_search_due ON prescription_searches (advance_at);
CREATE INDEX hold_requests_owner_created ON hold_requests (user_hash, created_at DESC);

ALTER TABLE hold_request_targets
  ADD COLUMN offer_id uuid UNIQUE,
  ADD COLUMN requested_codes int[],
  ADD COLUMN offered_codes int[],
  ADD COLUMN reported_packs jsonb,
  ADD COLUMN availability_expires_at timestamptz;
CREATE INDEX prescription_offers_by_place ON hold_request_targets (place_id, availability_expires_at)
  WHERE offer_id IS NOT NULL AND status = 'yes';
ALTER TABLE store_push_deliveries ADD COLUMN offer_id uuid;

ALTER TABLE holds ADD COLUMN prescription_search boolean NOT NULL DEFAULT false;
ALTER TABLE holds DROP CONSTRAINT holds_request_id_key;
CREATE UNIQUE INDEX legacy_holds_one_per_request ON holds (request_id) WHERE NOT prescription_search;
CREATE INDEX search_holds_by_request ON holds (request_id) WHERE prescription_search;
CREATE INDEX holds_active_by_place ON holds (place_id, expires_at) WHERE status = 'active';

CREATE TABLE prescription_hold_lines (
  request_id uuid NOT NULL REFERENCES prescription_searches(request_id) ON DELETE CASCADE,
  token text NOT NULL REFERENCES holds(token) ON DELETE CASCADE,
  drug_code int NOT NULL REFERENCES ja_products(drug_code),
  qty_packs smallint NOT NULL CHECK (qty_packs BETWEEN 1 AND 5),
  released_at timestamptz,
  released_by_store boolean NOT NULL DEFAULT false,
  PRIMARY KEY (token, drug_code)
);
CREATE UNIQUE INDEX prescription_line_one_hold ON prescription_hold_lines (request_id, drug_code)
  WHERE released_at IS NULL;

CREATE VIEW prescription_search_metrics AS
WITH per_search AS (
  SELECT r.id, r.created_at, s.offers_sent,
         min(h.created_at) AS first_hold_at, count(h.token) AS holds_count,
         count(*) FILTER (WHERE h.status = 'collected') AS collected_count,
         count(DISTINCT h.place_id) AS stores_count,
         count(DISTINCT h.place_id) FILTER (WHERE h.status = 'collected') AS collected_stores
  FROM prescription_searches s JOIN hold_requests r ON r.id = s.request_id
  LEFT JOIN holds h ON h.request_id = r.id AND h.prescription_search
  GROUP BY r.id, s.offers_sent
)
SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
       count(*) AS searches,
       count(first_hold_at) AS searches_with_hold,
       avg(extract(epoch FROM first_hold_at - created_at)) AS seconds_to_first_hold,
       sum(offers_sent) AS offers_sent,
       count(*) FILTER (WHERE stores_count > 1) AS split_searches,
       count(*) FILTER (WHERE stores_count > 1 AND collected_stores = stores_count
                        AND holds_count = collected_count) AS split_searches_collected
FROM per_search GROUP BY 1;

COMMIT;
