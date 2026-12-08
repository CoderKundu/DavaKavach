"""
Match the 156 FDCs banned on 12-08-2024 (S.O. 3285(E)–3440(E), Sec. 26A) against our brand index.

    python3 -I scripts/build_banned_fdcs.py sources/rule_lists/banned_fdcs_156_2024.txt data/brands.csv rules/ data/ja_products.csv

Outputs:
  rules/banned_fdcs.csv            one row per banned FDC + how many brands in our 2023–24 index match it
  rules/banned_fdc_brand_hits.csv  brand_id, brand name, serial, match (exact / possible_truncated)

match = exact: the brand's full ingredient set equals the FDC's (and form/strength, where the ban names them).
match = possible_truncated: the source dataset cut the brand's composition at 2 salts, and those 2 are inside a banned 3+ FDC.
  Not shown to users as "banned"; counted separately because we cannot see the 3rd ingredient.
"""
import csv, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_rules import base_words

EXTRA_SYN = {"guaiphenesin": "guaifenesin", "dimethicone": "simethicone", "lactic bacillus": "lactobacillus",
             "lactic acid bacillus": "lactobacillus", "levetiracitam": "levetiracetam", "acelofenac": "aceclofenac",
             "pentazocin": "pentazocine", "vinpocetin": "vinpocetine", "diacerin": "diacerein", "zpto": "zinc pyrithione"}
FORM_TAG = {"injection": "injection", "oral liquid": "oral liquid", "tablet": "tablet", "eye ointment": "eye ointment",
            "soap": "soap", "topical spray": "spray", "combikit": None}

def ing_key(name):
    s = re.sub(r"\d+(\.\d+)?\s*(mg|%|w/w|mcg)", " ", name.lower())
    s = re.sub(r"\s+", " ", s).strip()
    s = EXTRA_SYN.get(s, s)
    w = base_words(s)
    w = [EXTRA_SYN.get(x, x) for x in w]
    return frozenset(w)

def strength(name):
    m = re.search(r"(\d+(?:\.\d+)?)\s*mg", name.lower())
    return m.group(1) + "mg" if m else None

def load_fdcs(path):
    out = []
    for line in open(path):
        if line.startswith("#") or not line.strip(): continue
        serial, comp, so, date = line.rstrip("\n").split("|")
        m = re.search(r"\[([^\]]+)\]", comp)
        form = FORM_TAG.get(m.group(1)) if m else None
        comp_clean = re.sub(r"\s*\[[^\]]+\]", "", comp)
        ings = [i.strip() for i in comp_clean.split("+") if i.strip()]
        out.append(dict(serial=int(serial), composition=comp_clean, form=form, so=so, date=date,
                        keys=[ing_key(i) for i in ings], strengths=[strength(i) for i in ings]))
    return out

def covers(fk, bk):  # an FDC ingredient matches a brand salt if one's words contain the other's
    return fk <= bk or bk <= fk

def match_rows(rows, fdcs, counts, hits):
        for b in rows:
            salts = [s for s in b["salts"].split("|") if s]
            if len(salts) < 2: continue
            bks = [frozenset(base_words(EXTRA_SYN.get(s, s))) for s in salts]
            strs = b["strengths"].split("|")
            for fd in fdcs:
                fk = fd["keys"]
                inside = all(any(covers(k, bk) for k in fk) for bk in bks)
                if not inside: continue
                if len(fk) == len(bks) and all(any(covers(k, bk) for bk in bks) for k in fk):
                    if fd["form"] and b["form"] != fd["form"]: continue
                    if fd["form"] == "injection" and not re.search(r"inj|infusion|vial|ampoule", b["name"].lower()): continue  # source mislabels some syrups in "vial" packs
                    if any(fd["strengths"]):  # strength-specific ban (e.g. aceclofenac 50 + paracetamol 125)
                        want = sorted(x for x in fd["strengths"] if x)
                        if sorted(strs) != want: continue
                    hits.append((b["id"], b["name"], fd["serial"], "exact")); c = counts[fd["serial"]]
                    c[0] += 1
                    if len(c[2]) < 3: c[2].append(b["name"])
                elif b["salt_key_status"] == "composition_truncated" and len(fk) > len(bks) == 2 and not any(fd["strengths"]):
                    hits.append((b["id"], b["name"], fd["serial"], "possible_truncated")); counts[fd["serial"]][1] += 1

def main(fdc_path, brands_csv, out_dir, ja_csv=None):
    fdcs = load_fdcs(fdc_path)
    hits, counts = [], {f["serial"]: [0, 0, []] for f in fdcs}
    with open(brands_csv) as f:
        match_rows(csv.DictReader(f), fdcs, counts, hits)
    ja_hits = []
    if ja_csv:  # Jan Aushadhi products that are themselves a banned FDC: never recommend
        rows = []
        for r in csv.DictReader(open(ja_csv)):
            rows.append(dict(id=r["drug_code"], name=r["generic_name"], salts=r["salts"] or "", strengths=r["strengths"] or "",
                             form=r["form"] or "", salt_key_status="ok"))
        match_rows(rows, fdcs, {f["serial"]: [0, 0, []] for f in fdcs}, ja_hits)
        with open(os.path.join(out_dir, "banned_fdc_ja_hits.csv"), "w", newline="") as f:
            w = csv.writer(f); w.writerow(["ja_drug_code", "generic_name", "fdc_serial", "match"])
            w.writerows(h for h in ja_hits if h[3] == "exact")
        print("Jan Aushadhi products matching a banned FDC:", [(h[0], h[2]) for h in ja_hits if h[3] == "exact"])
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "banned_fdcs.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["serial", "composition", "ingredient_keys", "form_only", "so_number", "gazette_date", "legal_basis",
                    "brands_exact_in_index", "brands_possible_truncated", "example_brands"])
        for fd in fdcs:
            c = counts[fd["serial"]]
            w.writerow([fd["serial"], fd["composition"], "|".join(" ".join(sorted(k)) for k in fd["keys"]), fd["form"] or "",
                        fd["so"], "2024-08-12", "Sec. 26A Drugs & Cosmetics Act 1940; in force Nov 2026", c[0], c[1], "; ".join(c[2])])
    with open(os.path.join(out_dir, "banned_fdc_brand_hits.csv"), "w", newline="") as f:
        w = csv.writer(f); w.writerow(["brand_id", "brand_name", "fdc_serial", "match"]); w.writerows(hits)
    ex = [h for h in hits if h[3] == "exact"]
    print(f"FDCs with >=1 exact brand: {sum(1 for c in counts.values() if c[0])}/156; exact brand rows: {len(set(h[0] for h in ex))}; "
          f"possible (truncated) brand rows: {len(set(h[0] for h in hits if h[3] != 'exact'))}")

if __name__ == "__main__":
    main(*sys.argv[1:5])
