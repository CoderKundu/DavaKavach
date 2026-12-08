# /shortage dashboard: what was built and how it was tested

The dashboard shows health officials which medicines are running short in which Uttar Pradesh district.
The data comes from Jan Aushadhi Kendra "not in stock" answers. It holds no personal data, only counts per
district, medicine and day. For the scoring method, the APIs and setup, see
[shortage-dashboard.md](shortage-dashboard.md).

## What changed (PR #1, merged into main)

| Area | Files | What it does |
|---|---|---|
| Database | `davakavach-db/sql/013_shortage.sql` | New `demand_counts` table. New `stock_answer_log.simulated` column, so demo rows can be marked and deleted. Additive only and safe to re-run. |
| Scoring | `web/lib/shortage/score.ts`, `data.ts` | Smoothed shortage rate, priority (rate × demand × importance) and a 7-day vs 28-day trend. |
| Officer login | `web/lib/shortage/auth.ts`, `app/api/shortage/login`, `logout` | A shared key (`SHORTAGE_VIEW_KEY`) gives a 12 h signed cookie. Locks for 15 min after 5 wrong keys. |
| APIs | `app/api/shortage/summary`, `district/[name]`, `export`, `app/api/store/shortage` | Ranked list, one district, CSV export, and a Kendra's own shortage list. |
| Demand | `web/lib/shortage/demand.ts`, `app/api/nearby/route.ts` | Each patient search adds 1 to `demand_counts`. |
| Page | `web/app/shortage/*`, `public/geo/up-districts.geojson` | Ranked district list and heat map. Clicking a district zooms in, and "Zoom out" goes back to all of UP. Hindi / English. On phones, picking a district scrolls to the map. |
| Demo data | `web/scripts/seed-shortage-demo.mjs` | 35 days of simulated data, every row marked `simulated`. `--clear` removes it. |
| Tests | `web/tests/shortage-score.test.mjs` | Unit tests for the scoring. |
| Config | `.env.example`, `package.json` | `SHORTAGE_VIEW_KEY`, plus Leaflet for the map. |

## Test run on 8 Dec 2026 (Neon test database)

Setup steps:
- The database already had the base schema: 28,912 places (4,585 Kendras in 75 districts), 2,453
  `ja_products` rows and 12,708 `medicine_options` rows.
- Migration 013 ran cleanly.
- The seed added 19,293 simulated stock answers and 22,607 demand rows.
- `npm ci` and `npm run build` passed.

| Test | Result |
|---|---|
| Login with a wrong key / the right key | 401 / 200 |
| Summary or CSV without login, `days=3` | 401, 400 |
| `GET /api/shortage/summary?days=7` | 200. 75 districts ranked by worst rate: Bahraich 0.495, Gorakhpur 0.438, Lucknow 0.392 |
| `GET /api/shortage/district/Bahraich?days=7` | 200. 54 checks, 13 not in stock, 6 Kendras |
| CSV export | 200. `text/csv`, 20 rows, "includes simulated demo data" line |
| Browser: ranking, zoom into a district, Zoom out | Works |
| Store flow: 6 Gorakhpur Kendras mark a medicine "not in stock" | All 200. Gorakhpur went from 12/72 to 18/78 and the medicine appears in its panel |
| Forged store cookie | 401 |

## Issues found in testing (fixed)

1. The seed used `cetirizine 10mg | tablet`, which was in `medicine_options` but not in `ja_products`. The
   dashboard showed it, but a Kendra could not report it: `/api/store/stock` returned 404.
   **Fixed:** the seed now uses the Jan Aushadhi key, `cetirizine hydrochloride 10mg | tablet`. It also only
   seeds medicines that are in both `medicine_options` and `ja_products`.
2. `GET /api/shortage/district/<unknown name>` returned 200 with empty data.
   **Fixed:** an unknown district now returns 404 `district_not_found`.

## Data left in the test database

- The simulated demo rows. To remove them, run `node --env-file=.env.local scripts/seed-shortage-demo.mjs --clear`
  from `web/`.
- 6 store-flow test rows for `cetirizine hydrochloride 10mg | tablet` in Gorakhpur. They are
  `stock_answer_log` ids 19300–19305, plus their `stock_answers` rows and today's `shortage_counts`.
  They are not marked simulated, so `--clear` does not remove them.
