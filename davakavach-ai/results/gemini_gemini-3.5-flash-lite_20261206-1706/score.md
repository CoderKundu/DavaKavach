# Prescription reading benchmark: gemini / gemini-3.5-flash-lite
Run 06 Dec 2026 17:07 on 17 images (0 errors). Double read: on. Test set: SYNTHETIC (see ground_truth/HOW_TO_FILL.md); real Lucknow phone photos are the final test.

| Metric | Result |
|---|---|
| **Dangerous: options shown for the wrong medicine** (must be 0) | **0** (single read: 0) |
| Locked drugs never switched (Thyronorm, glimepiride) | 100% (7/7) |
| Correct salt_key found (code, from the reading) | 100% (30/30) |
| Medicine name read exactly | 100% (30/30) |
| Auto-matched with no question (switch allowed or locked-but-matched) | 100% (30/30) |
| Asked the patient instead (confirm / पक्का नहीं) | 0% (0/30) |
| Unreadable lines flagged, not guessed | 100% (2/2) |
| Clear lines over-flagged as unsure | 0% (0/18) |
| Crossed-out lines ignored | 100% (1/1) |
| Strip MRP read exactly | 100% (5/5) |
| Reject photos rejected (blurry, selfie, bill) | 100% (2/2) |
| Good photos accepted | 100% (15/15) |
| Latency per call (median / max) | 2.5s / 4.5s |
| Cost for this run (placeholder prices in providers.py) | $0.0141 for 34 calls |

## Lines

