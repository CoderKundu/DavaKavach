# DavaKavach database: what it holds, where it came from, and how far to trust it

*Written 7 Dec 2026, 12:30 AM IST, from the database README, the SQL files, the rule files, the activity log and the team's notes. Covers the state of the live Neon database as of 6 Dec 2026, 11:55 PM IST.*

## In one paragraph

DavaKavach's database is a Postgres database (Neon, Singapore) that answers one question for every medicine line on a prescription: **is the exact same medicine free at a government facility, cheaper at a Jan Aushadhi Kendra, or cheaper as another brand, and is it safe to suggest a switch at all?** Every table joins on one text key, the `salt_key` (for example `domperidone 30mg + pantoprazole 40mg | capsule sr`). It holds **246,068 brands**, **2,453 Jan Aushadhi products**, **1,622 government free-drug list rows**, **NPPA ceiling prices**, **28,910 places in Uttar Pradesh** (4,585 Jan Aushadhi Kendras and 24,325 government facilities), and the safety rules (**284 never-switch salts**, **793 Schedule H/H1/X rows**, **156 banned combinations**, **20 child-safety rules**). A switch is offered only when salt, salt form, strength, dosage form and release type are all stated and identical; anything ambiguous gets no key and is never switched. The AI only reads the prescription; the code and these tables decide.

**Headline numbers**

| What | Result |
|---|---|
| Active brand rows that have an identical Jan Aushadhi generic | **61.1%** (141,081 of 230,909 keyed rows) |
| ...that have a Jan Aushadhi generic **or** a free government listing | **69.0%** (about 62% if only exact-strength free matches count) |
| Jan Aushadhi medicines with a usable salt_key | **94.9%** (1,979 of 2,086) |
| salt_keys locked as high-risk (never switched) | **1,457 keys / 19,627 brands** (live on Neon after the benzodiazepine lock) |
| Kendras with an exact (shop-level) location | **20%** (920 of 4,585), about 70% within 1 km |
| Government facilities with real coordinates | **92.5%** (22,508 of 24,325) |
| Brand data spot check | compositions 8 of 10 right, about 1 in 3 prices drifted |

---

## 1. How it fits together

```
                 prescription photo
                        |
                 AI reads the text  (never decides)
                        |
          brand name  ->  brands.name_norm (fuzzy, pg_trgm)
                        |
                    salt_key  <--------------------------------------+
                        |                                            |
   +----------+---------+----------+-------------+--------------+   |
   |          |                    |             |              |   |
 free_drugs  ja_products       brands      ceiling_prices   high_risk_salts / rx_schedule
 (Level 1,   (Level 2,         (Level 3,   (NPPA cap)       banned_fdcs / pediatric_rules
  ₹0 govt)    Jan Aushadhi)     cheaper                      (locks and warnings)
                                brand)
                        |
          medicine_options (materialised view, one row per salt_key)
                        |
          places (PostGIS)  ->  nearest Kendras / govt facilities  ->  place_directions (Maps links)
                        |
          live tables: stock_answers, hold_requests, holds (DK-xxxx token), shortage_counts
          learning tables: price_observations, brand_candidates, location_confirmations, search_log
```

**The three levels**

1. **Level 1, free at a government facility** (`free_drugs`, `places` where `type = 'govt'`). Read-only guidance: no holds, no stock checks.
2. **Level 2, Jan Aushadhi generic** (`ja_products`, `places` where `type = 'ja_kendra'`). Stock check and a DK hold token (2 hours, 1 to 2 active per user).
3. **Level 3, a cheaper brand with the identical salt_key** (`brands`), never for high-risk medicines, with the NPPA ceiling price shown where one exists. No store locations at this level: the patient gets the brand name and its checked price and can buy anywhere.

### The salt_key

Format: `<salt> <strength> + <salt> <strength> ... | <form>[ <modifier>]`, salts sorted A to Z, all lowercase.

Built by one shared normaliser, `davakavach-db/scripts/saltkey.py`, which every importer uses. Its rules:

