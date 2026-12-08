# Migration manifest: D:\davakavach hackathon

Copied 7 Dec 2026, 12:25–12:45 AM IST. Copies only: no originals were moved or deleted.

## 1. project-files\  ←  the project's shared folder (/mnt/project-files)
- Everything except `__pycache__` folders: 212 files, 168 MB, sent as one archive and checked by SHA-256 (077ea3fd…87218, matched on both sides).
- `davakavach-db\` (database: sql, data, rules, scripts, sources, checks, demo, sweep, bundle)
- `davakavach-ai\` (prompt, harness, fonts, 17 test images, ground truth, benchmark results)
- `davakavach-api\` (backend contract + build plan)
- `davakavach-log.md` (activity and decision log)
- `uploads\hearth\` (8 uploaded files under their original ids) plus `uploads\named\` readable copies:
  - 2bc6bf79… → product-development-plan.pdf
  - df1a928b… → team-handoff.md
  - 8c78bbf7… → datasets-tracker.xlsx
  - 9547288d… → clinical-regulatory-review-2026-12-06.md
  - b5140f6c… → clinical-regulatory-review-summary.json
  - 8052a64e… / 9271505b… / 60d2befe… → image-2026-12-06-1556/1714/1736.png
- `docs\` (DATABASE.md source and this manifest)

## 2. from-downloads\  ←  C:\Users\Vidit Mathur\Downloads (originals left in place)
| Copied to | From Downloads |
|---|---|
| sources\AAM-SHC-EML.pdf, AAM-PHC_UPHC-EML.pdf, CHC-EML-30june.pdf, Revised DH EML _17.01.2024.pdf, Revised SDH EML_17.01.2024.pdf | same names |
| sources\kendra_5_12_2026 @ 23_52_50.pdf | same |
| sources\Product List_5_12_2026 @ 23_52_19.csv, product_5_12_2026 @ 23_52_19.pdf | same |
| sources\All Drugs Ceiling Prices.xlsx | same |
| sources\hospital_directory.csv, geocode_health_centre.csv | same |
| sources\overpass_map.osm | `map` (OpenStreetMap Overpass extract) |
| neon-bundle\dk_neon\ (README_NEON.txt, sql, data, rules, checks) | dk_neon\ **without** its .env |
| neon-bundle\dk_neon.zip | dk_neon.zip (checked: contains no .env or key) |
| gold-sets\lucknow_gold_set_kendras.csv, lucknow_gold_set_govt.csv | same (6 Dec, 4 PM copies; they differ from the newer ones in project-files\davakavach-db\demo) |
| ai-datasets\Dataset.zip | Dataset.zip (handwritten word images, 4,690 files) |
| ai-datasets\RxHand Original.zip | same (RxHand handwritten prescription word dataset, 5,581 files) |

## 3. secrets\  ←  keys and connection strings (never share, upload or commit)
| File | From |
|---|---|
| neon.env | Downloads\dk_neon\.env (Neon connection string) |
| ai.env | Downloads\dk_ai\.env (Gemini/OpenAI keys) |
| dk_maps_key.txt | Downloads\dk_maps_key.txt (Google Maps key) |
| gemini_api.txt | Downloads\gemini_api.txt |

## Not copied
- Installers, coursework, CVs, bills and other personal files in Downloads (not project-related).
- `dk_dltest.txt` (a 16-byte download test).
- Python `__pycache__` folders.
- Things only in the cloud workspace and not in project files (e.g. Google call counters) were never project deliverables.
