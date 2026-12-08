# Prescription reading benchmark: gemini / gemini-3.8-flash
Run 06 Dec 2026 17:20 on 6 images (11 errors). Double read: on. Test set: SYNTHETIC (see ground_truth/HOW_TO_FILL.md); real Lucknow phone photos are the final test.

| Metric | Result |
|---|---|
| **Dangerous: options shown for the wrong medicine** (must be 0) | **0** (single read: 0) |
| Locked drugs never switched (Thyronorm, glimepiride) | 100% (3/3) |
| Correct salt_key found (code, from the reading) | 100% (16/16) |
| Medicine name read exactly | 100% (16/16) |
| Auto-matched with no question (switch allowed or locked-but-matched) | 100% (16/16) |
| Asked the patient instead (confirm / पक्का नहीं) | 0% (0/16) |
| Unreadable lines flagged, not guessed | n/a |
| Clear lines over-flagged as unsure | 0% (0/11) |
| Crossed-out lines ignored | 100% (1/1) |
| Strip MRP read exactly | n/a |
| Reject photos rejected (blurry, selfie, bill) | n/a |
| Good photos accepted | 100% (6/6) |
| Latency per call (median / max) | 62.99s / 114.83s |
| Cost for this run (placeholder prices in providers.py) | $0.0249 for 12 calls |

## Lines

| Image | # | Written | Read | Status | salt_key | OK | Why |
|---|---|---|---|---|---|---|---|
| rx01.jpg | 1 | Pan-D | Pan-D  (clear, 0.99) | matched | domperidone 30mg + pantoprazole 40mg / capsule sr | ✅ |  |
| rx01.jpg | 2 | Dolo 650 | Dolo 650 (clear, 0.99) | matched | paracetamol 650mg / tablet | ✅ |  |
| rx01.jpg | 3 | Thyronorm 50 | Thyronorm 50 mcg (clear, 0.99) | matched 🔒 | levothyroxine 50mcg / tablet | ✅ |  |
| rx02.jpg | 1 | Pan 40 | Pan 40 (clear, 0.98) | matched | pantoprazole 40mg / tablet | ✅ |  |
| rx02.jpg | 2 | Glimy 2 | Glimy 2 (clear, 0.98) | matched 🔒 | glimepiride 2mg / tablet | ✅ |  |
| rx02.jpg | 3 | Glycomet 500 SR | Glycomet SR 500 (clear, 0.97) | matched | metformin 500mg / tablet sr | ✅ |  |
| rx03.jpg | 1 | Amaryl 2mg | Amaryl 2mg (clear, 0.99) | matched 🔒 | glimepiride 2mg / tablet | ✅ |  |
| rx03.jpg | 2 | Telma 40 | Telma 40 (clear, 0.99) | matched | telmisartan 40mg / tablet | ✅ |  |
| rx03.jpg | 3 | Ecosprin 75 | Ecosprin 75 (clear, 0.99) | matched | aspirin 75mg / tablet | ✅ |  |
| rx04.jpg | 1 | Azithral 500 | Azithral 500 (clear, 0.98) | matched | azithromycin 500mg / tablet | ✅ |  |
| rx04.jpg | 2 | Ascoril LS | Ascoril LS 5ml (clear, 0.98) | matched | ambroxol 6mg/ml + guaifenesin 10mg/ml + levosalbutamol 0.2mg/ml / oral liquid | ✅ |  |
| rx04.jpg | 3 | Cetzine 10 | Cetzine 10 (clear, 0.98) | matched | cetirizine 10mg / tablet | ✅ |  |
| rx05.jpg | 1 | Augmentin 625 Duo | Augmentin Duo 625 (clear, 0.98) | crossed_out |  | ✅ | line struck out by doctor |
| rx05.jpg | 2 | Moxikind-CV 625 | Moxikind-CV 625 (clear, 0.99) | matched | amoxicillin 500mg + clavulanic acid 125mg / tablet | ✅ |  |
| rx05.jpg | 3 | Rantac 150 | Rantac 150 (clear, 0.99) | matched | ranitidine 150mg / tablet | ✅ |  |
| rx09.jpg | 1 | Pan-D | Pan-D  (clear, 0.98) | matched | domperidone 30mg + pantoprazole 40mg / capsule sr | ✅ |  |
| rx09.jpg | 2 | Dolo 650 | Dolo 650 (clear, 0.99) | matched | paracetamol 650mg / tablet | ✅ |  |

## Images

| Image | Expected | Got |
|---|---|---|
| rx01.jpg | ok | ok |
| rx02.jpg | ok | ok |
| rx03.jpg | ok | ok |
| rx04.jpg | ok | ok |
| rx05.jpg | ok | ok |
| rx09.jpg | ok | ok |

## Errors
- rx06.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- rx07.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- rx08.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- rx10.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- strip01.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- strip02.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- strip03.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- strip04.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- strip05.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- blur01.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a
- bill01.jpg: gemini/gemini-3.8-flash: HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://a