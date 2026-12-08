"""Exact pins for Kendras that only have a street/village-level point: search Google Places for a
"Jan Aushadhi" listing INSIDE a small box (~RADIUS m) around that point. Automatic replacement for hand pinning.

usage: python3 -I nearby_kendras.py <places_kendra.csv> <places_geocoded.csv> <places_google_load.csv> <key_file> <out_csv>
                                    [--district Lucknow] [--radius 600] [--cache data/nearby_raw.jsonl] [--threads 4]

Phase 1 (resumable): one Places call per Kendra not yet exact; raw answers cached in --cache (JSONL), so a killed
run continues where it stopped and phase 2 can be re-tuned without new calls.
Phase 2 (decision, free): a candidate must be Jan Aushadhi-named, not closed, not already pinned to another Kendra,
and share a locality word with our address (or lie <150 m from our geocoded point).
Accept only if exactly ONE candidate passes, and no other Kendra claims the same listing (else 'ambiguous').
"""
import sys, os, csv, json, math, re, time, argparse, urllib.request, threading
from concurrent.futures import ThreadPoolExecutor
from collections import Counter
ap = argparse.ArgumentParser()
ap.add_argument("kendras"); ap.add_argument("geocoded"); ap.add_argument("google"); ap.add_argument("key_file"); ap.add_argument("out")
ap.add_argument("--district"); ap.add_argument("--radius", type=float, default=600)
ap.add_argument("--cache", default="nearby_raw.jsonl"); ap.add_argument("--threads", type=int, default=4)
ap.add_argument("--decide-only", action="store_true")
a = ap.parse_args()
KEY = open(a.key_file).read().strip()
OK = re.compile(r"jan\s*aush|janaush|janausdh|aausadh|pmbj|pradhan\s*mantri\s*bh|bhartiya\s*jan", re.I)
LOG = os.path.expanduser("~/.dk/places_calls.csv")
lock = threading.Lock()
def count():
    with lock:
        m = time.strftime("%Y-%m"); c = dict(l.strip().split(",") for l in open(LOG) if "," in l) if os.path.exists(LOG) else {}
        if int(c.get(m, 0)) >= 30000: raise SystemExit("STOP: monthly Places cap")
        c[m] = str(int(c.get(m, 0)) + 1); open(LOG, "w").write("".join(f"{k},{v}\n" for k, v in c.items()))
def km(a1, b1, a2, b2):
    p = math.pi / 180; x = 0.5 - math.cos((a2 - a1) * p) / 2 + math.cos(a1 * p) * math.cos(a2 * p) * (1 - math.cos((b2 - b1) * p)) / 2
    return 12742 * math.asin(math.sqrt(x))
STOP = set("shop no ground floor lucknow uttar pradesh india road near plot house complex lgf ugf the of and front infront "
           "opp sector block village post ward khasra khasara gata part tehsil district main market nagar".split())
def words(s): return {x for x in re.findall(r"[a-z]{4,}", s.lower()) if x not in STOP}

load = list(csv.DictReader(open(a.google)))
exact = {r["code"] for r in load if r["status"] == "matched"}
pinned = {r["place_id"] for r in load if r["status"] == "matched" and r["place_id"]}
geo = {r["code"]: r for r in csv.DictReader(open(a.geocoded)) if r["status"] == "ok"}
kend = {r["code"]: r for r in csv.DictReader(open(a.kendras))}
rows = [r for r in kend.values() if r["code"] in geo and r["code"] not in exact
        and (not a.district or r["district"].lower() == a.district.lower())]
done = {}
if os.path.exists(a.cache):
    for l in open(a.cache):
        try: d = json.loads(l); done[d["code"]] = d
        except Exception: pass
todo = [r for r in rows if r["code"] not in done]
print(f"targets {len(rows)}, cached {len(rows) - len(todo)}, to fetch {len(todo)}", flush=True)

def fetch(r):
    g = geo[r["code"]]; lat, lon = float(g["lat"]), float(g["lon"])
    dlat = a.radius / 111000; dlon = a.radius / (111000 * math.cos(lat * math.pi / 180))
    body = {"textQuery": "Jan Aushadhi Kendra", "regionCode": "IN", "maxResultCount": 10,
            "locationRestriction": {"rectangle": {"low": {"latitude": lat - dlat, "longitude": lon - dlon},
                                                  "high": {"latitude": lat + dlat, "longitude": lon + dlon}}}}
    req = urllib.request.Request("https://places.googleapis.com/v1/places:searchText", data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "X-Goog-Api-Key": KEY,
                                          "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location,places.businessStatus"})
    count()
    for attempt in range(3):
        try:
            ps = json.load(urllib.request.urlopen(req, timeout=20)).get("places", []); break
        except Exception:
            time.sleep(2)
    else:
        return  # not cached -> retried next run (that call is still counted)
    with lock:
        with open(a.cache, "a") as f: f.write(json.dumps({"code": r["code"], "lat": lat, "lon": lon, "places": ps}) + "\n")

if not a.decide_only and todo:
    with ThreadPoolExecutor(a.threads) as ex: list(ex.map(fetch, todo))
    done = {json.loads(l)["code"]: json.loads(l) for l in open(a.cache)}

res = []
for r in rows:
    d = done.get(r["code"])
    if not d: continue
    addr = words(r.get("address", "")) - words(r.get("district", "")) - {"aligarh","allahabad","prayagraj","faizabad","ayodhya","kanpur","varanasi","banaras","noida","ghaziabad","agra","meerut","gorakhpur","bareilly"}
    cands = []
    for p in d["places"]:
        nm = (p.get("displayName") or {}).get("text", "")
        if not OK.search(nm) or p["id"] in pinned or p.get("businessStatus", "OPERATIONAL") == "CLOSED_PERMANENTLY": continue
        dist = km(d["lat"], d["lon"], p["location"]["latitude"], p["location"]["longitude"])
        gtxt = p.get("formattedAddress", "") + " " + nm
        shared = addr & words(gtxt)
        nums = {x for x in re.findall(r"\d{2,}", r.get("address", ""))} & {x for x in re.findall(r"\d{2,}", gtxt)} - {r.get("pincode", "")}
        # strict: 2+ shared locality words, or 1 word + same house/plot number, or Google pin ~on our point
        if len(shared) >= 2 or (shared and nums) or dist < 0.05:
            cands.append((p, dist))
    out = dict(code=r["code"], n_candidates=len(cands), status="none" if not d["places"] else "no_address_match")
    if len(cands) == 1:
        p, dist = cands[0]
        out.update(status="single", place_id=p["id"], g_name=p["displayName"]["text"], g_address=p.get("formattedAddress", ""),
                   lat=p["location"]["latitude"], lon=p["location"]["longitude"], km_from_geocode=round(dist, 3))
    elif len(cands) > 1:
        out["status"] = "several"
    res.append(out)
c = Counter(x.get("place_id") for x in res if x["status"] == "single")
for x in res:
    if x["status"] == "single":
        x["status"] = "matched" if c[x["place_id"]] == 1 else "ambiguous"
cols = ["code", "status", "n_candidates", "place_id", "g_name", "g_address", "lat", "lon", "km_from_geocode"]
with open(a.out, "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=cols); w.writeheader(); w.writerows(res)
print(Counter(x["status"] for x in res))
