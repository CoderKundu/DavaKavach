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

The app itself (Next.js PWA + API routes on Vercel, Neon Postgres) is built on site, 8–9 Dec.

## Not in git

Secrets (`.env`, Neon connection string, API keys) and large data files (`brands.csv`, raw sources, the Neon bundle zip) are kept out. Ask Kundu for the `.env` and the data bundle.
