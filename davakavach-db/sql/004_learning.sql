-- 004_learning.sql — tables that let the database grow while the app is used.
-- Rule: AI output never goes straight into the reference tables. It lands here,
-- code validates it, and it is promoted only when the gate below passes.
-- Which medicine can replace which is NEVER learned here; that stays in salt_key rules.

-- 1. Prices seen in the wild (web search, strip photo, store) ------------------
CREATE TABLE price_observations (
  id              bigserial PRIMARY KEY,
  salt_key        text NOT NULL,
  brand_name      text,                    -- NULL = generic / JA
  source_type     text NOT NULL CHECK (source_type IN ('web_search','strip_photo','store','team')),
  source_domain   text,                    -- '1mg.com' etc. (web_search only)
  source_url      text,
  place_id        bigint REFERENCES places(id),   -- store that reported / confirmed
  mrp             numeric(10,2),           -- printed MRP for the pack
  selling_price   numeric(10,2),           -- discounted online price, if any
  units_per_pack  numeric,
  mrp_per_unit    numeric GENERATED ALWAYS AS (mrp / NULLIF(units_per_pack, 0)) STORED,
  check_status    text NOT NULL DEFAULT 'pending'
                  CHECK (check_status IN ('pending','trusted','rejected','expired')),
  reject_reason   text,                    -- 'above_ceiling','outside_range','salt_mismatch','domain_not_allowed'
  model           text,                    -- which AI model read it
  observed_at     timestamptz NOT NULL DEFAULT now(),
  trusted_at      timestamptz,
  expires_at      timestamptz              -- trusted_at + 90 days
);
CREATE INDEX ON price_observations (salt_key, check_status, observed_at DESC);

CREATE TABLE allowed_price_domains (domain text PRIMARY KEY);
INSERT INTO allowed_price_domains VALUES
  ('janaushadhi.gov.in'),('nppa.gov.in'),('nppaipdms.gov.in'),('1mg.com'),
  ('pharmeasy.in'),('netmeds.com'),('apollopharmacy.in'),('nppaindia.nic.in');

-- Promotion/expiry rules live in TypeScript (lib/prices.ts, built on site), NOT in Postgres functions:
--   pending -> trusted when 2 distinct domains/stores agree within ±5% per unit inside 30 days,
--   or a store/team confirms; trusted rows expire after 90 days (expires_at) and are re-checked.
--   The app sets check_status / trusted_at / expires_at with plain UPDATEs.

-- Latest trusted price per key (feeds "you save ₹X" and ranking)
CREATE VIEW learned_prices AS
SELECT DISTINCT ON (salt_key, coalesce(brand_name,''))
       salt_key, brand_name, mrp_per_unit, source_type, source_domain, source_url, trusted_at
FROM price_observations WHERE check_status = 'trusted'
ORDER BY salt_key, coalesce(brand_name,''), trusted_at DESC;

-- 2. Brands we did not have (new launches etc.) -------------------------------
CREATE TABLE brand_candidates (
  id              bigserial PRIMARY KEY,
  name            text NOT NULL,
  name_norm       text NOT NULL,
  manufacturer    text,
  composition_raw text NOT NULL,           -- exactly as read
  salt_key        text,                    -- built by code (saltkey.py rules), NULL if unclear
  parse_status    text NOT NULL,           -- 'ok' | 'unparsed' | 'salt_form_unspecified' ...
  source_type     text NOT NULL CHECK (source_type IN ('web_search','strip_photo','store','team')),
  source_url      text,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON brand_candidates (name_norm);
-- Accept a candidate into brands only when 2 independent sources give the same
-- salt_key with parse_status 'ok' (or team approves). Until then: searchable, never switched.

-- 3. Exact locations replacing PIN-centre guesses -----------------------------
CREATE TABLE location_confirmations (
  id          bigserial PRIMARY KEY,
  place_id    bigint NOT NULL REFERENCES places(id),
  location    geography(Point, 4326) NOT NULL,
  accuracy_m  numeric,
  source_type text NOT NULL CHECK (source_type IN ('store_pin','user_checkin','osm','team')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- store_pin or team: applied to places at once (location_source = 'store_pin').
-- user_checkin: applied when 3 check-ins (accuracy <= 50 m) fall within 100 m of each other.

-- 4. Stock history (stock_answers keeps only the latest) ----------------------
CREATE TABLE stock_answer_log (
  id          bigserial PRIMARY KEY,
  place_id    bigint NOT NULL REFERENCES places(id),
  salt_key    text NOT NULL,
  in_stock    boolean NOT NULL,
  answered_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON stock_answer_log (salt_key, place_id, answered_at DESC);

-- 5. Demand / search log (no personal data) -----------------------------------
CREATE TABLE search_log (
  id            bigserial PRIMARY KEY,
  salt_key      text,                      -- NULL when nothing matched (coverage gap!)
  query_text    text,                      -- brand as typed/read, no patient info
  district      text,
  channel       text CHECK (channel IN ('pwa','whatsapp')),
  had_cheaper   boolean,
  used_web      boolean,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON search_log (created_at);

-- 6. Freshness for ALL reference data, not just web-learned prices -------------
-- Official files (JA list, NPPA, NHM EMLs) are re-imported by script when the source
-- updates (JA monthly, NPPA on each notification / 1 April WPI revision).
-- Brand prices come from an undated scraped dataset, so they get re-checked on the web.
-- Nightly job: take the top N keys from refresh_queue, web-search them, insert into
-- price_observations, then lib/ applies the promotion rule above. Most-searched and oldest first.
CREATE VIEW refresh_queue AS
WITH demand AS (
  SELECT salt_key, count(*) AS searches_30d FROM search_log
  WHERE salt_key IS NOT NULL AND created_at > now() - interval '30 days' GROUP BY salt_key),
last_ok AS (
  SELECT salt_key, max(trusted_at) AS last_verified FROM price_observations
  WHERE check_status = 'trusted' GROUP BY salt_key)
SELECT d.salt_key, d.searches_30d, l.last_verified
FROM demand d LEFT JOIN last_ok l USING (salt_key)
WHERE l.last_verified IS NULL OR l.last_verified < now() - interval '90 days'
ORDER BY d.searches_30d DESC, l.last_verified NULLS FIRST;
