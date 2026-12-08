# DavaKavach reference database — prep kit (5–6 Dec 2026)

Everything joins on `salt_key`:  `<salt> <strength> + … | <form>[ sr]`, salts sorted A→Z.
Example: `domperidone 30mg + pantoprazole 40mg | capsule sr` (Pan-D).

## Load into Neon (on 8 Dec)
```bash
cd data/
psql "$DATABASE_URL" -f ../sql/001_schema.sql   # extensions + all tables (reference + live)
psql "$DATABASE_URL" -f ../sql/002_load.sql     # \copy the CSVs below
psql "$DATABASE_URL" -f ../sql/003_views.sql    # medicine_options (materialised)
psql "$DATABASE_URL" -f ../sql/004_learning.sql # learning layer
psql "$DATABASE_URL" -f ../sql/005_rules.sql    # high_risk_salts + rx_schedule, brand_rules view, refresh
```
Tested end to end on Postgres 16 + PostGIS 3.4 (same extensions Neon offers). After loading the rule tables
(`high_risk_salts`, `rx_schedule`, `ceiling_prices`) run `REFRESH MATERIALIZED VIEW medicine_options;`.

## What's in data/
| File | Table | Rows | Source |
|---|---|---|---|
| brands_pg.csv (brands.csv = readable copy) | brands | 246,068 active (7,905 discontinued dropped); 236,680 with salt_key | github.com/junioralive/Indian-Medicine-Dataset |
| ja_products_pg.csv | ja_products | 2,453 (2,086 medicines, 367 surgical/nutraceutical); 2,012 keyed | janaushadhi.gov.in Product & MRP list CSV, 5 Dec 2026 |
| places_kendra.csv | places (ja_kendra) | 4,585 UP Kendras; 4,475 at PIN centroid, 109 at district centre (bad PIN), 1 none | janaushadhi.gov.in Locate Kendra PDF, 5 Dec 2026 |
| pincodes.csv | pincodes | 19,300 PINs (1,653 UP; 1,606 with coordinates) | data.gov.in All India Pincode Directory (github.com/dropdevrahul/pincodes-india mirror) |
| free_drugs.csv | free_drugs | SHC 108 · PHC 175 · CHC 296 (names only) · SDH 463 · DH 580 (one row per strength) | NHSRC EMLs: SHC/PHC/CHC June 2026, SDH/DH Jan 2024 |
| places_govt.csv | places (govt) | 413 UP govt facilities: 388 CHC, 23 DH/medical college, 2 PHC; 410 located (PIN or district centre — the source has NO coordinates for UP) | data.gov.in National Hospital Directory with Geo Code (updated Aug 2026) |
| ceiling_prices.csv | ceiling_prices | 915 NPPA ceilings (SO 25-Mar-2026), 837 keyed; 616 medicine keys get a ceiling | NPPA Compendium of Prices 2026 (nppaipdms.gov.in), "All Drugs Ceiling Prices" |
| merge_map.csv | — (used by saltkey.py) | which salt-form names may fold into their base, with the reason | build_merge_map.py |
| near_miss.csv | — | 394 JA keys with no brand match, with the reason | coverage.py |

## Join coverage (brands ↔ Jan Aushadhi), strict safety rules
- Jan Aushadhi medicines with a switchable salt_key: **1,979 / 2,086 (94.9%)**. The rest: vaccines, multivitamins without strengths,
  combikits, and 33 products whose sensitive salt form isn't stated.
- Jan Aushadhi keys that match ≥1 brand: **1,552 / 1,979 (78.4%)**.
- Active brand rows (with a switchable key) that have a Jan Aushadhi generic: **141,081 / 230,909 (61.1%)**.
- Top-500 most-branded salt_keys: **328 / 500 (65.6%)** have a JA generic.
- Brand rows with a JA generic **or** a free government listing: **69.0%**.
- near_miss.csv lists every JA key with no brand match and why.

