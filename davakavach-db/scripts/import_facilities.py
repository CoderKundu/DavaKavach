"""Govt facilities (UP) from data.gov.in National Hospital Directory with Geo Code -> places_govt.csv

The UP rows carry no coordinates and almost no category, so:
 - government facilities are recognised from the name (CHC / PHC / district hospital / medical college)
 - location = PIN centroid (pincodes.csv), else district centre; flagged in location_source.
Medical colleges are tagged facility_level 'DH' (they stock at least the DH list).

usage: python3 -I import_facilities.py <hospital_directory.csv> <pincodes.csv> <out dir>
"""
import sys, os, re
import pandas as pd

src, pins, out = sys.argv[1], sys.argv[2], sys.argv[3]
h = pd.read_csv(src, dtype=str, encoding_errors="replace", low_memory=False)
up = h[h.State.str.contains("Uttar Pradesh", case=False, na=False)].copy()
LEVEL = [
    ("CHC", r"\bchc\b|community health|c\.h\.c"),
    ("PHC", r"\bphc\b|primary health|p\.h\.c|\buphc\b|\baphc\b"),
    ("SDH", r"sub[- ]?district|\bsdh\b"),
    ("DH", r"district hospital|district women|district combined|\bdh\b|dist\.? hosp|combined hospital|district male|zila|jila|\bd\.h\.|medical college|aiims|sgpgi|institute of medical sciences"),
]
def level(name, cat):
    n = (name or "").lower()
    for lv, p in LEVEL:
        if re.search(p, n):
            return lv
    return None
up["facility_level"] = [level(n, c) for n, c in zip(up.Hospital_Name, up.Hospital_Category)]
g = up[up.facility_level.notna()].copy()
clean = lambda x: "" if x in (None, "0", "nan") or pd.isna(x) else str(x).strip()
g["pincode"] = g.Pincode.map(clean).str.extract(r"(\d{6})", expand=False).fillna("")
pc = pd.read_csv(pins, dtype={"pincode": str})
g = g.merge(pc[["pincode", "lat", "lon"]], on="pincode", how="left")
upc = pc[pc.state == "Uttar Pradesh"].dropna(subset=["lat"])
dc = upc.groupby(upc.district.str.lower())[["lat", "lon"]].mean()
miss = g.lat.isna()
g.loc[miss, "lat"] = g.loc[miss, "District"].str.lower().map(dc.lat)
g.loc[miss, "lon"] = g.loc[miss, "District"].str.lower().map(dc.lon)
g["location_source"] = ""
g.loc[~miss, "location_source"] = "pincode_centroid"
g.loc[miss & g.lat.notna(), "location_source"] = "district_centroid"
out_df = pd.DataFrame({
    "type": "govt", "facility_level": g.facility_level,
    "code": "NHD" + g.Sr_No.astype(str), "name": g.Hospital_Name.str.strip().str.title(),
    "address": g.Address_Original_First_Line.map(clean), "district": g.District.map(clean),
    "state": "Uttar Pradesh", "pincode": g.pincode, "lat": g.lat, "lon": g.lon,
    "location_source": g.location_source,
    "phone": [clean(t) or clean(m) for t, m in zip(g.Telephone, g.Mobile_Number)],
})
os.makedirs(out, exist_ok=True)
out_df.to_csv(f"{out}/places_govt.csv", index=False)
print({"up_rows": len(up), "govt_recognised": len(out_df), **out_df.facility_level.value_counts().to_dict(),
       "located": int(out_df.lat.notna().sum()), "by": out_df.location_source.value_counts().to_dict()})