- **Salt names:** lowercase ASCII; pure spelling variants folded (amoxycillin = amoxicillin, cetrizine = cetirizine, thyroxine = levothyroxine, HCl = hydrochloride); water of crystallisation ignored.
- **Salt forms, strict mode (default, `DK_STRICT=1`):** a salt form folds into its base only when that drug exists in exactly one form anywhere in brands plus Jan Aushadhi (only "ciprofloxacin hydrochloride" exists, so it equals ciprofloxacin). When two forms exist (diclofenac sodium vs potassium, metoprolol succinate vs tartrate, betamethasone valerate vs dipropionate, prednisolone acetate vs sodium phosphate) they stay apart. `data/merge_map.csv` records each decision and why: 166 merges, 35 kept apart.
- **Unknown form means no key:** `KEEP_VARIANT` salts never merge, and if one is written without its form ("Diclofenac (50mg)") the product gets no salt_key at all (status `salt_form_unspecified`), so it is never switched.
- **Strengths:** mg (below 1 mg shown as mcg), g to mg, IU, %; liquids per ml (125mg/5ml becomes 25mg/ml); 3 significant figures. Brand syrups that give only "5mg" are assumed per 5 ml and flagged `strength_assumed_per_5ml`.
- **Form:** tablet, capsule, oral liquid (syrup, suspension, dry syrup), injection, cream, gel, eye drops and so on.
- **Modifier (part of the key):** `sr` (SR/ER/XR/XL/CR/PR/MR/LA/CD/retard) > `gr` (gastro-resistant, enteric, DR) > `dt` (dispersible) > `md` (mouth-dissolving). `gr` is dropped only for proton-pump inhibitors, which exist only as gastro-resistant. A brand's modifier comes from its pack label, not its name ("Critor MR" is a muscle relaxant, not modified release).

---

## 2. Hosting (Neon)

| Item | Value |
|---|---|
| Provider / plan | Neon, Free plan |
| Project name | `davakavach` |
| Region | Singapore (AWS ap-southeast-1). Neon has no India region. |
| Engine | Postgres 18.7 with PostGIS 3.6, pg_trgm, fuzzystrmatch |
| Size | 135 MB of the 0.5 GB free allowance |
| Created | 6 Dec 2026, 9:05 PM IST, loaded from Kundu's laptop |
| Speed | 0.4 to 11 ms of database work per query (indexes used); 80 to 95 ms per query from Lucknow, almost all network; first query after the database sleeps 0.5 to 0.7 s |
| Plan for the app | Deploy the Vercel API in Singapore (`sin1`) next to Neon and warm the database before the demo |
| Credentials | The connection string lives only in `secrets/neon.env` on the D drive (originally `Downloads\dk_neon\.env`). It is never written into project files, documents or chat. |
| Access | Neon is not reachable from the cloud workspace or the laptop's sandbox, so every Neon change runs from Kundu's own laptop (psql 17 in `AppData\Local\pgsql17\bin`), and each write needs Kundu's explicit OK. |
| Why not India | Supabase Mumbai was blocked (free 2-project limit) and Firebase was rejected (not Postgres). Pitch line: a government deployment would host in India (NIC MeghRaj). |

---

## 3. Every table and view

Row counts are from the 6 Dec Neon load (verified against the local build) unless noted.

### 3.1 Medicine reference tables

| Table | Rows | What it is | Key columns | Source |
|---|---|---|---|---|
| `brands` | **246,068** active brands (7,905 discontinued dropped). 230,909 have a switchable salt_key under strict rules. 5,504 have `salt_key = NULL` because the source cut 3+ salt combinations at 2 salts. | Every branded medicine sold in India, with approximate MRP | `id`, `name`, `name_norm` (trigram index for fuzzy search), `manufacturer`, `mrp`, `pack_size`, `form`, `modifier`, `salts[]`, `strengths[]`, `salt_key`, `salt_key_status` (ok / composition_truncated / unparsed_strength / salt_form_unspecified), `units_per_pack`, `mrp_per_unit` (generated), `banned_fdc` | GitHub `junioralive/Indian-Medicine-Dataset` (repo created Nov 2023, last push Dec 2024, so the data is 2 to 3 years old) |
| `ja_products` | **2,453** (2,086 medicines, 367 surgical or nutraceutical); 1,979 medicines keyed | The official Jan Aushadhi (PMBJP) product and MRP list | `drug_code`, `generic_name`, `group_name` (therapeutic group), `unit_size`, `mrp` (0 = "under process"), `units_per_pack`, `mrp_per_unit`, `form`, `modifier`, `salts[]`, `strengths[]`, `salt_key`, `parse_status`, `is_surgical`, `banned_fdc`, `source_date` | janaushadhi.gov.in Product List CSV, downloaded 5 Dec 2026 |
| `free_drugs` | **1,622**: SHC 108, PHC 175, CHC 296 (names only), SDH 463, DH 580 (one row per strength) | What each government facility level must give free under the NHM Free Drugs Service | `facility_level`, `eml_name`, `salts[]`, `salt_key` (NULL for name-only lists), `match_level` (salt_key or salt), `category`, `source` | NHSRC facility-wise Essential Medicines Lists: SHC, PHC/UPHC, CHC (June 2026, names only); SDH and DH (17 Jan 2024, with strengths) |
| `ceiling_prices` | From **915** NPPA formulations, 837 keyed; **616** medicine keys get a ceiling | Legal maximum price per unit (excluding GST) | `salt_key`, `formulation`, `unit`, `ceiling_per_unit`, `so_number`, `effective_from` | NPPA Compendium of Prices 2026 ("All Drugs Ceiling Prices", nppaipdms.gov.in), S.O. 1581/1582(E) of 25 Mar 2026 |

