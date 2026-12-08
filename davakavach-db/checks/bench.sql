-- Latency benchmark: the 3 queries the app runs per prescription line. Run: psql "$DB" -f checks/bench.sql
\timing on
-- 1) fuzzy brand lookup from an OCR'd name (pg_trgm)
SELECT name, salt_key, similarity(name_norm, 'dolo 650') s FROM brands
 WHERE name_norm % 'dolo 650' ORDER BY s DESC LIMIT 5;
-- 2) options for a matched salt_key
SELECT * FROM medicine_options WHERE salt_key = (SELECT salt_key FROM brands WHERE name_norm % 'dolo 650' AND salt_key IS NOT NULL ORDER BY similarity(name_norm,'dolo 650') DESC LIMIT 1) LIMIT 10;
-- 3) nearest 3 Jan Aushadhi Kendras to IIIT Lucknow (KNN on PostGIS)
SELECT code, name, round(ST_Distance(location, ST_MakePoint(81.0215, 26.7996)::geography)) m, location_source
  FROM places WHERE accepts_holds ORDER BY location <-> ST_MakePoint(81.0215, 26.7996)::geography LIMIT 3;
-- 4) nearest 3 govt facilities (Level 1, read-only)
SELECT code, name, facility_level, round(ST_Distance(location, ST_MakePoint(81.0215, 26.7996)::geography)) m
  FROM places WHERE type = 'govt' ORDER BY location <-> ST_MakePoint(81.0215, 26.7996)::geography LIMIT 3;
