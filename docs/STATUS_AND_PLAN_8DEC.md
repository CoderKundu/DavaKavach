# DavaKavach — Consolidated Status & Execution Plan (8 Dec 2026, ~12:00 PM IST)

Reconciled across `project-files\`, `DATABASE.md`, `davakavach-api\backend-contract-and-build-plan.md`, `davakavach-ai\README.md`, `docs\whatsapp-setup.md`, and `event-and-submissions\`.

---

## 1. Current Verified State of Everything Built So Far

### A. Database Layer (`project-files\davakavach-db\` & Neon Singapore)
- **Hosting:** Neon Free Plan (`davakavach`, AWS Singapore `ap-southeast-1`, Postgres 18.7 + PostGIS 3.6 + `pg_trgm`), `135 MB / 500 MB`, DB work `0.4–11 ms` (`~80–95 ms` round trip from Lucknow; `~0.6 s` cold wake). Connection string lives ONLY in `..\secrets\neon.env`.
- **Loaded on Neon (`001–007` + `load_guardrails.sql`):**
  - `brands`: **246,068** active rows (`230,909` strictly keyed on `salt_key`, `15,159` intentionally unkeyed so ambiguous/truncated combos never auto-switch).
  - `ja_products`: **2,453** items (`1,979 / 2,086` medicines keyed = `94.9%`). Strict Jan Aushadhi switch coverage after locks: **`~56.8%` (`131,185+` brands)** before 15 benzo additions (`61.1%` raw keyed; `69.0%` incl. free govt lists; `~62%` exact strength).
  - `free_drugs`: **1,622** rows across all 5 NHM EML levels (`DH 580` + `SDH 463` with exact strengths -> green `₹0`; `CHC 296` + `PHC 175` + `SHC 108` 2026 lists names-only -> amber *"confirm exact mg at counter"*, never counted in savings).
  - `ceiling_prices`: **837 / 915** NPPA ceilings keyed (**616** `salt_key`s protected).
  - **Safety Rules Loaded:**
    - `high_risk_salts`: **284** salts locked (`1,457` keys / `19,627` brands on Neon; covers thyroid, anticoagulants incl. DOACs, narrow-index heart, seizures incl. MHRA cat-3, insulin, opioids, biologics, **re-locked sulfonylureas**, and **17 benzodiazepines + etizolam**). Respects `lock_forms` and `sr_only`. Note: `Placida` (flupenthixol + melitracen) & plain `escitalopram` remain switchable only on exact match.
    - `rx_schedule`: **793** rows (`723 H`, `54 H1` incl. `GSR 377(E)` Pregabalin 2026, `16 X`), `GSR 135(E)` contraceptive removal applied.
    - `banned_fdcs`: **156** CDSCO combinations (`S.O. 3285(E)–3440(E)` Aug 2024). Caught **307** matching retail brands AND **4 live Jan Aushadhi codes (`603, 610, 625, 1543`)**, all blocked cleanly by `007_banned_fdc.sql` (`medicine_options` excludes them).
    - `pediatric_rules`: **20** age/form/strength rules (incl. Dec 2025 Nimesulide `<12y` / `>100mg`).
    - `scheme_rules`: **7** rows across **5 schemes** (`NHM green/amber`, `PMBJP`, `PM-JAY/MMJAA`, `NTEP`, `NACP`, `NPPA`).
    - JSON config rules (`rules\`): `display_rules.json` (fixed 12-icon `symptom_check` grid without revealing candidate names prematurely) and `esanjeevani_handoff.json`.
  - **UP Places & Demo Gold Sets:**
    - `places`: **28,910** rows (`4,585` Jan Aushadhi Kendras + `24,325` govt facilities: `SHC 20,260`, `PHC 3,105`, `CHC 778`, `DH 182`; `92.5%` govt real coords).
    - **Lucknow Gold Set & Sweep:** `30/30` Google-verified Lucknow Kendras, `8` Kundu-verified govt facilities (`CHC Sarojini Nagar` fixed via `team_pin`), and **`51` exact Kendras within 10 km of IIIT Lucknow** (`demo/iiitl_10km_kendras.csv`).
- **DB / Ops Writes Completed (`8 Dec, 4:55 PM IST`):**
  1. `008_demo_store.sql`, `009_store_auth.sql`, `010_store_followup.sql`, `011_store_offer_queue.sql`, and `012_demo_store_2.sql` (`DEMO-LKO-01` + `DEMO-LKO-02`) are **applied and verified on Neon Singapore**.
  2. Full Patient Ingestion (Photo/Voice/Text) + Neon Matching + PostGIS Nearby (`POST /api/nearby`) + 4-Store 20s Cascading Hold APIs (`POST/GET /api/holds/*`) + Complete Gated Patient Flow (`/`, `/scan`, `/voice`, `/plan` with 2-Plan Summary, unit-normalized savings, scheme-tagged Carry Checklist, and live `/store` hold integration) are **live-verified** (see `docs/INGESTION_AND_MATCHING_NOTES.md`, `docs/GIS_AND_HOLD_CASCADE_NOTES.md`, and `docs/PATIENT_FLOW_POLISH_NOTES.md`).
  3. Avoid duplicate Lucknow CHCs (`CHC BKT`, `Gosainganj`, `RML`) in live flows; enforce `DEMO_MODE=1` (`exact_location` Kendras only, labelled *"Simulated"* for demo).

### B. AI Reading Harness (`project-files\davakavach-ai\`)
- **Prompt & Schema Ready:** `prompt/system_prompt.md` + `prompt/rx_read.schema.json` (strict JSON output: `image_check` verdict -> lines w/ `read_status`, `alternate_reading`, `crossed_out`, `likely_use` -> strip MRP fields). AI **never** chooses substitutes/prices.
- **Deterministic Matcher (`harness/matcher.py`):** Exact -> base+strength -> generic -> fuzzy (`>=0.86`) w/ form/SR mismatch drops & cosmetic stripping -> double-read salt comparison -> `confirm_by_symptom` gate (`12` icons, candidate name hidden!) -> locks/schedule/FDC checks -> MRP regex & median range validation -> Hindi voice templates.
- **Verified Benchmarks:**
  - `selftest_symptom.py`: `9/9` pass.
  - `gemini-3.5-flash-lite` on `17` synthetic images (`rescored_1837`): **0 dangerous suggestions**, `7/7` locks held, `30/30` keys right, `2.5–4.5s`, `$0.014` for 34 calls.
  - Stress-tested on **2 real handwritten Rx** (Lucknow derm + Kota psych/gastric), which caught and fixed form clashes (`Vanisa Gold`), look-alike picklists (`Rozad`), and bare `"Confirm Ecorest 40?"` hallucinations (`Ecoret HC`).
- **Gaps in AI Layer Right Now (`8 Dec`):**
  1. **No OpenAI Platform API key in `secrets\ai.env` yet** (`GEMINI_API_KEY` IS set; check desk / `$5` prepaid OpenAI key -> rerun `run_bench.py --provider openai` for honest OpenAI accuracy stats on pitch slides!).
  2. **Hindi Voice (`STT + TTS`) deferred until API key sorted:** Contract Section 8 cleanly keeps `/api/voice/*` as optional `501` stub + uses browser `speechSynthesis ('hi-IN')` on PWA (`voice_hi` template strings already returned in `/api/read` and `/api/holds/{token}`!).

### C. Backend Contract & Channel Priority (`davakavach-api\backend-contract-and-build-plan.md`)
- Full 595-line TypeScript / Next.js App Router (`Vercel sin1`) API contract exists covering:
  - `POST /api/read` (parallel double read, `<4 MB` client-resized JPEG, returns lines/levels/schemes/e-Sanjeevani/totals/`voice_hi` + `after()` `search_log` + optional async price job)
  - `POST /api/lines/resolve` (AES-256-GCM 30m sealed ticket, symptom icon pass/fail without exposing candidate name first)
  - `POST /api/nearby` & `POST /api/search` (PostGIS distance cards + `Open in Google Maps` links; **no Google coords rendered on Leaflet**)
  - `POST /api/holds/requests` -> `/api/holds/requests/[id]` -> `/api/holds/[token]` (3 Kendras, first-Yes-wins SQL tx, `DK-XXXX` 2h expiry, `HOLD_CAP=2`)
  - `/store` counter (`store_uid + 4-digit scrypt PIN + secret URL /store/t/<operator_token>`, 12h httpOnly cookie, 3s polling, Swiggy/Zomato looping chime unlocked via `"Start shift"` click, `✅ हाँ` -> tx + `stock_answers` 6h cache, `❌ नहीं है` -> `shortage_counts`)
  - `GET /api/shortage` (district totals from `shortage_counts`, using non-Google `districts.centre` if plotted on Leaflet!)
- **WhatsApp (`whatsapp.env` / `docs/whatsapp-setup.md`):** Meta fields are currently **blank** in `secrets\whatsapp.env`. Keep WhatsApp **strictly Priority 2 (Bonus only after Core Patient PWA + Chiming `/store` + `/shortage` + Hindi speech work smoothly)**. Also remember **official Nov 26 Q4 explicitly placed live WhatsApp Business approval OUT OF SCOPE**, so skipping it costs 0% completeness points if time tightens.

---

## 2. Updated Critical Timeline (`8 Dec Noon → 9 Dec 11:00 AM`)
Note adjustment vs `backend-contract-and-build-plan.md`:
- `backend-contract-and-build-plan.md` had code freeze at `9:30 AM Dec 9`. Because the official `3–5 min` **Video (`Solution overview + Tech architecture + Working Demo`) + Slides** are due **hard at `11:00 AM Dec 9`**, aim for **Functional Code Freeze at `8:00–8:30 AM` (hard latest `9:00 AM`)**, leaving **`2 full hours`** (`8:30–10:30 AM`) to shoot crisp split-screen demo video (phone PWA + chiming store laptop), finalize slides with live screenshots, and submit **20–30 mins early (`10:30 AM`)**!
- Keep `/api/health` warm before `2:30–4:00 PM` **Jury Evaluation** (`cold start ~0.6s` on Neon Free) and reset simulated/test holds cleanly before evaluation.
