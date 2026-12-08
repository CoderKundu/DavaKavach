-- 006_locations.sql — exact locations from Google Places (scripts/geocode_places.py -> data/places_google.csv + places_google_govt.csv, combined into places_google_load.csv)
-- Run from data/ after 001–005.
-- Google terms: place_id may be kept forever; lat/lng cached max 30 days -> refresh from place_id.
ALTER TABLE places ADD COLUMN IF NOT EXISTS google_place_id text;
ALTER TABLE places ADD COLUMN IF NOT EXISTS location_fetched_at date;
ALTER TABLE places ADD COLUMN IF NOT EXISTS approx_location geography(Point, 4326);  -- PIN/district centroid kept for fallback

-- 1) Govt facilities: replace the 413-row hospital-directory list with UP PHC/CHC/DH from the geocoded
--    Health Centres Directory (scripts/import_health_centres.py -> places_govt_all.csv). Codes of the old rows are kept.
CREATE TEMP TABLE hc (type text, facility_level text, code text, name text, address text, district text, state text,
                      pincode text, lat double precision, lon double precision, location_source text, phone text, coord_issue text);
\copy hc FROM 'places_govt_all.csv' WITH (FORMAT csv, HEADER true)
INSERT INTO places (type, facility_level, code, name, address, district, state, pincode, location, location_source, approx_location)
SELECT 'govt', facility_level, code, name, address, district, state, NULLIF(pincode,''),
       CASE WHEN lat IS NOT NULL THEN ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography END,
       NULLIF(location_source,''),
       CASE WHEN location_source <> 'health_directory' AND lat IS NOT NULL THEN ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography END
FROM hc
ON CONFLICT (code) DO UPDATE SET facility_level = EXCLUDED.facility_level, name = EXCLUDED.name, address = EXCLUDED.address,
       location = EXCLUDED.location, location_source = EXCLUDED.location_source;

-- 2) Google Places matches (Kendras + govt) override
CREATE TEMP TABLE g (code text, type text, status text, place_id text, g_name text, g_address text,
                     lat double precision, lon double precision, km_from_pin numeric, business_status text, fetched_at date);
\copy g FROM 'places_google_load.csv' WITH (FORMAT csv, HEADER true)

UPDATE places p SET approx_location = COALESCE(p.approx_location, p.location),
       location = ST_SetSRID(ST_MakePoint(g.lon, g.lat), 4326)::geography,
       location_source = CASE g.status WHEN 'matched' THEN 'google_places' ELSE 'google_places_town' END,
       google_place_id = g.place_id, location_fetched_at = g.fetched_at
FROM g WHERE g.code = p.code AND g.status IN ('matched','matched_town')   -- matched_town: right town, shop not certain
  AND COALESCE(g.business_status, 'OPERATIONAL') <> 'CLOSED_PERMANENTLY';

-- Directions: exact when we have a place_id, else address text search (never a centroid pin).
DROP VIEW IF EXISTS place_directions;
CREATE VIEW place_directions AS
-- Link that opens the exact place in Google Maps:
--   Google listing      -> name + query_place_id (opens that listing)
--   real coordinates    -> query=lat,lon (drops a pin on the point; health directory / store pin)
--   approximate points  -> text search on name + address + district (not the pin), e.g. "about X km"
WITH t AS (
  SELECT p.*, regexp_replace(trim(both ' ,' from
           CASE WHEN p.type = 'ja_kendra' THEN 'Jan Aushadhi Kendra' ELSE coalesce(p.name,'') END || ', ' ||
           coalesce(nullif(regexp_replace(coalesce(p.address,''), '^\s*(dhq|chc|phc)\s*,?\s*', '', 'i'), ''), '') || ', ' ||
           coalesce(p.district,'') || ', Uttar Pradesh ' || coalesce(p.pincode,'')), '(,\s*)+', ', ', 'g') AS q
  FROM places p)
SELECT id, code, name, location_source,
       location_source IN ('google_places','store_pin','team_pin','osm','health_directory') AS exact_location,
       CASE WHEN google_place_id IS NOT NULL
              THEN 'https://www.google.com/maps/search/?api=1&query=' || replace(replace(replace(name,'&','and'),'#',''),' ','+') || '&query_place_id=' || google_place_id
            WHEN location_source IN ('health_directory','store_pin','team_pin','osm') AND location IS NOT NULL
              THEN 'https://www.google.com/maps/search/?api=1&query=' || round(ST_Y(location::geometry)::numeric,6) || '%2C' || round(ST_X(location::geometry)::numeric,6)
            ELSE 'https://www.google.com/maps/search/?api=1&query=' || replace(replace(replace(regexp_replace(q,'\s+',' ','g'),'&','and'),'#',''),' ','+')
       END AS directions_url
