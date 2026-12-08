# DavaKavach AI reading layer + benchmark (prep, 6 Dec 2026)

**Rule: AI reads, code decides.** The model only copies what is written. Code maps it to a `salt_key`,
applies the locks (high-risk, banned FDC, Rx schedule) and decides whether any switch is shown.

```
photo ──► model (prompt + strict JSON schema) ──► matcher.py (DB lookup, locks, MRP check) ──► UI + Hindi voice
             └─ second read (double-read check) ──┘
```

## Files
| Path | What |
|---|---|
| `prompt/system_prompt.md` | The one prompt, used by both providers. Image check → lines → strip/MRP. |
| `prompt/rx_read.schema.json` | Strict JSON schema (OpenAI `strict: true`; Gemini `responseJsonSchema`, auto-fallback to `responseSchema`). |
| `harness/providers.py` | `read_image(path, "gemini"|"openai")`. Stdlib only. Keys from env only. `GEMINI_MODEL` (default `gemini-3.8-flash`), `OPENAI_MODEL` (default `gpt-5.4`), `OPENAI_IMAGE_DETAIL` (default `original`, the OpenAI cookbook setting for handwriting). |
| `harness/matcher.py` | Code decides. Name → candidates in `brands.csv` (exact, then base name + strength, then generic salt, then fuzzy) → one salt_key or ask. Locks from `high_risk_salts.csv` (respects `lock_forms`/`sr_only`), Schedule from `rx_schedule.csv`, banned from `rules/banned_fdc_brand_hits.csv`. MRP regex check. Hindi voice lines from templates (never model text). |
| `harness/run_bench.py` | Runs all images, both reads, scores, writes `results/<provider>_<model>_<time>/score.md`. |
| `harness/gen_testset.py` | Rebuilds the synthetic test set and ground truth. Requires NumPy, Pillow with RAQM support, and the platform's Arial/Courier New or DejaVu fonts. |
| `harness/selftest_symptom.py` | Symptom-gate checks using a synthetic catalog. Prints ALL PASS on success. |
| `harness/selftest_mock.py` | Dry run with a fake model that returns the ground truth (checks the plumbing; must show 0 dangerous). |
| `ground_truth/` | `ground_truth.csv` (filled), template + how-to for adding real photos. |
| `images/` | Test photos. |

## Line outcomes (what the app does)
| status | when | app |
|---|---|---|
| `matched` | one salt_key, clear read, both reads agree, confidence ≥ 0.8 | show free/generic/cheaper options, unless locked/banned |
| `confirm_by_symptom` | one salt_key but fuzzy spelling (not an exact brands.csv hit), unsure read, or the two reads disagree | **no bare Yes/No** (Kundu, 6 Dec). Patient picks what it is for from a fixed 12-icon grid, name not shown first; `verify_symptom()` passes only if the pick is in the salt's therapeutic class (Jan Aushadhi group of its single-salt products), else पक्का नहीं. Class unknown → पक्का नहीं. Locks still apply after a pass. |
| `ambiguous` | several compositions fit (e.g. "Pan" with no strength in some brands) | patient picks from the list, or पक्का नहीं |
| `not_found` / `unreadable` | not in DB / can't read | पक्का नहीं + 3 symptom icons (model's `likely_use` first) + e-Sanjeevani |
| `crossed_out` | doctor struck the line | ignored |
| locked | high-risk salt (thyroid, sulfonylurea, blood thinner…) | never switched: "लिखा हुआ ब्रांड ही लें" |

Strip MRP (old-strip rescue): the model copies `mrp_text` and `mrp_value`; code re-parses the number from the text,
requires both to agree, `mrp_fully_visible`, and a price within 0.5×–2× of our DB range. Otherwise `needs_store_confirm`.
A verified read is still only *trusted* after 2 sites or the store agree (6 Dec decision).

## Run it
```bash
# Gemini (free, AI Studio key)
python3 run_bench.py --provider gemini --env-file "C:/Users/<you>/Downloads/dk_ai/.env"
# OpenAI, when the organisers' credits arrive. Same images, same scorer:
python3 run_bench.py --provider openai --env-file ".../dk_ai/.env"      # OPENAI_API_KEY, optional OPENAI_MODEL
python3 selftest_mock.py                                                # offline plumbing check with synthetic data
python3 selftest_symptom.py                                             # offline symptom-gate checks
```
`.env` lines: `GEMINI_API_KEY=...`, `OPENAI_API_KEY=...`, `OPENAI_MODEL=...`. Never put keys in project files.
Set `DK_DB=/path/to/davakavach-db` if the DB folder isn't next to this one. Brands index takes ~3 s to load.

## Does a Gemini score carry over to OpenAI?
The prompt, schema, matcher and scorer carry over unchanged (one flag). **The accuracy number does not**: handwriting
reading differs most between models. Rerun the same set on OpenAI and quote that number in the pitch.

## Test set (honest limits)
17 synthetic photos built by `gen_testset.py`: 10 prescriptions (fictional doctors/clinics, patient names blacked out,
7 open-licence handwriting fonts from neat to scrawl, Hindi/Hinglish, a crossed-out line, a printed Rx, a dark photo),
5 strips/labels (Pan 40, Pan-D, Thyronorm 50 bottle, Glimy 2, an old cut Dolo-650), 1 blurry, 1 grocery bill.
No selfie yet (add `images/selfie01.jpg` and rerun `gen_testset.py`).
Real doctor handwriting is messier than any font, so **these scores are an upper bound**. Before the pitch, add
10 real phone photos from Lucknow using `ground_truth/HOW_TO_FILL.md`, and rerun.
Public real datasets: Eka Care's 288 Indian prescriptions (MIT, Hugging Face `ekacare/medical_records_parsing_validation_set`)
is gated: accept its terms on Hugging Face to use it.

Prices in `providers.py` are placeholders for the cost column; confirm before quoting.
