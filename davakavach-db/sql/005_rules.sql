-- DavaKavach rule tables: high-risk salts (never auto-switch) + Schedule H / H1 / X.
-- Run from data/ after 001–004:   psql "$DATABASE_URL" -f ../sql/005_rules.sql
-- Built by scripts/build_rules.py from sources/rule_lists/*.txt + published NTI lists (every row cites its source).
--
-- What the app does with them (code decides, not AI):
--   high_risk = true  -> show the medicine, NO cheaper switch offered, "Ask your doctor before changing" (doctor-only)
--   rx_schedule H/H1  -> hold token says "Bring your original prescription"
--   rx_schedule X     -> no hold at all ("Buy in person with the original prescription")

TRUNCATE high_risk_salts, rx_schedule;

\copy high_risk_salts (salt, category, note, reviewed_by, source, basis, lock_forms, sr_only) FROM 'high_risk_salts.csv' WITH (FORMAT csv, HEADER true)
\copy rx_schedule (salt, schedule, source) FROM 'rx_schedule.csv' WITH (FORMAT csv, HEADER true)

UPDATE high_risk_salts SET reviewed_by = NULL WHERE reviewed_by = '';

-- Brands whose salt_key is NULL (salt form unstated, 3+ salts truncated, unparsed strength) never get switched,
-- but the app still needs the doctor-only flag and the prescription rule for them. This view works from
-- brands.salts directly, so e.g. "Phenytoin (100mg)" tablets (no salt_key) are still flagged.
DROP VIEW IF EXISTS brand_rules;
CREATE VIEW brand_rules AS
WITH hit AS (
  SELECT b.id, h.category
  FROM brands b, unnest(b.salts) s JOIN high_risk_salts h ON h.salt = s
  WHERE (h.lock_forms IS NULL OR b.form = ANY (h.lock_forms))
    AND (NOT h.sr_only OR b.modifier = 'sr')
)
SELECT b.id AS brand_id, b.salt_key,
       EXISTS (SELECT 1 FROM hit WHERE hit.id = b.id) AS high_risk,
       (SELECT string_agg(DISTINCT category, ',') FROM hit WHERE hit.id = b.id) AS high_risk_category,
       (SELECT CASE max(CASE r.schedule WHEN 'X' THEN 3 WHEN 'H1' THEN 2 WHEN 'H' THEN 1 END)
                    WHEN 3 THEN 'X' WHEN 2 THEN 'H1' WHEN 1 THEN 'H' END
        FROM unnest(b.salts) s JOIN rx_schedule r ON r.salt = s) AS rx_schedule
FROM brands b;

REFRESH MATERIALIZED VIEW medicine_options;
ANALYZE high_risk_salts; ANALYZE rx_schedule;

-- Coverage check
-- SELECT high_risk, rx_schedule, count(*) AS salt_keys, sum(n_brands) AS brands FROM medicine_options GROUP BY 1,2 ORDER BY 1,2;
