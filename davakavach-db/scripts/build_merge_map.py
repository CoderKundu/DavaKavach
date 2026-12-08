"""Build merge_map.csv: which salt-form names may be folded into their base name.

Rule (zero-ambiguity): for each base drug, collect every distinct salt-form name seen in brands + Jan Aushadhi
(strict mode, nothing merged). Merge a form into the base ONLY if that base has exactly ONE named form in the
whole data (e.g. only "ciprofloxacin hydrochloride" ever appears besides plain "ciprofloxacin").
If two or more forms exist (diclofenac sodium / potassium, metoprolol succinate / tartrate) -> keep all apart.
KEEP_VARIANT drugs are never merged.

usage: DK_STRICT=1 DK_MERGE_MAP=/nonexistent python3 -I build_merge_map.py <strict brands.csv> <strict ja_products.csv> <out merge_map.csv>
"""
import sys, os, re, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pandas as pd
import saltkey as K

b = pd.read_csv(sys.argv[1], dtype=str, keep_default_na=False)
j = pd.read_csv(sys.argv[2], dtype=str, keep_default_na=False)
names = collections.Counter()
for col in (b.salts, j.salts):
    for x in col:
        for n in x.split("|"):
            if n:
                names[n] += 1

def base_of(n):
    w = n.split()
    while len(w) > 1 and w[-1] in K.COUNTER_IONS:
        w.pop()
    while len(w) > 1 and w[0] in K.COUNTER_IONS and w[0] not in K.IONS_ALONE:
        w.pop(0)
    if len(w) == 1 and w[0] in K.IONS_ALONE and len(n.split()) > 1:
        return n
    return " ".join(w)

groups = collections.defaultdict(set)
for n in names:
    groups[base_of(n)].add(n)
rows = []
for base, forms in groups.items():
    variants = sorted(f for f in forms if f != base)
    if not variants:
        continue
    # the "counter-ion" is the substance itself (copper sulfate, dibasic sodium phosphate ...) -> never merge
    NOT_A_DRUG_BASE = {"ammonium", "copper", "dimethyl", "dibasic", "monobasic", "tribasic", "acid", "manganese",
                       "hydrogen", "coral", "5", "m", "zinc", "magnesium", "calcium", "sodium", "potassium", "iron",
                       "ferrous", "ferric", "di", "l", "vitamin"}
    keep = any(w in K.KEEP_VARIANT for w in base.split()) or base.split()[-1] in NOT_A_DRUG_BASE or base.split()[0] in {"di", "mouth", "micronized", "levo"}
    decision = "keep_apart" if keep or len(variants) > 1 else "merge"
    reason = ("KEEP_VARIANT list or base is not a drug on its own" if keep else
              f"{len(variants)} different salt forms on the market" if len(variants) > 1 else "only one salt form exists")
    for v in variants:
        rows.append(dict(full_name=v, base=base, decision=decision, reason=reason,
                         other_forms=" | ".join(x for x in variants if x != v), n_rows=names[v]))
df = pd.DataFrame(rows).sort_values(["decision", "base"])
df.to_csv(sys.argv[3], index=False)
print(df.decision.value_counts().to_dict())
print(df[df.decision == "keep_apart"].groupby("base").full_name.apply(lambda s: " | ".join(s)).head(40).to_string())
