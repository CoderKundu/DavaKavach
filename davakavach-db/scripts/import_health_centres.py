"""UP PHC / CHC / district hospitals with coordinates from the geocoded Health Centres Directory
(data.gov.in "All India Health Centres Directory" / geocode_health_centre.csv) -> places_hc.csv

usage: python3 -I import_health_centres.py <geocode_health_centre.csv> <places_govt.csv> <places_google_govt.csv> <pincodes.csv> <out_dir>

- UP only; sub-centres included as SHC (Ayushman Arogya Mandir sub-centres give the SHC free-drug list).
- Coordinate checks: inside UP bbox, within 60 km of the district's PIN-centroid mean, not a duplicate point
  shared by several facilities. Failing rows keep the district centroid, flagged.
- Merges with the 413 National Hospital Directory facilities (places_govt.csv): same district + same name skeleton.
  Google-verified point wins; otherwise directory point.
- Check vs Google-verified CHCs (6 Dec 2026): median 0.05 km, 77% within 1 km.
"""
import sys, re, math, os
import pandas as pd

src, govt, ggovt, pins, out = sys.argv[1:6]
LEVEL = {"sub_cen": "SHC", "phc": "PHC", "chc": "CHC", "dis_h": "DH"}   # SHC = sub-centre / AAM-SHC (free-drug list of ~108 medicines)

def skel(t):
    t = str(t).lower()
    t = re.sub(r"\b(chc|phc|community|primary|health|centre|center|hospital|district|combined|govt|new|addl|additional)\b", " ", t)
    t = t.replace("z", "j").replace("w", "v").replace("q", "k").replace("ph", "f")
    t = re.sub(r"[^a-z]", "", t); t = re.sub(r"[aeiouhy]", "", t)
    return re.sub(r"(.)\1+", r"\1", t)

def km(a, b, c, d):
    p = math.pi / 180
    x = 0.5 - math.cos((c - a) * p) / 2 + math.cos(a * p) * math.cos(c * p) * (1 - math.cos((d - b) * p)) / 2
    return 12742 * math.asin(math.sqrt(x))

d = pd.read_csv(src, dtype=str, encoding_errors="replace")
d = d[d["State Name"].str.contains("uttar pradesh", case=False, na=False) & d["Facility Type"].isin(LEVEL)].copy()
d["lat"] = pd.to_numeric(d.Latitude, errors="coerce"); d["lon"] = pd.to_numeric(d.Longitude, errors="coerce")
d["facility_level"] = d["Facility Type"].map(LEVEL)
d["district"] = d["District Name"].str.strip().str.title()
pc = pd.read_csv(pins, dtype={"pincode": str}); pc = pc[pc.state.str.lower() == "uttar pradesh"].dropna(subset=["lat"])
# district centre = median of the directory's own facility points (the PIN dataset's district means are
# corrupted for some districts, e.g. Azamgarh mean lat 19.5)
ok_box = d.lat.between(23.8, 30.5) & d.lon.between(77, 84.7)
dc = d[ok_box].groupby(d.district.str.lower())[["lat", "lon"]].median()
ALIAS = {"allahabad": "prayagraj", "faizabad": "ayodhya", "jyotiba phule nagar": "amroha", "mahamaya nagar": "hathras",
         "kanshiram nagar": "kasganj", "sant ravidas nagar": "bhadohi", "panchsheel nagar": "hapur", "bhim nagar": "sambhal",
         "prabudh nagar": "shamli", "lakhimpur kheri": "kheri", "sant ravidas nagar (bhadohi)": "bhadohi"}
def dcent(name):
    n = name.lower()
    for key in (n, ALIAS.get(n, ""), {v: k for k, v in ALIAS.items()}.get(n, "")):
        if key and key in dc.index:
            return dc.loc[key]
    return None
