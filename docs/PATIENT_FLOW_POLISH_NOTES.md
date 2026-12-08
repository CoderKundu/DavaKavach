# DavaKavach — Patient Flow Polish, 2-Plan Summary, Unit Normalization & OCR Resilience Notes

**Date:** 8 Dec 2026 (~5:10 PM – 8:55 PM IST)  
**Scope:** End-to-end Patient User Flow (`/`, `/scan`, `/voice`, `/plan`), universal unit normalization, symptom-only guardrail, OCR failover, and `/store` counter reliability.

---

## 1. Simplified, Hindi-First Patient Home Screen (`/`)
- **Files:** `web/components/PatientHome.tsx`, `web/app/page.tsx`
- Aligned with P1 simplified wireframe (`wireframes/davakavach-wireframes.html`):
  - Clean Hindi-first header with `🔊 सुनें / Listen` button and persistent `हिंदी | EN` toggle.
  - **Active Hold Token (`DK-XXXX`) Banner** right at the top when `localStorage` has `dk_active_hold_request_id` (auto-polls `GET /api/holds/requests/[id]` for live `waiting` countdowns and `held` tokens with Google Maps directions, `🔊 सुनें`, and cancel).
  - Two large primary action cards (**📷 Take Photo of Prescription** → `/scan`, **🎤 Speak or Type Medicine** → `/voice`), plus a **Check my token** lookup drawer (`GET /api/holds/[token]`).
  - Removed technical/dev links (`/api/health`, `/api/voice/status`) from the patient hero; replaced with a 3-tile plain-language trust strip and a discreet footer link to `/store`.

## 2. Shared Language Persistence (`useLang`)
- **Files:** `web/lib/useLang.ts`, `PatientHome.tsx`, `RxPhotoCapture.tsx`, `VoiceIngestionCard.tsx`, `PlanSummaryPage.tsx`
- Fixed language flipping back to Hindi on page/tab switches by persisting `dk_lang` in `localStorage` and broadcasting updates via `storage` + custom `dk_lang_change` events.

## 3. Gated 2-Step Flow: Confirm All Medicines → Dedicated `/plan` Page
- **Files:** `web/lib/plan-session.ts`, `web/app/plan/page.tsx`, `web/components/PlanSummaryPage.tsx`, `RxPhotoCapture.tsx`, `VoiceIngestionCard.tsx`
- **Step 1 (`/scan` & `/voice`):** Users confirm all pending medicines (`confirm_by_symptom` / `ambiguous`) first. The Savings Plan and Hold Token panel are gated behind an amber confirmation banner until zero pending items remain, then unlock **"Continue — View Savings Plan & Send Hold Token →"** (`/plan`).
- **Step 2 (`/plan`):**
  - **Interactive 2-Plan Summary (`web/components/PrescriptionPlansCard.tsx`):**
    - **Plan 1 — Cheapest Possible:** Strictly picks the lowest unit-normalized cost among **L1 Free Govt (`₹0`)**, **L2 Jan Aushadhi**, and **L3 Cheaper Brand**.
    - **Plan 2 — Confirmed Pickup Plan (`Recommended`):** Reserves all holdable L2 Jan Aushadhi medicines in one live-confirmed `DK-XXXX` token.
    - Displays **strikethrough original retail MRP**, **price to pay**, **% off**, and **₹ savings** on both plans.
    - **Smart collapse:** When Plan 1 and Plan 2 have the exact same cost and source, collapses into a single unified **"Best & Confirmed Pickup Plan"** card (no redundancy).
  - **Plan-Aware "What to Carry" Checklist (with Schemes in Brackets + Triggering Medicines):**
    - Dynamically adapts when tapping Plan 1 vs Plan 2.
    - Every item states the covering government scheme in brackets (`(NHM Free Drugs Service Initiative — UP Govt EDL)`, `(PMBJP — Pradhan Mantri Bhartiya Janaushadhi Pariyojana)`, `(NPPA / DPCO Essential Medicine Price Ceiling)`, `(e-Sanjeevani — National Telemedicine Service, MoHFW)`, plus any DB-triggered schemes) AND displays pill chips showing **which exact medicine(s)** triggered that guideline.
  - **Graceful e-Sanjeevani Handling:** Fixed blank summary bug from `/scan` (`summary_en`/`summary_hi` mapping) and added automatic fallback synthesis from locked/unsure/not_found lines; hides card completely when no consult is needed.

