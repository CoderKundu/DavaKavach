# DavaKavach — Activity & Decision Log

A running log of everything we do and decide. Newest entries at the bottom of each day. Times are IST.

**Legend:** 🟢 Decision · 🔧 Work done · ❓ Open question · ⚠️ Caveat / risk · 📥 Input from team

---

## Context (as of 5 Dec 2026)

- **Event:** AI Kaushal Hackathon 2026 (InMobi × Govt of UP × IIIT Lucknow), Use Case: Affordable Medicine Discovery.
- **On-site round:** IIIT Lucknow, 8–9 Dec, 24 hours (assumed 11 AM to 11 AM).
- **Team:** 3 people (Backend + data, AI + rules, Frontend + demo).
- **Rule:** all app code is written on site. 3–7 Dec is prep only: data, prompt, rule tables, sketches, scripts.
- **Deliverables:** a 3–5 minute video (aim for 4) and slides or a doc.
- **Product:** prescription photo → matched salt → ₹0 at a govt centre, the Jan Aushadhi price, or the cheapest brand → nearest stores → 3-store hold → token DK-xxx (valid 2h) → scheme card → Hindi voice summary.
- **Core rule:** AI reads and explains; code decides. We change the brand, never the salt.
- **Source docs:** Team Handoff, Product Development Plan (PDF), Datasets tracker (xlsx, 13 datasets).

---

## Sat 5 Dec 2026

**11:27 PM**
- 📥 Kundu shared the Team Handoff and the Product Development Plan. Coordinator caught up and listed the open items: AI provider choice, WhatsApp demo setup, `salt_key` cleanup, and facts to confirm (Kendra count, Schedule H1 2026, high-risk review).

**11:36 PM**
- 🟢 **AI provider: OpenAI.** The hackathon team is providing API credits, so Gemini is dropped.
- 🟢 **First order of work: the database.**
- 📥 Datasets tracker (13 datasets) shared.
- 🔧 WhatsApp bare-minimum plan given (recommended: Meta Cloud API test number over the Twilio sandbox):
  1. Meta developer account → Business app → add WhatsApp (free test number)
  2. Add up to 5 verified recipient phones (3 team + 1 demo)
  3. Swap the 24h temporary token for a permanent system-user token
  4. Webhook on public HTTPS (Vercel stub or ngrok) with a verify token, subscribed to `messages`
  5. Test: receive and download a photo, reply buttons with short Hindi labels, a list message, a link
- 🔧 Database thread started.

**11:40–11:56 PM**
- ⚠️ The cloud machine is blocked from all gov sites (janaushadhi, data.gov.in, nhsrc, nppa, cdsco). The built-in browser's downloads don't save either, so the gov files are downloaded by hand into `~/Downloads`.
- 🟢 Kundu approved browser downloads and folder access to Downloads.
- 📥 Kundu downloaded: the Jan Aushadhi Product & MRP CSV, the UP Kendra PDF, and the 5 NHM free-drug lists (SHC, PHC, CHC, SDH, DH).
- 🔧 Fixed a broken SDH link (an extra space in the URL).

## Sun 6 Dec 2026

**12:06 AM — database v1**
- 🔧 Built from the brands dataset (GitHub Indian-Medicine-Dataset): **2,46,068 active brands**, 2,36,680 with a clean `salt_key`.
- 🔧 Pincode directory geocoded. The schema loads on Postgres + PostGIS. "pan d" → Pan-D = `domperidone 30mg + pantoprazole 40mg | capsule sr` in about 50 ms.
- 🔧 Loaded: 2,453 Jan Aushadhi products (2,012 of the 2,086 medicines got a `salt_key`), **4,585 UP Kendras** (official count, 5 Dec), and the NHM free lists for all 5 levels.
- 📊 Coverage v1: 63.6% of brands have a Jan Aushadhi generic, and 70.5% have that or a free govt listing.
- ⚠️ The 2026 SHC/PHC/CHC free lists have no strengths, so those show as "free, check strength".
- ⚠️ 5,504 brands with 3+ salts are truncated in the source, so they're searchable but never switched.
- ⚠️ The cheapest scraped brand price is often wrong. Compare against the median brand price per tablet.
- ⚠️ Tested on a local Postgres, not on Neon yet.

**2:35 AM — salt variants**
- ❓ Kundu asked: is merging salt variants (e.g. diclofenac sodium vs potassium) standard practice, and can it backfire?
- 🟢 Answer: **no, it isn't safe as a blanket rule.** Problem cases: metoprolol tartrate vs succinate, diclofenac potassium vs sodium, valproate forms, phenytoin sodium vs base, and iron salts (different elemental iron). Safe ones: amlodipine besylate/maleate, atorvastatin calcium.
- 📥 Links given for the last two files: the National Hospital Directory with Geo Code (data.gov.in) and the NPPA Compendium of Prices 2026. The 2016 directory was dropped because it has no coordinates.

**2:43 AM — zero-risk switching**
- 🟢 **Kundu: "only continue if there is absolutely 0 risk."** New rule: offer a switch **only if salt, salt form, strength, dosage form and release type are all written out and identical.** If anything is ambiguous, there's no switch.
  - A salt form is folded to the base drug only if it's the *only* form in all of the data. Every decision is in `merge_map.csv`.
  - 5,771 brands that don't state their salt form (e.g. plain "Diclofenac") are searchable but never switched.
  - Gastro-resistant, dispersible and mouth-dissolving tablets only match the same type (pantoprazole-type drugs excepted).
- 📊 Coverage now: **61.1%** have a Jan Aushadhi generic, and **69.0%** have any cheaper option.
- 📥 Kundu downloaded both files. 🔧 Loaded NPPA: 837 of 915 ceiling prices matched, and 616 medicines show their legal max price.
- ⚠️ The hospital directory has **no UP coordinates** and only 388 CHCs, 23 DH/medical colleges and 2 PHCs. Placed by PIN centroid.

**3:07 AM — Kundu's challenges (being worked on)**
- ❓ A detailed breakdown of the 61% / 69% numbers.
- ⚠️ **PIN-centroid locations misdirect patients.** Kundu: "we need to improve this." Checking OpenStreetMap and other sources.
- ❓ The govt hospital list is thin. Is there an alternative to ABDM right now?
- ❓ Can the OpenAI API fix junk brand prices at runtime?
- ❓ Idea: a self-improving loop where verified prices and alternatives get written back into the DB.
- ❓ Does "no switch is ever absolutely risk-free" destroy the MVP?

### Still left (as of 3:10 AM)
1. AI+rules teammate: Schedule H/H1/X list + high-risk salts list.
2. A pharmacist/doctor review of `merge_map.csv`, the never-merge list, and the high-risk list.
3. Load into Neon and test there.
4. Demo seed data: 3–5 demo stores with stock answers, labelled "Simulated".
5. WhatsApp test number set up and tested before 8 Dec.
6. Confirm the on-site start and end times.

---
<!-- Append new entries below, under a date and time heading. -->

**3:10 AM — answers to Kundu's challenges (database thread)**
- 📊 **Breakdown of 61% / 69%** (230,909 safely keyed brand rows):
  - 60.4% (139,557) have a priced Jan Aushadhi exact match. 56,360 of those are also free at a govt level, and 83,197 are JA only.
  - 8.6% (19,835) have no JA match but a free govt listing. Only 4,336 match at exact strength. The other 15,499 are "free at CHC, check strength" hints. **The exact-guaranteed figure is about 62%.**
  - 31% (71,517) have no cheaper option, so the app shows the cheapest brand.
  - By form (JA / JA or free): tablet 68.5/75.0, capsule 69.8/76.8, injection 44.1/63.4, syrup 42.3/46.7, eye drops 49.9/59.6, cream 53.0/57.7. Top 100 salt combos: 77 have a JA match.
  - 15,159 rows are left unkeyed on purpose (5,504 truncated combos, 5,771 salt form not stated, 3,884 unparsed strengths), so they're never switched.
- 🔧 **Junk brand prices:** a code filter now ignores brand prices more than 5× from the median for that salt (910 of 150,237 = 0.6%, mostly a whole strip priced as one tablet). It's in `sql/003_views.sql`.
- 🟢 **The LLM never sets prices.** The AI may only *read* the MRP printed on a strip or box photo. Code then checks it against the NPPA ceiling and the typical price.
- 🟢 **Locations (proposed):**
  - Directions open Maps with the full address text, never a PIN-centre pin.
  - Distance is shown as "about X km".
  - Stores pin exact GPS once in the store app (shown as verified).
  - Add OpenStreetMap points where they exist.
  - ⚠️ The OSM query from the browser was rejected by the server (406). Retry before 8 Dec.
- 🟢 **Thin govt list (proposed):**
  - Use OSM health facilities.
  - Place facilities from the 2016 directory at their block or tehsil centre, labelled "approx, call first".
  - Present the ABDM facility registry as the production source (sandbox approval takes days).
- 🟢 **Self-improving loop (proposed):**
  - Strip scans, store answers and AI-read prices go into a `pending_observations` table.
  - An entry is promoted only after several agreeing observations, or a store or pharmacist confirms it, and it must also pass the code checks.
  - Nothing goes in automatically from the AI. Full audit trail.
  - Table to be added to the schema.
- 🟢 **MVP stance:** the pharmacist dispenses, as the law already requires. We only suggest exact matches, never guess, and mark high-risk drugs doctor-only. Pitch it as a strength.

**3:20 AM — grounded web search for prices**
- 📥 Kundu: use the OpenAI API as a grounding mechanism that searches the internet and returns verified answers.
- 🟢 **Yes, as a verified fallback.** It uses the OpenAI web search tool, restricted to trusted sites (janaushadhi, nppa, 1mg, pharmeasy, netmeds, apollo).
  - The AI returns structured fields with the source URL.
  - Code checks four things: an exact `salt_key` match, an allowed domain, the price is ≤ the NPPA ceiling, and the price is within the normal range.
  - Results that pass go to `pending_observations`. A price is trusted once 2 sites agree or a store confirms it.
  - The app shows "₹X online on <site>, checked <date>" with the link.
