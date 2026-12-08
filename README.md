# DavaKavach (दवा-कवच)

AI Kaushal Hackathon 2026 (InMobi × Govt of UP × IIIT Lucknow), Use Case #8: Affordable Medicine Discovery.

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
2. On the demo database, apply `davakavach-db/sql/008_demo_store.sql`, `009_store_auth.sql`, `010_store_followup.sql`, `011_store_offer_queue.sql`, and `012_prescription_search.sql` after the reference schema and learning tables are loaded. Run `SELECT store_uid, operator_token FROM places WHERE code = 'DEMO-LKO-01';` privately to obtain the store entry link.
3. Run `npm run dev` and open `http://localhost:3000/store/t/<operator_token>`. Enter `LKO-01` and set a first-time PIN. On the counter phone, tap **Test sound** to check its media volume, then tap **Start shift**. Keep the counter open in the foreground. It checks for requests every three seconds and repeats the chime while requests are pending.

### Run prescription pickup searches

Set `USER_HASH_SALT` and `TICKET_KEY` to independent private values in the web app. Set `SEARCH_WORKER_ORIGIN` and the app’s `ADMIN_SECRET` in the worker environment. Run `npm run search:worker` as a supervised process from `web/`. The worker advances searches and retries push dispatch while patient and pharmacy tabs are closed. Start a pharmacy shift to accept requests. Match medicines on the photo, text or voice screen, choose packs and pickup preference, then select **Ask nearby pharmacies**. Patients can return to their searches from **Pharmacy pickup searches** on the same browser.

The patient search opens 2, 5 and 10 km waves, each with up to five stores and 60 seconds to respond. It advances earlier when all replies come in or there are no eligible stores. Pharmacies report on-hand packs. A single pharmacy that can fill the request gets first priority. Partial offers stay available while another wave checks unreserved lines. A split plan maximizes covered items, then minimizes pickups and distance. The patient can allow a third stop if it would fill more of the prescription. In demo mode, patient searches contact simulated stores.

For a store-only smoke test, insert a waiting request and target the demo store in the demo database. Use a medicine already checked against the eligibility rules. Confirm that the request appears, **Hold all items** yields a pickup token, and **Mark collected** records pickup. With two test stores, submit both acceptances concurrently and verify that exactly one hold exists for the request.

### Run the store integration tests

Create a disposable local PostgreSQL database named `davakavach_store_test` with PostGIS. Apply `001_schema.sql`, `003_views.sql`, `004_learning.sql`, and migrations `009` through `012` from `davakavach-db/sql`. Start the app with `DATABASE_URL` pointing to that database, separate test keys for `STORE_SESSION_KEY`, `USER_HASH_SALT`, `TICKET_KEY` and `ADMIN_SECRET`, and `DEMO_MODE=1`. Set `STORE_TEST_DATABASE_URL` and `STORE_TEST_ORIGIN` (default `http://127.0.0.1:3218`) for the test commands. Set `USER_HASH_SALT`, `TICKET_KEY`, and `ADMIN_SECRET` to the same test values used by the app. Run `npm run test:store` and `npm run test:search` one after the other. The suites create and remove synthetic stores and requests.

For a manual preview, run `npm run store:preview -- --links-only` to print both local store links. Open the second store in a separate browser profile or private session so its login cookie does not replace the first. Set a first-time PIN for each, then start both shifts. Run `npm run store:preview` to send a request. If `DK-LOCAL` does not reply within 20 seconds, `DK-BACKUP` gets its own 20-second offer.

### Locked-screen phone alerts

The Next.js app sends background notifications from its own server function. Generate a VAPID key pair with `npx web-push generate-vapid-keys`. In the application's private environment set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (a valid `mailto:` or HTTPS contact for the project), and a random `ADMIN_SECRET` for the demo and internal dispatch endpoint. See the [deployment handoff and store test checklist](docs/store-testing-and-deployment.md).

On the phone, open the counter through a **trusted HTTPS** address. On Android, use Chrome. On iPhone, add it to the Home Screen and open the installed app. Sign in and tap **Enable phone notifications**. Lock the phone, then trigger a fresh demo request. The phone OS controls the lock-screen sound. **Test sound** checks the separate foreground chime.

### Patient integration after a store cannot fulfil a hold

A store can release individual medicines from a prescription hold. The patient sees the released lines, can retry those items, and keeps the other reservations. A retry excludes stores that released an affected medicine. Store alerts carry fulfillment details and leave the patient’s identity, location, and prescription image private. The `prescription_search_metrics` view summarizes confirmed holds, time to first hold, offers sent and collection across split plans for a pilot.

## Not in git

Secrets (`.env`, Neon connection string, API keys) and large data files (`brands.csv`, raw sources, the Neon bundle zip) are kept out. Ask Kundu for the `.env` and the data bundle.
