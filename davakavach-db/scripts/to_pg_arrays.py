"""Convert '|'-joined list columns to Postgres array literals in place: python3 -I to_pg_arrays.py file.csv col1 col2"""
import sys, pandas as pd
f, cols = sys.argv[1], sys.argv[2:]
d = pd.read_csv(f, dtype=str, keep_default_na=False)
q = lambda v: '"' + v.replace('\\', '\\\\').replace('"', '\\"') + '"'
for c in cols:
    d[c] = d[c].map(lambda s: "{" + ",".join(q(x) for x in s.split("|")) + "}" if s else "{}")
d.to_csv(f, index=False)
