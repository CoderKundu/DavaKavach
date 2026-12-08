"""Find every Jan Aushadhi listing on Google Maps within R km of a point (tiles + pagination).
usage: python3 -I sweep_area.py <key_file> <out_jsonl> --lat 26.7996 --lon 81.0215 --km 10 --tiles 4"""
import sys, os, json, math, time, re, argparse, urllib.request
ap = argparse.ArgumentParser(); ap.add_argument("key_file"); ap.add_argument("out")
ap.add_argument("--lat", type=float, default=26.7996); ap.add_argument("--lon", type=float, default=81.0215)
ap.add_argument("--km", type=float, default=10); ap.add_argument("--tiles", type=int, default=4)
a = ap.parse_args(); KEY = open(a.key_file).read().strip()
LOG = "/root/.dk/places_calls.csv"
def count():
    m = time.strftime("%Y-%m"); c = dict(l.strip().split(",") for l in open(LOG) if "," in l)
    if int(c.get(m, 0)) >= 30000: sys.exit("STOP: monthly cap")
    c[m] = str(int(c.get(m, 0)) + 1); open(LOG, "w").write("".join(f"{k},{v}\n" for k, v in c.items()))
dlat = a.km / 111; dlon = a.km / (111 * math.cos(math.radians(a.lat)))
seen = {}; calls = 0
for q in ("Jan Aushadhi Kendra", "Pradhan Mantri Bhartiya Janaushadhi Kendra"):
  for i in range(a.tiles):
    for j in range(a.tiles):
        lo = {"latitude": a.lat - dlat + 2 * dlat * i / a.tiles, "longitude": a.lon - dlon + 2 * dlon * j / a.tiles}
        hi = {"latitude": lo["latitude"] + 2 * dlat / a.tiles, "longitude": lo["longitude"] + 2 * dlon / a.tiles}
        tok = None
        for page in range(3):
            body = {"textQuery": q, "regionCode": "IN", "pageSize": 20, "locationRestriction": {"rectangle": {"low": lo, "high": hi}}}
            if tok: body["pageToken"] = tok
            r = urllib.request.Request("https://places.googleapis.com/v1/places:searchText", data=json.dumps(body).encode(), method="POST",
                headers={"Content-Type": "application/json", "X-Goog-Api-Key": KEY,
                         "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location,places.businessStatus,nextPageToken"})
            count(); calls += 1
            d = json.load(urllib.request.urlopen(r, timeout=30))
            for p in d.get("places", []): seen[p["id"]] = p
            tok = d.get("nextPageToken")
            if not tok: break
            time.sleep(2)
with open(a.out, "w") as f:
    for p in seen.values():
        dist = 6371 * 2 * math.asin(math.sqrt(math.sin(math.radians(p["location"]["latitude"] - a.lat) / 2) ** 2 + math.cos(math.radians(a.lat)) * math.cos(math.radians(p["location"]["latitude"])) * math.sin(math.radians(p["location"]["longitude"] - a.lon) / 2) ** 2))
        p["km"] = round(dist, 2); f.write(json.dumps(p, ensure_ascii=False) + "\n")
print("calls", calls, "unique places", len(seen))
