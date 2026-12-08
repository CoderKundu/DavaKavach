# DavaKavach backend: API contract + on-site build plan

Written 7 Dec 2026, 12:20 AM IST. **Document only, no app code** (all code is written on site, 8–9 Dec).
All numbers, names and ids in JSON examples are illustrative, not real DB values.
Grounded in `davakavach-db/sql/001–008`, `davakavach-db/rules/`, `davakavach-ai/prompt/` and `davakavach-ai/harness/matcher.py`.

**Core rule: AI reads, code decides.** The model only copies text (strict JSON). TypeScript in `lib/` maps it to a
`salt_key`, applies locks, and decides every switch, price and hold. No business logic in Postgres functions:
the DB holds data, flags and views (`medicine_options`, `brand_rules`, `place_directions`, `learned_prices`, `refresh_queue`).

Contents
1. Stack, layout, env
2. Common conventions (errors, ids, privacy, rate limits)
3. Patient API: read → verify → options → nearby
4. Holds API (DK tokens)
5. Store API (/store): auth, alerts, replies, HMAC links
6. Shortage API
7. Price check job (async web_search)
8. Voice (stub), WhatsApp (P2), health/warm-up
9. Status and flag reference
10. On-site build checklist (timed)
11. Prep allowed before 8 Dec (no app code)
12. Open questions

---

## 1. Stack, layout, env

- **Next.js (App Router) on Vercel**, route handlers under `app/api/**/route.ts`, Node.js runtime (not Edge), region **`sin1`** (same as Neon Singapore). `vercel.json`: `"regions": ["sin1"]`; `/api/read` `maxDuration` 60 s.
- **DB:** Neon Postgres (PostGIS, pg_trgm), pooled connection string. `@neondatabase/serverless`: HTTP `neon()` for single queries, `Pool` for the two transactions (hold reply, hold create).
- **AI:** provider switch `AI_PROVIDER=openai|gemini`. Same prompt (`davakavach-ai/prompt/system_prompt.md`) and strict schema (`rx_read.schema.json`) as the benchmark. Two reads in parallel (double read).
- **Body limit:** Vercel functions take 4.5 MB. The PWA resizes photos to a 1600 px long edge, JPEG q≈0.8 (≈300–800 KB) before upload.

Proposed `lib/` (one file per concern, each unit-testable without HTTP):

| File | Does | Ported from / reads |
|---|---|---|
| `lib/db.ts` | Neon client, `q()` helper, tx helper | — |
| `lib/errors.ts` | error envelope + codes (section 2) | — |
| `lib/ai/read.ts` | `readImage(buf, mime)` → schema JSON; provider switch; double read; timeout 25 s | `harness/providers.py` |
| `lib/match/keys.ts` | `mkey`, `baseOf`, `nums`, form/SR filters | `matcher.py` lines 1–80, 192–206 |
| `lib/match/decide.ts` | `decideLine`, `decide`, `symptomGate`, `verifySymptom`, `checkMrp`, voice templates | `matcher.py` 208–430 |
| `lib/levels.ts` | 3 levels for one `salt_key` from `medicine_options` + `brands` + `learned_prices` | `display_rules.json`, `scheme_rules.csv` |
| `lib/rules.ts` | loads `display_rules.json`, `esanjeevani_handoff.json`, `pediatric_rules.csv`, `scheme_rules` (bundled at build) | `davakavach-db/rules/` |
| `lib/ticket.ts` | seal/open line tickets (AES-256-GCM) | — |
| `lib/places.ts` | nearby govt + Kendras, directions, stock sticky notes | `place_directions` view |
| `lib/holds.ts` | create request, cap, first-yes-wins tx, expiry, token generator | `hold_*`, `holds` tables |
| `lib/store-auth.ts` | PIN hash (scrypt), session cookie, HMAC reply links | `places.operator_*` |
| `lib/shortage.ts` | increments + dashboard queries | `shortage_counts`, `districts` |
| `lib/prices.ts` | web_search MRP check, code verification, promotion/expiry | `004_learning.sql` comments |

Env vars (Vercel, Production + Preview; never in project files):

