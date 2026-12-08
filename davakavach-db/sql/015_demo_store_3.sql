-- 015_demo_store_3.sql — third simulated Jan Aushadhi Kendra (~3.4 km from IIIT Lucknow, Wave 2: 2–5 km)
-- Enables live widening-radius & split-pickup demos from campus GPS:
-- Wave 1 (<= 2 km): DEMO-LKO-01 (0 m) & DEMO-LKO-02 (~385 m)
-- Wave 2 (2-5 km):  DEMO-LKO-03 (~3.4 km)
INSERT INTO places (type, code, name, address, district, state, pincode, location, location_source, is_demo, store_uid, operator_token)
VALUES ('ja_kendra', 'DEMO-LKO-03', 'DavaKavach Demo Jan Aushadhi Kendra #3 (Simulated · Wave 2)',
        'Sultanpur Road, Gomti Nagar Extension, Lucknow', 'Lucknow', 'Uttar Pradesh', '226002',
        ST_SetSRID(ST_MakePoint(81.0030, 26.8245), 4326)::geography, 'team_pin', true, 'LKO-03',
        replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
ON CONFLICT (code) DO NOTHING;
