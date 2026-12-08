# DavaKavach: research pack for the demo video

Team Nirvana: Vidit Mathur (lead), Prasoon Kundu, Pranjal Verma. AI Kaushal Hackathon 2026, Use Case: Affordable Medicine Discovery (Health & Family Welfare Dept, Govt of UP), IIIT Lucknow, 8–9 Dec 2026.

Compiled on 8 Dec 2026 from the repo (main at `77f03ce`), the live Neon test database, and public sources. Every external number has a link. Each number is tagged:

- **[P]**: primary source (government release, CAG, peer-reviewed paper).
- **[N]**: news or aggregator report. Say "reported" on screen, or check the primary source before using it.
- **[OURS]**: measured by us, in the repo or the test database.

Rule for the script: if a number is not in this file, it does not go in the video.

---

## 0. Checklist: what the video needs

| # | Item | Section | Status |
|---|---|---|---|
| 1 | Hackathon brief, rubric, deliverables, rules | 1 | done |
| 2 | Problem: the cost of medicines, out-of-pocket spending, impoverishment | 2 | done |
| 3 | Why it happens: same salt with very different prices, low awareness, illegible prescriptions | 2 | done |
| 4 | Government schemes already in place (PMBJP, NHM Free Drugs, NPPA, PM-JAY, e-Sanjeevani) | 3 | done |
| 5 | Surveys and studies (awareness, availability, legibility) | 4 | done |
| 6 | UP context (population, out-of-pocket share, Kendras, internet, gender gap) | 5 | done |
| 7 | Our solution: user flow, features, architecture, data | 6 | done |
| 8 | Proof: AI benchmark, DB timings, safety locks, Neon test, real price comparisons | 7 | done |
| 9 | Impact on the Use Case: Affordable Medicine Discovery (per patient, per state) | 8 | done |
| 10 | Rubric map: which evidence answers which criterion | 9 | done |
| 11 | Weak spots and prepared answers | 10 | done |
| 12 | Suggested video beats (4 min) | 11 | done |
| 13 | Source list | 12 | done |

---

## 1. Hackathon brief (from `docs/OFFICIAL_SUBMISSION_26NOV.md` and the Participant Guide)

- **Event.** AI Kaushal Hackathon 2026, run by InMobi with UP's IT & Electronics Dept; IIIT Lucknow is the venue partner [N: [devdiscourse](https://www.devdiscourse.com/article/business/4005946-inmobi-uttar-pradesh-government-launch-ai-kaushal-hackathon-2026-registrations-open-until-november-20)].
- **Use Case: Affordable Medicine Discovery.** For the Health & Family Welfare Dept, Govt of UP.
- **Rubric.**

  | Criterion | Weight |
  |---|---|
  | Outcome against the use case | 20% |
  | Technical execution & architecture | 20% |
  | Working solution | 20% |
  | Innovation | 15% |
  | Scalability & path to production | 15% |
  | Responsible AI "as built" | 10% |

- **Deliverables.** A 3–5 minute video (solution overview, technical architecture, demo) plus slides. Due **11:00 AM, 9 Dec**. Jury 2:30–4 PM. The top 5 win ₹1 lakh and a UP deployment opportunity.
- **Rule.** Only features developed on site may be shown. The team log states the rule: all app code was written on site, and 3–7 Dec was prep only (data, prompt, rule tables, scripts). Pre-built and on-site work are split in section 10, W12.
- **Submission figures now out of date.** The 26 Nov text says 2,438 JA items and 4,497 stores. Use **2,453** and **4,585**, which are the current DB counts.

---

## 2. The problem

### 2.1 People pay for medicines out of their own pocket

