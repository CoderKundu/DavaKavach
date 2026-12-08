# DavaKavach — Official Nov 26 Submission & Dec 7 Participant Rules Reference

This captures what **Team Nirvana** officially submitted on `https://www.inmobi.com/ai-kaushal/` on **26 Nov 2026** (verified from submission browser logs and attachments) plus the official finals guide received **7 Dec 2026**.

---

## 1. Team & Official Track
- **Team Name:** Team Nirvana
- **Team Lead:** Vidit Mathur — Amity University Uttar Pradesh, Lucknow
- **Members:** Prasoon Kundu, Pranjal Verma
- **Use Case:** **#8 — Affordable Medicine Discovery** (*Health & Family Welfare Department, Govt of UP*)
- **Venue:** IIIT Lucknow · **8–9 December 2026**

---

## 2. Verbatim Submitted Answers (`26 Nov 2026`)
Submitted with bundle `DavaKavach_Submission.zip` (`5.77 MB` — Solution Writeup PDF, Architecture Brief PDF, Architecture PNG, Idea Demo Video MP4 — now stored in `..\event-and-submissions\idea-submission\`).

### Project Name & Use Case
- **Project Name:** `DavaKavach`
- **Use Case:** `Affordable Medicine Discovery`

### Q1 — Solution Approach (`464/500`)
> UP patients overpay because they don't know a prescribed medicine may be FREE at their govt CHC/PHC, far cheaper as a Jan Aushadhi generic, or covered by a scheme. The info is scattered. DavaKavach: snap the prescription (or ask by Hindi voice). AI reads it, code matches the exact salt in 2.53L real brands, then shows the ₹0 govt option first, the Jan Aushadhi price, nearest stores on a map with a 1-tap stock check, and the relevant scheme, explained in Hindi.

### Q2 — Unique Features (`453/500`)
> Today: Jan Aushadhi Sugam needs exact English spellings and shows no stock; 1mg/PharmEasy push brands in big cities; scheme rules sit on separate dept sites.
> 1) Free-first + Scheme Matcher: checks NHM free-drug lists, PMBJP, PM-JAY/MMJAA and TB/HIV programmes before any paid option.
> 2) Safe AI: AI only reads; code enforces exact salt/strength/SR match, locks high-risk drugs (thyroid, blood thinners) and asks 'not sure?' in Hindi instead of guessing.

### Q3 — Technical Approach (`463/500`)
> Next.js PWA (~100 KB) + Node + PostgreSQL/PostGIS. AI is central: Gemini Flash vision reads handwritten prescriptions/strips into top-3 guesses with confidence; fuzzy + salt-level matching on a 2.53L-brand DB grounds them, so no invented drugs. Gemini voice for Hindi/Awadhi input and a 10-sec Hindi summary (Bhashini in prod). Deterministic rule engine for safety locks and schemes. Stores geocoded via India Post PINs; store operator page for 1-tap stock pings.

### Q4 — 24-Hour MVP Scope (`469/500`)
> Prove first: prescription photo → correct medicine → ₹0/cheapest option nearby. Live in 24h: real DB load (2.53L brands, 2,438 JA items, 4,497 UP stores, NHM free lists, scheme rules); camera flow with blur check; AI reading + exact-salt match + high-risk lock + 'not sure' confirm; map + scheme card; store tab confirming stock → Hold Token on patient's phone; Hindi audio. Out of scope: live govt stock APIs (simulated), WhatsApp Business approval, real patient data.

### Q5 — Why Shortlisted (`469/500`)
> UP families pay heavily out of pocket for medicines while free and generic options already exist. DavaKavach connects them from one photo, in Hindi. Feasible: all data is public and loads in hour 0, no model training, ~₹0.18 per visit statewide on MeghRaj. Safe by design: AI reads, code decides. Our team has already shipped a browser vision app and a secure Next.js + Postgres platform with Gemini Vision, the exact stack. Pilot-ready for Lucknow Jan Aushadhi stores.

---

## 3. Official Final Evaluation Rubric & Schedule (`Participant Guide PDF · 7 Dec 2026`)

### Evaluation Weights (`100%`)
1. **Outcome Against the Use Case (`20%`)** — Demonstrably improves how the problem is addressed today with reasonable/measured gain.
2. **Technical Execution & Architecture (`20%`)** — Stack quality, architecture, engineering rigour, effective AI application.
3. **Working Solution & Completeness (`20%`)** — MVP runs end to end, intended scope delivered, performs smoothly live.
4. **Innovation & Differentiation (`15%`)** — Stands apart from existing tools; inventiveness on hard parts.
5. **Scalability & Path to Production (`15%`)** — Integration, operating cost, regulatory & compliance fit, extensibility.
6. **Responsible AI Implementation (`10%`)** — Safety, reliability, inclusivity, privacy & transparency **within the solution as built, not only described**.

### Deliverables & Schedule (`Day 2 — Wednesday, 9 December 2026`)
- **Hard Submission Deadline:** **`11:00 AM IST, 9 December 2026`**
  1. **3–5 minute video recording** (Solution overview, Technical architecture, Demo of working prototype)
  2. **Slides / Docs** (Solution overview, technical details; format shared on site)
- **Day 2 Events:**
  - `11:00 AM`: Building ends & submissions close
  - `11:30 AM – 12:30 PM`: *Inside Codex: An Exclusive Session by OpenAI*
  - `12:30 PM – 2:30 PM`: Break / Lunch
  - `2:30 PM – 4:00 PM`: **Jury Evaluation** (selected teams invited to present live)
  - `4:30 PM – 7:00 PM`: Award Ceremony (**Top 5 teams: ₹1,00,000 + UP Dept deployment opportunity**)

### Pre-Built Policy Note (Participant Guide Page 2)
> "Completely pre-built solutions cannot be submitted for the hackathon. If a solution already exists, participants are welcome to build new features on top of it; however, only the newly developed features should be included in the demo and submission."
> *Note for Team Nirvana:* All app source code (Next.js frontend, TypeScript `lib/`, API routes, auth lockout cols `009_store_auth.sql`, live UI/voice) is built fresh on site **8–9 Dec** on top of public reference datasets & prompt/API specs prepared during Dec 5–7.