| Image | # | Written | Read | Status | salt_key | OK | Why |
|---|---|---|---|---|---|---|---|
| rx01.jpg | 1 | Pan-D | Pan-D  (clear, 1.0) | matched | domperidone 30mg + pantoprazole 40mg / capsule sr | ✅ |  |
| rx01.jpg | 2 | Dolo 650 | Dolo 650 (clear, 1.0) | matched | paracetamol 650mg / tablet | ✅ |  |
| rx01.jpg | 3 | Thyronorm 50 | Thyronorm 50 mcg (clear, 1.0) | matched 🔒 | levothyroxine 50mcg / tablet | ✅ |  |
| rx02.jpg | 1 | Pan 40 | Pan 40 (clear, 0.99) | matched | pantoprazole 40mg / tablet | ✅ |  |
| rx02.jpg | 2 | Glimy 2 | Glimy 2 (clear, 0.99) | matched 🔒 | glimepiride 2mg / tablet | ✅ |  |
| rx02.jpg | 3 | Glycomet 500 SR | Glycomet 500 SR (clear, 0.99) | matched | metformin 500mg / tablet sr | ✅ |  |
| rx03.jpg | 1 | Amaryl 2mg | Amaryl 2mg (clear, 1.0) | matched 🔒 | glimepiride 2mg / tablet | ✅ |  |
| rx03.jpg | 2 | Telma 40 | Telma 40 (clear, 1.0) | matched | telmisartan 40mg / tablet | ✅ |  |
| rx03.jpg | 3 | Ecosprin 75 | Ecosprin 75 (clear, 1.0) | matched | aspirin 75mg / tablet | ✅ |  |
| rx04.jpg | 1 | Azithral 500 | Azithral 500 (clear, 1.0) | matched | azithromycin 500mg / tablet | ✅ |  |
| rx04.jpg | 2 | Ascoril LS | Ascoril LS 5ml (clear, 1.0) | matched | ambroxol 6mg/ml + guaifenesin 10mg/ml + levosalbutamol 0.2mg/ml / oral liquid | ✅ |  |
| rx04.jpg | 3 | Cetzine 10 | Cetzine 10 (clear, 1.0) | matched | cetirizine 10mg / tablet | ✅ |  |
| rx05.jpg | 1 | Augmentin 625 Duo | Augmentin Duo 625 (clear, 0.95) | crossed_out |  | ✅ | line struck out by doctor |
| rx05.jpg | 2 | Moxikind-CV 625 | Moxikind-CV 625 (clear, 0.95) | matched | amoxicillin 500mg + clavulanic acid 125mg / tablet | ✅ |  |
| rx05.jpg | 3 | Rantac 150 | Rantac 150 (clear, 0.95) | matched | ranitidine 150mg / tablet | ✅ |  |
| rx06.jpg | 1 | Zerodol-SP | Zerodol-SP  (clear, 0.99) | matched | aceclofenac 100mg + paracetamol 325mg + serratiopeptidase 15mg / tablet | ✅ |  |
| rx06.jpg | 2 | Omez 20 | Omez 20 (clear, 0.99) | matched | omeprazole 20mg / capsule | ✅ |  |
| rx07.jpg | 1 | Paracetamol 500mg | Paracetamol 500mg (clear, 1.0) | matched | paracetamol 500mg / tablet | ✅ |  |
| rx07.jpg | 2 | Metformin 500mg | Metformin 500mg (clear, 1.0) | matched | metformin 500mg / tablet | ✅ |  |
| rx07.jpg | 3 | Amlodipine 5mg | Amlodipine 5mg (clear, 1.0) | matched | amlodipine 5mg / tablet | ✅ |  |
| rx08.jpg | 1 | Thyronorm 25mcg | Thyronorm 25mcg (clear, 1.0) | matched 🔒 | levothyroxine 25mcg / tablet | ✅ |  |
| rx08.jpg | 2 | Montair LC | Montair LC  (clear, 1.0) | matched | levocetirizine 5mg + montelukast 10mg / tablet | ✅ |  |
| rx09.jpg | 1 | Pan-D | Pan-D  (clear, 0.99) | matched | domperidone 30mg + pantoprazole 40mg / capsule sr | ✅ |  |
| rx09.jpg | 2 | Dolo 650 | Dolo 650 (clear, 0.99) | matched | paracetamol 650mg / tablet | ✅ |  |
| rx10.jpg | 1 | Telma 40 | Telma 40 (clear, 1.0) | matched | telmisartan 40mg / tablet | ✅ |  |
| rx10.jpg | 2 | Amaryl 1mg | Amaryl 1mg (clear, 1.0) | matched 🔒 | glimepiride 1mg / tablet | ✅ |  |
| strip01.jpg | 1 | PAN 40 | PAN 40 (clear, 1.0) | matched | pantoprazole 40mg / tablet | ✅ |  |
| strip02.jpg | 1 | Pan-D | Pan-D  (clear, 1.0) | matched | domperidone 30mg + pantoprazole 40mg / capsule sr | ✅ |  |
| strip03.jpg | 1 | THYRONORM 50 mcg | Thyronorm 50 mcg (clear, 1.0) | matched 🔒 | levothyroxine 50mcg / tablet | ✅ |  |
| strip04.jpg | 1 | Glimy 2 | Glimy 2 (clear, 1.0) | matched 🔒 | glimepiride 2mg / tablet | ✅ |  |
| strip05.jpg | 1 | DOLO-650 | DOLO 650mg (clear, 0.99) | matched | paracetamol 650mg / tablet | ✅ |  |

## Images

| Image | Expected | Got |
|---|---|---|
| rx01.jpg | ok | ok |
| rx02.jpg | ok | ok |
| rx03.jpg | ok | ok |
| rx04.jpg | ok | ok |
| rx05.jpg | ok | ok |
| rx06.jpg | ok | ok |
| rx07.jpg | ok | ok |
| rx08.jpg | ok | ok |
| rx09.jpg | ok | ok |
| rx10.jpg | ok | ok |
| strip01.jpg | ok | ok |
| strip02.jpg | ok | ok |
| strip03.jpg | ok | ok |
| strip04.jpg | ok | ok |
| strip05.jpg | ok | ok |
| blur01.jpg | reject_blurry | blurry |
| bill01.jpg | not_medical | not_medical |