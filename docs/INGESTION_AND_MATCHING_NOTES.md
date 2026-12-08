# DavaKavach — Ingestion & Database Matching Change Note

**Checkpoint:** Frontend ingestion (Photo, Voice, Text) → AI/NLP extraction → Deterministic Neon DB matching, safety locks, and L1/L2/L3 pricing UI.  
**Core Rule:** *AI reads/transcribes; deterministic code + Neon DB make every medical and pricing decision.*

---

## 1. How All Components Work

All three input modes live in `web/` (Next.js 15 App Router, Node runtime, Vercel `sin1`) and feed into the **exact same** Neon matcher (`web/lib/match/resolve-line.ts`) and pricing/safety engine (`web/lib/levels.ts`, `web/lib/rules.ts`).

### A. Photo Ingestion (`/scan` → `POST /api/read`)
- **Client (`web/components/RxPhotoCapture.tsx`):**
  - Captures or uploads a prescription/strip photo and decodes it with EXIF orientation (`createImageBitmap`).
  - Runs an on-device **Laplacian variance blur check** (0 AI tokens) to warn before uploading blurry photos.
  - Shows a **draggable blackout curtain** (`0–60%`, default `18%`). Before upload, the curtain is burned permanently as `#000000` pixels onto an offscreen `<canvas>` (max `2400 px` long edge, JPEG quality `0.92`, stepping to `0.85`/`0.80` only if `> 3.5 MB`) so patient name/phone/age never leave the phone.
- **Server (`web/lib/ai/read.ts`, `web/app/api/read/route.ts`):**
  - Validates JPEG/PNG/WebP `≤ 4 MB` and `20/hr` per-device rate limit.
  - Runs **2 parallel vision reads** (`gemini-3.5-flash-lite` or OpenAI `gpt-4.1-mini`) using the exact benchmark prompt and JSON schema, then overwrites the image `Buffer` in RAM (`imageBuf.fill(0)`) immediately.
  - Rejects non-medical/blurry/dark/selfie images cleanly and skips `crossed_out` lines.
  - If only 1 read succeeds, reads disagree on name/strength, or confidence is low (`< 0.78`), forces the line through the **12-icon symptom check** with `read_as: null`.

### B. Voice Ingestion (`/voice` → `POST /api/voice/stt`)
- **Client (`web/components/VoiceIngestionCard.tsx`):**
  - Records mobile-friendly `24 kbps` Opus/AAC audio (max 12s free / 20s paid) with Hindi/English toggle, plus a **0-token Browser Mic** (`SpeechRecognition`) option.
- **Server (`web/lib/voice/transcribe.ts`, `web/lib/voice/quota.ts`, `web/app/api/voice/stt/route.ts`):**
  - Extracts 1–5 medicines from Hindi, Hinglish, Awadhi, Bhojpuri, or English speech (`lines[]`).
  - Enforces sliding-window RPM/RPD limits, output token caps, and a **10-minute SHA-256 audio dedup cache** (repeated clips cost 0 tokens). Audio buffers stay in RAM only and are discarded immediately.

### C. Bilingual Text Ingestion (`/voice` → `POST /api/text/ingest` & `POST /api/search`)
- **Tier 1 (0 tokens — `web/lib/text/normalize.ts`):** Converts Devanagari digits/words and common Hindi medicine names (`पैन डी`, `पैरासिटामोल`, `डोलो`, `थायरोनॉर्म`, etc.) to Latin, strips Hindi/English filler words, splits multi-medicine input, and extracts form/strength.
- **Tier 2 (Desi NLP fallback — `web/lib/text/ai-extract.ts`):** Fires *only* when Tier 1 returns 0 lines, any `not_found`, or a long conversational sentence (`> 5` words) has no exact match. Shares the same Free/Paid RPM/RPD limits and 10-min dedup cache. Strictly returns 0 lines if the user only describes symptoms (never invents a medicine).

### D. Deterministic Neon Matcher, Safety Locks & Pricing (`web/lib/match/resolve-line.ts`, `web/lib/levels.ts`, `web/lib/ticket.ts`)
1. **Exact Generic & Brand Lookup:** Queries Neon `medicine_options` and `brands`. If a name has multiple strengths/variants (e.g. `Paracetamol`, `Pantocid`), returns `status: "ambiguous"` with up to 6 clickable options sealed in an AES-256-GCM ticket.
2. **Fuzzy Match + 2-Step Clarification:** Uses PostgreSQL `pg_trgm` (`similarity` + `word_similarity`) on `brands` and falls back to `medicine_options.salt_key`. Every fuzzy match is gated behind **`confirm_by_symptom` (`read_as: null`)**:
   - Step 1: Patient picks from the fixed-order 12-icon symptom grid (`POST /api/lines/resolve`).
   - Step 2: If 0 candidates match → safe `unsure` + e-Sanjeevani. If 1 matches → `matched`. If 2+ strengths/variants match (e.g. misspelled + missing/wrong strength like `"Thironorm"` or `"Pantocid 50"`) → transitions to `ambiguous` so the patient picks the exact strength.
