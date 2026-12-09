# DavaKavach (दवा-कवच): demo video script (v5, real prescription)

**Use Case: Affordable Medicine Discovery** · AI Kaushal Hackathon 2026 · Team Nirvana

v5 = v4 (future scope, recalculated cost, "One tap asks Kendras" kept) **plus the patient demo run on a real dental prescription** (Augmentin 625, Enzoflam, Pan-D 40, Hexigel gum paint). v4 is kept as `demo-video-script-v4.md`. Voice: vidIQ "Daniel – Steady Broadcaster". No music; SFX on a separate track. Store, stock and dashboard data labelled "Simulated".

## What changes from the current 4:51 video

| | Change | Scene | Length |
|---|---|---|---|
| 🔁 | Real prescription replaces the sample prop (Telma / Rosuvas / Thyronorm). The app's black curtain, pulled down from the top, covers the whole header: clinic logo, patient name, age and date. The app opens the photo with the curtain already at 18 %, so the name is hidden from the first frame; the finger then pulls it to ~24 %. Every frame that shows this prescription (Problem scene too) shows it curtained. Footer contacts and the doctor's signature are blurred separately, with a small "clinic details blurred for this video" note. | Problem, Photo | 0 |
| ✏️ | Photo scene: curtain pulled from 18 % to 24 %; VO says truthfully what the code does (below). Every screen copied from the live app (davakavach.vercel.app, walked 9 Dec with this photo). | Photo | ≈ 0 s |
| ✏️ | Safety scene, as the live app does it: Pan-D asks for the full name → patient types "Pan-D Capsule PR" from the strip → 83 % cheaper. Enzoflam offers only other Enzoflam versions → patient taps "not sure" → e-Sanjeevani doctor note (this brings the e-Sanjeevani beat back). High-risk rule kept as one spoken line. | Safety | +4 s |
| ✏️ | Plan scene: the live app's two plans (cheapest: ₹85 with free antibiotic; confirmed DK token for 2 Jan Aushadhi medicines). No percentages spoken (see app issue 2). "One tap asks Kendras…" kept (existing audio). | Plan | −3.5 s |
| ✏️ | Kendra counter + token: the held medicines become the two real Jan Aushadhi items. Token VO loses "and the legal price limit" (no NPPA ceiling applies to these two); cut from existing audio. | Kendra, Token | −1.5 s |
| ✏️ | Impact: this prescription ₹485 → ₹85 (the app's own scope: the 3 identified medicines) replaces the Telma + Rosuvas yearly story, plus an **average**: the Jan Aushadhi version is a median **~70 % cheaper** across 1,024 medicines in our catalogue (in line with the official 50–80 %). | Impact | +4 s |
| ➕ | **What's next** scene (from v4) | before Close | +25 s |
| ✏️ | Cost scene with the recalculated full-visit cost + small source line (from v4, Appendix F) | Cost | ≈ 0 s |
| ✂️ | v4 cuts kept: Problem "And often a free…", Impact "A state rollout…", Evidence fallback lines | | −21 s |

**Length:** ≈ 4:58–5:00, under 5:00 (pauses between lines get tightened if the real voice runs long). **vidIQ cost:** one call for all new lines, 1,813 characters = **56 credits** (65 left → 9 after). Nothing else is re-voiced.

### Privacy: what the code actually does (branch `feat/hardened-matcher-and-plan`)
- `web/components/RxPhotoCapture.tsx`: the user drags a black curtain down from the top of the photo (0–60 %). Before upload, the photo is redrawn on a canvas **on the phone** and the curtain is painted in as solid black pixels (`fillRect`), so the covered part is gone from the file that is sent. The original photo stays on the phone.
- `web/app/api/read/route.ts`: the masked photo is sent to Gemini once (read twice), held only in memory, overwritten with zeros right after reading (`imageBuf.fill(0)`), and never saved.
- **Truthful wording:** "name, age and date never leave the phone" ✅. "The photo never leaves the phone" ❌ (the masked photo is uploaded). The curtain covers only a top band; on this prescription the clinic header, name, age and date sit in the top ~18 %; the curtain starts at 18 % by default (`useState(18)`) and pulling it to ~24 % covers them with margin. The clinic footer and signature at the bottom are **not** covered by the app; we blur them in the video only.

## Part A: scenes and voiceover

### The problem · ~19.5 s
**Visual:** Stat cards (⅔ OOPE, ₹30 of ₹100, 14×), the real prescription with the top blacked out by the curtain and the footer blurred.

> In Uttar Pradesh, about two-thirds of health spending comes straight out of people's own pockets, and around thirty rupees of every hundred goes on medicines. The same medicine can cost up to fourteen times more, depending only on the brand. Patients just don't know it.

### Why it happens · ~12.8 s
> Doctors write brand names. Free government medicine lists sit in separate PDFs. Even among Jan Aushadhi customers, only twenty-one percent knew the official app.

### The solution in one line · ~20.6 s
> DavaKavach turns one prescription photo into an answer for every medicine, in Hindi or English. Free at a government facility first, then the same medicine at a Jan Aushadhi Kendra, then an identical cheaper brand. Our rule: AI reads, code decides.

### Patient · photo to three levels · ~25 s [REWORDED, matches live app]
**Visual (as on davakavach.vercel.app/scan, checked 9 Dec):** Hindi home → "पर्ची या दवा की फ़ोटो लें" → photo opens with "🔒 काला पर्दा: ऊपर से 18% ढका" → finger pulls it to 24 % (clinic header, name, age, date blacked out) → "🔒 मरीज़ का नाम ढका गया (अपलोड नहीं होगा)" → "✨ पर्चा पढ़ें" → "4 दवाएँ मिलीं · ✓ दोनों रीडिंग मेल खाईं" (live read took ~3 s) → Augmentin card: स्तर 1 ₹0 (DH, SDH) · स्तर 2 जन औषधि ₹57.85 / 6, ~57 % सस्ता · स्तर 3 Ozimentin LB ₹35 · "Schedule H: अपनी असली पर्ची साथ लाएँ".

> The patient photographs a real prescription and drags a privacy curtain over their name, age and date. It's painted onto the photo on the phone, so those details never leave it, and the photo is never stored. Each medicine is matched on exact salt, strength, form and release. Augmentin 625 is free at the district hospital, or fifty-seven percent cheaper at Jan Aushadhi.

### Safety · ~21 s [REWORDED, matches live app]
**Visual:** Enzoflam amber "कई दवाएँ हैं — लेबल जाँचें" with three options that are *not* the prescribed one → tap "❓ पक्का नहीं (डॉक्टर से पूछें)" → e-Sanjeevani note card. Pan-D amber "पर्ची से दवा का पूरा नाम पढ़कर लिखें" → tap ✏️ बदलें → type "Pan-D Capsule PR" from the strip → green "जन औषधि पर 83% बचत (₹22.69)". Hexigel amber "यूपी सरकारी सूची में शामिल — काउंटर पर पक्का करें". Chip row: "Thyroid · blood thinner · heart · seizure = never switched (284 salts)".

> Pan-D and Enzoflam aren't certain, so the app won't pick. Typing Pan-D from the strip matches the slow-release capsule, eighty-three percent cheaper at Jan Aushadhi. For Enzoflam, the patient taps 'not sure', and the app writes a note for a free e-Sanjeevani doctor. Thyroid, blood-thinner, heart and seizure medicines are never switched.

### Patient · plan and request · ~14 s [REWORDED]
**Visual:** Plan page: "प्लान 1: सबसे सस्ता · ₹485 → ₹85" (free Augmentin at govt hospital + Pan-D Jan Aushadhi + Hexigel) / "प्लान 2: पक्का प्लान (DK टोकन) · 2 दवाएँ" → book → radar 2 → 5 → 10 km.

> The patient picks a plan: the antibiotic free at the district hospital plus Jan Aushadhi, or a confirmed Jan Aushadhi pickup with a token. One tap asks Kendras within two kilometres, then five, then ten. *(last sentence = existing audio)*

### Kendra · pharmacist counter · ~22.3 s (VO unchanged)
**Visual:** Request lists "Amoxycillin 500 + Clavulanate 125 tab · 2 packs of 6" and "Pantoprazole 40 + Domperidone 30 cap · 1 pack of 10" (Simulated store).

> On the Kendra side, staff sign in from a private link with a store ID and PIN. A request arrives with a chime and a phone alert. The pharmacist marks each medicine in stock or not, with pack counts. The closest complete offer wins, the medicines are held for two hours, and at pickup the token is checked and marked collected.

### Patient · token + voice guide · ~12.5 s
> The patient gets a pickup token with directions, and a voice guide in Hindi or English explains where to go and what to carry: the token and the original prescription. ~~and the legal price limit~~

### Health Department · shortage map · ~24.2 s (unchanged)
### System design (HLD) · ~34.4 s (unchanged)
### Evidence · ~21.8 s (unchanged from the 4:51 video, v4 cut kept)
> The boundary is strict: the vision model only returns fixed fields, read twice, and if the two reads disagree on strength, that line stops. On a thousand sampled test cases, it was right ninety-one percent of the time, with zero unsafe matches, in about a third of a second.

### Cost and scale · ~20 s (v4)
**Visual + small source line:** as in v4 (Appendix F).

> One full visit costs about one rupee forty: thirty-four paise to read the photo, and about a rupee for the AI voice guide. With the phone's own voice, it's under forty paise. An average Jan Aushadhi visit saves about one hundred and eighty-five rupees, so one switch in every hundred and thirty searches pays for the whole system.

### Impact · ~23 s [first lines REWORDED]
**Visual:** ₹485 brand (3 identified medicines) → ₹85 with free antibiotic + Jan Aushadhi; then a distribution bar "Median saving ~70 % · middle half 55–79 % · 1,024 medicines". Small source line "Brand MRPs: catalogue 2024 · Jan Aushadhi: PMBI product list 2026 · official range 50–80 %: PIB, 7 Mar 2026".

> For this prescription, four hundred and eighty-five rupees of branded medicine drops to about eighty-five, with the free antibiotic and Jan Aushadhi. Across a thousand medicines in our catalogue, the Jan Aushadhi version is typically about seventy percent cheaper. *(rest of the Impact scene unchanged)*

### What's next · ~25 s (v4)
> What's next. Reading and voice move to Indian models, like BharatGen's Patram, Sarvam Vision and Bhashini, on government cloud. A medicine we don't know triggers a background search of pharmacy sites; when two agree on the price, a pharmacist approves it, so the catalogue keeps growing. Live Jan Aushadhi inventory powers holds and token checks, and the same backend runs on WhatsApp.

### Close · 6 s (unchanged)
> DavaKavach. The right medicine, at the right price, close to home.

## Trade-offs of using this prescription
1. **No locked-drug moment.** None of the four is high-risk, so there's no Thyronorm lock card. The rule stays as one spoken line + chips. The e-Sanjeevani note still appears, from Enzoflam's "not sure". Two *real* refusals (Pan-D, Enzoflam) show "never guesses".
2. **Smaller, one-time saving.** A 5-day acute course saves ₹400, not ₹10,700 a year. The average fills the gap: a median ~70 % saving across 1,024 medicines (Appendix G), and ≈ ₹185 per Jan Aushadhi visit (Cost scene, PIB-derived).
3. **One extra step for Pan-D** (type the name from the strip). Honest, shows the safety rule, adds ~3 s of UI.
4. **Enzoflam gets no cheaper option** (diclofenac salt form not stated in our data → no switch by design), and Hexigel only gets an amber "may be free at CHC/PHC" hint.
5. Kundu confirmed (9 Dec) that Gemini reads all four lines of this photo in the app.
6. Brand MRPs come from the 2024 catalogue; Jan Aushadhi prices from the 2026 PMBI list. Re-check Augmentin / Pan-D MRPs before recording.

## Live app check (davakavach.vercel.app, 9 Dec, 9:55 AM IST)
Walked on a phone-sized browser with this photo (top 24 % blacked out before upload, so no patient details were sent). Matches the script: curtain default 18 % + slider to 60 %, "नाम ढका गया (अपलोड नहीं होगा)", both reads agreed (Gemini 3.5 Flash-Lite, ~3 s), Augmentin / Pan-D / Hexigel results and prices exactly as in Appendix G.

**App issues seen (the video shows the idealized version; worth fixing before judging):**
1. Pan-D picker offers T Pan 40, M-Pan D 10/40 and Baralgan D 40, not the real Pan-D capsule; Enzoflam picker offers SP / SV / TP, not plain Enzoflam. Picking any of them would be a wrong medicine; the safe path is ✏️ बदलें or "पक्का नहीं".
2. Plan numbers don't add up: header "₹485 market, save up to ₹223", Plan 1 "₹286 → ₹85, 78 % कम", Plan 2 ₹143 counts one 6-tablet Augmentin pack for a 10-tablet course. The video uses ₹485 → ₹85 (free Augmentin + JA Pan-D ₹22.69 + Hexigel ₹62.50) and no plan percentages.
3. Enzoflam's e-Sanjeevani note on the results page has English placeholders ("my medicines", "this medicine", "uncertain medicine match"); the plan page note is fine.
4. Home says "हिंदी, भोजपुरी, अवधी या अंग्रेज़ी में बोलें"; the agreed scope is Hindi + English (video keeps Hindi + English).
5. Not re-walked live: Kendra hold, token, voice guide (that would send hold requests to real Kendras). Those scenes stay as built.

## Appendix G: matcher output for this prescription (branch 34efea9, local PGlite copy of the DB, 9 Dec)

| Line as written | Result | Jan Aushadhi | Other levels | Pack math (Rx course) |
|---|---|---|---|---|
| Tab. Augmentin 625mg (1-0-1 × 5 d = 10 tab) | ✅ matched: amoxicillin 500 + clavulanic acid 125, tablet; Schedule H; hold allowed | #39, ₹57.85 / 6 tab (57% less per tab) | L1 **₹0 exact at DH / SDH**; cheaper brands e.g. Ozimentin LB ₹35 / 6 | Brand ₹223.42 / 10 → JA 2 × ₹57.85 = ₹115.70 |
| Tab. Enzoflam (1-0-1 × 5 d) | ⚠️ ambiguous: "several versions, check the label"; even with the full label it does not switch (diclofenac salt form unspecified) | none | none | ₹152 / 10, as written |
| Tab. Pan-D 40mg (1-0-0 × 5 d) | ⚠️ ambiguous (Pan-D exists only as capsule PR). After the strip label "Pan-D Capsule PR": ✅ domperidone 30 + pantoprazole 40, capsule SR, hold allowed | #465, ₹22.69 / 10 (83% less) | cheaper brands e.g. Pantoride-DSR ₹24 / 10 | Brand ₹199 / 15 → JA ₹22.69 |
| Hexigel gum paint | ✅ chlorhexidine 1% gel (photo source); typed "Hexigel gum paint" → asks to check label | none | L1 amber hint: on UP free list at CHC/PHC/SHC, confirm at counter | ₹62.50 / 15 g |

**Average saving (catalogue, 9 Dec):** for every salt_key that has both a Jan Aushadhi product and branded products (1,024), saving = 1 − (cheapest JA price per unit ÷ median brand price per unit). Median **69 %**, middle half 55–79 %; the JA version is cheaper for 99 %. Data: `brands_pg.csv` (2024 MRPs) and `ja_products_pg.csv` (PMBI list 2026). Matches the official "50–80 % below branded" ([PIB backgrounder, 7 Mar 2026](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2026/mar/doc202637814101.pdf)). Per visit: ≈ ₹185 (₹37,200 crore saved FY22–FY26 ÷ 11 lakh visits/day × 365 × 5, [PIB 11 Aug 2026](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2297568); derived).

**Totals used in the video (the app's scope, 3 identified medicines, per pack):** brands ₹223.42 + ₹199 + ₹62.50 = ₹484.92 → free Augmentin + JA Pan-D ₹22.69 + Hexigel ₹62.50 = **₹85.19** (82 % less). For the full 10-tablet course at Jan Aushadhi instead of free: 2 × ₹57.85 + ₹22.69 + ₹62.50 = ₹200.89. Enzoflam (₹152) is bought as written either way.

## Part C: future-scope facts (checked 9 Dec 2026)
- **BharatGen Patram 1.5** (IndiaAI Mission, Nov 2026): 7B vision-language model, open weights, reads messy handwritten documents → self-host on NIC MeghRaj for prescription reading. [TechEnclave](https://techenclave.com/news/items/bharatgen-releases-patram-1-5-document-ai-model-with-open-weights), [Business Today](https://www.businesstoday.in/technology/story/bharatgen-launches-patram-1-5-a-made-in-india-ai-model-that-can-read-messy-handwritten-documents-569849-2026-11-26)
- **Sarvam Vision 2.1** (Sep 2026): Indic OCR / document AI, 22 languages, reported ahead of Gemini and GPT on Indic OCR; API + AWS Marketplace. [Sarvam](https://www.sarvam.ai/blogs/sarvam-vision-2-1), [AIM](https://analyticsindiamag.com/ai-news/sarvam-vision-beats-gemini-gpt-on-indic-ocr-across-22-indian-languages)
- **Bhashini VoicERA** (MeitY, Feb 2026): open-source voice stack, 700+ dialects, national infrastructure → voice input + voice guide. [Digital India](https://www.digitalindia.gov.in/press_release/voicera-launched-on-bhashini-national-infrastructure-at-india-ai-impact-summit-2026/)
- **AI4Bharat / Bodhan AI** (IIT Madras, Sep 2026): four open models for OCR, translation, speech → open fallback. [Analytics Vidhya](https://www.analyticsvidhya.com/blog/2026/09/bodhan-ai-indic-models/). **BharatGen Param 17B** for text normalisation. [Enterprise IT World](https://www.enterpriseitworld.com/bharatgen-launches-17b-multilingual-sovereign-ai-model/)
- Self-growing catalogue rule (same as the 6 Dec design): web search is for an unknown medicine's existence and MRP only, never for a substitution; 2 of 4–5 marketplaces must agree; nothing enters the DB without pharmacist approval.

Appendices A–E (cost, scale, engineering defence, criteria, sources) are unchanged: see `demo-video-script-v3.md`.

## Appendix F: cost of one full patient visit (recalculated 9 Dec 2026, branch feat/hardened-matcher-and-plan)

**Flow counted:** photo → double read → match (code) → plan → hold request to Kendras → token → AI voice guide played once. Typed or spoken names use the deterministic normaliser (0 tokens); the symptom check is code; the patient app is the PWA (no WhatsApp in this flow).

| Step | What runs | Calculation | ₹ |
|---|---|---|---|
| Photo read | 2 × Gemini 3.5 Flash-Lite calls (`web/lib/ai/read.ts`, `GEMINI_READ_MODEL` set to flash-lite) | median 2,358 input + 442 output tokens per call incl. thinking (34 measured calls, `davakavach-ai/results/…flash-lite…/raw`) × $0.30 / $2.50 per 1M = $0.00362 | **0.34** |
| AI voice guide | `/api/plan/voice` → Gemini TTS (`gemini-3.8-flash-lite-tts` has no published price, so priced at the fallback `gemini-2.5-flash-preview-tts`) | ~180 text tokens × $0.50/1M + ~45 s audio × 25 tokens/s = 1,125 tokens × $10/1M = $0.01134 | **1.05** |
| Hosting | Vercel Fluid compute, sin1: ~40 invocations (incl. hold polling), ~1.5 s active CPU, ~25 GB-s memory | 1.5/3600 × $0.160 + 25/3600 × $0.0133 + 40 × $0.60/1M = $0.00018 | **0.02** |
| Database | Neon, 2 CU always on for UP scale | ≈ $324/month ÷ 30 lakh visits | **0.01** |
| **Total, AI voice guide** | | | **≈ 1.41** |
| **Total, phone's own voice** (browser speech, free; the app's fallback) | | | **≈ 0.36** |

FX ₹92.69/$ (RBI reference rate, 7 Dec 2026). Prices: Gemini TTS, Gemini 3.x and grounding from [ai.google.dev/gemini-api/docs/pricing](https://ai.google.dev/gemini-api/docs/pricing); Gemini 3.5 Flash-Lite is not on Google's page as of 9 Dec, so its $0.30 / $2.50 list price is from [OpenRouter](https://openrouter.ai/models/google/gemini-3.5-flash-lite-20260721) / [Vercel AI Gateway](https://vercel.com/ai-gateway/models/gemini-3.5-flash-lite) ⚠️; Vercel from [vercel.com/docs/functions/usage-and-pricing](https://vercel.com/docs/functions/usage-and-pricing); Neon from [neon.com/pricing](https://neon.com/pricing). The 45 s voice-guide length is an estimate for a 3-medicine plan; audio is cached per plan, so replays cost nothing.

**Scale (30 days):** UP-wide 1 lakh visits/day → ≈ ₹42 lakh/month with the AI voice for everyone, ≈ ₹11 lakh with phone voice. **Break-even:** ₹185 saved per Jan Aushadhi visit (derived, Appendix A) ÷ ₹1.41 ≈ 1 switch in 131 searches (≈ 1 in 514 with phone voice).

**Not in the per-visit cost:**
- WhatsApp channel: ~6 messages per visit; 1,000 free service messages per number per month, then charged per message (India, from 1 Oct 2026) ([Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)). At ₹0.115 a message that adds ≈ ₹0.69 a visit.
- Future catalogue growth (web search for an unknown medicine): grounding is 5,000 prompts/month free on Gemini 3, then $14 per 1,000 search queries. At ~5 queries per lookup that's ≈ ₹6.5 once per new medicine, not per visit.

**What changed vs v3:** v3's ₹0.45 assumed the browser voice guide and averaged WhatsApp in. The branch actually calls Gemini TTS for the voice guide by default, and TTS is the biggest single cost. A cheaper option: keep browser speech as the default and use AI voice only on request, which brings it to ≈ ₹0.36.
