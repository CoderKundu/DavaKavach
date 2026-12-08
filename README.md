# DavaKavach (दवा-कवच)

AI Kaushal Hackathon 2026 (InMobi × Govt of UP × IIIT Lucknow), Use Case: Affordable Medicine Discovery.

Prescription photo → salt match → free govt medicine / Jan Aushadhi generic / cheaper identical brand → nearby store → hold token → scheme card.

**Core rule: AI reads, code decides.** Switch only when salt, salt form, strength, dosage form and release are identical. High-risk drugs are never switched.

## What's here (prep work, 5–7 Dec)

| Folder | Contents |
|---|---|
| `davakavach-db/` | Postgres schema and loads (`sql/`), import and salt_key scripts, rule tables (`rules/`), Lucknow demo gold set (`demo/`), checks |
| `davakavach-ai/` | Prescription-reading prompt + JSON schema, benchmark harness, ground truth, test images, Gemini results |
| `davakavach-api/` | Backend API contract and on-site build plan |
| `docs/` | Database reference, WhatsApp setup guide, Dec 8 status & plan (`STATUS_AND_PLAN_8DEC.md`), Nov 26 submission reference (`OFFICIAL_SUBMISSION_26NOV.md`), participant guide, and system diagrams (`docs/diagrams/`) |
| `.env.example` | Required environment variable template (copy to `.env.local`, never commit real secrets) |
| `davakavach-log.md` | Running decision log |

The Next.js app in `web/` includes patient ingestion, prescription pickup searches, and the Jan Aushadhi store counter.

## Run the store counter

1. Copy `.env.example` to `web/.env.local`. Run app commands from `web/`, beginning with `npm ci`. Set `DATABASE_URL` to your demo database and generate a private session key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Set that value as `STORE_SESSION_KEY`.
2. On the demo database, apply migrations `008` through `014` from `davakavach-db/sql` after the reference schema and learning tables are loaded. Run `SELECT store_uid, operator_token FROM places WHERE code = 'DEMO-LKO-01';` privately to obtain the store entry link.
3. Run `npm run dev` and open `http://localhost:3000/store/t/<operator_token>`. Enter `LKO-01` and set a first-time PIN. On the counter phone, tap **Test sound** to check its media volume, then tap **Start shift**. Keep the counter open in the foreground. It checks for requests every three seconds and repeats the chime while requests are pending.

### Run prescription pickup searches

Set `USER_HASH_SALT` and `TICKET_KEY` to independent private values in the web app. Set `SEARCH_WORKER_ORIGIN` and the app’s `ADMIN_SECRET` in the worker environment. Run `npm run search:worker` as a supervised process from `web/`. The worker advances searches and retries push dispatch while patient and pharmacy tabs are closed. Start a pharmacy shift to accept requests. Match medicines on the photo, text or voice screen, review pack quantities, then select **Ask nearby pharmacies**. Patients can return to their searches from **Pharmacy pickup searches** on the same browser.

The patient search opens 2, 5 and 10 km waves, inviting every eligible pharmacy it has yet to contact, with up to 60 seconds for each wave. Within 2 km, a complete offer starts a three-second window for competing offers, capped by the wave deadline. The closest pharmacy with a complete offer wins. If every pharmacy has already replied, the app can confirm the hold immediately. If no pharmacy offers the full prescription, the app first confirms the pharmacy covering the most medicines and uses other nearby offers for any additional lines they can fill. Each wider wave receives only unreserved lines and prioritizes filling them, with fewer stops and shorter distances breaking ties. Confirmed orders stay with their pharmacies. The app assigns pickups automatically. In demo mode, patient searches contact simulated stores.

If every medicine in a pharmacy's request has a fresh out-of-stock report, the search skips that pharmacy. A mixed request includes all its medicines, with previously unavailable ones crossed out. The pharmacist can select a restocked medicine and submit its current pack count. Reports expire after six hours.

### Try the architecture locally