## salt_key rules (scripts/saltkey.py — every importer uses it)
- Salt names: lowercase ASCII; pure spelling folded (amoxycillin→amoxicillin, cetrizine→cetirizine, thyroxine→levothyroxine, HCl→hydrochloride,
  water of crystallisation ignored).
- **Salt forms (strict, default `DK_STRICT=1`):** a salt-form name folds into its base ONLY when that drug has exactly one salt form
  anywhere in brands + Jan Aushadhi (e.g. only "ciprofloxacin hydrochloride" exists → = ciprofloxacin). If two forms exist
  (diclofenac sodium/potassium, metoprolol succinate/tartrate, betamethasone valerate/dipropionate, prednisolone acetate/sodium phosphate…)
  they stay apart. merge_map.csv has every decision with its reason (166 merges, 35 kept apart).
- **Never switchable:** `KEEP_VARIANT` salts never merge; and if one of them is written without its form
  ("Diclofenac (50mg)") the product gets no salt_key at all (status `salt_form_unspecified`): unknown form = no switch.
- Strengths: mg (under 1 mg shown as mcg), g→mg, IU, %; liquids per ml (125mg/5ml → 25mg/ml), 3 significant figures.
  Brand syrups that give only "5mg" are assumed per 5 ml (flag `strength_assumed_per_5ml`).
- Form: tablet, capsule, oral liquid (syrup/suspension/dry syrup), injection, cream, gel, eye drops, … (FORM_MAP).
- Modifier (in the key): `sr` (SR/ER/XR/XL/CR/PR/MR/LA/CD/retard/prolonged…) > `gr` (gastro-resistant/enteric/DR) > `dt` (dispersible) > `md`
  (mouth-dissolving). `gr` is dropped only for PPIs (pantoprazole, rabeprazole, omeprazole, esomeprazole…), which exist only as gastro-resistant.
  Brand modifier comes from the pack label, not the name ("Critor MR" = muscle relaxant, not modified release).

## Known gaps / decisions for the team
1. **Brands with 3+ salts are truncated in the source** (only 2 composition columns). 5,504 such rows get `salt_key = NULL`
   (`salt_key_status = composition_truncated`) so they can still be found by name but are never switched.
2. **No switch is ever "zero risk" in absolute terms** — the data can be wrong (scraped brand compositions, typos in the JA list).
   What the rules guarantee: a switch is offered only when salt, salt form (where it matters), strength, dosage form and release type are
   all stated and identical on both sides. Anything ambiguous gets no key. Pharmacist to review KEEP_VARIANT, ALWAYS_ENTERIC and merge_map.csv.
3. **SHC/PHC/CHC 2026 lists give names only** → `free_at_levels_salt_only` ("free at CHC — check strength"). Only SDH/DH match exactly (`free_at_levels`).
   Don't show "₹0 free" as certain for salt-only matches.
4. **Prices:** compare per unit (`ja_price_per_unit` vs `median_brand_per_unit`). The cheapest brand per unit is often a
   scraped outlier; brand MRPs are approximate ("approx. MRP").
5. Injections rarely join (per-ml vs per-vial). Fine for an OPD prescription demo.
6. Kendra locations are PIN centroids (a few km), so the 3 nearest Kendras can tie on distance. Good enough for "nearest".
7. high_risk / rx_schedule come from 005_rules.sql (see "Rule tables" below).

## Still open
- **Govt facilities are thin:** the National Hospital Directory names only 388 of UP's ~950 CHCs and almost no PHCs, with no UP coordinates.
  Better source for a pilot: ABDM Health Facility Registry. For the demo this is enough (CHCs + DHs in every district).
- Rule tables done 6 Dec (see below). No pharmacist review: every row cites a published list instead.

