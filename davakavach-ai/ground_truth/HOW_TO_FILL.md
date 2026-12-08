# How to fill the ground truth (5 minutes per photo)

Put photos in `davakavach-ai/images/` named rx01.jpg … rx10.jpg, strip01.jpg … strip05.jpg,
plus blur01.jpg, selfie01.jpg, food01.jpg (rejects). Copy `ground_truth_template.csv` to
`ground_truth.csv`, delete the example rows, then write **one row per medicine line**
(one row per photo for rejects).

| column | what to write |
|---|---|
| image_file | file name in images/ |
| image_kind | prescription / strip / selfie / other |
| expected_verdict | ok / reject_blurry / reject_selfie / not_medical |
| line_no | 1, 2, 3 … in the order written on the paper (blank for rejects) |
| name_as_written | exactly what the doctor wrote, e.g. `Pan-D`, `Tab Glimy 2` (blank if you can't read it either) |
| salt_if_known | the real salt(s), e.g. `pantoprazole + domperidone` (look up the brand on 1mg if needed) |
| strength | `40mg + 30mg`, `50mcg`, `500mg/5ml` |
| form | tablet / capsule / syrup / injection / cream / drops / inhaler / other |
| dose_pattern | `1-0-1`, `SOS`, `1-0-0 before food` |
| duration | `5 days`, `1 month` |
| readable | yes / partly / no. `no` means a human pharmacist would also guess: the AI must say पक्का नहीं |
| strip_mrp / strip_expiry / strip_batch | strips only, exactly as printed |
| notes | anything tricky |

**Photo mix we need (10 prescriptions):** at least 3 real handwritten (messy), 2 printed/computer,
1 with Pan-D (not Pan), 1 with Thyronorm 50, 1 with a glimepiride brand, 1 in Hindi/mixed script,
1 with crossed-out or overwritten lines. Blur out patient name, phone and doctor reg no. before upload.
**5 strips:** include 1 cut/old strip where only part of the name and the MRP are left.