Run `npm run preview:local` from `web/` to open [the regular DavaKavach website](http://127.0.0.1:3240/). This uses the application's real pages and APIs with a disposable database loaded from the reference files in the repository. The preview seeds 35 days of simulated shortage data. Set `SHORTAGE_VIEW_KEY` in the terminal before startup to sign into the dashboard. The terminal prints separate links for the four test pharmacy counters. The preview uses the brand catalog if `brands_pg.csv` is available. OCR and transcription require their normal provider credentials. Phone notifications are disabled in this preview.

From `web/`, run `npm ci` and then `npm run sim:search`. Open [the local simulator](http://127.0.0.1:3230/simulation). The dashboard has a full walkthrough from the patient home to collection, separate scenarios for stock history and retries, four signed-in pharmacy counters, and a live request summary. It runs the real hold, counter, and wave-advancement APIs against a disposable in-memory PostGIS database. Photo and text inputs load a sample prescription. Live OCR, transcription, and phone notifications are disabled in the simulation. Press Ctrl+C to stop the simulator and discard the sample data.

For a store-only smoke test, insert a waiting request and target the demo store in the demo database. Use a medicine already checked against the eligibility rules. Confirm that the request appears, **Hold all items** yields a pickup token, and **Mark collected** records pickup. With two test stores, submit both acceptances concurrently and verify that exactly one hold exists for the request.

### Run the store integration tests

Create a disposable local PostgreSQL database named `davakavach_store_test` with PostGIS. Apply `001_schema.sql`, `003_views.sql`, `004_learning.sql`, and migrations `009` through `014` from `davakavach-db/sql`. Start the app with `DATABASE_URL` pointing to that database, separate test keys for `STORE_SESSION_KEY`, `USER_HASH_SALT`, `TICKET_KEY` and `ADMIN_SECRET`, and `DEMO_MODE=1`. Set `STORE_TEST_DATABASE_URL` and `STORE_TEST_ORIGIN` (default `http://127.0.0.1:3218`) for the test commands. Set `USER_HASH_SALT`, `TICKET_KEY`, and `ADMIN_SECRET` to the same test values used by the app. Run `npm run test:store` and `npm run test:search` one after the other. The suites create and remove synthetic stores and requests.

For a manual preview, run `npm run store:preview -- --links-only` to print both local store links. Open the second store in a separate browser profile or private session so its login cookie does not replace the first. Set a first-time PIN for each, then start both shifts. Run `npm run store:preview` to send a request. If `DK-LOCAL` does not reply within 20 seconds, `DK-BACKUP` gets its own 20-second offer.

### Locked-screen phone alerts

The Next.js app sends background notifications from its own server function. Generate a VAPID key pair with `npx web-push generate-vapid-keys`. In the application's private environment set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (a valid `mailto:` or HTTPS contact for the project), and a random `ADMIN_SECRET` for the demo and internal dispatch endpoint. See the [deployment handoff and store test checklist](docs/store-testing-and-deployment.md).

On the phone, open the counter through a **trusted HTTPS** address. On Android, use Chrome. On iPhone, add it to the Home Screen and open the installed app. Sign in and tap **Enable phone notifications**. Lock the phone, then trigger a fresh demo request. The phone OS controls the lock-screen sound. **Test sound** checks the separate foreground chime.

### Patient integration after a store cannot fulfil a hold

A store release automatically starts a replacement search for the affected lines, leaving other holds in place. If a search is still running, it finishes before the replacement search starts. The replacement search skips pharmacies where a reply or response timeout already covered that specific medicine. A pharmacy that released the medicine stays excluded. When there are no unchecked options within 2 or 5 km, the search moves straight to 10 km. The patient can stop the search or start a fresh manual retry later. Store alerts use fulfilment details and leave the patient’s identity, location, and prescription image private. The `prescription_search_metrics` view summarizes confirmed holds, time to first hold, offers sent, and collection across split plans.

## Future Scope (Post-Hackathon Pilot)

- **Context-dependent & beneficiary government schemes:**
  - **Ayushman Bharat PM-JAY / UP MMJAA & 70+ Ayushman Vay Vandana** (15-day post-hospital-discharge medicines) — rule row is already seeded in `davakavach-db/rules/scheme_rules.csv`, ready to activate via an optional hospital-discharge / age 70+ context toggle on `/plan`.
  - **Beneficiary-specific schemes:** JSSK (maternal/newborn), RBSK (child health), and CGHS / ECHS / ESIC.
- **Production operations & scale:**
  - Scheduled durable worker (`web/scripts/prescription-search-worker.mjs`) for unattended wave advancement and release recovery when patient tabs are closed.
  - Real Jan Aushadhi Kendra onboarding, verified enrollment gating, and per-wave broadcast fan-out caps.
  - Offline AI pack-label backfill across the remaining uncounted `ja_products` & `brands` pack strings via `web/scripts/normalize-pack-labels.mjs --from-db`.
  - Live WhatsApp Business API channel and Bhashini regional speech/translation integration.

## Not in git

Secrets (`.env`, Neon connection string, API keys) and large data files (`brands.csv`, raw sources, the Neon bundle zip) are kept out. Ask Kundu for the `.env` and the data bundle.