## Re-running (strict mode is the default; build merge_map first)
```bash
export DK_STRICT=1
DK_MERGE_MAP=/nonexistent python3 -I scripts/import_brands.py <DATA> /tmp/s1 && DK_MERGE_MAP=/nonexistent python3 -I scripts/import_ja.py "<Product List….csv>" /tmp/s1
DK_MERGE_MAP=/nonexistent python3 -I scripts/build_merge_map.py /tmp/s1/brands.csv /tmp/s1/ja_products.csv data/merge_map.csv
python3 -I scripts/import_facilities.py <hospital_directory.csv> data/pincodes.csv data/
python3 -I scripts/import_nppa.py "<All Drugs Ceiling Prices.xlsx>" data/
python3 -I scripts/import_brands.py <Indian-Medicine-Dataset/DATA> data/
python3 -I scripts/import_pincodes.py <pincodes-india/pincode.csv> data/
python3 -I scripts/import_ja.py "<Product List….csv>" data/ 2026-12-05
python3 -I scripts/import_kendras.py "<kendra….pdf>" data/pincodes.csv data/
python3 -I scripts/import_eml.py <folder with the 5 EML PDFs> data/
python3 -I scripts/coverage.py data/brands.csv data/ja_products.csv data/near_miss.csv
python3 -I scripts/to_pg_arrays.py data/brands_pg.csv salts strengths   # (copy of brands.csv)
python3 -I scripts/to_pg_arrays.py data/ja_products_pg.csv salts strengths
```

## Self-learning tables (sql/004_learning.sql, added 6 Dec)
Run after 003. AI output never goes straight into reference tables; it lands here and code promotes it.
- `price_observations`: the promotion rule (trusted when 2 different sites/stores agree within ±5% per unit in 30 days, or a store/team confirms; 90-day expiry → re-search) runs in TypeScript `lib/` (built on site), not in Postgres functions (course correction 6 Dec night). `learned_prices` view = latest trusted price.
- `allowed_price_domains`: JA, NPPA, 1mg, PharmEasy, Netmeds, Apollo.
- `brand_candidates`: new brands; accepted only when 2 sources give the same clean salt_key, else searchable but never switched.
- `location_confirmations`: store GPS pins (applied at once), user check-ins (3 within 100 m), OSM.
- `stock_answer_log`, `search_log` (no personal data): stock history and demand by district.
- Web search is for **prices only**, never for deciding substitutes.
Tested locally: 2 agreeing sites → trusted, 3rd at +60% stays pending.

## Rule tables (sql/005_rules.sql, added 6 Dec, revised after external review) — built by scripts/build_rules.py
```bash
python3 -I scripts/build_rules.py data/all_salts.csv sources/rule_lists data/   # -> high_risk_salts.csv, rx_schedule.csv, rules_match_report.csv
```
**high_risk_salts (269 salt names)**: never auto-switched, even to the same salt. The app says "ask your doctor before changing".
Every row has `source` and `basis`. Sources:
- NTI lists of 9 regulators (US FDA, Health Canada, EMA, Japan, Korea, Egypt, Jordan, Saudi, Hong Kong + China consensus):
  Liu et al., *Pharmaceutics* 2026;18(9):1190, doi:10.3390/pharmaceutics18091190, Table 1.
- MHRA Drug Safety Update 24-Nov-2017, antiepileptic categories 1–3.
- ISMP high-alert lists (antithrombotics, oral sulfonylureas, immunosuppressants, oral chemo, insulin, opioids, pregnancy-contraindicated; acute care: antiarrhythmics).
- NHS SPS "Example medicines to prescribe by brand name" (updated 2-Apr-2026): biologics, clozapine, MR opioids, MR diltiazem/nifedipine,
  mesalazine, metolazone, rivastigmine patches, MR methylphenidate, inhalers.