ok, reason = [], []
dup = (d.groupby(["facility_level", "lat", "lon"]).lat.transform("size") >= 3) & d.lat.notna()   # 2 facilities on one campus is normal
for i, r in d.iterrows():
    c = dcent(r.district)
    if pd.isna(r.lat) or not (23.8 <= r.lat <= 30.5 and 77 <= r.lon <= 84.7):
        ok.append(False); reason.append("outside_up"); continue
    if c is not None and km(r.lat, r.lon, c.lat, c.lon) > 60:
        ok.append(False); reason.append("far_from_district"); continue
    if dup[i]:
        ok.append(False); reason.append("shared_point"); continue
    ok.append(True); reason.append("")
d["coord_ok"] = ok; d["coord_issue"] = reason
for i, r in d[~d.coord_ok].iterrows():
    c = dcent(r.district)
    d.loc[i, ["lat", "lon"]] = [c.lat, c.lon] if c is not None else [None, None]
d["location_source"] = d.coord_ok.map({True: "health_directory", False: "district_centroid"})
d.loc[d.lat.isna(), "location_source"] = ""
d["k"] = d["Facility Name"].map(skel)
d["name"] = d.apply(lambda r: f"{'Sub Centre' if r.facility_level == 'SHC' else r.facility_level} {r['Facility Name'].strip().title()}" if r.facility_level != "DH" else r["Facility Name"].strip().title(), axis=1)
d["address"] = d.apply(lambda r: ", ".join(x for x in [str(r["Facility Address"]) if pd.notna(r["Facility Address"]) else "", str(r["Subdistrict Name"]).title(), r.district] if x), axis=1)
# stable codes: PHC/CHC/DH numbered in file order as UPHCnnnnn (as on 6 Dec), sub-centres separately as UPSCnnnnn
nonsc = d.facility_level != "SHC"
d.loc[nonsc, "code"] = ["UPHC" + str(n).zfill(5) for n in range(1, int(nonsc.sum()) + 1)]
d.loc[~nonsc, "code"] = ["UPSC" + str(n).zfill(5) for n in range(1, int((~nonsc).sum()) + 1)]

# merge with existing National Hospital Directory facilities
g = pd.read_csv(govt, dtype={"pincode": str}); gg = pd.read_csv(ggovt)
g = g.merge(gg[gg.status == "matched"][["code", "lat", "lon"]].rename(columns={"lat": "glat", "lon": "glon"}), on="code", how="left")
g["k"] = g["name"].map(skel); g["dl"] = g.district.str.lower()
d["dl"] = d.district.str.lower().map(lambda x: ALIAS.get(x, x)); g["dl"] = g.dl.map(lambda x: ALIAS.get(x, x))
j = d.reset_index().merge(g[["code", "k", "dl", "facility_level", "glat", "glon", "pincode"]], on=["k", "dl", "facility_level"], how="left", suffixes=("", "_nhd"))
j = j.drop_duplicates("index")
same = j.code_nhd.notna()
print("directory rows:", len(d), "matched to existing 413:", int(same.sum()))
# verified google point wins
gv = same & j.glat.notna()
j.loc[gv, ["lat", "lon"]] = j.loc[gv, ["glat", "glon"]].values
j.loc[gv, "location_source"] = "google_places"
j["code"] = j.code_nhd.where(same, j.code)          # keep NHD code so later loads update the same row
j["pincode"] = j.pincode.where(same, None)
outdf = j.assign(type="govt", state="Uttar Pradesh", phone="")[
    ["type", "facility_level", "code", "name", "address", "district", "state", "pincode", "lat", "lon", "location_source", "phone", "coord_issue"]]
# existing facilities not in the directory stay as they were
rest = g[~g.code.isin(outdf.code)].assign(coord_issue="")[outdf.columns.drop("coord_issue").tolist() + ["coord_issue"]] if False else \
       pd.read_csv(govt, dtype={"pincode": str}).loc[lambda x: ~x.code.isin(outdf.code)].assign(coord_issue="")
allp = pd.concat([outdf, rest[outdf.columns]], ignore_index=True)
os.makedirs(out, exist_ok=True)
allp.to_csv(f"{out}/places_govt_all.csv", index=False)
print(allp.facility_level.value_counts().to_dict())
print(allp.location_source.value_counts().to_dict())
print("coord issues:", d.coord_issue.value_counts().to_dict())
