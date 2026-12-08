-- 013_shortage.sql — data for the /shortage dashboard (ranking of medicine shortages per district).
-- No personal data anywhere: counts per district, medicine and day only.
-- Safe to re-run. Business logic (scores, trend) lives in web/lib/shortage/, not in Postgres.
BEGIN;

-- Demand: +1 each time a patient looks for a matched medicine near a district (written by /api/nearby).
CREATE TABLE IF NOT EXISTS demand_counts (
  district  text    NOT NULL,
  salt_key  text    NOT NULL,
  day       date    NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  n         integer NOT NULL DEFAULT 1,
  simulated boolean NOT NULL DEFAULT false,      -- rows from scripts/seed-shortage-demo.mjs
  PRIMARY KEY (district, salt_key, day, simulated)
);
CREATE INDEX IF NOT EXISTS demand_counts_day ON demand_counts (day);

-- Stock answers already land in stock_answer_log (every Yes / Not in stock from a Kendra).
-- Mark seeded demo rows so they can be shown with a "simulated" banner and deleted in one go.
ALTER TABLE stock_answer_log ADD COLUMN IF NOT EXISTS simulated boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS stock_answer_log_time ON stock_answer_log (answered_at);

COMMIT;

-- Remove all demo rows:
--   DELETE FROM stock_answer_log WHERE simulated; DELETE FROM demand_counts WHERE simulated;
