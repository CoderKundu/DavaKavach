-- 012_demo_store_2.sql — second simulated Jan Aushadhi Kendra (~0.4 km from IIIT Lucknow)
-- Enables live 2-store cascade demos: Store #1 (DEMO-LKO-01) times out / declines ->
-- automatically rings Store #2 (DEMO-LKO-02) -> Store #2 accepts & issues DK-XXXX token.
INSERT INTO places (type, code, name, address, district, state, pincode, location, location_source, is_demo, store_uid, operator_token)
VALUES ('ja_kendra', 'DEMO-LKO-02', 'DavaKavach Demo Jan Aushadhi Kendra #2 (Simulated)',
        'Chak Ganjaria Market, Near IIIT Lucknow, C.G. City, Lucknow', 'Lucknow', 'Uttar Pradesh', '226002',
        ST_SetSRID(ST_MakePoint(81.0245, 26.8018), 4326)::geography, 'team_pin', true, 'LKO-02',
        replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
ON CONFLICT (code) DO NOTHING;