- ⚠️ Search takes 5–15 seconds, so it runs in the background and results are cached per salt key. Websites show discounted prices, so both MRP and selling price are stored. Pack sizes are converted to a per-unit price. Each search costs money.
- 🔧 Next: add `source_url` to the observations table in the schema. The search call itself is built on site on 8 Dec.

**3:25 AM — web search details**
- 🟢 **Model:** use the OpenAI Responses API `web_search` tool with a GPT-5-family model. Only this setup can limit search to chosen sites (up to 100 domains). Set `tool_choice: "required"` and set the user location to India. The Chat Completions API only offers `gpt-5-search-api`, with no site limits.
- 🟢 **Throttling:** searches go through OpenAI's own search system, so we never hit 1mg or PharmEasy directly. The only limit is our OpenAI tier rate limit. Results are cached per `salt_key`, and we never scrape sites ourselves.
- 🟢 **Promotion rule:** a pending price becomes trusted if any one of these holds:
  1. Two different sites agree within ±5% per unit, within 30 days.
  2. A store confirms it with one tap in the store app.
  3. A team member approves it on a review screen.
  - Anything that fails the code checks is rejected and logged.
  - Trusted prices expire after 90 days and get checked again.
  - Until then, the price shows as "online price, not yet verified".
- 🟢 **Customer experience:** about 62% of medicines answer instantly from the database. For the rest, the screen loads at once and the price card fills in after a few seconds with the site name and link. The next person asking for the same medicine gets it instantly.

**3:28 AM — web search: novelty, timing, labels**
- 🟢 **Novelty:** each piece is standard (search answers with sources like Perplexity; crowd-confirmed prices like GasBuddy and Google Maps edits). The combination for Indian medicines is our twist: web prices checked by code against the exact salt key, the NPPA ceiling and the normal range, then saved for the next person.
- 🟢 **Scope:** web search is used **for prices only**, never to decide which medicine can replace which. Matches come only from the checked reference database.
- 🟢 **Timing:** the promotion check runs at the moment an answer is saved, in the same request. One search usually returns 2–3 sites, so the price is often trusted within seconds. A nightly job only handles the 90-day expiry and re-checks.
- 🟢 **Labels:** a price that passed the code checks shows as "₹X on <site>" with the link, with no "unverified" warning. "Pending" is internal only: it controls the "you save ₹X" claim and whether the price feeds the cheapest-option ranking, and both need 2 sites or a store confirmation.

**3:30 AM — database learns while it's used**
- 📥 Kundu: "I want the database to grow with this agentic work so our tool becomes better and better."
- 🟢 **The database will learn 5 things, each behind a gate:**
  1. Prices: code checks, plus 2 sites agreeing or a store confirming.
  2. New brands: 2 sources must give the same clean salt key. Until then the brand can be searched but is never switched.
  3. Exact store and Kendra locations: from store GPS pins and user check-ins.
  4. Stock history.
  5. Demand by district.
- 🟢 **Never learned automatically:** which medicine can replace which.
- 🟢 A nightly job expires trusted prices after 90 days and re-searches them.
- 🔧 Added `sql/004_learning.sql` with `price_observations`, the `promote_prices()` and `expire_prices()` functions, the `learned_prices` view, `allowed_price_domains`, `brand_candidates`, `location_confirmations`, `stock_answer_log` and `search_log`. Tested locally: two agreeing sites make a price trusted, and an outlier stays pending.

**3:33 AM — freshness for all prices**
- 📥 Kundu: why do only web-found prices get refreshed, and not the cheaper alternatives we already have?
- 🟢 **All prices get the same freshness.**
  - Official sources (the JA list, NPPA, NHM) are re-imported by script whenever they update.
  - Brand prices come from an undated scraped dataset, so the nightly job re-checks them on the web, most-searched medicines first.
- 🔧 Added the `refresh_queue` view to `004_learning.sql`. It ranks salt keys by searches in the last 30 days and how long since they were last verified.

**3:36 AM — nightly refresh cost**
- ❓ Kundu: won't the nightly job get expensive as the database grows?
- 🟢 **No. The cost has a fixed limit:**
  - We search per salt key (12,093 unique medicines), not per brand (2.46 lakh).
  - There's a fixed nightly limit: the top N keys from `refresh_queue`.
  - Rare medicines are only refreshed when someone searches for them.
- 📊 OpenAI web search costs $10 per 1,000 calls, plus tokens. Refreshing every key every 90 days is about 135 searches a night: roughly $1.50 (₹130) a night, or ₹4k a month.
- ⚠️ Correction: OpenAI's current models are the GPT-6 family (the cheapest is `gpt-6-luna`). Pick a model once the credits are confirmed.

**3:38 AM — database status summary**
- 🔧 Summarised the current database for Kundu: reference tables, the `medicine_options` view, strict switching rules, coverage (60% JA / ~62% exact / 69% with hints) and the learning layer.
- ⚠️ **Remaining weak points:**
  1. Approximate locations.
  2. The thin govt facility list (2 PHCs).
  3. **The high-risk and Schedule H tables are empty. This is the biggest blocker.**
  4. No pharmacist review yet.
  5. Undated scraped brand data.
  6. The 2026 free lists have no strengths.
  7. 31% of brands have no cheaper option.
  8. Not tested on Neon yet.
  9. No demo stores yet.

**3:40 AM — rule tables delegated, no pharmacist**
- 🟢 The high-risk and Schedule H/H1/X tables moved to their own thread, "Build high-risk and Schedule H/H1/X tables". The database thread sent it `data/all_salts.csv` (1,832 normalised salt names).
- 🟢 **No pharmacist available.** The 166 merges are low-risk: in strict mode a salt form is folded only when it's the only form of that drug in all our data, so two different salts are never combined. The high-risk list will cite published sources instead of a pharmacist review.
- 🟢 **The learning layer fixes most brand-data gaps:**
  - Searched medicines get fresh prices.
  - New 2026 brands are added after the two-source check.
  - The 5,504 truncated combos can be filled in on purpose by the nightly job, since we know which brands they are.
  - Brands nobody searches for stay as they are.

**3:50 AM — brand dataset age + spot check**
- 📊 **Brand dataset age:** the GitHub repo was created on 26 Nov 2023 and last updated on 11 Dec 2024. It gives no scrape date. Treat the data as about 2–3 years old.
- 🔧 **Spot check of 10 random brands against live pharmacy sites** (`davakavach-db/checks/spot_check_2026-12-06.csv`):
  - Composition and strength were right for 8 of 10.
  - 1 brand conflicts (Celonac Plus: PharmEasy lists paracetamol 325 mg, we have 650 mg).
  - 1 brand wasn't found online (Fenaczone P, possibly discontinued).
  - Prices: 5 same or about the same, 3 changed (+37%, −6%, −6%; sites list our price as "Old MRP"), 1 conflict, 1 not found.
- ⚠️ The compositions are reliable, but about a third of prices have drifted. This supports the price-refresh loop.
- ⚠️ Trend 250 (divalproex) has no release type stated anywhere, but seizure drugs are high-risk and never switched anyway.

