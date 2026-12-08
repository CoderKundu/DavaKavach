"""Pincode importer: data.gov.in All India Pincode Directory (mirror: github.com/dropdevrahul/pincodes-india)
-> pincodes.csv : one row per PIN with a robust centroid.

usage: python3 -I import_pincodes.py <pincode.csv> <out dir>
Rules: drop coords outside India's box or placeholder 0/NA; take the median of the
post offices of a PIN; drop offices > 0.3 deg (~33 km) from that median, re-median.
"""
import sys, os
import pandas as pd

src, out = sys.argv[1], sys.argv[2]
d = pd.read_csv(src, dtype=str)
d["lat"] = pd.to_numeric(d.Latitude, errors="coerce")
d["lon"] = pd.to_numeric(d.Longitude, errors="coerce")
valid = d.lat.between(6.5, 37.5) & d.lon.between(68, 97.5)
d.loc[~valid, ["lat", "lon"]] = None

rows = []
for pin, g in d.groupby("Pincode"):
    g2 = g.dropna(subset=["lat", "lon"])
    lat = lon = None
    n = 0
    if len(g2):
        mlat, mlon = g2.lat.median(), g2.lon.median()
        near = g2[((g2.lat - mlat).abs() < 0.3) & ((g2.lon - mlon).abs() < 0.3)]
        if len(near):
            lat, lon, n = round(near.lat.median(), 5), round(near.lon.median(), 5), len(near)
    rows.append(dict(
        pincode=pin,
        district=g.District.mode().iat[0].title(),
        state=g.StateName.mode().iat[0].title(),
        lat=lat, lon=lon, n_offices=len(g), n_offices_with_coords=n,
        office_names="; ".join(sorted(set(g.OfficeName)))[:300],
    ))
p = pd.DataFrame(rows)
os.makedirs(out, exist_ok=True)
p.to_csv(f"{out}/pincodes.csv", index=False)
up = p[p.state == "Uttar Pradesh"]
print({"pins": len(p), "pins_with_coords": int(p.lat.notna().sum()),
       "up_pins": len(up), "up_pins_with_coords": int(up.lat.notna().sum()),
       "up_districts": up.district.nunique()})