## 4. Universal Unit Counter & Apples-to-Apples Price Normalization
- **Files:** `web/lib/unit-format.ts`, `web/components/LineDecisionCard.tsx`, `web/components/PrescriptionPlansCard.tsx`
- Audited all `brands.pack_size` and `ja_products.unit_size` formats in Neon (`tablets`, `capsules`, `ml` syrups/drops, `gm`/`g` creams, `vials`, `ampoules`, `injections`, `inhalers`, `sachets`, mono-packs).
- Displays true per-unit prices (`₹1.25/tab`, `₹3.61/कैप्सूल`, `₹.../ml`, `₹.../g`, `₹.../vial`) on Prescribed Brand, L2 Jan Aushadhi, and L3 Cheaper Brands.
- Normalizes L2/L3 plan costs to the **exact prescribed quantity** (`option.per_unit × prescribedUnits`) ONLY when both sides share the same `UnitDimension` (`count`, `volume_ml`, `weight_g`, `vial_pack`).

## 5. Matching, Symptom Guardrail & GIS Fixes
- **Deterministic Symptom-Only Guardrail (`web/lib/text/normalize.ts`, `web/app/api/text/ingest/route.ts`):**
  - Pure symptom inputs (e.g. `"सर दर्द और बुखार है"`) now return `lines: []`, `symptom_only: true`, and a clean e-Sanjeevani doctor consult card in **3 ms** (down from 21,003 ms, 0 DB queries, 0 AI tokens).
- **Unit-Attached Brand Prefix Match (`web/lib/match/resolve-line.ts`):**
  - Audited `brands.name_norm` unit suffixes (`mg`, `mcg`, `gm`, `g`, `ml`, `iu`, `miu`) and added them to SQL prefix matching so `Thyronorm 50`, `Augmentin 1gm`, `Vitamin D3 60000iu`, etc. match directly (and `Thyronorm 50` immediately shows its red High-Risk NTI safety lock).
- **`input_text` on `confirm_by_symptom` (`web/lib/levels.ts`, `resolve-line.ts`, `LineDecisionCard.tsx`):**
  - Displays what the user entered / OCR read (`Read / Entered: "Pentosid"`) and pre-fills `Edit` while keeping the guessed DB candidate 100% hidden inside the sealed ticket.
- **Govt Hospital Location Accuracy (`web/lib/places.ts`):**
  - Prioritizes major hospitals (`DH`, `CHC`, `PHC`) over 20,260 village Sub-Centres (`SHC`), whose NHM coordinates often drop approximate village pins on Google Maps.
- **Nearby Panel Deduplication & State Reset (`web/components/NearbyPlacesPanel.tsx`):**
  - Deduplicated `holdableLines` by `salt_key` (fixed React duplicate key when two brands resolve to the same salt, e.g. `Pan 40` + `Pentosec`), reset stale nearby results on new searches, and aligned tab badge counts with visible cards.
- **Live Step Checklist on `/voice` (`VoiceIngestionCard.tsx`):**
  - Added `RequestProgressChecklist` for both Voice and Text queries.

## 6. Prescription OCR Failover & `/store` Audio Reliability
- **Gemini Vision Failover (`web/lib/ai/read.ts`):**
  - Upgraded primary `/scan` OCR model to `gemini-3.5-flash` with automatic failover chain (`gemini-3.5-flash` → `gemini-3.5-flash-lite` → `gemini-3-flash-preview` → `gemini-3.8-flash`) on HTTP 429/503/504/404/timeout.
- **`/store` Alert Sound (`web/app/store/store-counter.tsx`, `web/app/store/alert-sound.ts`):**
  - Added automatic `AudioContext.resume()` inside the alert ring loop and increased chime gain (`0.28` → `0.48`).
  - Documented `STORE_SESSION_KEY` requirement in `web/.env.local` (and Vercel).