3. **Safety Locks & L1/L2/L3 Output:**
   - **Locked** (`high_risk` NTI like Levothyroxine, `banned_fdc`, `Schedule X`): blocks switching (`L1/L2/L3 = null`), still shows **NPPA ceiling price**, and shows the **e-Sanjeevani** free govt doctor consultation handoff.
   - **Unlocked:** shows **L1 Free Govt** (green exact vs amber salt-only, `holds: false`), **L2 Jan Aushadhi** (`ja_products`), **L3 Cheaper Brands** (within sanity band, excluding banned FDCs), **NPPA ceiling**, **Govt Schemes**, inline **Edit** (`/api/search`), and Hindi `speechSynthesis` audio.

---

## 2. Upgradeable Overhead Left (Built to Switch via Env Vars)

- **Free Tier → Paid Tier (Demo Day):** Change `VOICE_TIER=paid` in `.env.local` / Vercel env to lift caps from `6 RPM / 60 RPD / 12s` to `60 RPM / 2000 RPD / 20s` (no code changes).
- **Gemini → OpenAI Provider Swap:** Set `AI_PROVIDER=openai` (for `/api/read`) and/or `VOICE_PROVIDER=openai` (for voice + Tier-2 desi text) with `OPENAI_API_KEY`.
- **In-Memory Rate Limiter → Shared Store:** Current RPM/RPD/hourly limits and 10-min dedup cache are in-memory per Node instance. Fine for local + low-traffic hackathon demo; can be swapped to Redis/Neon later if multi-region scale is needed.
- **Pediatric Toggle (`child_age_years`):** Backend contract supports `child_age_years` for pediatric syrup locks; UI toggle is not wired yet.

---

## 3. Problems Fixed

1. **Gemini 3.5 Flash-Lite `HTTP 400` on audio:** Removed unsupported `thinkingConfig.thinkingBudget` parameter.
2. **Hallucination on silent audio:** Removed brand examples from the voice system prompt and added an explicit silence rule.
3. **Multi-medicine voice drop:** Upgraded voice schema from single medicine to `lines[]` (1–5 medicines) and added inline Edit on every result card.
4. **Fuzzy match missing form suffixes (`"Ecoret 40"`):** Switched `pg_trgm` query to `GREATEST(similarity, word_similarity)` with `<%` so `"ecoret 40"` matches `"ecorest 40 tablet"`.
5. **Devanagari regex & transliteration edge cases:** Replaced ASCII `\b` with `(?=\s|$|[।|,])` for `"पैन डी"`, prevented duplicate strength tokens on `"पैरासिटामोल 500"`, and added `"chahie"` to filler words so `"मुझे पैन डी चाहिए"` stays 0-token Tier-1.
6. **Parallel double-read burst 429/503 on Free Tier:** Added a 1.5s single retry on 429/503 in `lib/ai/read.ts` so both reads complete cleanly (`double_read: "agreed"`).
7. **Misspelled + missing/invalid strength (`"Pentosid"`, `"Thironorm"`, `"Pantocid 50"`):** Upgraded sealed tickets to store multiple candidates and chain **Symptom Check → Strength Picker** instead of silently picking `fuzzyRows[0]`.
8. **Photo UI resolve & edit payload parity:** Fixed `RxPhotoCapture.tsx` to send `{ ticket, device_id, pick }` to `/api/lines/resolve`, `{ q, line_no }` to `/api/search`, and propagate `esanjeevani` / `schemes` updates on resolve.

---

## 4. Open Items (Next Milestones)

1. **Nearby Kendra & Govt Hospital Finder (`POST /api/nearby`):** PostGIS distance cards (`place_directions.exact_location = true` + UP PHC/CHC/DH) with Google Maps directions links and Lucknow fallback.
2. **Uber-Style Cascading Hold Flow (`/api/holds/*` + `/store`):** 20-second sequential dispatch across up to 4 nearest Kendras, multi-medicine basket, `DK-XXXX` token card + Google Maps link, explicit-`no` TTL cache (never caching timeouts or auto-approving `yes`). Built with `HOLD_STORE=memory | postgres` so Neon stays untouched until team approves `008_demo_store.sql` and `009_store_auth.sql`.
3. **District Shortage Map (`/shortage` + `POST /api/shortage`):** Anonymous shortage reporting + Leaflet map over UP `districts.centre`.
4. **Final Polish & Deploy:** Unified home screen with total prescription savings banner, Vercel Singapore (`sin1`) deployment, and real-phone demo rehearsal.
