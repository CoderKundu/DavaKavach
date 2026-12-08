ALTER TABLE places
  ADD COLUMN IF NOT EXISTS operator_pin_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS operator_locked_until timestamptz;
