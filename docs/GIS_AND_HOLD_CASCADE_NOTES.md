# DavaKavach — GIS, 4-Store Hold Cascade & Optimization Change Note

**Checkpoint:** Live PostGIS nearby search (`POST /api/nearby`) + Uber-style 20-second 4-store sequential Hold Cascade wired into Pranjal's `/store` backend + Antigravity-style live step checklist UI + parallelized Neon queries.

---

## 1. What Was Built & How It Works

### A. PostGIS Nearby Finder (`web/lib/places.ts`, `web/app/api/nearby/route.ts`)
- **Primary discovery:** Live mobile GPS (`navigator.geolocation` with `enableHighAccuracy: false` for fast 1–2s indoor lock) queried via PostGIS `ST_DWithin` + KNN `<->` on WGS84 `geography`.
- **Fallback discovery:** 6-digit UP Pincode lookup via Neon `pincodes.location` (distances marked `~` / `distance_approx: true`), or automatic Lucknow (`226002`) default if GPS is denied.
- **L2 Jan Aushadhi Kendras:** Prioritizes `place_directions.exact_location = true`, auto-widens radius (`10 km → 25 km`) if `< 3` matches, and returns distance cards + Google Maps `directions_url` only (no Google coords on Leaflet).
- **L1 Free UP Govt Hospitals:** Filters `places` (`DH`, `CHC`, `PHC`, `SHC`) to the exact facility levels carrying the prescription's L1 medicines. Always `holds: false` (read-only guidance).

### B. 20-Second 4-Store Uber-Style Hold Cascade (`web/lib/holds/patient.ts`, `web/app/api/holds/*`)
- Connected directly to Pranjal's `/store` offer queue (`web/lib/store/store-offers.ts`, bumped `maxOfferStores = 4`, `offerSeconds = 20`):
  - `POST /api/holds/requests`: Validates 1–5 L2-eligible unlocked non-Schedule-X medicines, enforces `HOLD_CAP = 2` per anonymous `user_hash` + `HOLD_IP_LIMIT_PER_HOUR = 8` per IP, ranks up to 4 nearest `accepts_holds` Kendras, queues them via `queueStoreOffers()`, and schedules `after(() => runStoreOffers())`.
  - `GET /api/holds/requests/[id]`: Polled every 2s by the patient. Lazily runs `advanceStoreOffer()` so 20-second handoffs work even if Vercel Hobby stops background `after()` at 60s, AND fires `dispatchStorePush()` when polling promotes a new store.
  - `POST /api/holds/requests/[id]/cancel` & `GET /api/holds/[token]`: Enforces `user_hash` ownership isolation (other devices get `404`), returns `DK-XXXX` token card (2h validity) + store address + Google Maps link + Hindi voice readout.
- **3-Rule Stock Cache Policy:**
  - `timeout` (unanswered 20s): **Not cached** — store is re-pinged on future requests.
  - Explicit `not_in_stock`: **Cached 6 hours** per `(place_id, salt_key)` in `stock_answers` — future requests automatically skip that store without buzzing the operator until TTL expires.
  - Explicit `yes`: **Never auto-approves** — every new hold request pings the operator live so a sold-out last strip never causes a false hold.

### C. Neon Migrations Applied (`008–012`)
- Applied `008_demo_store.sql` (`DEMO-LKO-01`, `LKO-01`, `0.0 km`), `009_store_auth.sql`, `010_store_followup.sql`, `011_store_offer_queue.sql`, and new `012_demo_store_2.sql` (`DEMO-LKO-02`, `LKO-02`, `0.39 km` from IIIT Lucknow) so live demos show Store #1 timing out → Store #2 accepting → `DK-XXXX` issued.

### D. Query Optimizations & Live Checklist UI
- Parallelized L2 (`ja_products`) + L3 (`brands`) queries in `web/lib/levels.ts`, and parallelized multi-medicine line resolution (`Promise.all`) in `/api/read` and `/api/text/ingest`.
- Added `idleTimeoutMillis: 10000` to `pg.Pool` (`web/lib/store/db.ts`).
- Built `web/components/RequestProgressChecklist.tsx` (Antigravity-style live step checklist) and wired it into `RxPhotoCapture.tsx` (scan progress) and `NearbyPlacesPanel.tsx` (live 4-store 20s cascade tracker + `DK-XXXX` token card with `localStorage` persistence & screenshot hint).

---

## 2. Future Upgradability Path (No Schema Rewrites Needed)

1. **Shared Rate-Limit & Dedup Store (Redis):** Move in-memory `globalThis` counters (`/api/voice/stt`, `/api/text/ingest`, `/api/read`, `/api/holds/requests` IP limit) and 10-min dedup cache to Upstash Redis for multi-instance global accuracy on Vercel.
2. **Multi-Medicine Sequenced Token Router:** `PatientHoldRequestView` and `HoldTokenCard` already carry `routing_mode: "single_basket" | "sequenced_multi_med"`, `parent_request_id`, `split_index`, `split_total`, and `child_holds[]`. When partial-fill splitting is enabled later, a store holding 2 of 3 medicines can issue split token `1/2` while a child cascade routes the 1 missing medicine to Store #2 for token `2/2`.
3. **Stronger User Identity (`user_hash`):** Replacing anonymous `localStorage` `device_id` with WhatsApp/SMS OTP simply hashes the verified phone number into the existing `user_hash` column (closes incognito/IP-rotation cap bypass).
4. **Vercel Pro / Dedicated Worker:** Moving off Vercel Hobby's 60s function cap lets `after(() => runStoreOffers())` run the full 80s+ cascade even if the patient closes their tab mid-search.