- **India, NHA 2021-22.** Out-of-pocket spending (OOPE) was **39.4%** of total health expenditure (₹3,56,254 cr, 1.51% of GDP), down from **64.2%** in 2013-14 [P: [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2058791), [MoHFW](https://mohfw.gov.in/press-info/7979)].
- **India, NHA 2023-24** (released 15 Nov 2026). OOPE was **42.7%**, against 43.4% in 2022-23 [N: [ETV Bharat](https://www.etvbharat.com/en/health/india-health-spending-triples-out-of-pocket-spending-drops-national-health-accounts-enn26111503534)]. Check this against the official NHA PDF before quoting it; otherwise use the 2021-22 PIB figure.
- **UP.** UP had the **highest OOPE share of state health spending, 63.7%**, in the NHA state estimates [N: [ThePrint](https://theprint.in/india/up-kerala-have-highest-out-of-pocket-health-costs-inpatient-care-lions-share-of-national-spend/2285844)]. ThePrint reports NHA data. Say "per National Health Accounts state estimates".
- **Medicines are the largest part.** Medicines are **60.3% of outpatient OOPE** and 29.1% of inpatient OOPE (Ambade et al., JAMA Network Open 2022, NSS 75th round) [P: [PMC9107026](https://pmc.ncbi.nlm.nih.gov/articles/PMC9107026)].
  - Caveat: Mukhopadhyay/Prinja (Health Policy & Planning 2022) found that household surveys overstate the medicine share. Say "more than half of outpatient spending", not an exact figure.

### 2.2 It pushes families into poverty

- Spending on **medicines alone pushed ~38 million people (3.09%) below the poverty line** in 2011-12 [P: BMJ Open, [PMC5988077](https://pmc.ncbi.nlm.nih.gov/articles/PMC5988077)]. Say "a 2018 study of 2011-12 data", because the data is old.
- About **55 million** people were impoverished by all OOPE [N: WHO figure via [Down To Earth](https://downtoearth.org.in/news/health/amp/india-s-persistently-high-out-of-pocket-health-expenditure-continues-to-push-people-into-poverty-85070)].

### 2.3 The same salt sells at very different prices

- **Antimicrobial brands.** Mean cost ratio 3.89, and up to **15.99×** between the cheapest and costliest brand of the same drug [P: [PMC11322407](https://pmc.ncbi.nlm.nih.gov/articles/PMC11322407)].
- **CCI market study.** One antibiotic sold under **292 brands at ₹40–336** per 6 tablets [N: via Medical Dialogues, below].
- **Launch prices.** There is no cap on the launch price of a non-scheduled drug, and only ceiling-price drugs are controlled under DPCO [N: [Medical Dialogues](https://medicaldialogues.in/news/industry/pharma/same-drug-different-brand-different-mrp-centre-explains-pricing-rules-under-dpco-177239)].
- **Our DB** [OURS] (section 7.4): the same salt and strength costs **55–88% less** at Jan Aushadhi, and is free at a district hospital for many common drugs.

### 2.4 Patients cannot act on a prescription

- **Prescribing.** Doctors prescribe brands. The NMC regulation of 2 Aug 2023 that made generic names mandatory was **put in abeyance** within weeks, after IMA protests [N: [ThePrint](https://theprint.in/india/amid-row-over-generic-drug-prescription-rule-nmc-puts-new-conduct-norms-for-doctors-on-hold/1729315)]. So the patient walks out holding a brand name.
- **Legibility.** **17.6%** of prescriptions were illegible in a Maharashtra study [P: [PMC3562966](https://pmc.ncbi.nlm.nih.gov/articles/PMC3562966)]. Other Indian studies find many legible only with effort, and over a third of patients poorly understand their prescription instructions.
- **Awareness.** Public awareness of Jan Aushadhi is low in local studies, roughly 40–68% (Mysore 68% [P: [IJCMPH](https://www.ijcmph.com/index.php/ijcmph/article/view/14931)]). Some surveys find most respondents unaware. In one study, **49.7% of medical students did not know if a Kendra was nearby** [P: [PMC8140226](https://pmc.ncbi.nlm.nih.gov/articles/PMC8140226/)].
  - There is no national survey. Say "local studies show".
- **Stock.** A cheap option only helps if it is on the shelf. Section 3 covers Jan Aushadhi and government stock-outs.

**One-line problem statement:**
> In UP, families pay most health costs from their own pocket, and medicines are the biggest part. The cheap option often already exists: a free government centre or a Jan Aushadhi generic. But the patient holds a brand name they can't read, doesn't know the generic, and doesn't know which shop has it in stock.

---

## 3. Government schemes we build on (we do not replace them)

| Scheme | Key facts | Tag | How DavaKavach uses it |
|---|---|---|---|
| **PMBJP / Jan Aushadhi** | 20,149 Kendras (30 Jun 2026) in 776 of 784 districts; target 25,000 by Mar 2027. Range of 2,110 medicines + 315 surgicals; 50–80% cheaper than brands. About ₹45,000 cr saved over 12 years ([IANS](https://ianslive.in/jan-aushadhi-scheme-saves-citizens-rs-45000-crore-in-12-years-govt--20260724143347), [DD](https://ddindia.co.in/2026/07/over-20000-jan-aushadhi-kendras-operational-across-india-govt-targets-25000-by-march-2027/)) | N, citing the ministry | Level 2 of the price router; 2,453 JA products and 4,585 UP Kendras in our DB |
| **Jan Aushadhi in UP** | **4,226 Kendras, the most of any state** (30 Jun 2026) ([Drishti](https://www.drishtiias.com/state-pcs-current-affairs/uttar-pradesh-leads-india-with-4226-operational-jan-aushadhi-kendras)) | N | Our PMBI list (5 Dec 2026) has **4,585** UP Kendras. This is a later list, so the count is higher. |
| **JA stock problems** | Grievances are mainly about non-availability at particular outlets. Since Sep 2024, 200 medicines are incentivised and 400 monitored for stock ([PIB](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2202997)). A Maharashtra study found 47% availability of essential drugs ([PMC9107149](https://pmc.ncbi.nlm.nih.gov/articles/PMC9107149)) | P | **This gap is why stock pings, holds and the /shortage dashboard exist** |
| **JA quality** | WHO-GMP suppliers; every batch NABL-tested; random sampling and recalls ([PIB 2202997](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2202997)) | P | Our answer to "are generics safe?" (W8) |
| **Sugam app (official)** | Locates Kendras and lists prices ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=1583141)). Official descriptions do not mention prescription reading, free govt options, or live stock | P | Our difference (section 6.4) |
| **NHM Free Drugs Service Initiative** | Launched Jul 2015; free essential medicines at public facilities | P | Level 1 (₹0); 1,622 UP free-drug rows |
| **UP govt stock-outs** | CAG Report No. 8 of 2024 (UP): UPMSCL did not supply the quantities demanded in 2018–22. Stock-outs lasted up to **1,433 days** in 75 test-checked facilities ([CAG](https://cag.gov.in/uploads/download_audit_report/2024/H-CHAPTER-IV-Availability-of-drugs,-medicines,-Equipment-and-other-Consumables-067640dd62801a8.44640334.pdf)) | P | Why the free option is marked "call first", and why /shortage reports where drugs run out |
| **DVDMS (C-DAC)** | UP's government drug inventory system | P | Path to production: replace "call first" with live govt stock (section 8.4) |
| **NPPA / DPCO** | Ceiling prices; National List of Essential Medicines (NLEM) Compendium 2026, S.O. 1581/1582(E), 25 Mar 2026 | P | 837 of 915 ceilings matched to salts; flags an MRP above the ceiling |
| **Banned FDCs** | 156 FDCs prohibited under Sec 26A, CDSCO list dated 02.08.2024 ([CDSCO](https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadNewsFiles/List%20of%20Prohibited%20FDC%20drugs_%20156%20FDCs_%20dated%2002.08.2024.pdf)) | P | Never suggested; 0 suggestions pointed to a banned brand |
| **e-Sanjeevani** | 50.01 crore teleconsultations by 15 Sep 2026, 57% women ([newsonair](https://newsonair.gov.in/esanjeevani-achieves-milestone-of-50-cr-teleconsultations-from-across-the-country/)) | N (govt broadcaster) | Fallback when a line is unsure or locked: "ask a doctor free" |
| **PM-JAY / Ayushman** | 50 crore cards nationally; UP has the most, ~6.15 cr ([Swarajya](https://swarajyamag.com/health/ayushman-bharat-crosses-50-crore-cards-milestone-extends-cashless-hospitalisation-access-across-all-36-states-and-uts)) | N | Scheme card only. **It covers hospitalisation, not outpatient pharmacy purchases.** Never imply PM-JAY pays at the shop. |
| **DPDP Rules 2025** | Notified Nov 2025; most obligations apply from 13 May 2027 ([PIB pdf](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf)) | P | We store no login, no name, no prescription image. Phone/push is opt-in. |

---

## 4. Surveys and studies (summary for one slide)

| Finding | Number | Source | Tag |
|---|---|---|---|
| Medicines' share of outpatient OOPE | 60.3% | JAMA Netw Open 2022 | P |
| People pushed into poverty by medicines (2011-12) | ~38 M (3.09%) | BMJ Open 2018 | P |
| Brand price spread for the same antimicrobial | up to 15.99× | PMC11322407 | P |
| Illegible prescriptions | 17.6% | PMC3562966 | P |
| Medical students unsure if a JAK is nearby | 49.7% | PMC8140226 | P |
| Public JA awareness (local studies) | ~40–68% | IJCMPH and others | P (local only) |
| Essential-drug availability at JA outlets (Maharashtra) | 47% | PMC9107149 | P |
| UP govt facility stock-outs | up to 1,433 days | CAG 2024 | P |

---

## 5. UP context

- **Population.** About **24 crore** (Technical Group projection for 2026 is ~24.3 cr) [N: secondary sites]. Say "about 24 crore".
- **Out-of-pocket share.** UP has the highest OOPE share among states, 63.7% (section 2.1) [N].
- **Kendras.** UP has the most Jan Aushadhi Kendras of any state: 4,226 (Jun 2026) [N]; our list has 4,585 [OURS].
- **Internet.** About **155 million internet subscriptions** in UP (Jun 2026), the most of any state [N: aggregator citing TRAI; check the TRAI report].
- **Gender gap.** NFHS-5 (UP): about **30.6% of women vs 59.1% of men** have ever used the internet [P: NFHS-5 UP fact sheet; check the exact values]. This is why we use **voice input, Hindi, large icons and audio summaries**.
- **Ayushman.** UP has the most Ayushman cards, ~6.15 cr [N].

---

## 6. Our solution

### 6.1 One-line pitch
**DavaKavach ("medicine shield").** Take a photo of a prescription, or speak a medicine name in Hindi, and see the **same salt** at **₹0 at a government centre**, at the **Jan Aushadhi price**, or at the **cheapest brand**. Then find which nearby shop has it in stock, hold it with a **DK-XXXX token**, and walk in. **AI reads, code decides: we change the brand, never the salt.**

### 6.2 User flow (what the demo shows)
1. **Input.** Photo of the prescription (Gemini vision) or Hindi voice/text. One screen in Hindi and English.
2. **Read.** The AI returns strict JSON: name, strength, form and confidence per line. Crossed-out lines are ignored.
3. **Match (code only).** The name goes to the brand DB and returns one `salt_key` (salt | strength | form). Matching tries exact, then base name + strength, then generic salt, then a pg_trgm fuzzy match.
   - Since `77f03ce` the match must also fit the **written form**: a "syrup" line will not match a tablet.
   - Any ambiguous or fuzzy hit is sealed in an **AES-256-GCM ticket**. The patient confirms it with a **12-icon symptom check** (what is it for?) before it is used. A symptom-only guardrail runs in 3 ms (it used to take 21 s).
4. **Safety locks (code only).**
   - **High-risk salts.** 284 salts (thyroid, anti-epileptic, anticoagulant, and others) cover 19,627 brands. These are **never switched**; the app says "keep your brand, ask your doctor".
   - **Schedule X / H1 flags.** 793 salt rules.
   - **Banned FDCs.** 156 are blocked.
   - **Paediatric rules.** 20 salts.
5. **Price router.**
   - L1: free at a government facility (NHM free-drug list, DH/SDH with strengths; CHC/PHC shown amber, "call first").
   - L2: Jan Aushadhi MRP.
   - L3: cheapest brand of the same salt_key.
   - NPPA ceiling check on the prescribed brand.
6. **Nearby.** PostGIS search over 28,910 places (4,585 Kendras plus 24,325 govt facilities) in 75 districts, sorted by distance.
7. **Prescription search (new on site).**
   - The patient sends one request for the whole prescription.
   - Stores are pinged in **waves at 2 → 5 → 10 km, 60 s each**.
   - Stores reply full or partial from a store screen.
   - A **pickup planner** waits 3 s after the first full offer, picks the **closest full offer**, and otherwise splits the order into the fewest pickups.
   - If a store releases a hold, recovery re-pings the others.
   - A search worker runs every 3 s.
   - Updates reach the patient by **Web Push (VAPID)**.
8. **Hold token.** **DK-XXXX**, valid for **2 hours**. The store marks it collected.
9. **Scheme cards.** e-Sanjeevani (free doctor), Ayushman (hospital only), and the free-drug note.
10. **Hindi voice summary.** Voice lines come from **templates, never from model text**.
11. **/shortage dashboard (new on site, for the Health Dept).**
    - Every "not in stock" reply becomes a signal for its district.
    - Score: rate = (n + 10·p0)/(checks + 10), shrunk toward the state average, so small samples don't scream.
    - Priority = rate × (1 + ln(1+demand)) × importance (higher for essential and high-risk salts).
    - A z-test sets the trend arrow (rising or steady).
    - Shown as a ranked list with a district drill-down, in Hindi and English.

### 6.3 Architecture (diagram: `docs/diagrams/DavaKavach_Architecture.png`, shortage: `DavaKavach_Shortage_HLD.png`)
- **Frontend and API.** Next.js 15 PWA on **Vercel (Singapore, sin1)**: patient app, store screen, /shortage.
- **Database.** **Neon Postgres + PostGIS + pg_trgm**, with 246,068 brands, 2,453 JA products, 1,622 free drugs, NPPA ceilings, rule tables and 28,910 places.
- **AI.** **Gemini 3.5 Flash** with a failover chain; OpenAI is a drop-in swap (the same harness scores both).
- **Rule.** The AI's only job is to read. Every money and safety decision is SQL plus code, and it is deterministic and auditable.
- **Tokens.** Sealed tickets (AES-GCM) carry the user's choices between steps, so the server keeps no session or login.
- **Notifications.** Web Push for patients and stores.
- **Cost.** About **₹0.18 per visit** statewide at steady state (from `davakavach-api/backend-contract-and-build-plan.md`). This is an estimate; say "estimated".

### 6.4 What is new compared with what exists
| | Sugam app / JA website | Online pharmacies | **DavaKavach** |
|---|---|---|---|
| Reads a handwritten brand prescription | no | partly (upload for a pharmacist) | **yes, in Hindi, with safety locks** |
| Shows the ₹0 government option | no | no | **yes (NHM free list)** |
| Same-salt generic with a price | lists JA prices | sells its own stock | **JA price + cheapest brand + NPPA check** |
| Which nearby shop has it now | no (locator only) | delivery | **live stock pings + 2 h hold** |
| Tells the Health Dept where drugs run out | no | no | **/shortage district ranking** |
| Refuses to switch risky drugs | n/a | pharmacist | **284 salts locked in code** |

The claims about other apps come from their official descriptions. Don't say "no app does X"; say "we didn't find an official tool that does X".

---

## 7. Proof (our numbers)

### 7.1 Data coverage [OURS: `docs/davakavach-database.md`]
- **Brands.** 246,068 brands, 230,909 matched to a salt_key.
- **Jan Aushadhi.** 2,453 products, of which 2,086 are medicines and 1,979 (94.9%) are matched.
- **Switchable brands.**
  - **61.1%** of matched brands have a JA generic.
  - **69.0%** have a JA generic or a free govt listing.
  - **56.8%** can be switched after the safety locks.
- **Top 500 salts.** **65.6%** have a JA generic.
- **Free drugs.** 1,622 rows: DH 580 and SDH 463 with strengths; CHC/PHC/SHC have names only.
- **NPPA.** 837 of 915 ceilings matched to a salt_key.
- **Places.** 28,910 in all 75 districts.

### 7.2 AI benchmark (6 Dec) [OURS: `davakavach-ai/results/...`]
- **Setup.** 17 synthetic prescription images, read with gemini-3.5-flash-lite.
- **Safety and accuracy.**
  - **0 dangerous suggestions.**
  - High-risk locks held 7/7.
  - salt_key correct on 30/30 lines.
  - Crossed-out lines ignored.
  - Unreadable images rejected 2/2.
  - 0% of clear lines were over-flagged as unsure.
- **Latency.** Median 2.5 s, max 4.5 s.
- **Cost.** **$0.014 for 34 calls**.
- **Caveat.** The images are synthetic, so the results are an upper bound. Real handwriting was tested on only 2 prescriptions (W1).

### 7.3 System tests [OURS]
- **DB query speed.** 0.4–11 ms on Neon.
- **/shortage on Neon (8 Dec).**
  - Load: 3,906 stock checks, 343 not in stock; state average p0 = 0.088.
  - **Bahraich metformin**: 12 of 16 shops out → rate 0.495 → priority 92, **rising**.
  - **Gorakhpur levothyroxine**: 7 of 8 out → rate 0.438 → **priority 100**, because it is high-risk.
  - These are **seeded demo signals**. Say "demo data" on screen.
- **Matching self-tests.** The symptom gate prints ALL PASS. The mock run shows 0 dangerous.
- **Prescription search.** An integration test covers waves, the planner and recovery.

### 7.4 Real price comparisons from our DB (per unit; prescribed brand vs Jan Aushadhi) [OURS]

| Prescribed brand | Brand ₹/unit | JA ₹/unit | Cheaper by | Free at |
|---|---|---|---|---|
| Pan 40 (pantoprazole 40) | 10.33 | 1.25 | ~88% | — |
| Telma 40 (telmisartan 40) | 8.20 | 1.24 | ~85% | DH, SDH |
| Amlokind 5 (amlodipine 5) | 1.48 | 0.57 | ~62% | SDH |
| Augmentin 625 Duo | 22.34 | 9.64 | ~57% | DH, SDH |
| Dolo 650 (paracetamol 650) | 2.29 | 1.03 | ~55% | DH |
| Glycomet 500 SR (metformin SR) | 2.39 | 1.08 | ~55% | — |
| Azithral 500 (azithromycin 500) | 26.47 | 13.13 | ~50% | DH, SDH |
| Thyronorm 50 mcg | 1.22 | 0.56 | — | **LOCKED: never switched (high-risk)** |

- The Thyronorm row is the best safety moment for the demo: the app shows the cheaper generic and still says "keep your brand, ask your doctor".
- Don't quote "maximum brand price" figures. Some of them look like parsing errors in the old brand data.

---

## 8. Impact on the Use Case: Affordable Medicine Discovery

### 8.1 Per patient (from section 7.4; 30-day course, JA price, DB prices)
**Chronic case: BP + diabetes**, with Telma 40 once a day, Amlokind 5 once a day and Glycomet 500 SR twice a day.

| | Brand | Jan Aushadhi | At a district hospital |
|---|---|---|---|
| Telma 40 × 30 | ₹246.0 | ₹37.1 | ₹0 |
| Amlokind 5 × 30 | ₹44.3 | ₹17.0 | ₹0 (SDH) |
| Glycomet 500 SR × 60 | ₹143.2 | ₹64.7 | — |
| **Month** | **₹433** | **₹119 (−73%)** | **₹65** |
| **Year** | **₹5,202** | **₹1,427 (saves ≈ ₹3,775)** | **≈ ₹777** |

**Acute case: infection + acidity + fever**, with Augmentin 625 × 10, Pan 40 × 5 and Dolo 650 × 10. The brands cost **₹298**; at Jan Aushadhi it is **₹113 (−62%)**. Augmentin and Dolo are also free at a DH.

**Script line:** "For a typical BP-and-diabetes patient, that's about ₹3,700 a year saved at Jan Aushadhi. That's from our database, not a guess."

### 8.2 Coverage: how often the app can help
- Of matched brands, **57% can be switched safely** and **69% have a cheaper or free option**.
- For the **top 500 salts, 66% have a JA generic**.
- The rest still gets the cheapest brand of the same salt (L3), plus an NPPA ceiling check.

### 8.3 System impact for the Health Dept
- **Stock-out reports.** /shortage turns patients' "not in stock" replies into a **district-level stock-out ranking with trends**. That is the information gap the CAG found: stock-outs of up to 1,433 days.
- **Demand for Kendras.** It sends patients to Kendras that have stock, which supports the 25,000-Kendra target.
- **Ready to measure.** The `prescription_search_metrics` view tracks, per day: searches, time to first hold, holds, collected holds, and stores per pickup.

### 8.4 Path to production (scalability criterion)
1. **Hosting in India.** Host on NIC **MeghRaj** (same Postgres/PostGIS; no vendor lock-in).
2. **Live government stock.** Connect UP's **DVDMS** so the free option shows live stock instead of "call first".
3. **Real stock at Kendras.** Get stock from the PMBI/Kendra billing software instead of manual pings.
4. **Pharmacist review.** Add pharmacist review of the lock tables and a PMBI price feed.
5. **Field test.** Pilot with Lucknow Jan Aushadhi stores, then roll out district by district. /shortage already covers all 75 districts.

### 8.5 Avoid claiming
- Savings in ₹ crore for the whole state (we have no adoption data).
- "Every medicine is available."
- "PM-JAY pays for your medicine at the shop."
- "No other app exists."

---

## 9. Rubric map

| Criterion | Weight | Evidence to show |
|---|---|---|
| Outcome against the use case | 20% | Section 8.1 savings, 57%/69% coverage, ₹0 option, live stock + hold |
| Technical execution & architecture | 20% | Architecture diagram; AI reads / code decides; PostGIS; sealed tickets; waves + planner; 0.4–11 ms queries |
| Working solution | 20% | Live run: photo → matches → prices → nearby → search → DK token → store collects → /shortage |
| Innovation | 15% | Whole-prescription stock search with a split-pickup planner; shrinkage-scored shortage ranking; symptom-icon confirmation for fuzzy matches |
| Scalability & path to production | 15% | Section 8.4; ₹0.18/visit estimate; 75 districts already loaded; stateless tickets |
| Responsible AI | 10% | 0 dangerous; 284-salt locks; banned FDCs; voice from templates only; no login or image stored; e-Sanjeevani fallback; limits stated openly |

---

## 10. Weak spots and prepared answers

| # | Weak spot | Prepared answer |
|---|---|---|
| W1 | The benchmark uses synthetic images | "Yes, 17 synthetic images, so it's an upper bound. That's why the design doesn't trust the AI: every line is confirmed by DB matching, fuzzy hits need a symptom confirmation, and high-risk drugs are locked whatever the AI reads." |
| W2 | Brand data is 2–3 years old (public GitHub dataset); 4 of 10 prices drifted in a spot check | "Brand prices only rank the L3 option. JA and free-drug data come from current government lists (PMBI Dec 2026, NPPA Mar 2026). In production we'd add a PMBI/NPPA feed." |
| W3 | No pharmacist reviewed the rules | "The lock tables come from official lists (CDSCO, NLEM, Schedule H1/X). A pharmacist review is step 4 of our production plan." |
| W4 | Hosted in Singapore | "Free-tier choice for the hackathon. Stock Postgres, so it moves to NIC MeghRaj without code changes." |
| W5 | Store replies and WhatsApp are simulated in the demo | Say it plainly on screen: "store screen simulated by a teammate". |
| W6 | Location accuracy: only ~20% of Kendras are shop-exact; village govt pins are a median 5.4 km off | "We show the distance and the 'exact' or 'approximate' label; the store confirms by replying." 51 exact Kendras lie within 10 km of IIIT Lucknow. |
| W7 | Jan Aushadhi stock is unreliable | "That's exactly why we ping stock before you travel, and why /shortage reports it upward." |
| W8 | "Are generics safe?" | WHO-GMP suppliers, NABL testing of every batch (PIB). We never change the salt or strength, and we lock narrow-therapeutic drugs. |
| W9 | Awareness numbers are local studies | Say "local studies show". |
| W10 | Combinations of 3+ salts are truncated in matching | "Those lines go to 'not found / ask', never to a wrong switch." |
| W11 | Doctors may object | "We don't change the prescription; same salt, same strength. Locked drugs say ask your doctor. e-Sanjeevani is one tap away." |
| W12 | Pre-built rule | Built on site: the app code (patient flow, store screen, waves, planner, push, /shortage). Prep (3–7 Dec): data cleaning, rule tables, AI harness. Say this on screen. |
| W13 | AI cost / vendor | $0.014 for 34 calls; there is a failover chain, and OpenAI can be swapped in through the same harness. |
| W14 | Privacy | No account, name or image is stored; the ticket is sealed; push and phone are opt-in. DPDP obligations apply from May 2027 and we're aligned. |
| W15 | "News numbers" (NHA 2023-24, UP 63.7%, Kendra counts, TRAI) | Use the [P] numbers on slides where possible. Keep [N] numbers as "reported". |

---

## 11. Suggested video beats (≈4 min; the rubric asks for overview + architecture + demo)

| Time | Beat | On screen |
|---|---|---|
| 0:00–0:30 | Problem: a UP family, a brand prescription, OOPE facts (60% of outpatient spending is medicines; UP 63.7%) | Stats overlay, prescription photo |
| 0:30–0:50 | Insight: the cheap or free option exists, but the patient can't see it or find stock | JA 20k Kendras, NHM free drugs, CAG stock-outs |
| 0:50–2:40 | **Demo**: photo → Hindi read → matched salt → ₹0 / JA / cheapest → Thyronorm locked → nearby → prescription search waves → store accepts → DK token → collected | Live app, phone frame |
| 2:40–3:10 | /shortage: Bahraich metformin rising, Gorakhpur levothyroxine at the top | Dashboard (label "demo data") |
| 3:10–3:40 | Architecture: AI reads / code decides, Neon + PostGIS, waves, push, safety locks | `DavaKavach_Architecture.png` |
| 3:40–4:00 | Impact + path: ₹3,700/yr per chronic patient, 69% coverage, MeghRaj + DVDMS + pilot | Closing card, team |

---

## 12. Sources

**Primary**
- PIB, NHA 2021-22: https://pib.gov.in/PressReleasePage.aspx?PRID=2058791
- MoHFW press note: https://mohfw.gov.in/press-info/7979
- Ambade et al., JAMA Netw Open 2022: https://pmc.ncbi.nlm.nih.gov/articles/PMC9107026
- BMJ Open 2018, impoverishment from medicines: https://pmc.ncbi.nlm.nih.gov/articles/PMC5988077
- Antimicrobial brand price variation: https://pmc.ncbi.nlm.nih.gov/articles/PMC11322407
- Prescription legibility: https://pmc.ncbi.nlm.nih.gov/articles/PMC3562966
- JA awareness among doctors and students: https://pmc.ncbi.nlm.nih.gov/articles/PMC8140226/
- JA awareness, Mysore: https://www.ijcmph.com/index.php/ijcmph/article/view/14931
- JA availability, Maharashtra: https://pmc.ncbi.nlm.nih.gov/articles/PMC9107149
- PIB, JA quality and stock monitoring: https://www.pib.gov.in/PressReleasePage.aspx?PRID=2202997
- PIB, Sugam app: https://pib.gov.in/PressReleasePage.aspx?PRID=1583141
- CAG Report No. 8 of 2024 (UP), drug availability chapter: https://cag.gov.in/uploads/download_audit_report/2024/H-CHAPTER-IV-Availability-of-drugs,-medicines,-Equipment-and-other-Consumables-067640dd62801a8.44640334.pdf
- CDSCO, 156 prohibited FDCs: https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadNewsFiles/List%20of%20Prohibited%20FDC%20drugs_%20156%20FDCs_%20dated%2002.08.2024.pdf
- DPDP Rules 2025 (PIB): https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf
- NPPA NLEM Compendium 2026 (S.O. 1581/1582(E)), and the PMBI product and Kendra lists, as loaded in the repo (`docs/davakavach-database.md`)

**News / aggregator (say "reported")**
- NHA 2023-24: https://www.etvbharat.com/en/health/india-health-spending-triples-out-of-pocket-spending-drops-national-health-accounts-enn26111503534
- UP OOPE 63.7%: https://theprint.in/india/up-kerala-have-highest-out-of-pocket-health-costs-inpatient-care-lions-share-of-national-spend/2285844
- WHO, 55 M impoverished: https://downtoearth.org.in/news/health/amp/india-s-persistently-high-out-of-pocket-health-expenditure-continues-to-push-people-into-poverty-85070
- JA 20,149 Kendras / ₹45,000 cr: https://ianslive.in/jan-aushadhi-scheme-saves-citizens-rs-45000-crore-in-12-years-govt--20260724143347 , https://ddindia.co.in/2026/07/over-20000-jan-aushadhi-kendras-operational-across-india-govt-targets-25000-by-march-2027/
- UP 4,226 Kendras: https://www.drishtiias.com/state-pcs-current-affairs/uttar-pradesh-leads-india-with-4226-operational-jan-aushadhi-kendras
- NMC generic rule on hold: https://theprint.in/india/amid-row-over-generic-drug-prescription-rule-nmc-puts-new-conduct-norms-for-doctors-on-hold/1729315
- DPCO launch-price rules / CCI 292 brands: https://medicaldialogues.in/news/industry/pharma/same-drug-different-brand-different-mrp-centre-explains-pricing-rules-under-dpco-177239
- e-Sanjeevani 50 cr: https://newsonair.gov.in/esanjeevani-achieves-milestone-of-50-cr-teleconsultations-from-across-the-country/
- Ayushman 50 cr cards: https://swarajyamag.com/health/ayushman-bharat-crosses-50-crore-cards-milestone-extends-cashless-hospitalisation-access-across-all-36-states-and-uts
- AI Kaushal organisers: https://www.devdiscourse.com/article/business/4005946-inmobi-uttar-pradesh-government-launch-ai-kaushal-hackathon-2026-registrations-open-until-november-20

**Ours (repo)**
- `docs/davakavach-database.md`, `docs/OFFICIAL_SUBMISSION_26NOV.md`, `docs/SHORTAGE_DASHBOARD_README.md`, `davakavach-ai/results/gemini_gemini-3.5-flash-lite_20261206-1706/score.md`, `davakavach-api/backend-contract-and-build-plan.md`, `davakavach-db/sql/012_prescription_search.sql`, `docs/diagrams/*.png`