### 3.2 Safety rule tables

| Table | Rows | What it does | Source |
|---|---|---|---|
| `high_risk_salts` | **284** salt names (269 + 15 benzodiazepines added 6 Dec night): thyroid 3, blood thinner 14, heart 18, seizure 26, other 223 | Any medicine containing one of these is **never** auto-switched, even to the same salt. App says "ask your doctor before changing". Columns: `salt`, `category` (thyroid / blood_thinner / heart / seizure / other), `note`, `source`, `basis`, `lock_forms` (narrow a lock to some forms), `sr_only` (lock only modified-release). | Narrow-therapeutic-index lists of 9 regulators (Liu et al., *Pharmaceutics* 2026;18(9):1190, Table 1); MHRA antiepileptic categories (Drug Safety Update, 24 Nov 2017); ISMP high-alert lists; NHS SPS "prescribe by brand" list (2 Apr 2026); IDSA 2023; team decisions (sulfonylureas, benzodiazepines) |
| `rx_schedule` | **793** rows (723 H, 54 H1, 16 X) | Drugs Rules 1945 schedules. H/H1: the hold token says "bring your original prescription". X: no hold at all. | GSR 160(E) 2006 and later amendments (etizolam 2017, 14 topical steroids 2018, acitretin 2022); H1 GSR 588(E) 2013 plus oxytocin 2018, tapentadol 2021, oseltamivir/zanamivir 2024, **pregabalin GSR 377(E) 2026 (in force 16 Nov 2026)**, hydroxychloroquine (GSR 219(E) 2020); X incl. ketamine (GSR 724(E) 2013). Note 6 (GSR 135(E), 16 Feb 2026): contraceptives are not Schedule H. |
| `banned_fdcs` | **156** | Fixed-dose combinations banned on 12 Aug 2024 (S.O. 3285(E) to 3440(E), Section 26A), still in force Nov 2026 | CDSCO list |
| `banned_fdc_brand_hits` | 1,872 rows: **307 brands** match 26 banned FDCs exactly; the rest are "possible, truncated" (logged only) | Which brands are banned combinations | `scripts/build_banned_fdcs.py` |
| `banned_fdc_ja_hits` | **4** Jan Aushadhi products (codes 603, 610, 625, 1543) | Jan Aushadhi products that are themselves banned combinations; never recommended | same |
| `pediatric_rules` | **20** | Child-safety rules by age, form and strength (nimesulide under 12 and above 100 mg, chlorphenamine + phenylephrine under 4, fluoroquinolones under 18, tetracyclines under 8, aspirin under 16, codeine/tramadol under 12, adult-strength guards) | FDA, EMA, MHRA/BNFc, CDSCO, MoHFW, cited per row |
| `scheme_rules` | **7** rows for 5 schemes | What to tell the patient and what to carry: NHM free (green exact, amber hint), PMBJP, PM-JAY / UP MMJAA, NTEP, NACP, NPPA ceiling | Scheme guidelines; Hindi and English messages |

Also in `davakavach-db/rules/` but not tables: `display_rules.json` (badges, locks, token wording, the symptom-icon check) and `esanjeevani_handoff.json` (when to show the free e-Sanjeevani tele-consult card).

### 3.3 Location tables

