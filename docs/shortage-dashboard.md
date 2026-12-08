# /shortage dashboard (health officials)

Ranks medicine shortages by district from Jan Aushadhi Kendra stock answers, with a district heat map.
No personal data: only counts per district, medicine and day.

## How the ranking works (lib/shortage/score.ts)
For each district + medicine in the window (7 or 30 days):
- **shortage rate** = (not in stock + 10 x state average) / (checks + 10). Small samples are pulled toward the
  state average, so 2 answers out of 3 never show as 67%.
- **priority** = shortage rate x (1 + ln(1 + demand)) x importance.
  Demand = patients who looked for the medicine in that district (`demand_counts`, written by `/api/nearby`).
  Importance = 1, +0.5 if on an NHM free-medicine list, +0.5 if high-risk (patient cannot switch).
- **trend**: last 7 days vs the 28 days before, two-proportion z-test. Rising = z >= 2 and 3+ "not in stock".
- Fewer than 5 checks for a district + medicine are hidden.
- Map colour = the district's worst medicine (with a medicine filter: that medicine).

## Data
- `stock_answer_log` (already written on every Kendra Yes / Not in stock) + `places.district`
- `demand_counts` (new, migration `davakavach-db/sql/013_shortage.sql`)
- `medicine_options.high_risk`, `free_at_levels`, `free_at_levels_salt_only`
- District shapes: `web/public/geo/up-districts.geojson` (see README there)

## APIs (officer cookie from POST /api/shortage/login {key})
- `GET /api/shortage/summary?days=7|30&salt_key=` ranked list, district cells, rising list, daily series
- `GET /api/shortage/district/{name}?days=` one district: medicines (state ranks), Kendras with most shortages
- `GET /api/shortage/export?days=` CSV for the district drug warehouse
- `GET /api/store/shortage` (store cookie) a Kendra's own "not in stock" list for the last 7 days
- 401 without login · 423 after 5 wrong keys (15 min) · 400 bad filters

## Setup
1. Run `davakavach-db/sql/013_shortage.sql` on Neon (adds `demand_counts`, `stock_answer_log.simulated`).
2. Set `SHORTAGE_VIEW_KEY` (16+ chars) in Vercel env.
3. Demo data: `node --env-file=.env.local scripts/seed-shortage-demo.mjs` (35 days, all rows `simulated = true`,
   banner shown). Remove with `--clear`. Planted stories: metformin rising in Bahraich, levothyroxine high in
   Gorakhpur, amlodipine in Lucknow, azithromycin in Shravasti/Balrampur, paracetamol falling in Prayagraj.
4. Tests: `node --test tests/shortage-score.test.mjs`
