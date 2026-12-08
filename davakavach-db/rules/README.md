# Guardrail rules (static, built 6 Dec 2026). Code decides; AI never overrides these.

| File | What | Source |
|---|---|---|
| banned_fdcs.csv | 156 FDCs banned 12-08-2024 (S.O. 3285(E)–3440(E), Sec. 26A), with brand counts in our index | CDSCO list of 156 prohibited FDCs; in force Nov 2026 |
| banned_fdc_brand_hits.csv | brand_id → banned FDC. `exact` = full ingredient match (show as banned). `possible_truncated` = log only | scripts/build_banned_fdcs.py |
| banned_fdc_ja_hits.csv | **4 Jan Aushadhi products that match a banned FDC** (603, 610, 625, 1543). Never recommend them | same |
| pediatric_rules.csv | 20 child-safety rules (age / form / strength) → lock switch + verify | FDA, EMA, MHRA/BNFc, CDSCO, MoHFW (per row) |
| scheme_rules.csv | 7 rows for 5 schemes: NHM free (green exact + amber hint), PMBJP, PM-JAY/MMJAA, NTEP, NACP, NPPA ceiling + what to carry | loads into `scheme_rules` |
| display_rules.json | badge/lock/token rules: amber "confirm mg" hint never shows ₹0, high-risk, H/H1/X, banned, pediatric, "पक्का नहीं" | team decisions |
| esanjeevani_handoff.json | when to show the free e-Sanjeevani tele-consult card + Hindi/English summary template | esanjeevani.mohfw.gov.in |
| load_guardrails.sql | optional loader into Postgres (tested on PG16) | — |

Rebuild banned matches: `python3 -I scripts/build_banned_fdcs.py sources/rule_lists/banned_fdcs_156_2024.txt data/brands.csv rules/ data/ja_products.csv`

**Slide stat:** 307 brands in our 2023–24 brand index exactly match 26 of the 156 banned FDCs (top: levocetirizine + phenylephrine 109 brands,
flavoxate + ofloxacin 55, cetirizine + phenylephrine 25, minoxidil + aminexil 21). Another 1,070 brands *might* match but the source cut their
composition at 2 salts. The Dec 2026 Jan Aushadhi list itself still has 4 products matching banned FDCs.
Also banned: nimesulide oral immediate-release above 100 mg (S.O. 6091(E), 29-12-2025), handled as PED-02.
