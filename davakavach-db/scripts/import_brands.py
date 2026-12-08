"""Brands importer: Indian-Medicine-Dataset (junioralive, 253,973 rows) -> brands.csv

usage: python3 -I import_brands.py <DATA dir> <out dir>
"""
import csv, re, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pandas as pd
import saltkey as K

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)

base = pd.read_csv(f"{src}/indian_medicine_data.csv", dtype=str, keep_default_na=False)
upd = pd.read_csv(f"{src}/updated_indian_medicine_data.csv", dtype=str, keep_default_na=False,
                  usecols=["id", "salt_composition"])
base = base.merge(upd, on="id", how="left").fillna("")
base = base.rename(columns={"price(₹)": "price"})

COMP = re.compile(r"^\s*(.+?)\s*\(([^()]*)\)\s*$")
STRENGTH_IN_NAME = re.compile(r"(?<![\w.])(\d+(?:\.\d+)?(?:mg|mcg|gm|g|%|iu)?(?:/\d+(?:\.\d+)?(?:mg|mcg|gm|g|%|iu)?)+)(?![\w/])", re.I)

rows, stats = [], dict(total=len(base), discontinued=0, no_comp=0, unparsed=0, truncated=0, ok=0)
for r in base.itertuples(index=False):
    if r.Is_discontinued.strip().upper() == "TRUE":
        stats["discontinued"] += 1
        continue
    if r.salt_composition.strip():
        comps = [c for c in r.salt_composition.split("+") if c.strip()]
    else:
        comps = [c for c in (r.short_composition1, r.short_composition2) if c.strip()]
    if not comps:
        stats["no_comp"] += 1
        continue
    pack = r.pack_size_label
    # form: pack label first (most reliable), else name
    form = K.detect_form(pack)
    if form == "other":
        form = K.detect_form(r.name)
    # modifier: pack label + name suffix after the form word only
    m = re.search(r"\b(tablet|capsule)s?\b(.*)$", r.name, re.I)
    suffix = m.group(2) if m else ""
    modifier, modifier_raw = K.detect_modifier(pack, suffix)
    liquid = "oral" if form in K.ORAL_LIQUIDS else ""
    salts, problems, assumed = [], [], False
    for c in comps:
        mm = COMP.match(c)
        if not mm:
            problems.append(c.strip())
            continue
        st, a = K.norm_strength(mm.group(2), liquid)
        if st is None:
            problems.append(c.strip())
            continue
        assumed |= a
        salts.append((K.norm_salt(mm.group(1)), st))
    # truncation check: only the 2 short_composition columns exist for most rows
    truncated = False
    if not r.salt_composition.strip() and len(comps) == 2:
        for tok in STRENGTH_IN_NAME.findall(r.name):
            parts = [p for p in tok.split("/") if not p.lower().endswith("ml")]
            if len(parts) > 2:
                truncated = True
    key = ""
    status = "ok"
    if problems:
        status = "unparsed_strength"; stats["unparsed"] += 1
    elif truncated:
        status = "composition_truncated"; stats["truncated"] += 1
    elif K.unsafe_reason(salts):
        status = K.unsafe_reason(salts); stats["unspecified"] = stats.get("unspecified", 0) + 1
    else:
        key = K.make_salt_key(salts, form, modifier); stats["ok"] += 1
    rows.append(dict(
        id=r.id, name=r.name, name_norm=K.name_norm(r.name),
        manufacturer=r.manufacturer_name, mrp=r.price, pack_size=pack,
        form=form, modifier=modifier, modifier_raw=modifier_raw,
        salts="|".join(n for n, _ in sorted(salts)),
        strengths="|".join(s for _, s in sorted(salts)),
        salt_key=key, salt_key_status=status,
        strength_assumed_per_5ml="t" if assumed else "f",
        composition_raw=" + ".join(c.strip() for c in comps),
        units_per_pack=(lambda m: m.group(1) if m else "")(re.search(r"\bof (\d+) (?:\w+ )?(?:tablets?|capsules?|softgels?|sachets?)\b", pack, re.I)),
    ))

df = pd.DataFrame(rows)
df.to_csv(f"{out}/brands.csv", index=False, quoting=csv.QUOTE_MINIMAL)
stats["kept_rows"] = len(df)
stats["distinct_salt_keys"] = df.loc[df.salt_key != "", "salt_key"].nunique()
print(stats)
print(df.form.value_counts().head(25).to_dict())
print(df.modifier.value_counts().to_dict())
