"""NHM facility-wise EMLs (NHSRC PDFs) -> free_drugs.csv

SHC / PHC / CHC (June 2026 revision) list medicine NAMES only -> salt-level rows (salt_key empty).
SDH / DH (Jan 2024) list name + form + strength -> one row per strength with a salt_key.

usage: python3 -I import_eml.py <dir with the 5 PDFs> <out dir>
"""
import sys, os, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pdfplumber, pandas as pd
import saltkey as K
from ja_parse import parse

src, out = sys.argv[1], sys.argv[2]
NAME_ONLY = {"SHC": "AAM-SHC-EML.pdf", "PHC": "AAM-PHC_UPHC-EML.pdf", "CHC": "CHC-EML-30june.pdf"}
WITH_STRENGTH = {"SDH": "Revised SDH EML_17.01.2024.pdf", "DH": "Revised DH EML _17.01.2024.pdf"}
SRC_DATE = {"SHC": "2026-06", "PHC": "2026-06", "CHC": "2026-06", "SDH": "2024-01", "DH": "2024-01"}
FORM_WORD = r"(tablets?|capsules?|syrup|oral liquid|oral solution|suspension|injection|infusion|drops?|cream|ointment|gel|lotion|suppositor(?:y|ies)|inhaler|inhalation|respules?|solution|powder|spray|granules|sachet|lozenges?|paint|jelly|patch|pessar(?:y|ies)|tab|cap)"
STR = r"\d+(?:\.\d+)?\s*(?:mg|mcg|µg|g|gm|iu|%|units?)(?:\s*/\s*\d*(?:\.\d+)?\s*(?:ml|g|gm))?"

rows = []


def salts_from_name(name):
    """'Amoxicillin + Clavulanic acid' -> ['amoxicillin', 'clavulanic acid']"""
    n = re.sub(r"\*", "", name)
    n = re.sub(r"\(([^)]*)\)", " ", n)
    parts = re.split(r"\s*(?:\+|\band\b|,|&)\s*", n, flags=re.I)
    return sorted({K.norm_salt(p) for p in parts if p.strip()})


for level, f in NAME_ONLY.items():
    with pdfplumber.open(os.path.join(src, f)) as p:
        for page in p.pages:
            for t in page.extract_tables():
                for r in t:
                    if not r or not (r[0] or "").strip().rstrip(".").isdigit() or len(r) < 4:
                        continue
                    name = re.sub(r"\s+", " ", r[1] or "").strip()
                    cat = (r[3] or "").strip().lower()
                    if not name:
                        continue
                    rows.append(dict(facility_level=level, eml_name=name, salts="|".join(salts_from_name(name)),
                                     salt_key="", category=cat, match_level="salt",
                                     source=f"{f} ({SRC_DATE[level]})"))

for level, f in WITH_STRENGTH.items():
    with pdfplumber.open(os.path.join(src, f)) as p:
        text = "\n".join(page.extract_text() or "" for page in p.pages)
    for line in text.splitlines():
        l = re.sub(r"^\s*\d+\.\s*", "", line).strip()
        l = re.sub(r"\*", "", l)
        l = re.sub(r"(mg|ml|mcg|gm|g|iu|%)\s*\d{1,2}\s*$", r"\1", l, flags=re.I)   # footnote digits
        l = re.sub(r"(mg|ml|mcg|gm|iu)(\d{1,2})(?=\s*$|,)", r"\1", l, flags=re.I)
        l = l.rstrip(", ")
        if not re.search(FORM_WORD, l, re.I) or not re.search(STR, l, re.I):
            continue
        if l.lower().startswith(("protect", "(", "store")):
            continue
        m = re.match(rf"(.*?\b{FORM_WORD}\b)\s*(.*)$", l, re.I)
        variants = [l]
        if m:
            strs = re.findall(STR, m.group(3), re.I)
            if len(strs) > 1 and re.fullmatch(rf"\s*{STR}(\s*,\s*{STR})+\s*", m.group(3), re.I):
                variants = [f"{m.group(1)} {s}" for s in strs]
        for v in variants:
            res, st = parse(v)
            rows.append(dict(facility_level=level, eml_name=v,
                             salts="|".join(n for n, _ in sorted(res["salts"])) if res else "|".join(salts_from_name(re.split(FORM_WORD, v, flags=re.I)[0])),
                             salt_key=res["salt_key"] if res else "", category="essential",
                             match_level="salt_key" if res else "salt",
                             source=f"{f} ({SRC_DATE[level]})"))

df = pd.DataFrame(rows).drop_duplicates(["facility_level", "eml_name"])
df = df[(df.salts.str.strip("|") != "") & ~df.eml_name.str.match(r"(?i)\s*(as per|powder for|tablet|capsule|injection)\b")]
os.makedirs(out, exist_ok=True)
df.to_csv(f"{out}/free_drugs.csv", index=False)
print(df.groupby("facility_level").agg(rows=("eml_name", "size"), keyed=("salt_key", lambda s: (s != "").sum())).to_string())
