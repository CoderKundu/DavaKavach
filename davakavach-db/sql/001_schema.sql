-- DavaKavach — Neon Postgres schema (reference + live data)
-- Everything joins on salt_key:  "<salt> <strength> + ... | <form>[ sr]"
-- e.g. 'domperidone 30mg + pantoprazole 40mg | capsule sr'
-- Load order: 001_schema.sql -> \copy CSVs (002_load.sql) -> 003_views.sql

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;        -- fuzzy text match
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch;  -- sound-alike (dmetaphone)

-- ------------------------------------------------------------ reference data

CREATE TABLE brands (
  id                       integer PRIMARY KEY,         -- source dataset id
  name                     text NOT NULL,
  name_norm                text NOT NULL,               -- lowercase, no punctuation, no "tablet" etc.
  manufacturer             text,
  mrp                      numeric(10,2),               -- approx. MRP (scraped, may be stale)
  pack_size                text,
  form                     text NOT NULL,               -- tablet / capsule / oral liquid / injection / ...
  modifier                 text NOT NULL DEFAULT '',    -- '' or 'sr'
  modifier_raw             text,                        -- sr/er/xr/cr/pr/mr/dt/md/... as printed
  salts                    text[],                      -- normalised salt names, sorted
  strengths                text[],                      -- canonical strengths, same order as salts
  salt_key                 text,                        -- NULL when status <> 'ok'
  salt_key_status          text NOT NULL,               -- ok / composition_truncated / unparsed_strength
  strength_assumed_per_5ml boolean NOT NULL DEFAULT false,
  composition_raw          text,
  units_per_pack           numeric,                     -- tablets/capsules per pack, when countable
  mrp_per_unit             numeric GENERATED ALWAYS AS (round(mrp / NULLIF(units_per_pack,0), 4)) STORED,
  banned_fdc               boolean NOT NULL DEFAULT false  -- set by 007 from rules/banned_fdc_brand_hits.csv (exact)
);
CREATE INDEX brands_name_trgm ON brands USING gin (name_norm gin_trgm_ops);
CREATE INDEX brands_salt      ON brands (salt_key);
CREATE INDEX brands_form      ON brands (form);

CREATE TABLE ja_products (
  drug_code      integer PRIMARY KEY,
  generic_name   text NOT NULL,           -- as published
  group_name     text,
  unit_size      text,                    -- "10's", "100 ml"
  mrp            numeric(10,2),           -- 0 = "under process" on the site
  units_per_pack numeric,                 -- parsed from unit_size when it is a count
  mrp_per_unit   numeric GENERATED ALWAYS AS (round(mrp / NULLIF(units_per_pack,0), 4)) STORED,
  form           text,
  modifier       text NOT NULL DEFAULT '',
  salts          text[],
  strengths      text[],
  salt_key       text,                    -- NULL when it could not be parsed
  parse_status   text NOT NULL,           -- ok / no_strength / surgical / unparsed
  is_surgical    boolean NOT NULL DEFAULT false,
  banned_fdc     boolean NOT NULL DEFAULT false,  -- set by 007 from rules/banned_fdc_ja_hits.csv (Aug 2024 FDC ban)
  source_date    date
);
CREATE INDEX ja_salt ON ja_products (salt_key);

CREATE TABLE places (
  id              bigserial PRIMARY KEY,
  type            text NOT NULL CHECK (type IN ('ja_kendra','govt','private')),
  facility_level  text CHECK (facility_level IN ('SHC','PHC','CHC','SDH','DH')),  -- govt only
  code            text UNIQUE,           -- PMBJK00012, or facility id
  name            text NOT NULL,
  address         text,
  district        text,
  state           text,
  pincode         text,
  location        geography(Point, 4326),
  location_source text,                  -- 'facility' | 'pincode_centroid'
  phone           text,
  is_demo         boolean NOT NULL DEFAULT false,  -- seeded demo stores (labelled "Simulated")
  -- /store operator view (no signup/registration tables, Kundu 6 Dec): only seeded demo Kendra(s) get these.
  operator_token  text UNIQUE,           -- secret URL /store/t/<operator_token>; stops ?kendra=... spoofing
  store_uid       text UNIQUE,           -- short human id shown to the operator, e.g. LKO-01
  operator_pin_hash text,                -- 4-digit PIN, hashed in TS (lib/), never stored plain
  -- Level 1 (govt, free) is read-only guidance: holds/stock checks only at Jan Aushadhi Kendras.
  accepts_holds   boolean GENERATED ALWAYS AS (type = 'ja_kendra') STORED
);
CREATE INDEX places_geo ON places USING gist (location);
CREATE INDEX places_pin ON places (pincode);

CREATE TABLE pincodes (
  pincode    text PRIMARY KEY,
  district   text,
  state      text,
  location   geography(Point, 4326),
  n_offices  integer,
  source     text                       -- post_offices | google_postal_code | district_centre (UP only, cleaned 6 Dec)
);