**3:52 AM — high-risk and Schedule H/H1/X tables built (biggest blocker cleared)**
- 📥 Kundu: delegate the high-risk and Schedule tables; no pharmacist will be available.
- 🟢 **No pharmacist, so every row cites a published list.** High-risk = on a regulator's narrow-therapeutic-index list (FDA, Health Canada, EMA, Japan, Korea and 4 others, via Liu et al., *Pharmaceutics* 2026, Table 1), MHRA's epilepsy switching categories, or ISMP high-alert lists. Leaned inclusive: a lock only costs a saving.
- 🟢 **Locked (never switched, "ask your doctor"):** thyroid (levothyroxine), all anticoagulants, antiarrhythmics + digoxin, all seizure drugs except gabapentin/pregabalin, lithium, theophylline, transplant drugs, methotrexate, oral chemo, insulin, sulfonylureas (glimepiride, gliclazide…), progesterone/ethinyl estradiol.
- 🟢 **Not locked on purpose:** aspirin/clopidogrel, opioids, gabapentin/pregabalin (mostly nerve pain), antithyroid drugs (on no NTI list).
- 🟢 Topical forms of systemic-risk drugs stay switchable (minoxidil hair lotion, clindamycin and tretinoin acne gels, tacrolimus ointment).
- 🟢 **Schedules:** H 522 entries (class entries like "Antibiotics" expanded), H1 51 incl. **pregabalin, GSR 377(E) 13 May 2026**, X 16 incl. ketamine. The 2026 alcohol-syrup H1 entry (GSR 607(E), from Jan 2027) and the Aug 2026 draft (gabapentin etc.) are not loaded. H/H1 → token says "Bring your original prescription"; X → no hold.
- 🔧 Added `scripts/build_rules.py`, `sources/rule_lists/`, `data/high_risk_salts.csv` (170), `data/rx_schedule.csv` (799), `data/rules_match_report.csv`, `sql/005_rules.sql` (loads both, adds `brand_rules` view so unkeyed brands like plain "Phenytoin" are flagged too). Wired `high_risk_salts` + `systemic_only` into `medicine_options`. Tested end to end on Postgres 16 + PostGIS.
- 📊 **Coverage:** high-risk 970 of 12,708 salt keys, 14,988 of 230,909 brand rows (6.5%). Schedule H 134,546 brands, H1 35,432, X 53, none 60,878.
- ⚠️ Locks remove 7,767 brands' Jan Aushadhi switch (JA coverage ≈61% → ≈57%). Sulfonylurea combos are 5,376 of those: the one lever worth a team decision.
- ⚠️ Schedule lists are secondary copies (cloud can't reach cdsco.gov.in); every row has its GSR number to verify. Many post-2006 Rx drugs (metformin, ondansetron) aren't in the Schedule H text, so their schedule is blank.

**4:25 AM — rule tables revised after external AI review**
- 📥 Kundu ran a second AI's review of the rule tables (saved as `sources/rule_lists/external_review_gemini_2026-12-06.md`). I checked the main sources before changing anything.
- 🔧 **Added locks (each source checked):** biologics (mAbs, GLP-1s, immunoglobulins, botulinum toxin, filgrastim…), clozapine, mesalazine, metolazone, pimozide, MR forms only of nifedipine/diltiazem/morphine/oxycodone/tramadol/tapentadol/methylphenidate, fentanyl, buprenorphine, methadone, rivastigmine patches, injected aminoglycosides, colistin, inhalers (beclometasone, tiotropium etc.), pregnancy-risk drugs (isotretinoin oral, acitretin, bosentan, ambrisentan, thalidomide, lenalidomide). Main source: NHS SPS brand-name list (updated Apr 2026).
- 🔧 **Schedule fixes:** hydroxychloroquine → H1 conditions (GSR 219(E) 2020); contraceptives (levonorgestrel etc.) no longer Schedule H (Note 6, GSR 135(E) Feb 2026). Etizolam, the 14 topical steroids and acitretin were already in H; chlorphenamine and dextromethorphan already excluded.
- 🔧 `systemic_only` replaced by `lock_forms` + `sr_only` (lock only some forms, or only MR). 001, 003, 005 updated; full rebuild tested.
- 📊 **New coverage:** high-risk 1,410 keys / 18,971 brands (8.2%); JA switches lost to locks 8,702 brands.
- ❓ The review suggests **unlocking** clindamycin, DOACs, progesterone/ethinyl estradiol, oral prazosin/minoxidil/clonidine, MHRA cat-3 seizure drugs and dronedarone. Not done yet: decision card to Kundu.
- 🟢 Review agrees: keep sulfonylurea + metformin combos locked.

**4:21 AM — partial unlock decided**
- 🟢 Kundu: unlock the weakly supported locks; keep blood thinners and seizure drugs locked. Unlocked: clindamycin, progesterone, ethinyl estradiol, oral prazosin/minoxidil/clonidine (clonidine patches stay locked), dronedarone. DOACs and MHRA category-3 seizure drugs stay locked.
- 📊 Now 269 high-risk names; 1,303 keys / 17,071 brands locked (7.4%); JA switches lost to locks 8,372 brands.

**4:25–4:50 AM — lock list done, location work started**
- 🟢 The lock list is done (separate thread): 1,303 medicines (7.4% of brands) are doctor-only, and Schedule H/H1/X is loaded and wired into `medicine_options`. ❓ One card is still open: keep sulfonylureas locked? The external review says keep them.
- 🟢 Next focus: the **location database**.
- ⚠️ OpenStreetMap is unusable tonight: overpass-api.de is at capacity and the kumi and private.coffee mirrors return database errors. Kendra addresses in the official PDF are often truncated or run together, so plain geocoding is weak.
- ❓ Decision card for Kundu: Google Places lookup (recommended) vs OSM only vs pinning Lucknow by hand.
  - Google India pricing gives 35,000 free Text Search Pro calls a month, which covers all Kendras and facilities.
  - Google's terms let us keep `place_id` forever but cache coordinates for only 30 days.
- 🔧 Wrote `scripts/geocode_places.py`. It accepts a match only if the name looks like a Kendra or facility and the point is within 8 km of the PIN centre. It can resume, and has a Lucknow-only mode.
- 🔧 Wrote `sql/006_locations.sql`:
  - New columns `google_place_id`, `location_fetched_at` and `approx_location` (the centroid is kept as a fallback).
  - New `place_directions` view: exact `place_id` links where available, otherwise an address-text search, never a centroid pin.

**4:41–4:55 AM — Google Places lookup running**
- 🟢 Kundu chose **Google Places** and saved the key in Downloads. It's kept privately in the container and never written to project files.
- 🔧 Tested on 20 Lucknow Kendras. A loose match placed 18 but picked some wrong neighbouring Kendras. The tightened code check needs a match on locality words and ideally the house number. It placed 11 of 20, all correct by eye, and rejects vague addresses.
- 🔧 The full UP run (4,585 Kendras, Lucknow first) is in the background at about 100 a minute. ETA about 5:30 AM. Output: `data/places_google.csv`.
- 🟢 We store coordinates plus `place_id`. Coordinates must be refreshed from `place_id` every 30 days (Google terms).
- 🟢 **No GCP bill:**
  - About 5,000 calls in total vs 35,000 free per month (Text Search Pro, India).
  - The script hard-stops at 30,000 calls a month.
  - Kundu to set a Places API daily quota of 5,000 (drop it to 1,000 after tonight) and, optionally, a ₹100 budget alert.

**5:05–6:15 AM — Kendra lookup finished**
- 🔧 Looked up all 4,585 UP Kendras on Google Places, using 4,474 calls (13% of the free monthly allowance).
- ⚠️ Background runs get killed when the session goes idle, so the lookup was run in 10-minute foreground chunks. It can resume.
- 📊 **Exact, checked locations: 573 (12.5%).**
  - By district: Lucknow 94/397 (24%), Ghaziabad 31%, Kanpur Nagar 28%, Meerut 20%, Agra 20%, Gorakhpur 16%, Varanasi 15%, Deoria 1%.
  - Rejected: 1,921 results over 8 km from the PIN centre, 1,149 address mismatches, 464 name mismatches, 279 duplicates (one Google place matched to several Kendras, so only the best is kept), 159 vague addresses, 37 with no result. 3 were permanently closed, and those were skipped.
  - Matched Kendras sat a median of 2 km from their PIN centre. That's how far off the old pins were.
- 🔧 Loaded locally with `006_locations.sql`. The other 4,012 Kendras keep their approximate location and get address-text directions.
- ❓ Next idea: a second pass to raise coverage (wider radius for rural areas when the address and house number both match, plus a second query form). It would cost about 4,000 more calls, still free. Run it after the Google day resets (1:30 PM IST) if a 5,000/day quota is set.

**1:40–2:30 PM — Kendra locations, pass 2**
- 🔧 Pass 2 re-queried the 3,534 rejected Kendras, without the PIN in the query.
  - 🟢 New rule: accept a result up to 60 km from the PIN centre if the address strongly matches in the same district. Many "too far" results were the correct shop, with the PIN centre 10–45 km off in rural UP.
- 🔧 Pass 3 used 134 extra calls. It accepts a match on a rare town name within 5 km. These are labelled `google_places_town` and treated as approximate, not exact.
- 📊 **Final:**
  - **648 exact (14.1%)** and 70 right-town only.
  - Lucknow 102/397 (26%), Ghaziabad 31%, Kanpur Nagar 28%, Meerut 22%, Agra 21%.
  - 344 dropped as duplicates (one Google listing matched several Kendras).
  - The other ~3,860 keep their approximate location and get address-text directions.
- 📊 Google usage: 8,184 calls this month (23% of the free 35k) and 3,710 today (under the 5k daily quota). No bill.
- ⚠️ Most UP Kendras aren't on Google Maps under a matching address. Further gains need store-pinned GPS or user check-ins (the `location_confirmations` table is already in `004`).

**2:30–3:10 PM — govt facility locations**
- 🔧 Looked up the 413 govt facilities. The rule for CHCs: the town name must appear in Google's name or address. It tolerates spelling variants (Khandoli/Khandauli, Meza/Meja) but excludes the district name.
  - The facility type must match, so a CHC can't match a PHC, a district hospital or a private hospital.
  - District hospitals and medical colleges match by district.
  - A manual review of the matches rejected 33 doubtful ones.
- 📊 **173 of 413 govt facilities are now exact (42%).** The rest stay approximate.
- 📊 Google usage: 8,821 calls in December (25% of the free allowance), 4,347 today (under the 5k quota).
- 🔧 `006_locations.sql` now loads `data/places_google_load.csv` (Kendras and govt combined).

**2:50 PM — coverage scorecard (ideal vs now)**
- 📊 **Safe salt key:** 94%.
- 📊 **Exact cheaper option:** 62%, or 69% counting hints. The target is 75–80%.
- 📊 **Locks:** done, at 7.4% of brands.
- 📊 **Prices current:** about 65%.
- 📊 **Kendra exact pins:** 14% exact, 1.5% right town.
- 📊 **Govt facilities listed:** 413, about 10% of UP's (rough figure). 173 of those are exact.
- 🟢 **Proposed gap closers:**
  - The learning layer for truncated combos and prices.
  - Strip photos to confirm strength.
  - Store GPS pins and user check-ins.
  - The 2016 PHC directory through the same lookup.
  - ABDM as the production source.
- 🟢 **Demo focus:** pin the remaining Lucknow Kendras by hand, plus 3–5 demo stores.

**2:50–3:00 PM — other ways to find Kendras**
- 📥 Kundu: "JA" = Jan Aushadhi. No daily limit is set in Google Cloud, so the script caps (4,800 a day, 30k a month) are the protection. Setting a 5k/day quota is still advised.
- 🟢 Kundu agreed: the 2016 Health Centres Directory, **UP only**, PHC/CHC/hospitals only (sub-centres skipped). Waiting for Kundu to download it.
- 🟢 **Options for the unmatched Kendras:**
  1. The official JA Kendra map/app coordinates, if there's an export. Kundu to look.
  2. Google Geocoding on the address, giving locality-level locations (70k free a month).
  3. Nearby pharmacy search for Lucknow.
  4. OSM when it's back up.
  5. Mappls or Ola Maps.
- 🔧 Wrote `scripts/geocode_address.py`: accepts only same PIN/district results finer than district level, within 60 km, and labels them `geocoded_locality`. It has its own call caps.
- ❓ Waiting for Kundu to enable the Geocoding API on the key (it's currently restricted to Places).

**2:55–3:05 PM — JA coordinates, OSM, govt coverage**
- ⚠️ **No public Jan Aushadhi coordinates.** data.gov.in, PMBI, the Pharma department and parliament answers have only lists and counts. The locator map uses an internal feed, which is off limits.
- ⚠️ OpenStreetMap Overpass is still down (at capacity, mirrors erroring). Retry tomorrow.
- 📊 **Govt coverage:**
  - 413 listed (388 CHC, 23 DH/MC, 2 PHC), 173 of them exact (42%).
  - UP's actual total is roughly 3,500+ PHCs and about 900 CHCs (approximate, not verified).
  - The real gap is the missing list, about 10% coverage.
- ❓ Waiting for Kundu to (1) download the 2016 Health Centres Directory and (2) enable the Geocoding API on the key.

**3:16 PM — sulfonylureas unlocked**
- 🟢 Kundu: unlock sulfonylureas. Glimepiride, gliclazide, glibenclamide, glipizide (and their metformin combos) now switch under the usual strict rule: same salt, salt form, strength, dosage form and release type.
- 📊 Now 261 high-risk names; 1,170 keys / 11,693 brands locked (5.1%, was 7.4%). Jan Aushadhi switches blocked by locks: 4,884 brands (was 8,372), so about 3,500 brands get their JA option back.
- ⚠️ The README rule section had been overwritten by an older copy (another thread's README edit at 3:16 PM). Restored with current numbers.

**3:10–4:00 PM — govt facilities from the health directory, Kendra address lookup**
- 📥 Kundu downloaded `geocode_health_centre.csv` (the health centres directory, which **has coordinates**) and enabled the Geocoding API.
- 🔧 **Govt facilities:** 4,065 UP PHC/CHC/DH, up from 413 (3,105 PHC, 778 CHC, 182 DH; sub-centres skipped).
  - 📊 **92% now have real coordinates** (3,565 from the directory plus 176 Google-verified).
  - The directory's points were checked against Google-verified CHCs: median gap 50 m, 77% within 1 km.
  - Bad points (outside UP, more than 60 km from the district, or shared by 3+ facilities) fall back to the district centre.
- ⚠️ Found that `pincodes.csv` district averages are corrupted for some districts (e.g. Azamgarh). District centres now come from the health directory's medians.
- 🔧 **Kendras:** ran a Google Geocoding address lookup on the 3,862 unmatched ones. 3,632 were placed: 2,527 at street/building level and 1,105 at village/town level. These count as approximate and are shown as "about X km".
- 📊 **Kendra locations now:**
  - 648 exact (14%).
  - 70 right town.
  - 3,632 street or village level (79%).
  - Only 234 still on a PIN or district centre (5%).
- 📊 Google usage this month: 8,821 Places calls (free 35k) and 3,873 Geocoding calls (free 70k). No bill.

**3:40 PM — govt coverage across UP**
- 📊 **In the database:**
  - PHC: 3,105 (95% with real coordinates).
  - CHC: 778 (75%).
  - DH/MC: 182 (86%).
  - Total: 4,065 (91%).
- 📊 Against UP's approximate actual totals (~3,500 PHC, ~900–950 CHC, ~170–190 DH; not verified), list coverage is about 85–90%. All districts are covered.
- ⚠️ **Gaps:**
  - Facilities opened after the directory (about 2016–2019), especially new urban PHCs.
  - 385 facilities still on a centroid (could run through Google Places, about 400 calls).
  - Sub-centres were excluded on purpose.

**3:45–4:30 PM — modern counts, centroid retry, sub-centres added**
- 📊 **Modern UP totals:**
  - Health Dynamics of India 2024-25 (as on 31 Mar 2025): rural sub-centres 25,751, rural PHCs 3,030, rural CHCs 945.
  - Lok Sabha / RHS 2021-22: PHCs 3,513 (incl. urban), CHCs 841, DHs 169.
- 🔧 **Google retry** on the 321 facilities still on a centroid: only 7 safe matches. 70 were rejected because generic names like "Primary Health Center" matched many facilities at once.
- 🟢 **Sub-centres added:** they're Ayushman Arogya Mandir sub-centres that give the SHC free-drug list (108 medicines). 20,260 UP sub-centres, 18,734 of them with real coordinates. The directory already had their coordinates, so no API calls were needed.
- 📊 **Govt now, with real coordinates:**
  - SHC: 18,734 of 20,260.
  - PHC: 2,953 of 3,105.
  - CHC: 651 of 778.
  - DH: 170 of 182.
- 📊 **List coverage vs modern counts:**
  - Sub-centres ~79%.
  - PHCs ~88% (of ~3,500 incl. urban).
  - CHCs ~80% (of ~950–970).
  - DHs ~100%.

**4:00 PM — location database status**
- 📊 **Kendras (4,585):** 648 exact, 3,702 street/village level, 234 on a centroid.
- 📊 **Govt facilities, with real coordinates:**
  - DH: 170 of 182.
  - CHC: 651 of 778.
  - PHC: 2,953 of 3,105.
  - Sub-centres: 18,734 of 20,260.
- ⚠️ **Weak points:**
  1. No private pharmacies (demo stores needed).
  2. Kendras mostly approximate (hand-pin Lucknow for the demo).
  3. The govt list is from about 2016–19, so about 20% newer facilities are missing (ABDM is the fix).
  4. No opening hours or phone numbers.
  5. No closure detection (re-import the Kendra PDF monthly).
  6. About 1,700 govt facilities on a district centre.
  7. Google coordinates need refreshing every 30 days.
  8. `pincodes.csv` is partly corrupted.

## 6 Dec 2026, 4:50 PM IST — Location clean-up
- 🟢 Scope: no private pharmacies yet; one demo store later; no opening hours/phones; Kendra closures re-checked every 6 months with the learning job (manual PDF download).
- 🔧 Pincodes: UP only (1,653), 181 bad centroids repaired, district names standardised. All-India file no longer loaded.
- 🔧 Govt facilities on district centre: 1,644 of 1,719 moved to village level.
- 🔧 Lucknow Kendras: automatic nearby Google search instead of hand pinning → 31 more exact (Lucknow 133/397 exact).
- ❓ ABDM facility registry: needs sandbox registration (days) → production story only.
- 📊 Google Dec: Places 9,430 / 35k free, Geocoding ~5,950 / 70k free.

## 6 Dec 2026, 5:30 PM IST — Nearby Kendra search for all UP, district names
- 🔧 Automatic nearby Google search for all 3,601 approximate Kendras; stricter address rule → +241 exact (13 earlier Lucknow matches removed as too weak). Kendras exact 920 / 4,585 (20%).
- 🔧 District names unified: `districts` (75) + `district_aliases` (102 spellings) tables; places and pincodes now use current names.
- ⚠️ 8 govt facilities still had corrupted old PIN coordinates → reset to district centre.
- 📊 Govt village-level fix moved 1,644 facilities a median 22 km from the district centre. Google Places Dec: 13,056 of 35k free.

## 6 Dec 2026, 5:50 PM IST — Location accuracy test
- 📊 Re-geocoded 150 Kendras with known exact pins and 150 govt facilities with directory coordinates (~300 Geocoding calls) to measure error.
- 📊 Kendra street-level points: median 0.4 km off, 73% within 1 km, 89% within 5 km. Kendra village-level: median 0.6 km, 96% within 5 km. PIN centre: median 2.5 km, 76% within 5 km.
- ⚠️ Govt village-level (name of village/block) is weak: median 5.4 km off, only 48% within 5 km → show as "approx area", directions by name.
- ⚠️ Kendra test sample is biased to Kendras Google already knows (more urban); real error on the rest is likely higher.

## 6 Dec 2026, 6:30 PM IST — Location DB closed; store-side PWA idea
- 🟢 Kundu: location database done, caveats accepted (Kendras 20% exact / ~72% within 1 km; govt 92.5% real coords; govt list ~80–88% of official counts).
- 🟢 Idea: store-facing PWA for registered places only (Jan Aushadhi Kendras + govt facilities). Hold tokens for generics at Kendras and for free medicines at govt facilities; registration pins exact GPS and updates details, so the DB grows. Framed as a govt deployment.
- 📥 Holds, stock answers and location confirmations already key on `places`, so they work for Kendras and govt facilities unchanged. Missing: a registration/login table (to build on site).

## 6 Dec 2026, 7:45 PM IST — Course correction applied (DB thread)
- 🟢 Track = Use Case: Affordable Medicine Discovery (fixed in the log header; README notes it).
- 🟢 Location DB closed, no more geocoding. Maps rule noted in README: no Google coordinates on Leaflet tiles; cards + "Open in Google Maps" links; Leaflet only for /shortage.
- 🔧 004_learning.sql: promote_prices()/expire_prices() removed; the promotion/expiry rule is documented for TypeScript lib/. Allowlist gained nppaindia.nic.in. No Postgres functions remain in our SQL.
- 🔧 001_schema.sql: places.operator_token, store_uid, operator_pin_hash (demo Kendra only, no registration tables); places.accepts_holds (generated, Jan Aushadhi Kendras only → govt Level 1 never gets holds); hold_requests.user_hash for the 1–2 active holds cap.
- 🔧 Full build from scratch (001–006) passed locally in ~15 s: 246,068 brands, 28,910 places, 4,585 hold-capable Kendras, pg_trgm + PostGIS OK. Local latency: brand fuzzy search ~10 ms, options ~8 ms, nearest Kendras ~9 ms (checks/bench.sql).
- ⚠️ Neon not reachable from the cloud container or the device VM (network blocked) → needs Kundu's own computer.
- 🔧 Lucknow gold set: demo/lucknow_gold_set_kendras.csv (30 Kendras: 25 Google-verified listings, 5 approximate, mostly IIIT corridor) and demo/lucknow_gold_set_govt.csv (6 DH + 2 CHC). Kundu to tick kundu_check_ok.
- ⚠️ Lucknow govt list has a few duplicates (CHC BKT, Gosainganj, RML) → avoid in the demo.

**7:24 PM — course correction applied: rules and guardrails**
- 🟢 Kundu: re-lock sulfonylureas (Responsible-AI proof). Done: glimepiride, gliclazide, glibenclamide, glipizide and their combos never auto-switch again. Locked back to 1,303 keys / 17,071 brands (7.4%); JA-switchable brand rows 131,185 (56.8%).
- 🟢 Confirmed: "free, check strength" stays amber. `medicine_options` keeps exact SDH/DH matches (`free_at_levels`, 560 keys → green ₹0) apart from name-only SHC/PHC/CHC matches (`free_at_levels_salt_only`, 1,983 keys → amber "confirm exact mg at counter", never ₹0, not counted in savings). Written into `rules/display_rules.json`.
- 🔧 New folder `davakavach-db/rules/` (static, no workflow logic):
  - `banned_fdcs.csv`: all 156 FDCs banned 12-08-2024 (S.O. 3285(E)–3440(E)). Still in force Nov 2026.
  - 📊 **Slide stat:** 307 brands in our 2023–24 index exactly match 26 banned FDCs (levocetirizine + phenylephrine 109, flavoxate + ofloxacin 55…). 1,070 more possible but unverifiable (truncated compositions).
  - ⚠️ **4 Jan Aushadhi products match banned FDCs** (codes 603, 610 cetirizine + phenylephrine + paracetamol; 625 bromhexine + phenylephrine; 1543 camylofin 25 + paracetamol 300). The app must never recommend them (`banned_fdc_ja_hits.csv`).
  - `pediatric_rules.csv`: 20 rules (nimesulide < 12 and > 100 mg ban of Dec 2025, CPM + phenylephrine < 4, fluoroquinolones < 18, tetracyclines < 8, aspirin < 16, codeine/tramadol < 12, adult-strength guards…), each cited.
  - `scheme_rules.csv`: NHM free (green + amber), PMBJP, PM-JAY/MMJAA, NTEP, NACP, NPPA ceiling, with documents to carry; loads into `scheme_rules`.
  - `esanjeevani_handoff.json`: free tele-consult card when a line is high-risk, Schedule X, banned, a child-lock or "पक्का नहीं" (link only for H/H1 without prescription). e-Sanjeevani has no prefill API, so the summary is shown/copied/read aloud.
  - `load_guardrails.sql`: optional loader; tested on PG16.
- ✅ Track number: none of the rule files mention a track number.

## 6 Dec 2026, 8:00 PM IST — Banned FDCs excluded from suggestions
- 🔧 New sql/007_banned_fdc.sql + banned_fdc flags on ja_products and brands; medicine_options skips them. 4 Jan Aushadhi products (codes 603, 610, 625, 1543) and 307 brands are banned FDCs and can no longer be suggested as cheaper options (verified: 0 suggestions point to them).
- 🔧 Rebuilt from scratch with the rules thread's re-locked sulfonylureas (269 high-risk names) and guardrails: run order 001–005 → rules/load_guardrails.sql → 006 → 007. Passed.

## 6 Dec 2026, 9:05 PM IST — Neon database live
- 🟢 Neon project `davakavach` (Free plan, Singapore aws-ap-southeast-1, Postgres 18.7, PostGIS 3.6 + pg_trgm) created from Kundu's laptop. Connection string only in Kundu's Downloads\dk_neon\.env.
- 🔧 Full load 001–007 + guardrails in ~35 s, no errors. Row counts match (246,068 brands, 28,910 places, 4,585 hold-capable Kendras, 75 districts, 4 banned JA products).
- 📊 Database work per query 0.4–11 ms (indexes used). From Lucknow ~80–95 ms each, almost all network round trip (SELECT 1 ≈ 77 ms). Cold start after sleep: first query ~0.5–0.7 s. Size 135 MB of 0.5 GB free.
- 🟢 Deploy the Vercel API in Singapore (sin1) next to Neon; keep the DB warm before the demo.

## 6 Dec 2026, 9:10 PM IST — Indian servers?
- 📥 Kundu wants the DB on Indian servers.
- ❓ Neon has no India region (8 AWS regions, nearest Singapore). Supabase offers Mumbai (ap-south-1); Vercel has Mumbai too. Decision card sent: move to Supabase Mumbai (recommended) or stay on Neon Singapore.

## 6 Dec 2026, 9:30 PM IST — Database stays on Neon Singapore
- 🟢 Kundu: keep Neon Singapore. Supabase Mumbai blocked (free 2-project limit; pause refused); Firebase/Firestore rejected (no Postgres/PostGIS/pg_trgm; Cloud SQL needs billing).
- 📊 Measured: India→Singapore round trip ~78 ms; DB work per query 0.4–11 ms. Put Vercel functions in sin1 and batch lookups into one request.
- 🟢 Pitch line: govt deployment hosts in India (e.g. NIC MeghRaj).

## 6 Dec 2026, 9:40 PM IST — Maps links fixed
- 🔧 Kundu: govt hospital links opened a search for "DHQ Lucknow". Fixed the place_directions view (006): Google listing → place_id link; real coordinates → exact pin (lat,lon); approximate → name + address + district search (no "Dhq" placeholder).
- 🔧 Checked the 8 gold-set govt facilities on Google (8 Places calls): 6 within 70 m; Lokbandhu was 6.7 km off → now its Google listing; "CHC Sarojini Nagar" point is Google's "PHC Sarojini Nagar (KGMU)" → flagged for Kundu.
- 📥 Gold-set CSVs re-exported with the new links.

## 6 Dec 2026, 9:45 PM IST — Govt gold set verified
- ✅ Kundu checked all 8 govt gold-set facilities: 7 correct. CHC/PHC Sarojini Nagar moved ~35 m to Kundu's listing (26.7513617, 80.8675929).
- 🔧 New data/manual_pins.csv + 006 step 4: team-verified pins (location_source = team_pin, exact). Pushing the 006 update to Neon from Kundu's laptop.

## 6 Dec 2026, 9:50 PM IST — Neon updated
- ✅ Neon: 006 + 007 re-run (Kundu approved). Sarojini Nagar now team_pin at Kundu's point; hospital links open their Google listings. Counts unchanged (28,910 places, 75 districts, 4 banned JA products).

## 6 Dec 2026, 10:05 PM IST — Kendra gold set: approximate rows swapped
- 📥 Kundu checked the 5 approximate Kendras: each geocoded spot was some other chemist, no Jan Aushadhi signage.
- ⚠️ Cause: addresses come from the official PMBI Kendra list (PDF, 5 Dec 2026) and are written as khasra/plot numbers; Google matched a nearby business or interpolated a "house number" that is really a khasra number (PMBJK06682 even matched a Sultanpur village). Points are right area at best, never the shop.
- 🔧 Gold set now 30/30 Google-verified Kendras: swapped in PMBJK07474 (Hazratganj) and PMBJK14278, 12765 (Medanta), 20328, 22820 (IIIT/Gomti Nagar side). Dropped five kept in demo/lucknow_gold_set_dropped.csv.
- 🟢 Demo rule: only exact (Google-listed or team-pinned) Kendras appear in live demo flows.

## 6 Dec 2026, 10:20 PM IST — 10 km Jan Aushadhi sweep around IIIT Lucknow
- 🔧 scripts/sweep_area.py: Google Places sweep (tiles + pagination, 33 calls) → 84 Jan Aushadhi listings within 10 km. 43 already pinned to our Kendras.
- 🔧 Matched the other 41 to the official Kendra list (PMBJK code or strict address agreement, one-to-one): 6 upgraded to exact (PMBJK15744, 17077, 19878, 16451, 23034, 25250); 2 weak matches rejected.
- 📥 demo/iiitl_10km_kendras.csv: 51 exact Kendras within 10 km (demo set). demo/iiitl_listings_unmatched.csv: 35 Google listings with no safe match (22 no match, 11 ambiguous, 2 weak) for Kundu to look at; not added.
- ⏳ Neon update needs Kundu's OK.

## 6 Dec 2026, 10:10 PM IST — Neon updated with the IIIT sweep
- ✅ Neon: 006 + 007 re-run (Kundu approved). 51 exact Kendras within 10 km of IIIT Lucknow; 28,910 places.

## 6 Dec 2026, 10:15 PM IST — Dummy demo Kendra seeded
- 🟢 Kundu: the /store demo uses a dummy Kendra opened on a second laptop; no pharmacist review (none available).
- 🔧 sql/008_demo_store.sql: DEMO-LKO-01 "DavaKavach Demo Jan Aushadhi Kendra (Simulated)" at IIIT Lucknow, store_uid LKO-01, is_demo, accepts holds; operator_token generated inside the DB at load (not in files); PIN set on site by lib/. Tested locally; goes to Neon with the next approved run.

## 6 Dec 2026, 10:30 PM IST — AI reading layer + benchmark built (davakavach-ai/)
- 🟢 Kundu: test on Google AI Studio (free) now; rerun on OpenAI when credits arrive. Answer: prompt, schema, harness carry over; the accuracy number does not (handwriting OCR varies by model), so the pitch number must come from the OpenAI rerun.
- 🔧 prompt/system_prompt.md + rx_read.schema.json (strict): image check (ok / blurry / cropped_or_dark / selfie_or_person / not_medical), per-line read with clear/unsure/unreadable + alternate reading, crossed_out, likely_use (for the 3 symptom icons), strip MRP text + value + fully-visible flag. Model never picks salts, substitutes or prices.
- 🔧 harness/providers.py: Gemini + OpenAI Responses API behind one call, stdlib only, keys from env only. Defaults gemini-3.8-flash / gpt-5.4 (OPENAI_MODEL env).
- 🔧 harness/matcher.py (code decides): name → brands.csv → one salt_key or ask; locks from high_risk_salts (lock_forms/sr_only), schedule, banned FDC; double-read disagreement → confirm; MRP re-parsed by regex and range-checked vs DB; Hindi voice lines from templates. Checked: Pan-D → domperidone 30 + pantoprazole 40 capsule SR; Pan 40 → pantoprazole 40; Thyronorm 50 and Glimy 2/Amaryl → locked; misspelt "Thyronrom" → confirm.
- 📥 Kundu asked me to fetch test photos. Public Indian prescription sets are gated (Eka Care, HF) or blocked from here, so built a synthetic set: 10 Rx (7 open-licence handwriting fonts, Hindi, crossed-out line, printed Rx, dark photo), 5 strips (Pan 40, Pan-D, Thyronorm 50 bottle, Glimy 2, old cut Dolo-650), blurry, grocery bill; ground truth filled. No selfie yet.
- ⚠️ Synthetic handwriting is neater than real doctors' → scores are an upper bound; real Lucknow phone photos are the final test.
- 🔧 run_bench.py scores: dangerous (options for wrong medicine, must be 0), locks respected, salt_key accuracy, unsure handling, MRP, rejects, latency, cost. Mock dry run: all plumbing OK.
- ⏳ Needs Kundu's Gemini API key (Downloads\dk_ai\.env). OpenAI API is blocked from the cloud container → the OpenAI rerun goes on Kundu's laptop.

## 6 Dec 2026, 10:40 PM IST — First Gemini benchmark
- 🔧 Kundu's Gemini key (Downloads\gemini_api.txt) copied to Downloads\dk_ai\.env on the laptop; never printed or put in project files.
- ✅ gemini-3.5-flash-lite, double read, 17 synthetic photos: 0 dangerous, 30/30 salt_keys right, 7/7 locks held, 5/5 MRPs, blurry + bill rejected, ~2.5 s per call, ~$0.014 for 34 calls (placeholder prices). Report: davakavach-ai/results/gemini_gemini-3.5-flash-lite_20261206-1706/score.md
- ⚠️ 100% means the synthetic set is too easy, not that the model is perfect. Real phone photos needed.
- ⚠️ Finding: on the cut Dolo strip the model wrote "DOLO-650" though the "D" was torn off (it completes cut words). Code still checks it against the DB; keep "confirm" for strip reads in the UI.
- 🔧 Fixes: double-read now compares the resolved salt_key (format differences no longer trigger "confirm"); expired strips flagged with a Hindi note; gemini thinkingLevel low.
- ⏳ gemini-3.8-flash full run in progress; that model was overloaded (503s, ~100 s per photo).

## 6 Dec 2026, 11:00 PM IST — Real prescription test + free-tier limits
- ⚠️ gemini-3.8-flash: free-tier quota hit after 6 photos (429), ~60–115 s per call when it worked. Use gemini-3.5-flash-lite on the free key. Background run stopped after Kundu reported the rate limit.
- 📥 Kundu sent a real handwritten Lucknow dermatology prescription (kept out of project files: has patient name + clinic phones).
- ✅ Flash-Lite, 2 reads, ~4 s: photo accepted; patient name not copied. Line 1 "Cap Isotroin-10" → isotretinoin 10mg capsule, LOCKED (high-risk) + Schedule H: correct.
- ⚠️ Lines 2–4 (Vanisa Gold, a skin/sun lotion the two reads disagreed on: "Cioril" vs "Cetaflam", "Dandruff shampoo") are cosmetics/OTC not in our drug DB → पक्का नहीं + skin icon.
- 🔧 Bug found and fixed: a fuzzy name could match a different form (lotion → "Ioril" tablets). Now a fuzzy match whose form clashes is dropped, and shampoo/lotion/soap/wash/sunscreen are ignored in name keys. Synthetic bench re-checked: still 0 dangerous.

## 6 Dec 2026, 11:15 PM IST — Second real prescription (Kota, anxiety/gastric)
- 📥 Kundu's 2nd real Rx (printed letterhead + handwriting; kept out of project files). Flash-Lite, 1 read only (key rate-limited), 3.9 s.
- Reads → code: "Rozad" (likely Razo-D) → no match → पक्का नहीं; "Ambulox" (DB has Ambulax) → पक्का नहीं; "Petril Plus" → clonazepam 0.5 + escitalopram 10, LOCKED (clonazepam, seizure list); "Placida" → flupenthixol + melitracen, matched, switch allowed; "Ecoret 40" → confirm "Ecorest 40 (esomeprazole)?" (doctor's "HC" read as "40").
- ⚠️ Model marked every line "clear, 0.9": its own confidence is not reliable → keep double read and DB checks; don't trust read_status alone.
- 🔧 Fix: a fuzzy spelling that looks like several brands no longer shows a pick-list of look-alikes (was "Ozad 20/40" for "Rozad"); now पक्का नहीं.
- ❓ For Kundu: should psychiatric combos (flupenthixol + melitracen, escitalopram, etizolam/alprazolam combos) be added to the locked list?

## 6 Dec 2026, 11:25 PM IST — Psychiatric drugs: benzodiazepines locked
- 🟢 Kundu: psychiatric drugs stay switchable on exact match (same salts, strength, form, release), e.g. flupenthixol + melitracen (Placida → JA ₹18.75 vs ₹75), plain escitalopram. Any product containing a benzodiazepine is LOCKED, alone or in combos.
- 🔧 scripts/build_rules.py: 17 benzodiazepines (+ etizolam) added; rebuilt → high_risk_salts.csv 284 rows (+15 new; clonazepam, clobazam already locked under seizure). rx_schedule unchanged. Source = team decision (not ISMP). ~2.6k brands contain a benzo.
- ✅ Checked: Placida, escitalopram → switchable; Ambulax (alprazolam + propranolol), escitalopram + etizolam, Petril Plus → locked. Synthetic bench still 0 dangerous.
- ⏳ Neon still has the old high_risk_salts: re-run sql/005_rules.sql from Kundu's laptop (needs Kundu's OK).

## 6 Dec 2026, 11:55 PM IST — Neon: benzodiazepine locks live
- ✅ Kundu said go. Re-ran sql/005_rules.sql on Neon from the laptop (psql at AppData\Local\pgsql17\bin). No errors. high_risk_salts 284 (15 benzodiazepine), rx_schedule 793.
- ✅ medicine_options now: 1,457 salt_keys / 19,627 brands locked; 11,251 / 211,016 not locked. Placida (flupenthixol + melitracen) and escitalopram switchable; alprazolam + propranolol and clonazepam + escitalopram locked.
- ⏳ 008_demo_store.sql still not on Neon (not part of this run).

## 7 Dec 2026, 12:25 AM IST — Symptom-icon gate replaces "Is it X?" buttons
- 🟢 Kundu: any handwriting match that is not an exact brands.csv hit must pass a symptom-icon check; no bare "Confirm Ecorest 40?" button.
- 🔧 matcher.py: new status confirm_by_symptom (fuzzy spelling, unsure read, or reads that disagree). Fixed 12-icon grid, candidate name not shown before the pick; verify_symptom() passes only if the pick is in the salt's therapeutic class, else पक्का नहीं. Class = Jan Aushadhi group_name of single-salt products (793 salts); unknown class → पक्का नहीं. Locks still apply after a pass.
- 🔧 rules/display_rules.json: symptom_check block. run_bench: --rescore (no API calls) + honest-patient simulation metric. New harness/selftest_symptom.py (9/9 pass).
- ✅ Re-ran: synthetic Flash-Lite reads (rescored) 0 dangerous; mock selftest 0 dangerous, 2 symptom checks passed right. Real Rx 2: "Ecoret 40" → grid; stomach icon → Ecorest 40 (esomeprazole), anxiety icon → पक्का नहीं. Real Rx 1 unchanged (Isotroin locked; others पक्का नहीं).
- ⚠️ Residual risk: a wrong drug from the same class can still pass (e.g. another acidity drug). Only fuzzy/unsure lines reach the grid, and locks still hold.

## 7 Dec 2026, 12:20 AM IST — Backend API contract + on-site build plan
- 🟢 Kundu: write only the API contract and build checklist now (no app code before 8 Dec).
- 📄 davakavach-api/backend-contract-and-build-plan.md: every endpoint with JSON shapes and errors — /api/read (2 parallel reads → TS matcher port → locks → L1 free / L2 JA / L3 same-salt brand + NPPA), /api/lines/resolve (sealed ticket, symptom grid, name hidden), /api/nearby (PostGIS, directions links, 6 h stock notes), holds (3 Kendras, first Yes wins in one tx, DK-XXXX 2 h, cap 2), /store (URL token + store_uid + scrypt PIN, 12 h cookie, 5-fail lock, HMAC reply links that never act on GET), /shortage, async web_search MRP job, voice 501 stub, WhatsApp P2, health/warm-up.
- 🗓️ Timed checklist 8 Dec 11 AM → 9 Dec 11 AM: deploy + health first, live mocks for frontend by 12:15, matcher parity test against the 17 saved bench reads, code freeze 9:30 AM, cut list.
- ❓ Open: count of items per hold (assumed one request per prescription), HOLD_CAP 1 or 2, whether pre-written fixtures count as code. Optional prep: export brand name keys + salt icons to Neon (needs Kundu's OK); add 009_store_auth.sql (2 columns) on site.

## 7 Dec 2026, 12:45 AM IST — Project copied to D drive + database document
- 📥 Kundu: gather everything for the project into D:\davakavach hackathon, logs included, and write a detailed database document.
- 🔧 Copied (originals untouched) to D:\davakavach hackathon: project-files\ (all 212 project files, 168 MB, checksum verified; no __pycache__), from-downloads\ (official source downloads, Neon bundle without its .env, Downloads gold-set copies, handwritten Rx datasets Dataset.zip + RxHand), secrets\ (neon.env, ai.env, maps key, Gemini key; never shared). Uploads also got readable names (uploads\named\). MANIFEST.md lists every item and its origin.
- 📄 Database document: docs/davakavach-database.md (also DATABASE.md on D drive, HTML copy docs/davakavach-database.html), published as artifact "DavaKavach database" (https://claude.ai/artifact/1zjK5myLddEH3R5nTq82rm). Covers every table/view, salt_key join, row counts, sources with dates, accuracy and verification, locks, limitations, Neon hosting (no secrets), update procedures.
- ⚠️ Found while writing: near_miss.csv has 427 JA keys with no brand match (README said 394); rx_schedule is 723 H / 54 H1 / 16 X rows.

## 7 Dec 2026, 2:40 PM IST — WhatsApp: Meta test number setup (prep only)
- 🟢 Path: Meta WhatsApp Cloud API test number (Twilio dropped). Setup only today; bot code on site, 9 Dec morning.
- 🔧 Checked Meta's current docs (2026 flow: "Connect with customers through WhatsApp" use case → Quickstart → test WABA + +1 555 test number). Wrote docs/whatsapp-setup.md (also on D drive): app, 5 recipient slots (Kundu, 2 teammates, demo phone, spare), system-user token with Never expiry (temp token expires in ~1 day), 3 Utility templates in hi + en (dk_hold_ready, dk_hold_expiring, dk_store_request), webhook plan (/api/wa/webhook in sin1, verify token GET, X-Hub-Signature-256 HMAC with app secret, subscribe `messages`, dedupe on id).
- 🔧 Created secrets\whatsapp.env on Kundu's laptop with a random verify token and blanks for IDs, app secret and token. Never in project files.
- 🟢 Demo path costs ₹0: patient writes first, so the DK token and expiry reminder are free-form replies inside the 24 h window; templates are only a fallback. Test numbers need no payment method.
- ⚠️ A test number can only talk to its verified allow-list; judges can't message it unless added (spare slot). Templates on the test WABA can't be reused on a real number later.
- 💡 Pitch: Meta keeps service messages free for eligible governments/non-profits through 31 Dec 2027.
- ⏳ Kundu to do the clicks today; templates must be submitted today (review up to 24 h).

## 7 Dec 2026, 7:45 PM IST — Third real Rx (Sai Ram Clinic): Gemini 4 Hydrogen vs Flash-Lite
- 📥 Kundu: try Gemini 4 Hydrogen (free key: 5 RPM, 20 RPD), conservatively. Context: no OpenAI API credits (ChatGPT Pro only), so the reading model is chosen among Gemini models. Photo kept out of project files (patient name, phone).
- ⚠️ Hydrogen (`gemini-4-hydrogen`): 503 "high demand" on 2 tries × 2 attempts; no read yet. One more try scheduled in 30 min, no loop.
- ✅ Flash-Lite, 2 reads, ~3.5 s each. Line 1 "Opox-CV 200mg" → cefpodoxime 200 + clavulanic 125 tablet, matched, Schedule H1. Line 2 read "Altinose-SP" (likely Aldigesic-SP) → पक्का नहीं. Line 3 "Breezy" → fuzzy "Breez" (bilastine + montelukast) → symptom check (allergy). Line 4 "Stipen-D 40mg" (reads disagreed: Stipen/Shipen; likely Clipan-D 40) → fuzzy "Stpen DM" (domperidone 10 + pantoprazole 40) → symptom check (acidity). Clipan D 10/40 has the same salt_key, so a pass gives the right composition.
- ⚠️ "Breezy" may be a newer brand missing from our 2023–24 index; a cold/allergy pick would pass it as Breez. This is the known same-class risk of the symptom gate.

## 7 Dec 2026, 7:50 PM IST — Fourth real Rx (9-month-old, vaccination visit): 3 dangerous bugs found and fixed
- 📥 Kundu: baby, 9 months, 8 kg. Lines: Crocin drop 1.2 ml SOS, C-Pink drop 0.5 ml, D3 drop (400 IU/ml) 1 ml, Nasoclear drops. Flash-Lite, 2 reads, all 4 names read right. (Age field added to the schema afterwards; pediatric check run with age 0.75 y set by hand.)
- ⛔ Before fixes the code would have put 3 drops lines into the icon check with WRONG products: Crocin drop → Crocin 1000 mg TABLET (adult), D3 drop → "Dr. D3" 600,000 IU INJECTION, Nasoclear drops → Nasoclear gel. A fever/vitamin pick would have passed them.
- 🔧 Fixes (matcher.py): (1) form clash = पक्का नहीं, never passable (drops can't become a tablet/injection); (2) written strength must agree with the DB brand (salt strengths, brand-name number or their sum, e.g. 625 = 500 + 125; "5ml" dose ignored); (3) base-name match without a written strength = guess → icon check at best; (4) "Dr." no longer stripped as a release modifier; (5) D3/PCM aliases → generic (D3 400 IU/ml → cholecalciferol 400iu/ml oral drops).
- 🔧 Pediatric rules now applied in code: schema has patient_age_text (age only, never name); matcher parses "9 months" → 0.75 y and applies rules/pediatric_rules.csv (lock_and_verify/banned → no switch). Checked at 0.75 y: Dolo 650 tab → PED-17 + PED-19, domperidone → PED-12, aspirin → PED-06. For this baby's drops no rule fires (none apply to paracetamol drops / D3 / saline).
- ✅ Re-checked: synthetic set (rescored) 0 dangerous, 30/30; symptom selftest all pass; real Rx 1–3 unchanged.
- ⚠️ Our brand index lacks Crocin drops, C-Pink and Nasoclear drops → पक्का नहीं (index is 2023–24 and has gaps in infant products).

## 7 Dec 2026, 8:00 PM IST — Fifth real Rx (hospital, food poisoning): STAT injections
- 📥 Kundu: hospital Rx with in-clinic lines (Inj Pan 40 / Inj Emeset 4 mg IV stat, Inj PCT 1 g IV stat, IVF RL 500 ml IV stat) + take-home (Oflox OZ, Pan D, Meftal Spas, Ondem MD, Cap USL #3, ORS).
- ⚠️ Gemini Flash-Lite and Hydrogen both returning 503 (high demand) right now; no model read yet. Retry scheduled ~8:10 PM IST, one attempt per photo.
- 🔧 New: schema/prompt field given_in_clinic (STAT, IV, IV fluids) + "split two medicines on one line". Code double-checks with "stat"/"IVF"/"IV drip" in the text → status given_in_clinic: nothing to buy or switch, Hindi line "अस्पताल में ही दी गई है".
- ✅ Code check on a hand transcription: 4 STAT lines → given_in_clinic; Oflox OZ → ofloxacin 200 + ornidazole 500 tab (matched); Meftal Spas → dicycloverine 10 + mefenamic 250 (matched); Tab Pan D → पक्का नहीं (DB has Pan-D only as capsule); Ondem MD → only MD tablets (4 mg) via icon check; USL, ORS → not in brand index → पक्का नहीं.
- 🔧 Fixes: an exact name hit in the wrong form now falls back to same-name products in the written form (Ondem syrup/injection → Ondem MD tablets); MD/DT written → only MD/DT products.

## 7 Dec 2026, 8:10 PM IST — Scheduled Gemini retry (Hydrogen + Rx5 real read)
- 🔴 gemini-4-hydrogen on Rx3: HTTP 503 "high demand" again (1 read, 2 attempts). Stopped as agreed, no loop. No Hydrogen vs Flash-Lite comparison yet.
- 🟢 gemini-3.5-flash-lite on Rx5 (hospital), 2 reads, 7.2 s + 4.4 s, ~$0.002 total: model flagged all 4 STAT/IV lines given_in_clinic (Pan 40, Emeset 4, PCT 1 g, IVF RL) → "nothing to buy". Oflox OZ and Meftal Spas matched exactly (Schedule H). Ondem MD → symptom check, ondansetron 4 mg MD tablet. Pan D (tablet; DB has capsule only), USL (unsure), ORS → पक्का नहीं. Both reads agree. Same result as the hand transcription.
- 🔧 Symptom icon label "गैस / एसिडिटी / पेट" now also says "उल्टी" so anti-emetics (Ondem) are findable by the patient.

## 8 Dec 2026, 12:25 PM IST — Team GitHub repo
- 📥 Kundu: make a GitHub repo and add teammates (majorpurp1e, PranjalPV) as collaborators.
- 🟢 Kundu created private repo https://github.com/CoderKundu/DavaKavach and sent the invites themselves.
- 🔧 Pushed the prep work to `main` (commit 827b1f0, 168 files): davakavach-db (sql, scripts, rules, checks, demo, data under 5 MB), davakavach-ai (prompt, harness, ground truth, images, results), davakavach-api, docs, this log. README + .gitignore added.
- ⚠️ Kept out: secrets/.env, __pycache__, davakavach-db/sources/, bundle/dk_neon.zip, brands.csv and brands_pg.csv (~50 MB each). Teammates get `.env` and the data bundle from Kundu directly.

## 8 Dec 2026, 12:25 PM IST — Kundu's own branch
- 📥 Kundu: teammates work on the same repo, so make a separate branch for me.
- 🟢 Created branch `kundu` from latest `main` (96c28b9, includes a teammate's Dec 8 docs commit) → https://github.com/CoderKundu/DavaKavach/tree/kundu

## 8 Dec 2026, 12:33 PM IST — Backend branch for the teammate
- 📥 Kundu: make a place for the backend that a teammate will work on.
- 🟢 Created branch `backend` from latest `main` (96c28b9) → https://github.com/CoderKundu/DavaKavach/tree/backend. Teammate: `git clone -b backend https://github.com/CoderKundu/DavaKavach.git`.
- 📌 First steps from the build plan (davakavach-api/backend-contract-and-build-plan.md §10): Next.js app + Vercel sin1 + env vars + lib/db.ts + /api/health, then mock routes by ~12:15 so frontend can build, then lib/errors + lib/rules, then the matcher.py port with the 17-read parity test.

## 8 Dec 2026, 12:50 PM IST — Wireframes: structure proposal
- 📥 Kundu: make wireframes of everything, but first say what structure they will follow.
- 🔧 Read the API contract (§3–8), display_rules.json, esanjeevani_handoff.json, scheme_rules.csv. Proposed 29 screens: Patient PWA P1–P13, /store S1–S6, /shortage D1–D2, WhatsApp W1–W8, plus 14 shared components and a flow map.
- 📌 Waiting for Kundu's OK on the structure and the format (recommended: one grayscale HTML artifact with phone frames, Hindi-first labels, API/rule notes per screen). Nothing drawn yet, nothing pushed.

## 8 Dec 2026, 1:20 PM IST — Wireframes drawn
- 📥 Kundu approved the structure and chose HTML wireframes.
- 🟢 Published all 29 screens + flow map + 14 shared components: https://claude.ai/artifact/9wZBVKTae1w18wqwYrL3t4 (private to Kundu until shared). Copy: wireframes/davakavach-wireframes.html.
- 📌 Hindi copy taken from display_rules.json, esanjeevani_handoff.json and scheme_rules.csv; medicine names, prices and stores in the frames are sample data. Not pushed to git.

## 8 Dec 2026, 1:45 PM IST — Wireframes made multilingual
- 📥 Kundu: the project is multilingual, edit the wireframes.
- 🔧 Added P0 first-run language picker (हिंदी, English, अवधी, भोजपुरी, each in its own script, voice badge per language) and a language button in every patient header; WhatsApp W1 now opens with a 4-language menu remembered per number; /store and /shortage get a Hindi/English switch.
- 🔧 New "Languages" section: same lines shown in all 4 languages, what changes vs never changes (names, mg, ₹, DK token, digits 0–9), safety fallback (untranslated safety text shows Hindi + English, never live machine translation), Urdu as a later option.
- ⚠️ Awadhi and Bhojpuri text in the wireframes is a draft for a native speaker to check; voice for them is not confirmed. Rule files hold only en + hi today, so awa/bho columns are needed on site.
- 🟢 Republished the same link (30 screens now) and updated wireframes/davakavach-wireframes.html. Not pushed to git.

## 8 Dec 2026, 2:15 PM IST — Wireframes: full voice + text in all 4 languages
- 📥 Kundu: multilingual means both reading and speaking, everywhere.
- 🔧 All surfaces (app, /store, /shortage, WhatsApp) now read, listen and speak in Hindi, English, Awadhi, Bhojpuri. Removed the "Hindi/English only" limits and "voice later" badges.
- 🔧 Patient: mic + listen + language in every header; new P14 voice mode (speak names or commands, transcript echoed, spoken reply); P5 symptom check answerable by voice (patient still taps the tile). P0 can detect language from speech.
- 🔧 /store: requests spoken aloud after the chime; voice "हाँ/नहीं" with a 3 s cancel countdown; tokens can be spoken. /shortage: spoken summary + voice search. WhatsApp: new W9 voice notes in and out; every reply = text + voice note.
- 📌 Safety: voice is never the only channel; spoken names go through the same matcher and symptom check. Voice provider still to confirm (Bhashini proposed). Awadhi/Bhojpuri copy still draft. 32 screens now; same link republished. Not pushed.

## 8 Dec 2026, 2:12 PM IST — Wireframes: legend fix
- 🐛 Kundu: "Simulated = demo store" legend chip was invisible (white text on white in dark mode; grey legend chips had no background either).
- ✅ Gave legend chips fixed colours; checked in dark and light. Same link republished.

## 8 Dec 2026, 2:18 PM IST — Wireframes: Hindi + English only
- 📥 Kundu: keep Hindi and English only.
- 🔧 Removed Awadhi and Bhojpuri from every screen (P0 picker, Languages section, WhatsApp W1/W9 menus and sample lines, notes, components). `lang=hi|en`. Full read + listen + speak stays for both languages on app, /store, /shortage, WhatsApp. Still 32 screens; same link republished. Not pushed.

## 8 Dec 2026, 2:40 PM IST — Wireframes: full recheck
- 📥 Kundu: recheck the wireframes properly.
- 🔍 Checked all 32 frames at laptop and phone width, dark and light, against the backend contract and rule files.
- 🐛 Fixed: savings maths broke the amber rule (Glycomet counted ₹0; now ₹11, totals ₹255 → ₹144); sample prescription differed between screens (now the same 6 lines on P4/P10/P12/P13/P14/S3/W4); NPPA ceiling (₹3.12) was below the prices shown (now ₹11.20); S3 showed the new request's token as already held (now DK-9WRH); S1 login had a mic (PIN must never be spoken, removed); P0 claimed audio autoplay (browsers block it); WhatsApp photo bubbles rendered as thin strips; store/shortage headers broke on phones; D1 banner in English; "7/30 दिन" wrapped; gendered "लाएगा/चाहता" text; StatusChip showed 4 of 5; AppHeader lacked mic/listen.
- ⚠️ New gap for backend: W8 expiry reminder needs a scheduled send 30 min before expires_at; not in the contract yet.
- 🟢 Same link republished. Not pushed.

## 8 Dec 2026, 3:00 PM IST — Wireframes: simplified for poor to middle-class users
- 📥 Kundu: is the UI understandable to normal people? Target users are poor to middle class; no complicated UI. Chose "simplify all 7 points".
- 🔧 Patient screens: labelled "सुनें" button in every header (no bare icons), mic as labelled "बोलें" only where we ask something; P1 = camera only (+ "या बोलकर बताएँ"); child/hospital questions moved to P2 as big two-button questions; P4 = picture per status + one plain sentence + "आप ₹124 बचा सकते हैं"; P6 = one big best answer + one "या" option, brands and legal max price folded; prices per pack, not per tablet; P5 picture tiles; jargon removed (NPPA, DH/SDH, GST, GPS, होल्ड, Simulated → plain Hindi); one main button per screen. Simple-UI rules written at the top of the patient section.
- 📌 Savings now ₹255 → ₹131 (Pan 40 free at district hospital counts ₹0; Glycomet amber counts at JA ₹11). Store app and shortage map unchanged (staff/officers). Suggest a 5-minute test with 3–4 real target users before the demo. Same link republished. Not pushed.

## 8 Dec 2026, 4:55 PM IST — Ingestion, GIS & 4-Store Hold Cascade integrated with /store
- 🔧 Built full `web/` patient ingestion & Neon matching pipeline (Photo `/scan` with on-device Laplacian blur check + draggable 0–60% Zero-PII blackout curtain + parallel Gemini double-read; Voice `/voice` with Free/Paid quota caps + 10-min cache; Bilingual Text with 0-token Tier-1 Devanagari/Hinglish normalizer + Tier-2 desi NLP fallback; 2-step Symptom → Strength clarification via AES-256-GCM sealed tickets; safety locks + NPPA + e-Sanjeevani).
- 🔧 Built PostGIS nearby finder (`web/lib/places.ts`, `POST /api/nearby`, `NearbyPlacesPanel.tsx`) for live GPS + UP pincode search (exact Jan Aushadhi Kendras + L1 UP Govt hospitals filtered by facility level, `holds: false`, Google Maps links only).
- 🔧 Applied `008_demo_store.sql`–`011_store_offer_queue.sql` and added `012_demo_store_2.sql` (`DEMO-LKO-02`, 0.39 km from IIIT Lucknow) to Neon so live 2-store demos show `#1 DEMO-LKO-01` timing out (20s) → `#2 DEMO-LKO-02` accepting → `DK-XXXX` token issued.
- 🔧 Wired Patient Hold APIs (`POST /api/holds/requests`, `GET /api/holds/requests/[id]`, `POST .../cancel`, `GET /api/holds/[token]`) directly into Pranjal's `/store` offer queue (`maxOfferStores = 4`, 20s each, 6h explicit-`no` OOS skip cache, uncached timeouts, live `yes` confirmation, poll-driven push trigger for Vercel Hobby, `HOLD_CAP = 2` + IP rate limit, `routing_mode` upgrade path for multi-medicine sequenced tokens).
- 🔧 Parallelized Neon L2/L3 and multi-line resolution queries, added `idleTimeoutMillis: 10000` on `pg.Pool`, and added `RequestProgressChecklist.tsx` live step tracker for scan and hold flows.
- ✅ Live-verified end-to-end against Neon Singapore & Gemini (6-step no-stock / 20s timeout / accept / OOS-skip / token isolation simulation passed; test rows cleaned up). Notes in `docs/INGESTION_AND_MATCHING_NOTES.md` and `docs/GIS_AND_HOLD_CASCADE_NOTES.md`.
- 📌 Next: District Shortage Map (`/shortage` + `POST/GET /api/shortage`), simplified patient home screen + total savings banner (aligning with wireframes), Vercel `sin1` deployment + real-phone 2-store rehearsal.


**8:55 PM — Patient User Flow Complete: Hindi-First Home, Gated `/plan` 2-Plan Summary, Universal Units, Symptom Guardrail & OCR Failover**
- 🔧 **Hindi-First Patient Home (`/`) & Persistent Language (`useLang`):** Built `PatientHome.tsx` aligned with P1 wireframes (active `DK-XXXX` hold token banner, token lookup, `🔊 सुनें`, zero dev jargon) and shared `dk_lang` persistence across `/`, `/scan`, `/voice`, `/plan`.
- 🔧 **Gated 2-Step Flow into `/plan`:** `/scan` and `/voice` now gate until all `confirm_by_symptom` / `ambiguous` medicines are resolved, then navigate to `/plan` (`PlanSummaryPage.tsx`) featuring:
  - Interactive **2-Plan Summary (`PrescriptionPlansCard.tsx`)**: **Plan 1 (Cheapest Possible)** vs **Plan 2 (Confirmed Pickup DK Token)** with strikethrough retail MRP, `% off`, apples-to-apples unit normalization, and automatic single-card collapse when both plans match.
  - **Dynamic "What to Carry" Checklist** tailored to the selected plan, showing the covered government scheme in brackets AND pill chips of the exact triggering medicine(s).
  - **Graceful e-Sanjeevani** card (fixed blank summary from `/scan`, synthesized fallback, hides when unneeded).
- 🔧 **Universal Units & DB Accuracy Fixes:** Added `web/lib/unit-format.ts` (tabs, caps, ml, g, vials, ampoules, inhalers, sachets) with dimension-safe normalization; expanded `resolve-line.ts` SQL prefix match for unit-attached brands (`mg`, `mcg`, `gm`, `g`, `ml`, `iu`, `miu` — fixed `Thyronorm 50` direct NTI lock); added `input_text` on `confirm_by_symptom` cards; prioritized `DH`/`CHC`/`PHC` over village `SHC` in `places.ts`; fixed duplicate `salt_key` and stale nearby results in `NearbyPlacesPanel.tsx`; added live `RequestProgressChecklist` to `/voice`.
- 🔧 **3 ms Symptom-Only Guardrail & OCR Failover:** Deterministic `SYMPTOM_WORDS` guardrail in `normalize.ts` + `/api/text/ingest` handles symptom-only inputs in 3 ms (0 DB/AI tokens); added 4-model Gemini failover chain (`gemini-3.5-flash` → `gemini-3.5-flash-lite` → `gemini-3-flash-preview` → `gemini-3.8-flash`) in `read.ts`; fixed `/store` `AudioContext.resume()` chime + `STORE_SESSION_KEY` env setup.
- 📝 Detailed changelog written to `docs/PATIENT_FLOW_POLISH_NOTES.md`.
