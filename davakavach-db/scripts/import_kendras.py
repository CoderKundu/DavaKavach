"""Jan Aushadhi Kendra list PDF (janaushadhi.gov.in Locate Kendra -> DOWNLOAD PDF) -> places_kendra.csv
UP only, geocoded by PIN centroid (pincodes.csv). Owner names are NOT kept.

usage: python3 -I import_kendras.py <kendra.pdf> <pincodes.csv> <out dir> [state]
"""
import sys, os, re
import pdfplumber, pandas as pd

pdf, pins, out = sys.argv[1], sys.argv[2], sys.argv[3]
state = sys.argv[4] if len(sys.argv) > 4 else "Uttar Pradesh"
rows = []
with pdfplumber.open(pdf) as p:
    for page in p.pages:
        for t in page.extract_tables():
            for r in t:
                if not r or not r[0] or not r[0].strip().isdigit():
                    continue
                clean = [re.sub(r"\s+", " ", (c or "")).strip() for c in r]
                rows.append(dict(code=clean[1], state=clean[3], district=clean[4], pincode=clean[5], address=clean[6]))
k = pd.DataFrame(rows)
print("all India rows:", len(k), "unique codes:", k.code.nunique())
k = k[k.state.str.lower() == state.lower()].drop_duplicates("code")
pc = pd.read_csv(pins, dtype={"pincode": str})
k = k.merge(pc[["pincode", "lat", "lon", "district"]].rename(columns={"district": "pin_district"}), on="pincode", how="left")
# fallback: district centroid (mean of that district's PIN centroids), flagged
up = pc[pc.state.str.lower() == state.lower()].dropna(subset=["lat"])
dc = up.groupby(up.district.str.lower())[["lat", "lon"]].mean()
miss = k.lat.isna()
k.loc[miss, "lat"] = k.loc[miss, "district"].str.lower().map(dc.lat)
k.loc[miss, "lon"] = k.loc[miss, "district"].str.lower().map(dc.lon)
k["type"] = "ja_kendra"
k["name"] = "Jan Aushadhi Kendra " + k.code
k["location_source"] = ""
k.loc[~miss, "location_source"] = "pincode_centroid"
k.loc[miss & k.lat.notna(), "location_source"] = "district_centroid"
k = k[["type", "code", "name", "address", "district", "state", "pincode", "lat", "lon", "location_source", "pin_district"]]
os.makedirs(out, exist_ok=True)
k.to_csv(f"{out}/places_kendra.csv", index=False)
print({"state_rows": len(k), "geocoded": int(k.lat.notna().sum()), "districts": k.district.nunique(),
       "bad_pin": int((~k.pincode.str.fullmatch(r"2\d{5}")).sum())})