CREATE TABLE free_drugs (                 -- NHM facility-wise EML
  facility_level text NOT NULL CHECK (facility_level IN ('SHC','PHC','CHC','SDH','DH')),
  eml_name       text NOT NULL,           -- as published
  salts          text[] NOT NULL,         -- normalised salt names
  salt_key       text,                    -- NULL when the list gives no strength/form (SHC/PHC/CHC 2026 lists)
  match_level    text NOT NULL CHECK (match_level IN ('salt_key','salt')),
  category       text,                    -- essential / desirable
  source         text,                    -- e.g. 'CHC-EML-30june.pdf (2026-06)'
  PRIMARY KEY (facility_level, eml_name)
);
CREATE INDEX free_drugs_salt ON free_drugs (salt_key);
CREATE INDEX free_drugs_salts ON free_drugs USING gin (salts);

CREATE TABLE ceiling_prices (             -- NPPA (Should)
  salt_key          text NOT NULL,
  formulation       text,                 -- as published
  unit              text,                 -- '1 tablet', '1 ml'
  ceiling_per_unit  numeric(10,4) NOT NULL,   -- excl. GST
  so_number         text,
  effective_from    date,
  PRIMARY KEY (salt_key, unit)
);

-- rule tables (owner: AI + rules) — loaded by 005_rules.sql from data/high_risk_salts.csv, data/rx_schedule.csv
CREATE TABLE high_risk_salts (            -- NEVER auto-switch a medicine containing one of these, even to the same salt
  salt          text PRIMARY KEY,         -- normalised salt name, same normaliser as salt_key
  category      text NOT NULL CHECK (category IN ('thyroid','blood_thinner','heart','seizure','other')),
  note          text,                     -- short reason shown to the user/pharmacist
  reviewed_by   text,                     -- empty: no pharmacist review (sources below instead)
  source        text,                     -- citation of the published list
  basis         text,                     -- which regulators / lists name it
  lock_forms    text[],                   -- NULL: lock every form; else only these forms (e.g. minoxidil: tablet..., rivastigmine: patch)
  sr_only       boolean NOT NULL DEFAULT false  -- true: lock only modified-release (key ends ' sr'), e.g. nifedipine MR, morphine MR
);
CREATE TABLE rx_schedule (                -- Drugs Rules 1945. H/H1: "bring your original prescription"; X: no hold
  salt      text NOT NULL,
  schedule  text NOT NULL CHECK (schedule IN ('H','H1','X')),
  source    text,                         -- schedule + notification (GSR no., date)
  PRIMARY KEY (salt, schedule)
);
CREATE TABLE scheme_rules (
  id         serial PRIMARY KEY,
  scheme     text NOT NULL,               -- NHM_FREE, PMBJP, PMJAY, MMJAA, NTEP, NACP, NPPA
  condition  jsonb NOT NULL,              -- evaluated in code
  message_hi text NOT NULL,
  message_en text NOT NULL,
  carry_hi   text,                        -- "what to carry"
  carry_en   text,
  version    integer NOT NULL DEFAULT 1,
  valid_from date NOT NULL DEFAULT current_date
);

-- ------------------------------------------------------------ live data (no patient table)

CREATE TABLE stock_answers (               -- the "sticky note", valid 6 h
  place_id    bigint  NOT NULL REFERENCES places(id),
  salt_key    text    NOT NULL,
  in_stock    boolean NOT NULL,
  answered_at timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '6 hours',
  PRIMARY KEY (place_id, salt_key)
);

CREATE TABLE hold_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  items       jsonb NOT NULL,              -- [{salt_key, qty}]
  user_hash   text,                        -- salted hash of device/phone; TS caps active holds at 1-2 per hash
  pincode     text,
  status      text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','held','no_answer','not_in_stock','cancelled')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  deadline_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes'
);
CREATE TABLE hold_request_targets (        -- the 3 nearest stores pinged together
  request_id  uuid   NOT NULL REFERENCES hold_requests(id) ON DELETE CASCADE,
  place_id    bigint NOT NULL REFERENCES places(id),
  status      text NOT NULL DEFAULT 'pinged' CHECK (status IN ('pinged','yes','not_in_stock','cancelled','timeout')),
  answered_at timestamptz,
  PRIMARY KEY (request_id, place_id)
);
CREATE TABLE holds (
  token       text PRIMARY KEY,            -- DK-xxx
  request_id  uuid   NOT NULL UNIQUE REFERENCES hold_requests(id),
  place_id    bigint NOT NULL REFERENCES places(id),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','collected','expired')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '2 hours'
);
-- first "Yes" wins: only one hold per request (UNIQUE above) — insert in the same tx that cancels the others.

CREATE TABLE shortage_counts (             -- dashboard; no user id
  district  text NOT NULL,
  salt_key  text NOT NULL,
  day       date NOT NULL DEFAULT current_date,
  n         integer NOT NULL DEFAULT 1,
  PRIMARY KEY (district, salt_key, day)
);
