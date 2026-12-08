"""UP-only pincode table, corrupted centroids repaired with Google Geocoding (postal_code lookup).
usage: python3 -I fix_pincodes.py <pincodes.csv> <district_centres.csv> <key_file> <out_csv>
A PIN centroid is 'bad' if missing, outside UP, or >70 km from its district centre (health-directory median).
Bad ones are geocoded as 'postal_code:<PIN>|country:IN'; accepted only if the result is that postal code
inside UP and within 70 km of the district centre; else the district centre is used (flag 'district_centre').
"""
import sys, csv, json, math, os, time, urllib.request, urllib.parse
import pandas as pd
pins, dcf, keyf, out = sys.argv[1:5]
KEY = open(keyf).read().strip()
LOG = os.path.expanduser("~/.dk/geocode_calls.csv")
def count():
    m = time.strftime("%Y-%m"); c = dict(l.strip().split(",") for l in open(LOG) if "," in l) if os.path.exists(LOG) else {}
    if int(c.get(m, 0)) > 60000: sys.exit("cap")
    c[m] = str(int(c.get(m, 0)) + 1); open(LOG, "w").write("".join(f"{k},{v}\n" for k, v in c.items()))
def km(a, b, c, d):
    p = math.pi / 180; x = 0.5 - math.cos((c - a) * p) / 2 + math.cos(a * p) * math.cos(c * p) * (1 - math.cos((d - b) * p)) / 2
    return 12742 * math.asin(math.sqrt(x))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from districts import canon
dc = pd.read_csv(dcf).set_index("district")
def cen(d):
    d = canon(d)
    return dc.loc[d] if d in dc.index else None
p = pd.read_csv(pins, dtype={"pincode": str})
up = p[p.state.str.lower() == "uttar pradesh"].copy()
up["district"] = up.district.map(canon).str.title()
up["source"] = "post_offices"
for i, r in up.iterrows():
    c = cen(r.district)
    ok = pd.notna(r.lat) and 23.8 <= r.lat <= 30.5 and 77 <= r.lon <= 84.7 and (c is None or km(r.lat, r.lon, c.lat, c.lon) <= 70)
    if ok: continue
    count()
    url = "https://maps.googleapis.com/maps/api/geocode/json?" + urllib.parse.urlencode({"components": f"postal_code:{r.pincode}|country:IN", "key": KEY})
    try:
        res = json.load(urllib.request.urlopen(url, timeout=20)).get("results", [])
    except Exception:
        res = []
    fixed = False
    for g in res:
        comps = g.get("address_components", [])
        if not any(r.pincode == x["long_name"] for x in comps if "postal_code" in x["types"]): continue
        if not any("uttar pradesh" in x["long_name"].lower() for x in comps): continue
        lat, lon = g["geometry"]["location"]["lat"], g["geometry"]["location"]["lng"]
        if c is not None and km(lat, lon, c.lat, c.lon) > 70: continue
        up.loc[i, ["lat", "lon", "source"]] = [lat, lon, "google_postal_code"]; fixed = True; break
    if not fixed:
        up.loc[i, ["lat", "lon", "source"]] = [c.lat, c.lon, "district_centre"] if c is not None else [None, None, "none"]
    time.sleep(0.05)
up = up.drop(columns=["office_names"])
up.to_csv(out, index=False)
print(up.source.value_counts().to_dict())
