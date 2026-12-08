-- Run from the folder holding the CSVs:  psql "$DATABASE_URL" -f 002_load.sql
CREATE TEMP TABLE _brands AS SELECT * FROM brands WITH NO DATA;   -- no NOT NULLs
ALTER TABLE _brands DROP COLUMN mrp_per_unit;
\copy _brands (id,name,name_norm,manufacturer,mrp,pack_size,form,modifier,modifier_raw,salts,strengths,salt_key,salt_key_status,strength_assumed_per_5ml,composition_raw,units_per_pack) FROM 'brands_pg.csv' WITH (FORMAT csv, HEADER true)
INSERT INTO brands (id,name,name_norm,manufacturer,mrp,pack_size,form,modifier,modifier_raw,salts,strengths,salt_key,salt_key_status,strength_assumed_per_5ml,composition_raw,units_per_pack) SELECT id,name,name_norm,manufacturer,mrp,pack_size,form,COALESCE(modifier,''),modifier_raw,salts,strengths,NULLIF(salt_key,''),salt_key_status,strength_assumed_per_5ml,composition_raw,units_per_pack FROM _brands;

-- UP only; corrupted post-office centroids repaired (scripts/fix_pincodes.py)
CREATE TEMP TABLE _pin (pincode text, district text, state text, lat float8, lon float8, n_offices int, n_with int, source text);
\copy _pin FROM 'pincodes_up.csv' WITH (FORMAT csv, HEADER true, NULL '')
INSERT INTO pincodes SELECT pincode, district, state,
       CASE WHEN lat IS NOT NULL THEN ST_MakePoint(lon, lat)::geography END, n_offices, source FROM _pin;

-- ja_products / places / free_drugs: same pattern once their CSVs exist (see README)
-- (analyze at end)

-- Jan Aushadhi products
CREATE TEMP TABLE _ja AS SELECT * FROM ja_products WITH NO DATA;
ALTER TABLE _ja DROP COLUMN mrp_per_unit;
ALTER TABLE _ja ALTER COLUMN modifier DROP NOT NULL, ALTER COLUMN source_date TYPE text, ALTER COLUMN units_per_pack TYPE text;
\copy _ja (drug_code,generic_name,group_name,unit_size,mrp,units_per_pack,form,modifier,salts,strengths,salt_key,parse_status,is_surgical,source_date) FROM 'ja_products_pg.csv' WITH (FORMAT csv, HEADER true)
INSERT INTO ja_products (drug_code,generic_name,group_name,unit_size,mrp,units_per_pack,form,modifier,salts,strengths,salt_key,parse_status,is_surgical,source_date) SELECT drug_code,generic_name,group_name,unit_size,mrp,NULLIF(units_per_pack,'')::numeric,NULLIF(form,''),COALESCE(modifier,''),salts,strengths,NULLIF(salt_key,''),parse_status,is_surgical,NULLIF(source_date,'')::date FROM _ja;

-- Jan Aushadhi Kendras (UP) -> places
CREATE TEMP TABLE _k (type text, code text, name text, address text, district text, state text, pincode text, lat float8, lon float8, location_source text, pin_district text);
\copy _k FROM 'places_kendra.csv' WITH (FORMAT csv, HEADER true)
INSERT INTO places (type, code, name, address, district, state, pincode, location, location_source)
SELECT type, code, name, address, district, state, pincode,
       CASE WHEN lat IS NOT NULL THEN ST_MakePoint(lon, lat)::geography END, NULLIF(location_source,'')
FROM _k;

-- NHM free drugs
CREATE TEMP TABLE _f (facility_level text, eml_name text, salts text, salt_key text, category text, match_level text, source text);
\copy _f FROM 'free_drugs.csv' WITH (FORMAT csv, HEADER true)
INSERT INTO free_drugs (facility_level, eml_name, salts, salt_key, category, match_level, source)
SELECT facility_level, eml_name, string_to_array(salts, '|'), NULLIF(salt_key,''), category, match_level, source FROM _f
ON CONFLICT DO NOTHING;
-- (analyze at end)

-- Govt facilities (UP) -> places
CREATE TEMP TABLE _g (type text, facility_level text, code text, name text, address text, district text, state text, pincode text, lat float8, lon float8, location_source text, phone text);
\copy _g FROM 'places_govt.csv' WITH (FORMAT csv, HEADER true)
INSERT INTO places (type, facility_level, code, name, address, district, state, pincode, location, location_source, phone)
SELECT type, facility_level, code, name, address, district, state, pincode,
       CASE WHEN lat IS NOT NULL THEN ST_MakePoint(lon, lat)::geography END, NULLIF(location_source,''), NULLIF(phone,'')
FROM _g;

-- NPPA ceiling prices (keep the lowest ceiling when a salt_key+unit repeats)
CREATE TEMP TABLE _c (salt_key text, formulation text, unit text, ceiling_per_unit numeric, so_number text, effective_from date, nlem text, parse_status text);
\copy _c FROM 'ceiling_prices.csv' WITH (FORMAT csv, HEADER true)
INSERT INTO ceiling_prices (salt_key, formulation, unit, ceiling_per_unit, so_number, effective_from)
SELECT DISTINCT ON (salt_key, unit) salt_key, formulation, unit, ceiling_per_unit, so_number, effective_from
FROM _c WHERE salt_key <> '' ORDER BY salt_key, unit, ceiling_per_unit;

ANALYZE;
