-- 007_banned_fdc.sql — keep banned FDCs (MoHFW Aug 2024, S.O. 3285(E)–3440(E)) out of every suggestion.
-- Run AFTER rules/load_guardrails.sql (which loads banned_fdc_*_hits). Data flags only, no logic.
-- Order: 001, 002, 003, 004, 005, rules/load_guardrails.sql (from rules/), 006 (from data/), 007.
UPDATE ja_products j SET banned_fdc = true FROM banned_fdc_ja_hits h WHERE h.ja_drug_code = j.drug_code;
UPDATE brands b SET banned_fdc = true FROM banned_fdc_brand_hits h WHERE h.brand_id = b.id AND h.match = 'exact';
REFRESH MATERIALIZED VIEW medicine_options;
-- The prescribed brand itself can still be a banned FDC: lib/ shows the warning from banned_fdc_brand_hits
-- (exact = banned; possible_truncated = "may be a banned combination, ask pharmacist").