- IDSA 2023 (aminoglycoside/colistin monitoring); team handoff examples.
`lock_forms` narrows a lock to some forms (NULL = all): e.g. tacrolimus/ciclosporin only tablets/capsules/liquids/injections, clonidine only
patches, rivastigmine only patches, aminoglycosides only injections, inhaled drugs only inhalers/rotacaps. `sr_only` locks only modified-release
(nifedipine/diltiazem/morphine/oxycodone/tramadol/tapentadol/methylphenidate MR).
Not locked on purpose: aspirin, clopidogrel, gabapentin, pregabalin, doxofylline, carbimazole, propylthiouracil; and by team decision 6 Dec
(after the external review in sources/rule_lists/external_review_gemini_2026-12-06.md): clindamycin, progesterone, ethinyl estradiol,
oral prazosin/minoxidil/clonidine, dronedarone. DOACs, all seizure drugs (incl. MHRA category 3) and sulfonylureas incl. metformin combos
(glimepiride, gliclazide…; re-locked 6 Dec night as a Responsible-AI proof) stay locked.

**rx_schedule (793 rows)**: Drugs Rules 1945. H/H1: the token says "Bring your original prescription". X: no hold.
- H: GSR 160(E) 2006 + etizolam (2017), 14 topical steroids (2018), acitretin (2022); class entries (Antibiotics, Corticosteroids, sex hormones…)
  expanded to INN members. Chlorphenamine and dextromethorphan are not H (omitted 2010). **Note 6 (GSR 135(E) 16-02-2026):** Schedule K
  item 15 contraceptives are not Schedule H, so levonorgestrel, desogestrel, norgestrel, centchroman and ethinyl estradiol carry no H.
- H1: GSR 588(E) 2013 (46) + oxytocin 2018 + tapentadol 2021 + oseltamivir/zanamivir 2024 + **pregabalin GSR 377(E) 2026 (in force 16-11-2026)**,
  plus **hydroxychloroquine** (Section 26B order GSR 219(E) 2020, H1 conditions). Not loaded: GSR 607(E) alcohol >12% liquids (effective 9-01-2027,
  formulation class) and draft GSR 745(E) (flupentixol, zopiclone, gabapentin, carisoprodol).
- X: 16 entries incl. ketamine (GSR 724(E) 2013).
- The lists are secondary compilations; notification numbers let anyone verify on CDSCO. Post-2006 Rx drugs (metformin etc.) have no schedule.

**Coverage (local test, 6 Dec, after all decisions):** of 12,708 salt_keys and 230,909 keyed brand rows:
high-risk 1,303 keys / 17,071 brands (7.4%). With unkeyed brands, `brand_rules` flags 17,994 of 246,068.
JA-switchable keys locked: 247 (8,372 brands). Brand rows with a switchable JA generic: 131,185 (56.8%).
Guardrails (banned FDCs, pediatric, schemes, e-Sanjeevani): see rules/README.md.
Schedule: H 6,641 keys / 134,426 brands; H1 1,014 / 35,532; X 16 / 53.
`brand_rules` view gives the same flags per brand straight from `brands.salts`, so unkeyed brands (e.g. "Phenytoin (100mg)") are flagged too.

## Exact locations (sql/006_locations.sql, added 6 Dec)
- `scripts/geocode_places.py` looks up each Kendra on Google Places (Text Search Pro; India free cap 35k/month; script hard-stops at 30k/month, counter in ~/.dk/places_calls.csv). Key file is NOT in project files.
- A match is accepted only if: name looks like a Kendra/facility, within 8 km of the PIN centroid, and Google's address shares ≥2 locality words or 1 word + a house number with ours. One Google place → at most one Kendra (best score).
- Result 6 Dec (all 4,585 UP Kendras, 2 passes, ~8.2k calls): 648 exact (`google_places`, Lucknow 102/397) + 70 right-town-only (`google_places_town`, rare town name match ≤5 km, treated as approximate). Pass 2 re-queried rejects without PIN and accepted up to 60 km when the address strongly matched in the same district (PIN centroids are often 10–45 km off in rural UP). Rest keep PIN/district centroid; `place_directions` gives an address-text Maps link for them, place_id link for exact ones.
- Govt facilities (6 Dec): 173 of 413 exact (CHCs matched on town name incl. spelling variants like Khandoli/Khandauli; facility type must match: CHC≠PHC≠private hospital; district hospitals/medical colleges by district). Output data/places_google_govt.csv; 006 loads data/places_google_load.csv (Kendras + govt combined).
- Most UP Kendras simply aren't on Google Maps under a matching address; further gains need store-pinned GPS (store app) or user check-ins (004 location_confirmations).
- Google terms: place_id kept forever; refresh lat/lng from place_id every 30 days.
- Run order (updated 6 Dec night): from data/ run 001–005; from rules/ run `load_guardrails.sql`; from data/ run `006_locations.sql` then `007_banned_fdc.sql`, then `008_demo_store.sql` (simulated demo Kendra). Full rebuild tested locally (~15 s).