| Table | Rows | What it is | Source |
|---|---|---|---|
| `places` | **28,910**: 4,585 Jan Aushadhi Kendras + 24,325 govt facilities (SHC 20,260, PHC 3,105, CHC 778, DH 182). One more (the simulated demo Kendra) once `008_demo_store.sql` runs. | Every place a patient can be sent to in UP | Kendras: PMBI "Locate Kendra" PDF, 5 Dec 2026 (UP count that day: 4,585). Govt: Health Centres Directory with geocodes (`geocode_health_centre.csv`, downloaded 6 Dec) |
| | | Key columns: `type` (ja_kendra / govt / private), `facility_level`, `code` (PMBJKxxxxx, UPHCxxxxx, UPSCxxxxx), `name`, `address`, `district`, `pincode`, `location` (PostGIS point), `location_source`, `approx_location` (fallback), `google_place_id`, `location_fetched_at`, `is_demo`, `operator_token` / `store_uid` / `operator_pin_hash` (demo Kendra only), `accepts_holds` (generated: true only for Kendras) | |
| `pincodes` | **1,653** UP PINs | PIN centre points, 181 repaired | data.gov.in All India Pincode Directory (GitHub mirror `dropdevrahul/pincodes-india`), repaired with Google postal-code geocodes |
| `districts` | **75** | UP districts with a centre point | Medians of the health directory |
| `district_aliases` | **102** | Old and alternative spellings to current names (Allahabad to Prayagraj, Faizabad to Ayodhya, C S M Nagar to Amethi) | Team list (`scripts/districts.py`) |

**Kendra location quality (`location_source`)** after the statewide passes: exact Google listing 920 (20%), street or town 2,390, village 1,040, PIN area 216, district centre 19. The 10 km sweep around IIIT Lucknow then upgraded 6 more to exact; 51 exact Kendras lie within 10 km of IIIT Lucknow. Team-verified pins are stored as `team_pin`.

**Government facility quality:** real coordinates 22,508 (92.5%), village level 1,644, PIN area 102, district centre 71.

### 3.4 Live tables (empty until the app runs; no patient table)

| Table | What it holds |
|---|---|
| `stock_answers` | The latest "in stock?" answer per Kendra and salt_key, valid 6 hours |
| `hold_requests` | One request per prescription: items, a salted user hash (caps active holds at 1 to 2), PIN, status, 5-minute deadline |
| `hold_request_targets` | The 3 nearest Kendras pinged together and how each answered |
| `holds` | The DK-xxxx token, one per request (first "Yes" wins), 2-hour expiry |
| `shortage_counts` | Daily "not in stock" counts by district and salt_key for the `/shortage` dashboard; no user id |

### 3.5 Learning tables (`004_learning.sql`)

AI output never goes straight into the reference tables. It lands here, code checks it, and it is promoted only when a rule passes. **Which medicine can replace which is never learned; that stays in the salt_key rules.**

| Table / view | What it holds | Promotion rule (in TypeScript `lib/`, not in Postgres) |
|---|---|---|
| `price_observations` | Prices seen by web search, strip photo, store or team | Trusted when 2 different sites or stores agree within ±5% per unit inside 30 days, or a store or the team confirms. Trusted rows expire after 90 days. Rejected if above the NPPA ceiling, out of range, salt mismatch, or domain not allowed. |
| `allowed_price_domains` | janaushadhi.gov.in, nppa.gov.in, nppaipdms.gov.in, nppaindia.nic.in, 1mg.com, pharmeasy.in, netmeds.com, apollopharmacy.in | Web search reads only these, and only for prices |
| `learned_prices` (view) | Latest trusted price per salt_key and brand | |
| `brand_candidates` | New brands found in use | Accepted only when 2 independent sources give the same clean salt_key, or the team approves; until then searchable but never switched |
| `location_confirmations` | Store GPS pins, user check-ins, OSM, team pins | Store or team pin applied at once; user check-ins applied when 3 (accuracy ≤50 m) fall within 100 m of each other |
| `stock_answer_log` | Full history of stock answers | |
| `search_log` | What was searched, district, channel, whether a cheaper option existed; no personal data | |
| `refresh_queue` (view) | salt_keys ranked by searches in the last 30 days and staleness of their price | Feeds the nightly price re-check |

### 3.6 Views

