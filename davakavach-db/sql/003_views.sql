-- medicine_options: one lookup per matched line.
-- Materialised so a lookup is one index hit; REFRESH after re-importing any reference table.

DROP MATERIALIZED VIEW IF EXISTS medicine_options;
CREATE MATERIALIZED VIEW medicine_options AS
WITH keys AS (
  SELECT salt_key FROM brands      WHERE salt_key IS NOT NULL
  UNION
  SELECT salt_key FROM ja_products WHERE salt_key IS NOT NULL
  UNION
  SELECT salt_key FROM free_drugs  WHERE salt_key IS NOT NULL
),
key_salts AS (          -- 'a 5mg + b 10mg | tablet' -> salts a, b
  SELECT k.salt_key,
         regexp_replace(trim(part), '\s+\S+$', '') AS salt
  FROM keys k,
       unnest(string_to_array(split_part(k.salt_key, ' | ', 1), ' + ')) AS part
),
ja AS (
  SELECT salt_key,
         min(mrp) FILTER (WHERE mrp > 0)                              AS cheapest_ja_price,
         (array_agg(drug_code ORDER BY mrp) FILTER (WHERE mrp > 0))[1] AS cheapest_ja_code,
         (array_agg(unit_size ORDER BY mrp) FILTER (WHERE mrp > 0))[1] AS cheapest_ja_unit_size,
         min(mrp_per_unit) FILTER (WHERE mrp > 0)                     AS ja_price_per_unit
  FROM ja_products WHERE salt_key IS NOT NULL AND NOT banned_fdc GROUP BY salt_key
),
br_med AS (
  SELECT salt_key, percentile_cont(0.5) WITHIN GROUP (ORDER BY mrp_per_unit) AS med
  FROM brands WHERE salt_key IS NOT NULL AND mrp_per_unit > 0 AND NOT banned_fdc GROUP BY salt_key
),
br AS (   -- price sanity: ignore brand prices more than 5x away from the typical price for that medicine
  SELECT b.salt_key, min(b.mrp) AS cheapest_brand_mrp, count(*) AS n_brands,
         min(b.mrp_per_unit) FILTER (WHERE b.mrp_per_unit BETWEEN m.med / 5 AND m.med * 5) AS cheapest_brand_per_unit,
         max(m.med) AS median_brand_per_unit
  FROM brands b LEFT JOIN br_med m USING (salt_key) WHERE b.salt_key IS NOT NULL AND NOT b.banned_fdc GROUP BY b.salt_key
),
free AS (            -- exact salt_key (SDH/DH lists give strength+form)
  SELECT salt_key,
         array_agg(DISTINCT facility_level ORDER BY facility_level) AS free_at_levels
  FROM free_drugs WHERE salt_key IS NOT NULL GROUP BY salt_key
),
key_saltset AS (
  SELECT salt_key, array_agg(salt ORDER BY salt) AS salts FROM key_salts GROUP BY salt_key
),
free_salt AS (       -- same salt set listed by name only (SHC/PHC/CHC 2026 lists): "free, check strength"
  SELECT ks.salt_key,
         array_agg(DISTINCT f.facility_level ORDER BY f.facility_level) AS free_at_levels_salt_only
  FROM key_saltset ks
  JOIN free_drugs f ON f.match_level = 'salt' AND f.salts @> ks.salts AND f.salts <@ ks.salts
  GROUP BY ks.salt_key
),
risk AS (              -- lock_forms / sr_only narrow a lock to some forms (e.g. oral minoxidil, MR nifedipine)
  SELECT ks.salt_key, bool_or(h.salt IS NOT NULL) AS high_risk,
         string_agg(DISTINCT h.category, ',') AS high_risk_category,
         array_agg(DISTINCT h.salt) FILTER (WHERE h.salt IS NOT NULL) AS high_risk_salts
  FROM key_salts ks
  LEFT JOIN high_risk_salts h ON h.salt = ks.salt
       AND (h.lock_forms IS NULL
            OR regexp_replace(split_part(ks.salt_key, ' | ', 2), ' (sr|gr|dt|md)$', '') = ANY (h.lock_forms))
       AND (NOT h.sr_only OR ks.salt_key LIKE '% sr')
  GROUP BY ks.salt_key
),
rx AS (                -- strictest schedule across the salts: X > H1 > H
  SELECT ks.salt_key,
         CASE max(CASE r.schedule WHEN 'X' THEN 3 WHEN 'H1' THEN 2 WHEN 'H' THEN 1 END)
              WHEN 3 THEN 'X' WHEN 2 THEN 'H1' WHEN 1 THEN 'H' END AS rx_schedule
  FROM key_salts ks LEFT JOIN rx_schedule r ON r.salt = ks.salt
  GROUP BY ks.salt_key
)
SELECT k.salt_key,
       ja.cheapest_ja_price, ja.cheapest_ja_code, ja.cheapest_ja_unit_size, ja.ja_price_per_unit,
       COALESCE(free.free_at_levels, '{}')       AS free_at_levels,             -- exact match
       COALESCE(free_salt.free_at_levels_salt_only, '{}') AS free_at_levels_salt_only, -- name-only list
       cp.ceiling_per_unit                       AS ceiling_price,
       cp.unit                                   AS ceiling_unit,
       br.cheapest_brand_mrp, br.cheapest_brand_per_unit, round(br.median_brand_per_unit::numeric, 2) AS median_brand_per_unit,
       COALESCE(br.n_brands, 0) AS n_brands,
       COALESCE(risk.high_risk, false)           AS high_risk,
       risk.high_risk_category,
       risk.high_risk_salts,                     -- which salt(s) caused the lock, for the explanation
       rx.rx_schedule                            -- NULL / H / H1 / X
FROM keys k
LEFT JOIN ja   USING (salt_key)
LEFT JOIN br   USING (salt_key)
LEFT JOIN free USING (salt_key)
LEFT JOIN free_salt USING (salt_key)
LEFT JOIN risk USING (salt_key)
LEFT JOIN rx   USING (salt_key)
LEFT JOIN LATERAL (SELECT ceiling_per_unit, unit FROM ceiling_prices c
                   WHERE c.salt_key = k.salt_key ORDER BY ceiling_per_unit LIMIT 1) cp ON true;

CREATE UNIQUE INDEX medicine_options_key ON medicine_options (salt_key);

-- nearest places for a point (PostGIS); :lat :lon :radius_m
-- SELECT id, type, facility_level, name, address,
--        ST_Distance(location, ST_MakePoint(:lon,:lat)::geography) AS metres
-- FROM places
-- WHERE ST_DWithin(location, ST_MakePoint(:lon,:lat)::geography, :radius_m)
-- ORDER BY location <-> ST_MakePoint(:lon,:lat)::geography
-- LIMIT 10;