FROM t;
ANALYZE places;

-- 2b) Places still on a PIN centroid: re-point to the cleaned pincode table
UPDATE places p SET location = pc.location
FROM pincodes pc WHERE pc.pincode = p.pincode AND p.location_source = 'pincode_centroid' AND pc.location IS NOT NULL;

-- 3) Locality-level fallback for Kendras Google Places could not match: Geocoding API on the address
--    (scripts/geocode_address.py -> places_geocoded.csv). Approximate: right street/village, not the shop.
CREATE TEMP TABLE gc (code text, status text, lat double precision, lon double precision, location_type text,
                      result_types text, formatted_address text, km_from_pin numeric, fetched_at date);
\copy gc FROM 'places_geocoded.csv' WITH (FORMAT csv, HEADER true)
UPDATE places p SET approx_location = COALESCE(p.approx_location, p.location),
       location = ST_SetSRID(ST_MakePoint(gc.lon, gc.lat), 4326)::geography,
       location_source = CASE WHEN gc.result_types ~ 'premise|street_address|establishment|point_of_interest|route'
                              THEN 'geocoded_street' ELSE 'geocoded_locality' END,
       location_fetched_at = gc.fetched_at
FROM gc WHERE gc.code = p.code AND gc.status = 'ok'
  AND COALESCE(p.location_source,'') NOT IN ('google_places','google_places_town','store_pin');
ANALYZE places;

-- 3b) Govt facilities whose directory point was bad: village-level geocode of the facility's village name
--     (geocode_address.py on the district-centroid rows -> places_geocoded_govt.csv). Always 'geocoded_locality'.
CREATE TEMP TABLE gcg (LIKE gc);
\copy gcg FROM 'places_geocoded_govt.csv' WITH (FORMAT csv, HEADER true)
UPDATE places p SET approx_location = COALESCE(p.approx_location, p.location),
       location = ST_SetSRID(ST_MakePoint(gcg.lon, gcg.lat), 4326)::geography,
       location_source = 'geocoded_locality', location_fetched_at = gcg.fetched_at
FROM gcg WHERE gcg.code = p.code AND gcg.status = 'ok' AND p.type = 'govt'
  AND COALESCE(p.location_source,'') IN ('district_centroid','');
ANALYZE places;

-- 3c) District names: one current name per district (Prayagraj not Allahabad, Ayodhya not Faizabad, ...)
--     data/districts_up.csv = 75 UP districts + centre (median of health-directory points);
--     data/district_aliases.csv = every old/variant spelling seen in our sources -> current name.
CREATE TABLE IF NOT EXISTS districts (district text PRIMARY KEY, centre geography(Point,4326));
TRUNCATE district_aliases, districts;
CREATE TEMP TABLE dcen (district text, lat double precision, lon double precision);
\copy dcen FROM 'districts_up.csv' WITH (FORMAT csv, HEADER true)
INSERT INTO districts SELECT district, ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography FROM dcen;
CREATE TABLE IF NOT EXISTS district_aliases (alias text PRIMARY KEY, district text REFERENCES districts);
\copy district_aliases FROM 'district_aliases.csv' WITH (FORMAT csv, HEADER true)
UPDATE places p   SET district = a.district FROM district_aliases a WHERE a.alias = lower(p.district) AND p.district <> a.district;
UPDATE pincodes p SET district = a.district FROM district_aliases a WHERE a.alias = lower(p.district) AND p.district <> a.district;

-- 3d) Safety net: any centroid point >60 km from its district centre (old corrupted PIN means) or with no point
--     is reset to the district centre.
UPDATE places p SET location = d.centre, location_source = 'district_centroid'
FROM districts d WHERE d.district = p.district
  AND (p.location IS NULL OR (COALESCE(p.location_source,'') IN ('pincode_centroid','district_centroid','')
       AND ST_Distance(p.location, d.centre) > 60000));
ANALYZE places;

-- 4) Team-verified pins (data/manual_pins.csv): a person checked the place on the map. Applied last, always exact.
CREATE TEMP TABLE mp (code text, lat double precision, lon double precision, source text, note text, confirmed_at date);
\copy mp FROM 'manual_pins.csv' WITH (FORMAT csv, HEADER true)
UPDATE places p SET approx_location = COALESCE(p.approx_location, p.location),
       location = ST_SetSRID(ST_MakePoint(mp.lon, mp.lat), 4326)::geography,
       location_source = 'team_pin', location_fetched_at = mp.confirmed_at
FROM mp WHERE mp.code = p.code;
ANALYZE places;