### Locations update (6 Dec, afternoon)
- **Govt facilities** now come from the geocoded Health Centres Directory (Kundu's download `geocode_health_centre.csv`; `scripts/import_health_centres.py` → `data/places_govt_all.csv`, loaded by step 1 of `006_locations.sql`). UP only, sub-centres skipped: **4,065 facilities (3,105 PHC, 778 CHC, 182 DH)**, 3,565 with directory coordinates + 176 Google-verified = **92% with real coordinates**. Directory points vs Google-verified CHCs: median 50 m apart, 77% within 1 km. Points outside UP, >60 km from the district centre, or shared by 3+ facilities fall back to the district centre (flag in `coord_issue`).
- **Kendras without a Google Places match**: Google Geocoding on the address (`scripts/geocode_address.py` → `data/places_geocoded.csv`, step 3 of 006): 3,632 placed — `geocoded_street` 2,527 (building/street/road) and `geocoded_locality` 1,105 (village/town). These are approximate (right street/village, not the shop); shown as "about X km".
- Kendra location sources now: google_places 648 (exact), google_places_town 70, geocoded_street 2,527, geocoded_locality 1,105, PIN/district centroid 234.
- ⚠️ `pincodes.csv` district means are corrupted for some districts (e.g. Azamgarh mean lat 19.5). District centres now come from the health directory medians (`data/district_centres.csv`).
- Google usage Dec 2026: Places 8,821 calls (free 35k), Geocoding 3,873 (free 70k).

### Govt facilities update (6 Dec, 4 PM)
- Sub-centres added as `facility_level = 'SHC'` (Ayushman Arogya Mandir sub-centres; they give the SHC free-drug list, 108 rows in free_drugs). Codes: PHC/CHC/DH `UPHCnnnnn`, sub-centres `UPSCnnnnn` (stable).
- Now: SHC 20,260 (18,734 real coords), PHC 3,105 (2,953), CHC 778 (651), DH 182 (170). Google retry on 321 centroid facilities added only 7 safe matches (generic names like "Primary Health Center" matched many facilities → rejected as ambiguous).
- Modern counts (Health Dynamics of India 2024-25, as on 31 Mar 2025): UP rural SC 25,751, rural PHC 3,030, rural CHC 945. Lok Sabha / RHS 2021-22: PHC 3,513 (incl. urban), CHC 841, DH 169.

### Location clean-up (6 Dec, 5 PM)
- **Pincodes**: table now UP only (`data/pincodes_up.csv`, 1,653 PINs, loaded by 002). `scripts/fix_pincodes.py` re-checks each PIN against its district centre; 181 bad post-office centroids repaired (175 via Google `postal_code` geocode, 6 → district centre). Column `source` says which. The all-India `pincodes.csv` stays only as a raw input to the import scripts; it is not loaded.
- **District names** standardised by `scripts/districts.py` (Allahabad→Prayagraj, Faizabad→Ayodhya, C S M Nagar→Amethi, …).
- **Govt facilities on a district centre**: 1,719 re-geocoded by facility + village/block name (`data/places_geocoded_govt.csv`, step 3b of 006): 1,644 now at village level (`geocoded_locality`, approx). 75 stay on the centroid (Google answer in the wrong area / too far / too coarse).
- **Lucknow Kendras (no hand pinning)**: `scripts/nearby_kendras.py` searches Google Places for "Jan Aushadhi Kendra" inside a ~600 m box around each geocoded address; accepted only if exactly one unclaimed JA listing is there AND it shares a locality word with our address (or is <150 m away). 288 searched → 31 added as exact (`google_places`). Lucknow exact now 133 of 397. Output `data/places_nearby_lucknow.csv`, merged into `places_google_load.csv`. Can be run for other districts (`--district X`, ~1 Places call per Kendra).
- Kendra sources now: google_places 679, google_places_town 70, geocoded_street 2,500, geocoded_locality 1,101, PIN/district centroid 234.
- **Closures**: re-import the official Kendra PDF every 6 months, with the learning job. Kundu downloads it (govt sites block automation); run `import_kendras.py`, then 006. Kendras missing from the new PDF are dropped; new ones go through Places → Geocoding.
- **Scope (Kundu, 6 Dec)**: no private pharmacies yet; one demo store configured once the PWA/backend exist; no opening hours/phones.
- **ABDM Health Facility Registry**: production source for govt facility coordinates. Needs ABDM sandbox registration (client ID/secret, approval takes days); the public facility search has no bulk export. Not for the hackathon.
- Google usage Dec 2026: Places 9,430 calls (free 35k), Geocoding ~5,950 (free 70k).

### Nearby search for all UP + district names (6 Dec, 5:30 PM)
- `nearby_kendras.py` run for all 3,601 approximately placed Kendras (3,601 Places calls; raw answers cached in `data/nearby_raw.jsonl`, so the decision rule can be re-tuned for free with `--decide-only`). Stricter rule: a Jan Aushadhi listing inside ~600 m must share 2+ locality words with our address, or 1 word + the same house/plot number, or sit within 50 m of our point; exactly one such listing; not claimed by another Kendra. Accepted 241 (`data/places_nearby_all.csv`); 13 of the earlier 31 Lucknow matches failed the stricter rule and were removed.
- Kendras now: exact 920 (20%), street/town 2,390, village 1,040, PIN area 216, district centre 19. Lucknow exact 157/397.
- **District names**: new tables `districts` (75, with centre) and `district_aliases` (102 spellings → current name), loaded by 006 step 3c; `places.district` and `pincodes.district` rewritten to the current name (Prayagraj, Ayodhya, Amethi, Lakhimpur Kheri, …). App code should map any user/stored district through `district_aliases`.
- Step 3d: 8 govt rows still carried corrupted old PIN means (one >700 km off) → reset to the district centre.
- Govt precision: real coordinates 22,508; village level 1,644 (moved median 22 km from the district centre, middle half 14–32 km); PIN area 102; district centre 71.

### Course correction (6 Dec night, Kundu)
- Track is **Use Case #8** (Affordable Medicine Discovery).
- Location DB is CLOSED (no more geocoding). Maps rule: Google Places/Geocoding coordinates are NOT drawn on Leaflet/OSM tiles; patient results are distance-sorted cards + "Open in Google Maps" (`query_place_id`) links (`place_directions` view). Leaflet only for the `/shortage` district map. Production geo source: Mappls / ABDM HFR.
- No business logic in Postgres functions: `promote_prices()` / `expire_prices()` removed from 004; rules move to TypeScript `lib/`.
- `places`: `operator_token` (secret `/store/t/<token>` URL), `store_uid`, `operator_pin_hash` (4-digit PIN, hashed in TS) for the seeded demo Kendra only; no signup/registration tables. `accepts_holds` (generated) = Jan Aushadhi Kendras only: Level 1 govt facilities are read-only guidance, never holds. `hold_requests.user_hash` for the 1–2 active holds cap.
- **Banned FDCs (6 Dec night):** `007_banned_fdc.sql` flags `ja_products.banned_fdc` (4 JA products: drug codes 603, 610, 625, 1543) and `brands.banned_fdc` (307 exact hits) from the rules thread's hit lists; `medicine_options` (003) skips flagged rows, so a banned combination is never suggested as the cheaper option. The prescribed brand itself is warned about by lib/ using `banned_fdc_brand_hits`.
