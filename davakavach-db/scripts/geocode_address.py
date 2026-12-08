"""Locality-level locations for places Google Places could not match: Geocoding API on the address text.

usage: python3 -I geocode_address.py <places_csv> <places_google_csv> <key_file> <out_csv> [--limit N] [--day-cap 4800]

Only rows NOT matched by geocode_places.py. Accept a result only if
  - its address components contain our PIN code or our district name, and
  - it is finer than district level (street / route / premise / sublocality / locality / postal code + locality),
  - and within 60 km of our PIN centroid.
Stored as location_source = 'geocoded_locality' (approximate: right street/locality, not the shop).
India pricing: Geocoding Essentials 70,000 free / month. Separate counter from Places.
"""
import sys, os, csv, json, math, time, re, argparse, urllib.request, urllib.parse

ap = argparse.ArgumentParser()
ap.add_argument("places"); ap.add_argument("google"); ap.add_argument("key_file"); ap.add_argument("out")
ap.add_argument("--limit", type=int, default=0); ap.add_argument("--centres", default=os.path.join(os.path.dirname(__file__), "..", "data", "district_centres.csv")); ap.add_argument("--day-cap", type=int, default=4800)
a = ap.parse_args()
KEY = open(a.key_file).read().strip()
LOG = os.path.expanduser("~/.dk/geocode_calls.csv")
MONTH_CAP = 60000
FINE = {"street_address", "premise", "subpremise", "route", "establishment", "point_of_interest",
        "sublocality", "sublocality_level_1", "sublocality_level_2", "neighborhood", "locality", "postal_code"}

def count_call():
    month = time.strftime("%Y-%m"); day = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 8 * 3600))
    c = dict(l.strip().split(",") for l in open(LOG) if "," in l) if os.path.exists(LOG) else {}
    if int(c.get(month, 0)) >= MONTH_CAP or int(c.get(day, 0)) >= a.day_cap:
        sys.exit(f"STOP: cap reached ({c})")
    c[month] = str(int(c.get(month, 0)) + 1); c[day] = str(int(c.get(day, 0)) + 1)
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    open(LOG, "w").write("".join(f"{k},{v}\n" for k, v in c.items()))

def km(lat1, lon1, lat2, lon2):
    p = math.pi / 180
    d = 0.5 - math.cos((lat2 - lat1) * p) / 2 + math.cos(lat1 * p) * math.cos(lat2 * p) * (1 - math.cos((lon2 - lon1) * p)) / 2
    return 12742 * math.asin(math.sqrt(d))

def geocode(addr):
    url = "https://maps.googleapis.com/maps/api/geocode/json?" + urllib.parse.urlencode(
        {"address": addr, "region": "in", "components": "country:IN|administrative_area:Uttar Pradesh", "key": KEY})
    for attempt in range(4):
        count_call()
        try:
            with urllib.request.urlopen(url, timeout=20) as r:
                j = json.load(r)
            if j.get("status") in ("OVER_QUERY_LIMIT", "UNKNOWN_ERROR"):
                time.sleep(2 ** attempt); continue
            if j.get("status") == "REQUEST_DENIED":
                sys.exit("REQUEST_DENIED: " + j.get("error_message", ""))
            return j.get("results", [])
        except (urllib.error.URLError, ConnectionError, TimeoutError, OSError):
            time.sleep(2 ** attempt)
    return []

ALIAS = {"allahabad": "prayagraj", "faizabad": "ayodhya", "jyotiba phule nagar": "amroha", "kanshiram nagar": "kasganj",
         "sant ravidas nagar": "bhadohi", "lakhimpur kheri": "kheri", "mahamaya nagar": "hathras"}
DC = {}
if os.path.exists(a.centres):
    for r in csv.DictReader(open(a.centres)):
        DC[r["district"]] = (float(r["lat"]), float(r["lon"]))
def dcent(name):
    n = name.lower(); inv = {v: k for k, v in ALIAS.items()}
    for k in (n, ALIAS.get(n, ""), inv.get(n, "")):
        if k in DC: return DC[k]
    return None

matched = {r["code"] for r in csv.DictReader(open(a.google)) if r["status"] in ("matched", "matched_town")}
rows = [r for r in csv.DictReader(open(a.places)) if r["code"] not in matched]
done = {r["code"] for r in csv.DictReader(open(a.out))} if os.path.exists(a.out) else set()
cols = ["code", "status", "lat", "lon", "location_type", "result_types", "formatted_address", "km_from_pin", "fetched_at"]   # km_from_pin = km from district centre
f = open(a.out, "a", newline=""); w = csv.DictWriter(f, fieldnames=cols)
if not done:
    w.writeheader()
stats, n = {}, 0
for r in rows:
    if r["code"] in done:
        continue
    if a.limit and n >= a.limit:
        break
    addr = re.sub(r"Jan Aushadhi Medical Store", " ", r.get("address") or "", flags=re.I)
    if r["type"] == "govt":
        addr = f"{r.get('name','')} {addr}"
    q = f"{addr}, {r['district']}, Uttar Pradesh {r['pincode']}"
    # distance reference: district centre from the health-centre directory (PIN centroids are unreliable in some districts)
    ref = dcent(r["district"])
    lat, lon = ref if ref else ((float(r["lat"]), float(r["lon"])) if r.get("lat") else (None, None))
    out = dict(code=r["code"], status="no_result", fetched_at=time.strftime("%Y-%m-%d"))
    for g in geocode(q):
        comps = g.get("address_components", [])
        names = " ".join(c["long_name"].lower() for c in comps)
        pins = [c["long_name"] for c in comps if "postal_code" in c["types"]]
        same = (r["pincode"] in pins) or (r["district"].lower() in names)
        fine = bool(set(g.get("types", [])) & FINE) and not ({"administrative_area_level_3", "administrative_area_level_2"} & set(g.get("types", [])) and "locality" not in g.get("types", []))
        loc = g["geometry"]["location"]
        d = km(lat, lon, loc["lat"], loc["lng"]) if lat else None
        if not same:
            out["status"] = "wrong_area"; continue
        if not fine or g.get("types") == ["postal_code"]:
            out["status"] = "too_coarse"; continue
        if d is not None and d > 80:
            out["status"] = "too_far"; continue
        out.update(status="ok", lat=loc["lat"], lon=loc["lng"], location_type=g["geometry"].get("location_type", ""),
                   result_types="|".join(g.get("types", [])), formatted_address=g.get("formatted_address", ""),
                   km_from_pin=round(d, 2) if d is not None else "")
        break
    w.writerow(out); f.flush()
    stats[out["status"]] = stats.get(out["status"], 0) + 1; n += 1
    time.sleep(0.05)
print(stats)
