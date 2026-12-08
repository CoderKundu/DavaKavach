"""Symptom-icon gate checks (no API). python3 selftest_symptom.py -> prints PASS/FAIL per case."""
import matcher as M
from selftest_fixtures import fixture_index

idx = fixture_index()


def L(n, name, st, form, rs="clear", c=0.95):
    return dict(line_no=n, medicine_name=name, strength=st, form=form, read_status=rs, confidence=c,
                crossed_out=False, likely_use="unknown")

# (reading, picked icon, expected status after pick, expected switch_allowed)
CASES = [
    (L(1, "Ecoret", "40", "tablet"), "acidity_gas", "matched", True),       # fuzzy -> Ecorest 40 (esomeprazole)
    (L(1, "Ecoret", "40", "tablet"), "mind_sleep", "unsure", False),        # wrong use -> पक्का नहीं
    (L(2, "Thyronrom", "50", "tablet"), "thyroid", "matched", False),       # passes but stays LOCKED
    (L(2, "Thyronrom", "50", "tablet"), "fever_pain", "unsure", False),
    (L(3, "Glimy", "2", "tablet", "unsure"), "diabetes", "matched", False),  # locked sulfonylurea
    (L(4, "MindTest", None, "tablet", "unsure"), "mind_sleep", "matched", True),
    (L(5, "Dolo", "650", "tablet", "unsure", 0.6), "acidity_gas", "unsure", False),  # class from single-salt products only
    (L(6, "Dolo", "650", "tablet", "unsure", 0.6), "dont_know", "unsure", False),
]
ok = True
for ln, pick, want_status, want_switch in CASES:
    d = M.decide_line(idx, ln)
    bare_yes_no = d["status"] == "confirm"
    a = M.verify_symptom(d, pick)
    good = (d["status"] == "confirm_by_symptom" and not bare_yes_no and not d["symptom_check"]["show_name_before_pick"]
            and a["status"] == want_status and a["switch_allowed"] == want_switch)
    ok &= good
    print("PASS" if good else "FAIL", ln["medicine_name"], ln["strength"], "pick", pick, "->", a["status"], a["salt_key"], "switch" if a["switch_allowed"] else "")
# exact clear hits never need the grid
d = M.decide_line(idx, L(1, "Pan-D", None, "capsule"))
ok &= d["status"] == "matched"
print("PASS" if d["status"] == "matched" else "FAIL", "Pan-D exact clear -> matched without grid")
print("ALL PASS" if ok else "SOME FAILED")
raise SystemExit(0 if ok else 1)
