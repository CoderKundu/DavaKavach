-- 008_demo_store.sql — one simulated Jan Aushadhi Kendra for the /store demo (opened on a second laptop).
-- Kundu 6 Dec: a dummy, not a real Kendra. Labelled "Simulated" in the UI via is_demo.
-- operator_token is generated inside the database at load time (never written to project files);
-- read it once with: SELECT store_uid, operator_token FROM places WHERE is_demo;  -> open /store/t/<token>
-- operator_pin_hash stays NULL: lib/ sets it (hashed) when the team picks the 4-digit PIN on site.
INSERT INTO places (type, code, name, address, district, state, pincode, location, location_source, is_demo, store_uid, operator_token)
VALUES ('ja_kendra', 'DEMO-LKO-01', 'DavaKavach Demo Jan Aushadhi Kendra (Simulated)',
        'IIIT Lucknow campus, Chak Ganjaria, C.G. City, Lucknow', 'Lucknow', 'Uttar Pradesh', '226002',
        ST_SetSRID(ST_MakePoint(81.0215, 26.7996), 4326)::geography, 'team_pin', true, 'LKO-01',
        replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
ON CONFLICT (code) DO NOTHING;   -- re-running keeps the same token
