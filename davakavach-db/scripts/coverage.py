"""brands <-> ja_products salt_key join coverage + near-miss diagnosis.
usage: python3 -I coverage.py <brands.csv> <ja_products.csv> [near_miss_out.csv]
"""
import sys, collections
import pandas as pd

b = pd.read_csv(sys.argv[1], dtype=str, keep_default_na=False)
j = pd.read_csv(sys.argv[2], dtype=str, keep_default_na=False)
bk = b[b.salt_key != ""]
jk = j[j.salt_key != ""]
bkeys, jkeys = set(bk.salt_key), set(jk.salt_key)
both = bkeys & jkeys

jdrug = j[j.is_surgical == "f"]
print(f"JA medicines: {len(jdrug)}; with salt_key: {len(jk)} ({len(jk)/len(jdrug):.1%})")
print(f"JA products whose salt_key has >=1 brand: {jk.salt_key.isin(bkeys).sum()} / {len(jk)} ({jk.salt_key.isin(bkeys).mean():.1%})")
print(f"Brand rows (active, keyed) with a JA generic: {bk.salt_key.isin(jkeys).sum()} / {len(bk)} ({bk.salt_key.isin(jkeys).mean():.1%})")
print(f"Distinct brand salt_keys with a JA generic: {len(both)} / {len(bkeys)} ({len(both)/len(bkeys):.1%})")
# weight by popularity proxy: number of brands per key (more brands = more commonly prescribed)
cnt = bk.salt_key.value_counts()
top = cnt.head(500)
print(f"Top-500 most-branded salt_keys with a JA generic: {top.index.isin(jkeys).sum()} / 500 ({top.index.isin(jkeys).mean():.1%})")
print(f"Brand rows in top-500 keys covered: {cnt[top.index[top.index.isin(jkeys)]].sum()} / {top.sum()}")

# near-miss: JA keys with no brand match -> why?
def salts_of(k): return k.split(" | ")[0]
def salt_names(k): return tuple(sorted(p.rsplit(" ", 1)[0] for p in salts_of(k).split(" + ")))
by_names = collections.defaultdict(set)
by_salts = collections.defaultdict(set)
for k in bkeys:
    by_names[salt_names(k)].add(k)
    by_salts[salts_of(k)].add(k)
reasons, rows = collections.Counter(), []
for r in jk[~jk.salt_key.isin(bkeys)].itertuples():
    k = r.salt_key
    if by_salts.get(salts_of(k)):
        why, ex = "same salts+strengths, different form/modifier", sorted(by_salts[salts_of(k)])[:3]
    elif by_names.get(salt_names(k)):
        why, ex = "same salts, different strength", sorted(by_names[salt_names(k)])[:3]
    else:
        why, ex = "salt combination not in brands", []
    reasons[why] += 1
    rows.append(dict(drug_code=r.drug_code, generic_name=r.generic_name, ja_salt_key=k, reason=why, brand_keys_example=" || ".join(ex)))
print("JA keys with no brand match, by reason:", dict(reasons))
if len(sys.argv) > 3:
    pd.DataFrame(rows).to_csv(sys.argv[3], index=False)