| View | What it gives |
|---|---|
| `medicine_options` (materialised, **12,708** salt_keys) | One row per salt_key: cheapest Jan Aushadhi price, code and pack; Jan Aushadhi price per unit; `free_at_levels` (exact SDH/DH match, green ₹0); `free_at_levels_salt_only` (name-only SHC/PHC/CHC match, amber "confirm exact mg", never ₹0); NPPA ceiling; cheapest brand and median brand price per unit (brand prices more than 5x from the median ignored as outliers); number of brands; `high_risk`, its category and which salts caused it; strictest schedule (X > H1 > H). Banned combinations are excluded. Refresh after any re-import. |
| `brand_rules` | The same high-risk and schedule flags per brand, read straight from `brands.salts`, so brands with no salt_key (for example "Phenytoin (100mg)") are still flagged |
| `place_directions` | A Google Maps link per place: the Google listing (place_id) when known; an exact pin for real coordinates; otherwise a name + address + district search, shown as "about X km" |
| `learned_prices`, `refresh_queue` | See 3.5 |

---

## 4. Sources, with dates

| Dataset | Where it came from | Date of the data | File (D drive, under `project-files/davakavach-db/`) |
|---|---|---|---|
| Brands | GitHub `junioralive/Indian-Medicine-Dataset` (scraped from pharmacy sites) | Repo created Nov 2023, last push Dec 2024 | `data/brands.csv`, `data/brands_pg.csv` |
| Jan Aushadhi products and MRPs | janaushadhi.gov.in Product List | Downloaded 5 Dec 2026 | `sources/Product List_5_12_2026 @ 23_52_19.csv` |
| Jan Aushadhi Kendras | PMBI "Locate Kendra" list (PDF) | 5 Dec 2026 | `sources/kendra_5_12_2026 @ 23_52_50.pdf` |
| Free drug lists | NHSRC facility-wise EMLs (qps.nhsrcindia.org) | SHC, PHC/UPHC, CHC: June 2026. SDH, DH: 17 Jan 2024 | `sources/*EML*.pdf` |
| Ceiling prices | NPPA Compendium of Prices 2026 | S.O. 1581/1582(E), 25 Mar 2026 | `sources/All Drugs Ceiling Prices.xlsx` |
| Government facilities | Health Centres Directory with geocodes | Downloaded 6 Dec 2026 | `sources/geocode_health_centre.csv` |
| Earlier govt list (replaced) | data.gov.in National Hospital Directory with Geo Code | Updated Aug 2026; UP rows had no coordinates | `sources/hospital_directory.csv` |
| Pincodes | data.gov.in All India Pincode Directory (GitHub mirror `dropdevrahul/pincodes-india`) | Mirror snapshot | `data/pincodes.csv`, `data/pincodes_up.csv` |
| Exact locations | Google Places Text Search and Geocoding API (Kundu's key, within free tier: about 13,000 Places and 6,000 Geocoding calls in Dec) | 6 Dec 2026. Google terms: keep place_id forever, refresh coordinates every 30 days. | `data/places_google*.csv`, `data/places_geocoded*.csv`, `data/places_nearby_*.csv`, `sweep/` |
| High-risk salts | Liu et al. 2026; MHRA 2017; ISMP; NHS SPS (Apr 2026); IDSA 2023; team decisions | 6 Dec 2026 | `sources/rule_lists/`, `data/high_risk_salts.csv` |
| Schedules H/H1/X | Drugs Rules 1945 and the GSR notifications listed in 3.2 | Up to GSR 377(E) 2026 | `data/rx_schedule.csv` |
| Banned FDCs | CDSCO, 156 FDCs of 12 Aug 2024; nimesulide S.O. 6091(E) of 29 Dec 2025 | | `rules/banned_fdcs.csv` |
| Child-safety, schemes, e-Sanjeevani | FDA, EMA, MHRA/BNFc, CDSCO, MoHFW; scheme guidelines; esanjeevani.mohfw.gov.in | 6 Dec 2026 | `rules/` |
| External review | Clinical pharmacology and regulation review of the lock lists (Gemini), 6 Dec 2026 | | `sources/rule_lists/external_review_gemini_2026-12-06.md`, `uploads/named/clinical-regulatory-review-2026-12-06.md` |

Government websites block automated downloads from the cloud workspace, so Kundu downloaded the official files by hand; the originals are also kept in `from-downloads/sources/`.

---

## 5. How accurate it is, and how we checked

### 5.1 Matching coverage (strict rules, `data/coverage.txt`)

- Jan Aushadhi medicines with a switchable salt_key: **1,979 of 2,086 (94.9%)**. The rest are vaccines, multivitamins without strengths, combi-kits, and 33 products whose sensitive salt form is not stated.
- Jan Aushadhi keys that match at least one brand: **1,552 of 1,979 (78.4%)**. The 427 that do not are listed with the reason in `data/near_miss.csv`: 332 combinations not sold as brands, 64 same salts at a different strength, 31 same salts and strength in a different form or release.
- Active keyed brand rows with a Jan Aushadhi generic: **141,081 of 230,909 (61.1%)**. With a Jan Aushadhi generic or a free government listing: **69.0%** (about 62% counting only exact-strength free matches).
- Top 500 most-branded salt_keys: **328 (65.6%)** have a Jan Aushadhi generic.
- After the safety locks: brand rows with a switchable Jan Aushadhi generic **131,185 (56.8%)** (before the benzodiazepine lock).

### 5.2 Brand data spot check (`checks/spot_check_2026-12-06.csv`)

10 random brands checked by hand against live pharmacy sites on 6 Dec 2026:
- **Compositions:** 8 of 10 confirmed; 1 conflict (Celonac Plus: one site lists paracetamol 325 mg, our data 650 mg); 1 not found (Fenaczone P, possibly discontinued).
- **Prices:** 4 same, 1 about the same, 4 changed (−6% to +37%), 1 not found. So brand MRPs are shown as approximate, and the learning layer re-checks them.

### 5.3 Safety lock coverage (live on Neon, 6 Dec 11:55 PM)

- `medicine_options`: **1,457 salt_keys / 19,627 brands locked**; 11,251 keys / 211,016 brands not locked.
- Checked by hand: Placida (flupenthixol + melitracen) and plain escitalopram stay switchable on an exact match; alprazolam + propranolol and clonazepam + escitalopram are locked.
- Banned combinations: after `007_banned_fdc.sql`, **0** suggestions point to a banned brand or a banned Jan Aushadhi product.
- Schedules: H 6,641 keys / 134,426 brands; H1 1,014 / 35,532; X 16 / 53.

### 5.4 Location accuracy tests

- **Re-geocoding test (6 Dec, 5:50 PM):** 150 Kendras with known exact pins and 150 government facilities with directory coordinates were re-geocoded and the error measured.
  - Kendra street-level points: median 0.4 km off, 73% within 1 km, 89% within 5 km.
  - Kendra village-level points: median 0.6 km, 96% within 5 km.
  - PIN centre: median 2.5 km, 76% within 5 km.
  - Government village-level points: median 5.4 km, only 48% within 5 km, so these are shown as "approximate area" with directions by name.
  - Caveat: the Kendra sample leans towards Kendras Google already knows (more urban), so real error on the rest is probably higher.
- **Directory vs Google:** government directory points against Google-verified CHCs: median 50 m apart, 77% within 1 km.
- **Acceptance rules for an exact Kendra:** a Google listing must look like a Kendra, sit within 8 km of the PIN centre (60 km on a strong same-district address match), and share 2+ locality words with our address (or 1 word + the same house number); one Google place can claim at most one Kendra. The statewide nearby search accepted a Jan Aushadhi listing within about 600 m only if exactly one unclaimed listing shared 2+ locality words, or 1 word + the same plot number, or sat within 50 m.

### 5.5 Gold sets and the IIIT Lucknow sweep (`demo/`)

- **Government gold set (8 facilities, 6 DH + 2 CHC in Lucknow):** checked by Kundu on 6 Dec; 7 correct, 1 (CHC/PHC Sarojini Nagar) moved about 35 m to Kundu's verified point and stored in `data/manual_pins.csv` as `team_pin`. Lokbandhu was 6.7 km off and now uses its Google listing.
- **Kendra gold set (30 Kendras in Lucknow):** all 30 are Google-listed. Kundu checked the 5 approximate ones first: each geocoded point was some other chemist with no Jan Aushadhi signage (the official addresses use khasra/plot numbers that Google misreads), so they were swapped out (`demo/lucknow_gold_set_dropped.csv`).
- **10 km sweep around IIIT Lucknow:** 84 Jan Aushadhi listings found on Google; matched one-to-one to the official list by PMBJK code or strict address agreement; **51 exact Kendras** now in the demo set (`demo/iiitl_10km_kendras.csv`); 35 listings with no safe match flagged, not added (`demo/iiitl_listings_unmatched.csv`).
- **Demo rule:** only exact (Google-listed or team-pinned) Kendras appear in live demo flows.

### 5.6 Load verification

- Full rebuild from scratch tested locally in about 15 s (Postgres 16 + PostGIS 3.4) and on Neon in about 35 s with no errors.
- Row counts matched after load: 246,068 brands, 28,910 places, 4,585 hold-capable Kendras, 75 districts, 4 banned Jan Aushadhi products; after the rule update, 284 high-risk salts and 793 schedule rows.
- `checks/bench.sql` timings: brand fuzzy search about 10 ms, options about 8 ms, nearest Kendras about 9 ms (local); 0.4 to 11 ms on Neon.

### 5.7 End-to-end check with the AI reader

The matcher (`davakavach-ai/harness/matcher.py`) uses these tables. On the 17-image synthetic benchmark with Gemini Flash-Lite (6 Dec): **0 dangerous suggestions**, locked drugs never switched (7 of 7), correct salt_key 30 of 30. The images are synthetic, so this is an upper bound; the pitch number will come from the OpenAI run on real photos.

---

## 6. Rules and locks, in plain words

| Rule | What happens | Where |
|---|---|---|
| Identical only | A switch is offered only when salt, salt form, strength, dosage form and release type are all stated and identical. Ambiguous means no salt_key means no switch. | `saltkey.py`, `merge_map.csv` |
| High-risk lock | Thyroid, blood thinners (incl. DOACs), heart (narrow-index), all seizure drugs (incl. MHRA category 3), immunosuppressants, oral chemo, insulin, opioids, biologics and others: shown, never switched, "ask your doctor". Some locks apply only to certain forms (`lock_forms`) or to modified-release only (`sr_only`). | `high_risk_salts` |
| Sulfonylureas | Glimepiride, gliclazide, glipizide, glibenclamide and their metformin combinations: locked (briefly unlocked on 6 Dec afternoon, re-locked that evening as the Responsible-AI proof). | same |
| Benzodiazepines | Any product containing a benzodiazepine (17 + etizolam), alone or in a combination, is locked. Other psychiatric drugs switch only on an exact match. | same |
| Deliberately not locked | Aspirin, clopidogrel, gabapentin, pregabalin, doxofylline, carbimazole, propylthiouracil, clindamycin, progesterone, ethinyl estradiol, oral prazosin/minoxidil/clonidine, dronedarone. | team decision after external review |
| Schedule H / H1 | Hold token says "bring your original prescription". | `rx_schedule` |
| Schedule X | No hold. Buy in person with the original prescription. | same |
| Banned FDCs | Never suggested; the prescribed brand gets a warning. | `banned_fdcs`, hits tables, `007` |
| Children | Age, form and strength rules lock the switch and ask to verify. | `pediatric_rules` |
| Free medicine | Exact SDH/DH match: green ₹0. Name-only SHC/PHC/CHC match: amber "on the free list, confirm the exact mg", never ₹0 and never counted in savings. | `medicine_options`, `display_rules.json` |
| Unsure handwriting | Any match that is not an exact brand-name hit must pass the symptom-icon check (12 icons, medicine name hidden until the pick, pass only if the pick is in the salt's therapeutic class); otherwise "पक्का नहीं". | `display_rules.json`, matcher |
| e-Sanjeevani | Free tele-consult card when a line is high-risk, Schedule X, banned, a child-lock or unsure. | `esanjeevani_handoff.json` |
| Prices | The AI never sets a price. Web search reads only the MRP of an already-matched salt_key, from the allowlist, and code checks it against the ceiling and the usual range. | `004_learning.sql` |

No pharmacist has reviewed these lists (none is available to the team); instead every row cites a published source.

---

## 7. Known limitations

1. **Brand data is 2 to 3 years old** and scraped: about 1 in 3 prices have drifted, some brands are discontinued, and new launches are missing. Brand prices are shown as approximate and re-checked by the price job.
2. **3+ salt combinations are truncated** in the brand source (only 2 composition columns): 5,504 brands get no salt_key and are never switched, and 1,070 might be banned combinations that we cannot confirm.
3. **No switch is risk-free in absolute terms.** The rules guarantee identical stated composition; they cannot catch an error in the source data itself (for example a typo in the Jan Aushadhi list).
4. **Free lists at SHC/PHC/CHC give names only,** so those matches stay amber.
5. **Injections rarely join** (per ml vs per vial). Fine for an outpatient demo.
6. **Kendra locations:** only 20% are shop-exact; the rest are street, village or PIN level and shown as "about X km". Official addresses use khasra numbers that mislead geocoders.
7. **Government facility list** covers about 79% of sub-centres, 88% of PHCs, 80% of CHCs and about 100% of district hospitals compared with official 2024-25 counts. Village-level government points are weak (median 5.4 km off). Some Lucknow duplicates (CHC BKT, Gosainganj, RML) to avoid in the demo.
8. **No private pharmacies, opening hours or phone numbers** (out of scope by decision).
9. **Not loaded yet:** GSR 607(E) (alcohol-based liquids, from 9 Jan 2027) and the draft GSR 745(E).
10. **Hosting is in Singapore,** not India.
11. **Demo store** (`008_demo_store.sql`, DEMO-LKO-01 "Simulated") is not on Neon yet; it goes with the next approved run.
12. **No pharmacist review.**

---

## 8. Update procedures

All Neon writes run from Kundu's laptop with Kundu's explicit OK each time. Connection string from `secrets/neon.env`.

**Full rebuild (about 35 s on Neon)**
```
cd davakavach-db/data
psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -f ../sql/001_schema.sql
psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -f ../sql/002_load.sql
psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -f ../sql/003_views.sql
psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -f ../sql/004_learning.sql
psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -f ../sql/005_rules.sql
cd ../rules
psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -f load_guardrails.sql
cd ../data
psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -f ../sql/006_locations.sql
psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -f ../sql/007_banned_fdc.sql
psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -f ../sql/008_demo_store.sql
psql "%DATABASE_URL%" -f ../checks/bench.sql     (run twice; the second run is warm)
```

**Routine updates**

| What changed | Do this |
|---|---|
| Jan Aushadhi product list (monthly) | Download the CSV by hand; `python3 -I scripts/import_ja.py "<Product List.csv>" data/ <date>`; `to_pg_arrays.py`; reload `ja_products`; run 007; `REFRESH MATERIALIZED VIEW medicine_options;` |
| NPPA ceilings (each notification, and the 1 April WPI revision) | `import_nppa.py "<All Drugs Ceiling Prices.xlsx>" data/`; reload; refresh `medicine_options` |
| NHM free lists | `import_eml.py <folder of EML PDFs> data/`; reload `free_drugs`; refresh |
| High-risk or schedule decision | Edit `scripts/build_rules.py`; `python3 -I scripts/build_rules.py data/all_salts.csv sources/rule_lists data/`; re-run `005_rules.sql` (it refreshes `medicine_options`) |
| Banned FDC list | `build_banned_fdcs.py ...`; re-run `load_guardrails.sql` and 007 |
| Kendra openings and closures (every 6 months, with the learning job) | Download the Kendra PDF by hand; `import_kendras.py`; new Kendras go through Places then Geocoding; re-run 006 then 007. Kendras missing from the new PDF are dropped. |
| A verified pin | Add a row to `data/manual_pins.csv` (`team_pin`); re-run 006 then 007 |
| Google coordinates older than 30 days | Refresh from `google_place_id` (Google terms) |
| Brand prices | Nightly job: top keys from `refresh_queue`, web search on the allowlist, insert into `price_observations`, `lib/` applies the promotion rule |
| Any re-import of a reference table | `REFRESH MATERIALIZED VIEW medicine_options;` |

Rebuilding the salt_key from raw sources is in `davakavach-db/README.md` ("Re-running"). Always build `merge_map.csv` first in strict mode.

---

## 9. Where everything is on the D drive

```
D:\davakavach hackathon\
  DATABASE.md                 this document
  MANIFEST.md                 what was copied from where
  project-files\              full copy of the project's shared folder (6-7 Dec 2026)
    davakavach-db\            database: sql\, data\, rules\, scripts\, sources\, checks\, demo\, sweep\, bundle\
    davakavach-ai\            prescription-reading prompt, harness, test images, benchmark results
    davakavach-api\           backend API contract and on-site build plan
    davakavach-log.md         running activity and decision log
    uploads\hearth\           uploaded files (original ids); uploads\named\ has readable copies
    docs\                     this document
  from-downloads\             project files from Downloads (originals left in place)
    sources\                  official downloads (Jan Aushadhi, EMLs, NPPA, directories, OSM extract)
    neon-bundle\              the bundle loaded into Neon (without its .env) + dk_neon.zip
    gold-sets\                gold-set CSVs as downloaded on 6 Dec (earlier versions; project-files\davakavach-db\demo has the current ones)
    ai-datasets\              handwritten prescription word datasets (Dataset.zip, RxHand Original.zip)
  secrets\                    KEYS AND CONNECTION STRINGS. Never share, upload or commit.
```
