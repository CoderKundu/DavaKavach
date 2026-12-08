"""Jan Aushadhi Product & MRP list (janaushadhi.gov.in CSV) -> ja_products.csv

usage: python3 -I import_ja.py <product list.csv> <out dir> [source_date]
"""
import sys, os, re, csv
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pandas as pd
from ja_parse import parse

src, out = sys.argv[1], sys.argv[2]
source_date = sys.argv[3] if len(sys.argv) > 3 else ""
d = pd.read_csv(src, dtype=str, keep_default_na=False, encoding="utf-8-sig")
NON_DRUG = re.compile(r"surgical|consumable|nutraceutical|ayurvedic|mosquito|footcare|weight management", re.I)

rows = []
for r in d.itertuples(index=False):
    code, name, unit, mrp, group = r[1], r[2], r[3], r[4], r[5]
    surgical = bool(NON_DRUG.search(group))
    m = re.match(r"\s*(\d+)\s*['’]?s\b", unit, re.I)
    units = m.group(1) if m else ""
    if surgical:
        res, status = None, "surgical"
    else:
        res, status = parse(name, unit)
    rows.append(dict(
        drug_code=code, generic_name=name.strip(), group_name=group, unit_size=unit,
        mrp=mrp, units_per_pack=units,
        form=res["form"] if res else "", modifier=res["modifier"] if res else "",
        salts="|".join(n for n, _ in sorted(res["salts"])) if res else "",
        strengths="|".join(s for _, s in sorted(res["salts"])) if res else "",
        salt_key=res["salt_key"] if res else "", parse_status=status,
        is_surgical="t" if surgical else "f", source_date=source_date,
    ))
df = pd.DataFrame(rows)
os.makedirs(out, exist_ok=True)
df.to_csv(f"{out}/ja_products.csv", index=False, quoting=csv.QUOTE_MINIMAL)
print(df.parse_status.value_counts().to_dict(), "distinct keys:", df.loc[df.salt_key != "", "salt_key"].nunique())
