-- Optional: load the static guardrail files into Postgres (run from rules/ after 001–005).
--   psql "$DATABASE_URL" -f load_guardrails.sql
-- The app can equally read the CSV/JSON files directly from lib/. Nothing here contains workflow logic.

TRUNCATE scheme_rules;
\copy scheme_rules (scheme, condition, message_en, message_hi, carry_en, carry_hi, version, valid_from) FROM 'scheme_rules.csv' WITH (FORMAT csv, HEADER true)

DROP TABLE IF EXISTS banned_fdcs, banned_fdc_brand_hits, banned_fdc_ja_hits, pediatric_rules;
CREATE TABLE banned_fdcs (
  serial int PRIMARY KEY, composition text NOT NULL, ingredient_keys text, form_only text,
  so_number text, gazette_date date, legal_basis text,
  brands_exact_in_index int, brands_possible_truncated int, example_brands text
);
CREATE TABLE banned_fdc_brand_hits (brand_id int, brand_name text, fdc_serial int REFERENCES banned_fdcs, match text,
                                    PRIMARY KEY (brand_id, fdc_serial));
CREATE TABLE banned_fdc_ja_hits (ja_drug_code int, generic_name text, fdc_serial int REFERENCES banned_fdcs, match text,
                                 PRIMARY KEY (ja_drug_code, fdc_serial));
CREATE TABLE pediatric_rules (
  rule_id text PRIMARY KEY, salts text, forms text, age_below_years int, strength_over_mg numeric,
  action text, message_en text, message_hi text, source text
);
\copy banned_fdcs FROM 'banned_fdcs.csv' WITH (FORMAT csv, HEADER true)
\copy banned_fdc_brand_hits FROM 'banned_fdc_brand_hits.csv' WITH (FORMAT csv, HEADER true)
\copy banned_fdc_ja_hits FROM 'banned_fdc_ja_hits.csv' WITH (FORMAT csv, HEADER true)
\copy pediatric_rules FROM 'pediatric_rules.csv' WITH (FORMAT csv, HEADER true)

-- Slide stat:
-- SELECT count(DISTINCT brand_id) FILTER (WHERE match='exact') AS banned_brands_in_index,
--        count(DISTINCT fdc_serial) FILTER (WHERE match='exact') AS banned_fdcs_found FROM banned_fdc_brand_hits;
