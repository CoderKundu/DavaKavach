"""NPPA 'All Drugs Ceiling Prices' (Compendium of Prices 2026 dashboard export, xlsx) -> ceiling_prices.csv

usage: python3 -I import_nppa.py "<All Drugs Ceiling Prices.xlsx>" <out dir>
"""
import sys, os, re, html
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pandas as pd
from ja_parse import parse

src, out = sys.argv[1], sys.argv[2]
x = pd.read_excel(src, header=None, dtype=str)
hdr = x.index[x[0].astype(str).str.strip() == "SL No"][0]
d = x.iloc[hdr + 1:].dropna(subset=[2])
d.columns = ["sl", "nlem", "formulation", "dosage", "so_number", "so_date", "price"]

def combo_text(form, dose):
    """'Abacavir (A)+Lamivudine (B)' + 'Tablet 60 (A) + 30 mg (B)' -> 'Abacavir 60mg and Lamivudine 30mg Tablet'"""
    names = dict(re.findall(r"([^+()]+?)\s*\(([A-Z])\)", form))
    if len(names) < 2:
        return None
    unit = re.findall(r"(mg|mcg|g|gm|iu|%)", dose, re.I)
    unit = unit[-1] if unit else "mg"
    vals = dict((l, v) for v, u, l in re.findall(r"(\d+(?:\.\d+)?)\s*(mg|mcg|g|gm|iu|%)?\s*\(([A-Z])\)", dose, re.I))
    form_word = re.match(r"\s*([A-Za-z /-]+?)\s*\d", dose)
    if set(vals) != set(names) or not form_word:
        return None
    parts = [f"{names[l].strip()} {vals[l]}{unit}" for l in sorted(names)]
    return " and ".join(parts) + " " + form_word.group(1)

rows = []
for r in d.itertuples(index=False):
    form, dose = str(r.formulation).strip(), str(r.dosage).strip()
    text = combo_text(form, dose) or f"{form} {dose}"
    res, st = parse(text)
    pr = html.unescape(str(r.price)).replace("&#8377", "").replace("₹", "")
    m = re.search(r"(\d+(?:\.\d+)?)\s*\(([^)]*)\)", pr)
    rows.append(dict(salt_key=res["salt_key"] if res else "", formulation=f"{form} — {dose}",
                     unit=m.group(2).strip() if m else "", ceiling_per_unit=m.group(1) if m else "",
                     so_number=r.so_number, effective_from=pd.to_datetime(r.so_date, errors="coerce").date() if r.so_date else "",
                     nlem=r.nlem, parse_status=st))
df = pd.DataFrame(rows)
os.makedirs(out, exist_ok=True)
df.to_csv(f"{out}/ceiling_prices.csv", index=False)
print({"rows": len(df), "keyed": int((df.salt_key != "").sum()), "priced": int((df.ceiling_per_unit != "").sum())})
print(df[df.salt_key == ""].formulation.head(12).tolist())