| Var | Use |
|---|---|
| `DATABASE_URL` | Neon pooled string (from Kundu's `Downloads\dk_neon\.env`) |
| `AI_PROVIDER` | `openai` (target) or `gemini` (fallback, `gemini-3.5-flash-lite` on the free key) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | reading + price search |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | fallback reader |
| `TICKET_KEY` | 32-byte base64, seals line tickets |
| `USER_HASH_SALT` | salts the device id / phone hash |
| `STORE_SESSION_KEY` | signs the /store session cookie |
| `STORE_LINK_KEY` | signs HMAC reply links |
| `CRON_SECRET`, `ADMIN_SECRET` | price refresh job, pre-warm endpoint |
| `HOLD_CAP` | active holds per user, default `2` |
| `PRICE_CHECK_ENABLED` | `1` only when OpenAI credits are live |
| `DEMO_MODE` | `1`: Kendras shown in live flows must have an exact location; demo rows labelled "Simulated" |

---

## 2. Common conventions

**Errors.** Every non-2xx response:
```json
{ "error": { "code": "hold_limit", "message_en": "You already have 2 active holds.", "message_hi": "आपके पास पहले से 2 होल्ड चालू हैं।", "retry_after_s": null } }
```

| HTTP | code | When |
|---|---|---|
| 400 | `bad_request` | missing/invalid field (zod validation) |
| 400 | `image_invalid` | not jpeg/png/webp, or 0 bytes |
| 413 | `image_too_large` | > 4 MB after client resize |
| 401 | `store_auth_required` | no/expired store cookie |
| 401 | `store_auth_failed` | wrong token/uid/PIN (same message for all three) |
| 403 | `link_invalid` | HMAC link bad signature or expired |
| 404 | `not_found` | unknown request id / token / salt_key |
| 409 | `hold_limit` | user already has `HOLD_CAP` active holds or waiting requests |
| 409 | `hold_not_allowed` | item is locked, Schedule X, banned, or has no JA product |
| 409 | `request_closed` | store replies after the request was held/expired |
| 410 | `ticket_expired` | line ticket older than 30 min |
| 423 | `store_locked` | 5 wrong PINs, locked 15 min |
| 429 | `rate_limited` | see limits below |
| 501 | `voice_deferred` | voice endpoints until OpenAI credits arrive |
| 502 | `ai_unavailable` | both reads failed/timed out (UI: "try again" + type-the-name fallback) |
| 503 | `db_unavailable` | Neon unreachable |

**Identity, no accounts.** The PWA creates a random `device_id` (UUID) in localStorage. Server stores only
`user_hash = HMAC-SHA256(USER_HASH_SALT, device_id)` (WhatsApp: the phone number instead). Used for the hold cap and rate limits. No patient table, no names.

**Privacy.** Photos are never stored or logged (memory only, dropped after the read). Logs carry `salt_key`, status and timings only.
`search_log` gets `salt_key`, the brand text as read, district, channel. The e-Sanjeevani summary contains medicine names only.

**Rate limits** (per `user_hash`, in-memory per instance for the demo; Vercel WAF rate-limit rule as backup):
`/api/read` 20/hour; `/api/holds/requests` 6/hour; `/api/store/login` 5 failures → 15 min lock (persisted, section 5).

**Money.** All prices are rupees as numbers with 2 decimals, plus `per_unit` (4 decimals) for comparison. Brand prices come from a 2023–24 dataset: each price carries `price_source` (`dataset_2024` | `web_trusted` | `ja_list_2026` | `strip_read`) and `price_as_of`.

---

## 3. Patient API

### 3.1 `POST /api/read` — photo → lines → decisions

Request: `multipart/form-data`

| Field | Type | Notes |
|---|---|---|
| `image` | file | jpeg/png/webp, ≤ 4 MB |
| `device_id` | string | UUID |
| `lang` | `hi` \| `en` | default `hi` |
| `child_age_years` | int, optional | set when the user taps "for a child"; turns on `pediatric_rules` |
| `context` | `none` \| `hospital_discharge`, optional | turns on the PM-JAY/MMJAA scheme card |
| `district` | string, optional | for `search_log`; mapped through `district_aliases` |

Server steps (all in `lib/`, in order):
1. Validate; run **two reads in parallel** (`readImage` ×2). If one fails, continue single-read (every line then goes to the symptom gate, as "reads disagree").
2. If `image_check.verdict != ok` → return the verdict + Hindi/English retake message (from `matcher.decide`). 200, not an error.
3. For each line: `decideLine` (exact → exact_base → generic → fuzzy; form filter; SR filter; double-read compare; unsure/confidence < 0.8 → confirm; `symptomGate`).
4. For each line with a `salt_key`: one row from `medicine_options` (locks, schedule, free levels, JA, ceiling); `brand_rules` for the prescribed brand (covers brands with NULL `salt_key`); banned check (`brands.banned_fdc`, `banned_fdc_brand_hits` exact); pediatric rules if `child_age_years`.
5. `levels` only for `status = matched`. `switch_allowed = matched && !locked && !banned && pediatric.action != lock_and_verify`.
6. Schemes (`scheme_rules` conditions evaluated in TS), e-Sanjeevani card (triggers from `esanjeevani_handoff.json`), totals.
7. Respond. Then `after()` (from `next/server`): insert `search_log` rows, queue price checks (section 7). Never blocks the response.

Latency budget: AI ≈ 3–4 s (both reads in parallel) + DB < 100 ms in sin1. Target p50 < 5 s.

Response 200:
```json
{
  "read_id": "rd_9f2c1a",
  "verdict": "ok",
  "image_kind": "handwritten_prescription",
  "retake_message": null,
  "double_read": { "used": true, "agreed_lines": 3, "note": null },
  "lines": [ /* Line objects, below */ ],
  "strip": null,
  "schemes": [
    { "scheme": "PMBJP", "message_en": "Same medicine at Jan Aushadhi Kendra (PMBJP) for ₹18.75.", "message_hi": "…", "carry_en": "Your prescription (needed for Schedule H / H1 medicines).", "carry_hi": "…" }
  ],
  "esanjeevani": {
    "show": true, "show_as": "card", "triggers": ["high_risk"],
    "url": "https://esanjeevani.mohfw.gov.in",
    "summary_en": "Medicines on my prescription: Thyronorm 50, Pan 40. DavaKavach did not switch Thyronorm 50 because: thyroid medicine (narrow dose range). My question: …",
    "summary_hi": "…"
  },
  "totals": {
    "counted_lines": 2,
    "prescribed_per_month": 412.50,
    "cheapest_per_month": 96.00,
    "savings_per_month": 316.50,
    "note_en": "Only medicines we could match exactly are counted. Amber 'confirm mg' items are not counted."
  },
  "voice_hi": ["पहली दवा पैन 40 …", "…"],
  "timing_ms": { "ai": 3480, "db": 61, "total": 3610 }
}
```
`totals` per month use `dose_pattern` only when it parses (OD/BD/TDS/1-0-1); otherwise per strip, and `note_en` says so.

**Line object** (one per medicine line):
```json
{
  "line_no": 2,
  "status": "matched",
  "read_as": "Pan 40",
  "medicine": {
    "salt_key": "pantoprazole 40mg | tablet",
    "display_en": "Pantoprazole 40 mg tablet",
    "display_hi": "पैंटोप्राज़ोल 40 mg गोली",
    "prescribed_brand": { "brand_id": 123456, "name": "Pan 40mg Tablet", "manufacturer": "Alkem", "mrp": 155.0, "pack": "strip of 15 tablets", "per_unit": 10.3333, "price_source": "dataset_2024", "price_as_of": "2024" }
  },
  "flags": {
    "locked": false, "lock_reasons": [],
    "rx_schedule": "H",
    "banned_fdc": false,
    "pediatric": null
  },
  "switch_allowed": true,
  "display": { "badge": "green", "text_en": "Cheaper same medicine available", "text_hi": "यही दवा सस्ते में उपलब्ध" },
  "levels": { /* section 3.3 */ },
  "ticket": null,
  "symptom_check": null,
  "choices": null,
  "fallback_icons": null,
  "voice_hi": "दूसरी दवा पैन 40 …"
}
```

What changes per `status` (section 9 has the full table):

| status | `read_as` | `medicine` | `levels` | `ticket` | extra |
|---|---|---|---|---|---|
| `matched` | model's text | yes | yes (unless locked/banned → `levels.locked`) | null | — |
| `confirm_by_symptom` | **null** (never show the candidate name before the pick) | null | null | sealed | `symptom_check: { grid: [12 ids fixed order], prompt_en, prompt_hi }` |
| `ambiguous` | model's text | null | null | sealed | `choices: [{ index, display_en, display_hi, example_brand }]` (max 6) + "पक्का नहीं" |
| `not_found` / `unreadable` | model's text / null | null | null | null | `fallback_icons` (3, `likely_use` first), e-Sanjeevani trigger `unsure` |
| `crossed_out` | model's text | null | null | null | UI hides or greys it |

`flags.lock_reasons`: `[{ "salt": "levothyroxine", "category": "thyroid", "note": "…" }]`, from `medicine_options.high_risk_salts` + `high_risk_salts.note`.
`flags.pediatric`: `{ "rule_id": "PED-04", "action": "lock_and_verify", "message_en": "…", "message_hi": "…" }`.

### 3.2 `POST /api/lines/resolve` — symptom pick or ambiguous pick

The client never holds a `salt_key` for an unresolved line. It sends back the sealed ticket.

Ticket = AES-256-GCM sealed JSON, base64url, 30 min TTL:
`{ v:1, read_id, line_no, kind:"symptom"|"ambiguous", salt_key?, accept_icons?, options?:[salt_key…], brand_id?, child_age_years?, exp }`.

Request:
```json
{ "ticket": "…", "device_id": "…", "pick": { "icon": "acidity_gas" } }
```
or `{ "pick": { "choice_index": 1 } }`, or `{ "pick": { "unsure": true } }` (पक्का नहीं).

Response 200: the updated **Line object** (same shape as 3.1).
- Symptom pass (`icon ∈ accept_icons`) → `status: matched`, `read_as` = the real DB brand name (spoken correctly), `levels` filled. Locks still apply.
- Symptom fail, `dont_know`, or `unsure` → `status: unsure`, `switch_allowed: false`, e-Sanjeevani trigger `unsure`.
- Choice → `status: matched` for that `salt_key`.
Errors: `ticket_expired` (410), `bad_request` (tampered ticket fails GCM auth → 400).

### 3.3 Levels object (inside a matched Line, and from `GET /api/options`)

Order shown to the patient: L1 free → L2 Jan Aushadhi → L3 cheaper brand. Each level is `null` when it does not apply.
```json
{
  "locked": null,
  "L1_free_govt": {
    "kind": "exact",
    "badge": "green",
    "price": 0,
    "at_levels": ["DH", "SDH"],
    "counts_in_savings": true,
    "text_en": "₹0 at govt hospital (DH, SDH)",
    "text_hi": "सरकारी अस्पताल में ₹0 (DH, SDH)",
    "holds": false
  },
  "L2_jan_aushadhi": {
    "drug_code": 1234,
    "generic_name": "Pantoprazole Gastro-resistant Tablets IP 40 mg",
    "unit_size": "10's",
    "mrp": 13.00,
    "per_unit": 1.30,
    "price_source": "ja_list_2026",
    "save_per_unit": 9.03,
    "save_pct": 87,
    "hold_allowed": true,
    "token_note_en": "Bring your original prescription",
    "token_note_hi": "अपनी असली पर्ची साथ लाएँ"
  },
  "L3_cheaper_brand": {
    "brands": [
      { "brand_id": 222, "name": "…", "manufacturer": "…", "mrp": 60.0, "pack": "strip of 15 tablets", "per_unit": 4.00, "price_source": "web_trusted", "price_as_of": "2026-12-08" }
    ],
    "holds": false,
    "note_en": "Ask your chemist for these brands. Prices are approximate."
  },
  "nppa": { "ceiling_per_unit": 3.12, "unit": "1 tablet", "so_number": "S.O. 1581(E)", "text_en": "Legal maximum price: ₹3.12 per 1 tablet (plus GST). A shop cannot charge more.", "text_hi": "…" }
}
```
Rules (code, from `display_rules.json` / `medicine_options`):
- **L1** `kind:"exact"` (green, ₹0) only when `free_at_levels` is non-empty (SDH/DH lists, exact strength+form). `kind:"salt_only_hint"` (amber, `price: null`, `counts_in_savings: false`, "confirm exact mg at counter") when only `free_at_levels_salt_only`. Govt = read-only guidance, `holds: false` always. TB/HIV salts add the NTEP/NACP scheme card.
- **L2** from `cheapest_ja_*` (banned JA products 603, 610, 625, 1543 already excluded by the view). `hold_allowed = rx_schedule != 'X'`. H/H1 → token note. If JA price per unit ≥ prescribed per unit, still shown, without a "save" claim.
- **L3** up to 3 brands with the **same `salt_key`**, not `banned_fdc`, per-unit within the view's 5× sanity band, cheaper than the prescribed brand per unit; `learned_prices` overrides the dataset price when trusted and newer. No store locations for L3 (one demo store only, as decided).
- **NPPA** shown whenever `ceiling_price` is not null, **also for locked medicines** (it protects the patient without switching).
- **Locked** (`high_risk`, banned, pediatric `lock_and_verify`, Schedule X): `L1/L2/L3 = null`, and
  ```json
  "locked": { "reason": "high_risk", "text_en": "Do not change this medicine's brand without your doctor. Buy the prescribed brand.", "text_hi": "यह दवा डॉक्टर से पूछे बिना न बदलें। लिखा हुआ ब्रांड ही लें।", "esanjeevani": true }
  ```
  `reason` ∈ `high_risk` | `banned_fdc` | `pediatric` | `schedule_x`. Banned uses the banned text and `recommend_this_product: false`.

### 3.4 `GET /api/options?salt_key=…&brand_id=…&child_age_years=…`

Levels for one known `salt_key` (used by the WhatsApp bot and by "type the name" search). Response: `{ "medicine": {…}, "flags": {…}, "switch_allowed": bool, "levels": {…} }`. 404 if the key is not in `medicine_options`.
Only accepts `salt_key`s the server resolved; it never derives a switch from free text.

### 3.5 `POST /api/search` (P2, typed name fallback)

`{ "q": "pan 40", "form": "tablet", "device_id": "…" }` → runs the same `decideLine` with `read_status: "clear"` and `confidence: 1` (no double read). Fuzzy hits still go to the symptom gate. Response: one Line object.

### 3.6 `POST /api/nearby` — stores for the lines

Request:
```json
{
  "origin": { "lat": 26.7996, "lon": 81.0215, "accuracy_m": 30 },
  "pincode": null,
  "salt_keys": ["pantoprazole 40mg | tablet", "metformin 500mg | tablet"],
  "need": ["govt", "ja_kendra"],
  "radius_km": 10
}
```
Either `origin` (GPS) or `pincode` (origin = `pincodes.location`, distances shown as "about"). Radius 10 km, widened once to 25 km if fewer than 3 results per type.

SQL shape (in `lib/places.ts`): `ST_DWithin` + `ORDER BY location <-> origin LIMIT 10` per type, joined to `place_directions` (directions URL + `exact_location`) and `stock_answers` (not expired) for the requested keys.
Govt facilities are filtered to levels that carry the line's free medicines (e.g. only SDH/DH for an exact ₹0 line; any level with the amber hint).
`DEMO_MODE=1`: Kendras returned only when `exact_location` is true.

Response 200:
```json
{
  "origin_kind": "gps",
  "govt": [
    { "place_id": 901, "name": "CHC Chinhat", "facility_level": "CHC", "distance_km": 3.4, "distance_approx": false,
      "address": "…", "directions_url": "https://www.google.com/maps/search/?api=1&query=…&query_place_id=…",
      "free_for": ["metformin 500mg | tablet"], "free_kind": { "metformin 500mg | tablet": "salt_only_hint" },
      "holds": false }
  ],
  "ja_kendra": [
    { "place_id": 4211, "code": "PMBJK00123", "name": "Jan Aushadhi Kendra", "distance_km": 1.2, "distance_approx": false,
      "address": "…", "directions_url": "…", "accepts_holds": true, "is_demo": false,
      "stock": { "pantoprazole 40mg | tablet": { "in_stock": true, "answered_at": "2026-12-08T09:10:00+05:30" } } }
  ]
}
```
`stock` entries only when a `stock_answers` row is still valid (6 h); missing key = unknown. Cards only, no map pins (Google coords never on Leaflet). The demo Kendra (`is_demo`) carries a "Simulated" label.

---

## 4. Holds API (Jan Aushadhi only, DK tokens)

Flow: patient taps "Hold at nearest Kendra" → 3 nearest hold-accepting Kendras are pinged together → **first "Yes" wins** → token `DK-XXXX`, valid **2 h** → patient shows it at the counter.
Govt facilities never get holds (`places.accepts_holds` is false for them).

### 4.1 `POST /api/holds/requests`
```json
{
  "device_id": "…",
  "items": [ { "salt_key": "pantoprazole 40mg | tablet", "drug_code": 1234, "qty_packs": 2 } ],
  "place_ids": [4211, 4302, 4410],
  "origin": { "lat": 26.7996, "lon": 81.0215 }
}
```
`place_ids` optional (default: 3 nearest from `origin`). Server checks, in order:
1. Every item is L2-eligible: `salt_key` in `medicine_options`, not locked/banned, `rx_schedule != 'X'`, `drug_code` = that key's JA product → else `409 hold_not_allowed` with the item.
2. Cap: active holds (`holds.status='active' AND expires_at > now()`) + waiting requests (`status='waiting' AND deadline_at > now()`) for this `user_hash` < `HOLD_CAP` (2) → else `409 hold_limit`.
3. Max 5 items, `qty_packs` 1–5. Every target `accepts_holds` (and `exact_location` in demo mode).
Writes `hold_requests` (`deadline_at` = now + 5 min) + 3 `hold_request_targets` (`pinged`).

201:
```json
{ "request_id": "4d6c…", "status": "waiting", "deadline_at": "2026-12-08T11:05:00+05:30",
  "targets": [ { "place_id": 4211, "name": "…", "distance_km": 1.2, "status": "pinged" } ],
  "poll_every_s": 3 }
```

### 4.2 `GET /api/holds/requests/{request_id}?device_id=…`
Polled every 3 s. Lazy close: if `waiting` and `deadline_at` passed → `no_answer`; if every target answered `not_in_stock` → `not_in_stock`. (No cron needed for correctness.)
```json
{ "request_id": "4d6c…", "status": "held",
  "targets": [ { "place_id": 4211, "status": "yes" }, { "place_id": 4302, "status": "cancelled" }, { "place_id": 4410, "status": "cancelled" } ],
  "hold": { /* Hold object, 4.4 */ } }
```
`status`: `waiting` | `held` | `no_answer` | `not_in_stock` | `cancelled`. On `no_answer`/`not_in_stock` the UI offers: try the next 3 Kendras, or L1 govt, or L3.
A `device_id` that does not hash to the request's `user_hash` gets 404.

### 4.3 `POST /api/holds/requests/{request_id}/cancel` → `{ "status": "cancelled" }`; pending targets → `cancelled`; an active hold → `expired`.

### 4.4 `GET /api/holds/{token}?device_id=…` — the token card
```json
{
  "token": "DK-7K3P",
  "status": "active",
  "expires_at": "2026-12-08T13:02:00+05:30",
  "store": { "place_id": 4211, "name": "Jan Aushadhi Kendra", "address": "…", "directions_url": "…", "is_demo": false },
  "items": [ { "generic_name": "Pantoprazole … 40 mg", "qty_packs": 2, "mrp": 13.00 } ],
  "notes": [ { "en": "Bring your original prescription", "hi": "अपनी असली पर्ची साथ लाएँ" } ],
  "voice_hi": "आपकी दवा दो घंटे के लिए रखी गई है। टोकन डी के सात के तीन पी।"
}
```
Token: `DK-` + 4 chars from `ACDEFGHJKMNPQRTUVWXY34679` (no 0/O, 1/I, 5/S, 8/B). Insert with retry on PK conflict. Expiry is lazy (read-time `active` → `expired` when `expires_at < now()`).

---

## 5. Store API (`/store`, the Kendra operator view)

No signup and no registration tables. Only seeded Kendras have `operator_token` + `store_uid` (`DEMO-LKO-01` / `LKO-01`, opened on the second laptop).

### 5.1 Auth

Three factors, all required:
- `operator_token`: 64-hex secret in the URL `/store/t/<operator_token>` (generated inside the DB by `008_demo_store.sql`; read once with `SELECT store_uid, operator_token FROM places WHERE is_demo`). This is the real secret (stops `?kendra=` spoofing).
- `store_uid`: short id the operator types (`LKO-01`).
- 4-digit PIN: stored as `operator_pin_hash = "scrypt$N$salt$hash"` (node:crypto `scryptSync`, per-store random salt, `timingSafeEqual`). Never stored plain.

`POST /api/store/login`
```json
{ "operator_token": "…", "store_uid": "LKO-01", "pin": "4821" }
```
200 → sets cookie `dk_store` (HMAC-SHA256 with `STORE_SESSION_KEY` over `{place_id, iat, exp}`; httpOnly, Secure, SameSite=Strict, 12 h) and returns
`{ "store": { "place_id": 1, "store_uid": "LKO-01", "name": "DavaKavach Demo Jan Aushadhi Kendra (Simulated)", "is_demo": true } }`.
Failure: `401 store_auth_failed` (same message whatever was wrong). 5 failures → `423 store_locked` 15 min.
Lockout needs two columns (`operator_pin_failures int default 0`, `operator_locked_until timestamptz`); add with `009_store_auth.sql` on site (2 `ALTER TABLE` lines, data only).

`POST /api/store/pin` (first-time setup) — `{ operator_token, store_uid, new_pin }`, allowed **only while `operator_pin_hash IS NULL`**; otherwise 409. The team sets the demo PIN on site.
`POST /api/store/logout` → clears the cookie.

### 5.2 `GET /api/store/alerts` (cookie) — polled every 3 s
```json
{
  "store_uid": "LKO-01",
  "pending": [
    { "request_id": "4d6c…", "pinged_at": "…", "deadline_at": "…", "seconds_left": 212,
      "items": [ { "salt_key": "pantoprazole 40mg | tablet", "drug_code": 1234, "generic_name": "Pantoprazole … 40 mg", "qty_packs": 2 } ],
      "notes": [ { "en": "Bring your original prescription", "hi": "…" } ],
      "reply": { "yes_url": "/s/r/eyJyIjoi….sig", "no_url": "/s/r/eyJyIjoi….sig" } }
  ],
  "active_holds": [ { "token": "DK-7K3P", "expires_at": "…", "items": [ … ] } ],
  "server_time": "…"
}
```
`pending` = this store's targets with status `pinged` whose request is still `waiting` and before `deadline_at`.
**Alert sound:** the page loops a sound while `pending` is non-empty. Browsers block audio until a tap, so the page opens with a "Start shift" button that unlocks audio.

### 5.3 `POST /api/store/reply` (cookie)
```json
{ "request_id": "4d6c…", "answer": "yes" }
```
or `{ "answer": "not_in_stock", "missing_salt_keys": ["pantoprazole 40mg | tablet"] }` (optional list; MVP = a store says Yes only if it has every item).

**"yes" is one transaction** (`lib/holds.ts`):
1. `SELECT … FROM hold_requests WHERE id = $1 FOR UPDATE`.
2. If not `waiting` or past `deadline_at` → this target `cancelled`, respond `409 request_closed` ("Another Kendra already took it").
3. Insert `holds` (token, `request_id`, `place_id`, `expires_at` = now + 2 h); request → `held`; this target → `yes`; other targets → `cancelled`.
4. Upsert `stock_answers` (`in_stock = true`, `expires_at` = now + 6 h) + `stock_answer_log` for every item.
`holds.request_id UNIQUE` is the second guard against two winners.

**"not_in_stock"**: target → `not_in_stock`; for `missing_salt_keys` (or the only item, if one) upsert `stock_answers` false + log + `shortage_counts` +1 (store's district, `ON CONFLICT DO UPDATE n = n + 1`); if every target is now `not_in_stock` → request `not_in_stock`.

Response 200: `{ "status": "held", "token": "DK-7K3P", "expires_at": "…" }` or `{ "status": "recorded" }`.

### 5.4 HMAC reply links (for alerts sent outside the PWA, e.g. WhatsApp/SMS to the operator)

- Link: `https://<app>/s/r/<payload>.<sig>`. `payload` = base64url JSON `{ "r": request_id, "p": place_id, "a": "y"|"n", "e": unix_deadline }`; `sig` = base64url(first 16 bytes of HMAC-SHA256(`STORE_LINK_KEY`, payload)).
- `GET /s/r/…` shows a page with the request summary and **one confirm button**. It never acts on GET (WhatsApp/link-preview bots open links).
- `POST /api/store/r` `{ "payload": "…", "sig": "…" }` → verify sig (`timingSafeEqual`), `e` not passed, `p` is a target of `r` → same handler as 5.3. Errors: `403 link_invalid`, `409 request_closed`.
- Links expire with the request deadline (5 min), so a leaked link is useless after that.

### 5.5 Counter actions (cookie)

- `GET /api/store/holds/{token}` → token card for this store only (404 for other stores' tokens).
- `POST /api/store/holds/{token}/collect` → `active` → `collected`. 409 if expired.
- `POST /api/store/stock` `{ "salt_key": "…", "in_stock": false }` → manual sticky note (+ log, + shortage when false).

---

## 6. Shortage API (`/shortage` dashboard)

Counts come only from store answers (`not_in_stock`). No user ids. District names are canonical (`districts`, `district_aliases`).

`GET /api/shortage?days=7&district=Lucknow` (district optional)
```json
{
  "as_of": "2026-12-09T09:00:00+05:30",
  "days": 7,
  "includes_simulated": true,
  "districts": [ { "district": "Lucknow", "lat": 26.85, "lon": 80.95, "total": 42,
                   "top": [ { "salt_key": "…", "display_en": "Metformin 500 mg tablet", "n": 11 } ] } ],
  "salts": [ { "salt_key": "…", "display_en": "…", "n": 19, "districts": 4 } ],
  "trend": [ { "day": "2026-12-03", "n": 5 } ]
}
```
`lat/lon` = `districts.centre` (district centres are our own data, fine on Leaflet; no Google coordinates).
Demo: a seed script adds labelled simulated rows on site; the dashboard shows "Includes simulated demo data" while `includes_simulated` is true (set by `DEMO_MODE`).
Cache 60 s (`Cache-Control: s-maxage=60`).

---

## 7. Price check job (async MRP via web_search)

Purpose: refresh the **MRP of an already matched `salt_key`** (brand prices in the dataset are 2–3 years old). **Never** used to find substitutes.

Triggers:
- After `/api/read` (inside `after()`): for up to 2 matched, switchable `salt_key`s with no trusted price in 90 days and no check in the last 24 h.
- `GET /api/cron/price-refresh` (header `Authorization: Bearer CRON_SECRET`, Vercel Schedules nightly 02:00 IST): top 20 from `refresh_queue`.
- `POST /api/admin/prices/check` (`ADMIN_SECRET`) `{ "salt_keys": [ … ] }`: **pre-warm the demo keys on site**.
- Off unless `PRICE_CHECK_ENABLED=1` (needs OpenAI credits). Without it the app uses dataset prices, labelled with their date.

Call (OpenAI Responses API): `tools: [{ type: "web_search", filters: { allowed_domains: [allowed_price_domains] } }]`, `text.format` strict JSON schema:
```json
{ "observations": [ { "source_url": "string", "brand_name": "string", "composition_text": "string|null",
                      "pack_text": "string|null", "units_per_pack": "number|null",
                      "mrp": "number|null", "selling_price": "number|null" } ] }
```
Prompt input = brand names we already have for that `salt_key` (top 3 by `n_brands`). Check the exact `filters` field name against the current OpenAI docs on site.

Code verification (`lib/prices.ts`), each observation → `price_observations`:
| Check | Reject reason |
|---|---|
| URL host is in `allowed_price_domains` | `domain_not_allowed` |
| `brand_name` maps (`mkey`) to a brand in `brands` whose `salt_key` = target key (JA domain: a JA product with that key) | `salt_mismatch` |
| `units_per_pack` known; per unit within 0.2×–5× of `median_brand_per_unit` | `outside_range` |
| per unit ≤ NPPA `ceiling_per_unit` × 1.12 (GST) when a ceiling exists | `above_ceiling` (kept as a flag, not shown as a price) |
Passing rows are `pending`. **Promotion** (plain UPDATEs from TS): `trusted` when 2 distinct domains/stores agree within ±5 % per unit inside 30 days, or a store/team confirms; `expires_at` = trusted_at + 90 d. Unknown brands → `brand_candidates` (never switched until 2 sources + parse ok).
Cost story: ≈ ₹0.18 per visit at steady state (most keys already trusted; only stale keys are searched).

`GET /api/prices/{salt_key}` (optional) → `learned_prices` rows for the UI to refresh after the job finishes.

---

## 8. Voice, WhatsApp, health

**Voice (stub until OpenAI credits arrive).** Every response already carries `voice_hi` strings built from templates (never model text).
- `POST /api/voice/tts` `{ "text_id": "line_2", "lang": "hi" }` → `501 voice_deferred`. PWA uses the browser's `speechSynthesis` (`hi-IN`) meanwhile.
- `POST /api/voice/stt` → `501 voice_deferred`. Planned languages: Hindi, English, Awadhi, Bhojpuri.

**WhatsApp (Priority 2, 9 Dec morning).** `GET /api/whatsapp/webhook` (Meta verify: `hub.verify_token` → echo `hub.challenge`), `POST /api/whatsapp/webhook` (verify `X-Hub-Signature-256` with the app secret). Photo → same `lib` read/decide → text reply with levels + "reply 1 to hold". `user_hash` from the phone number. Respond 200 within 5 s; do the read in `after()` and send the answer with the Cloud API.

**Health / warm-up.**
- `GET /api/health` → `{ "ok": true, "db_ms": 4, "region": "sin1", "ai_provider": "openai", "version": "<git sha>" }` (runs `SELECT 1` and one `medicine_options` lookup).
- Warm-up: a Vercel schedule every 5 min during the demo window hits `/api/health` (keeps Neon awake; its cold start is ~0.6 s). Before judging: run the demo script once end to end (read → nearby → hold → store yes).

---

## 9. Status and flag reference

| Line status | Shown to patient | Switch | Hold | e-Sanjeevani |
|---|---|---|---|---|
| `matched` | levels | if not locked/banned/pediatric | L2 if not X | if locked/banned/X |
| `confirm_by_symptom` | 12-icon grid, no name | after pass only | after pass | — |
| `ambiguous` | choice list + पक्का नहीं | after pick | after pick | — |
| `unsure` (after a failed pick) | पक्का नहीं | no | no | card |
| `not_found` / `unreadable` | पक्का नहीं + 3 icons | no | no | card |
| `crossed_out` | greyed/hidden | — | — | — |

| Flag | Source | Effect |
|---|---|---|
| `high_risk` | `medicine_options.high_risk` / `brand_rules.high_risk` (lock_forms, sr_only applied) | no switch, all levels null except NPPA, doctor text |
| `rx_schedule` H/H1 | `medicine_options.rx_schedule` | hold OK, token note "bring prescription" |
| `rx_schedule` X | same | no hold, buy in person, e-Sanjeevani |
| `banned_fdc` | `brands.banned_fdc` (exact hits only) | no switch, banned text, e-Sanjeevani; `possible_truncated` = log only |
| `pediatric` | `pediatric_rules.csv` + `child_age_years` | `lock_and_verify` = locked; `verify` = text only; `banned` = locked + banned text |
| free exact / salt-only | `free_at_levels` / `free_at_levels_salt_only` | green ₹0 / amber "confirm mg", never ₹0 |

Locks are checked **after** a symptom or choice pick too. The symptom grid order is fixed and never pre-selected from `likely_use`.

---

## 10. On-site build checklist (backend person)

Assumes 11:00 AM 8 Dec → 11:00 AM 9 Dec IST. ~14 focused hours of backend work, the rest is buffer, sleep in shifts, and demo.
Rule of the day: **deploy first, deploy often.** Everything is on the live Vercel URL from hour 1.

| Time (IST) | Task | Done when |
|---|---|---|
| **8 Dec 11:00–11:45** | `create-next-app` (TS, App Router), `vercel link`, region `sin1`, env vars in Vercel, `lib/db.ts`, `GET /api/health` | `/api/health` on the live URL shows `db_ms` < 20 |
| 11:45–12:15 | **Mock routes** returning the example JSON from this doc for `/api/read`, `/api/lines/resolve`, `/api/nearby`, holds, store alerts | frontend teammate builds against the live mocks from 12:15 |
| 12:15–12:45 | `lib/errors.ts`, `lib/rules.ts` (bundle `display_rules.json`, `esanjeevani_handoff.json`, `pediatric_rules.csv`, scheme rules), zod schemas for every request | unit test loads all rule files |
| 12:45–14:15 | `lib/match/keys.ts` + `decide.ts`: port `matcher.py` (exact → base → generic → fuzzy via pg_trgm candidates + difflib ratio ≥ 0.86, form/SR filters, double-read compare, symptom gate, `verifySymptom`, voice templates) | **parity test:** the 17 saved bench reads (`results/…_rescored_1837/raw/*.json`) give the same statuses and salt_keys as Python; 0 dangerous |
| 14:15–14:45 | Lunch | |
| 14:45–15:45 | `lib/ai/read.ts` (OpenAI/Gemini switch, strict schema, 2 parallel reads, 25 s timeout) + real `/api/read` | a phone photo returns real lines in < 6 s |
| 15:45–16:45 | `lib/levels.ts` (L1/L2/L3/NPPA/locked, totals, schemes, e-Sanjeevani summary) | Thyronorm → locked; Pan 40 → JA + L3; Placida → switch; Petril Plus → locked |
| 16:45–17:15 | `lib/ticket.ts` + `POST /api/lines/resolve` | Ecoret 40 + stomach icon → Ecorest 40; anxiety icon → पक्का नहीं |
| 17:15–18:00 | `lib/places.ts` + `POST /api/nearby` | from IIIT-L: demo Kendra + exact Kendras + govt with directions links |
| 18:00–19:30 | `lib/holds.ts`: create (cap, eligibility), poll with lazy close, cancel, token card | 3rd hold → 409; Schedule X → 409 |
| 19:30–20:00 | Dinner. **Swap mocks for real routes**; frontend re-tests | |
| 20:00–21:00 | `009_store_auth.sql` (2 columns), `lib/store-auth.ts`, `/api/store/login`, `/pin`, `/logout` | wrong PIN ×5 → 423; cookie works on laptop 2 |
| 21:00–22:30 | `/api/store/alerts`, `/api/store/reply` (first-yes-wins tx, stock_answers, shortage +1), counter actions | two stores tap Yes together → one token, the other sees "already taken" |
| 22:30–23:15 | HMAC reply links (`/s/r/…` page + `POST /api/store/r`) | tampered link → 403; GET never acts |
| 23:15–00:15 | `/api/shortage` + simulated seed + cache header | /shortage map shows districts with counts |
| **9 Dec 00:15–01:45** | `lib/prices.ts`, admin pre-warm, cron route (behind `PRICE_CHECK_ENABLED`) | one key goes pending → trusted after 2 domains agree; a fake domain is rejected |
| 01:45–02:30 | Pre-warm demo keys; full demo run on the live URL with laptop 2 as the store | read → resolve → nearby → hold → store Yes → token, all < 10 s total |
| 02:30–06:00 | Sleep in shifts (one teammate awake for fixes) | |
| 06:00–08:30 | **P2 WhatsApp** webhook (Meta test number) on the same `lib` | photo on WhatsApp → reply with levels |
| 08:30–09:30 | Warm-up schedule on, logs clean, `DEMO_MODE=1`, error-path checks (blurry photo, no network to AI, Neon slow) | every error shows a Hindi message |
| 09:30–10:30 | **Code freeze.** Rehearse the demo, support video recording | |
| 10:30–11:00 | Buffer | |

**Cut list if behind** (cut from the top): WhatsApp → price job (use pre-warmed `team` rows) → HMAC links (cookie replies only) → `/api/search` → shortage live counts (seed only).
**Never cut:** locks, symptom gate, first-yes-wins transaction, Hindi error messages.

---

## 11. Prep allowed before 8 Dec (no app code)

1. **OpenAI rerun** of the 17-photo bench + real photos when credits arrive (`run_bench.py --provider openai`). Pitch accuracy comes from that run.
2. **Name index export (data, optional, needs Kundu's OK to load into Neon):** export `matcher.py`'s `mkey`/`base_of` keys for every brand into a table `brand_name_keys(full_key, base_key, salt_key, brand_id)` plus `salt_icons(salt, icons[])`. Then the TS port only does lookups, and parity with Python is guaranteed by construction. Without it, port `mkey`/`base_of` and the JA group → icon mapping in TS.
3. Load `008_demo_store.sql` on Neon (still pending) and read the operator token once; pick the 4-digit demo PIN.
4. Have ready: Vercel account/team, Neon pooled string, OpenAI key, Meta WhatsApp test number (before 8 Dec).
5. List of demo `salt_key`s to pre-warm (the demo prescription's lines) and 3–4 printed demo prescriptions/strips.
6. Frontend teammate: screens against this contract (shapes are fixed; mocks will be live by 12:15 on 8 Dec).

## 12. Open questions

- Hackathon rules: confirm whether mock JSON/fixtures written before 8 Dec count as code (this plan writes them on site to be safe).
- Hold items: one request per prescription (all items at one store, as above) or one per medicine? This doc assumes one per prescription.
- `HOLD_CAP`: 1 or 2? Default 2.
- Exact on-site times (assumed 11 AM–11 AM).
