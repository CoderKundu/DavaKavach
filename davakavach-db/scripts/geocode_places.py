"""Exact locations for Kendras / govt facilities via Google Places API (New) Text Search.

usage: python3 -I geocode_places.py <places_csv> <pincodes.csv> <key_file> <out_csv> [--district Lucknow] [--limit N]

- One Text Search per place: "<kind> <address> <district> <pincode> Uttar Pradesh", biased to the PIN centroid.
- Code accepts a result only if:
    * the name looks right (Kendra: jan aushadhi / pmbj / janaushadhi / pradhan mantri bhartiya; govt: chc/phc/hospital/...)
    * it lies within MAX_KM of the PIN centroid (or district centroid)
  otherwise the row keeps its approximate location.
- Google terms: place_id may be stored indefinitely; lat/lng only cached up to 30 days.
  We store place_id + coords with fetched_at; refresh coords from place_id when older than 30 days.
- Resumable: rows already in out_csv are skipped. India pricing: 35k free Text Search Pro calls / month.
"""
import http.client, sys, os, csv, json, math, time, re, argparse, urllib.request

ap = argparse.ArgumentParser()
ap.add_argument("places"); ap.add_argument("pincodes"); ap.add_argument("key_file"); ap.add_argument("out")
ap.add_argument("--district"); ap.add_argument("--limit", type=int, default=0)
ap.add_argument("--retry-from", help="pass 2: only re-query codes rejected in this earlier output")
ap.add_argument("--codes", help="file with one code per line: only these")
ap.add_argument("--day-cap", type=int, default=4800, help="max calls per Google (Pacific) day")
a = ap.parse_args()
KEY = open(a.key_file).read().strip()
MAX_KM = 8.0
URL = "https://places.googleapis.com/v1/places:searchText"
FIELDS = "places.id,places.displayName,places.formattedAddress,places.location,places.businessStatus,places.types"
OK_NAME = {
    "ja_kendra": re.compile(r"jan\s*aush|janaush|pmbj|pradhan\s*mantri\s*bh|generic\s*medic", re.I),
    "govt": re.compile(r"\b(c\.?h\.?c|p\.?h\.?c|samudayik|swasth|community\s+health|primary\s+health|hospital|aspatal|medical\s+college|swasthya|chikitsalaya|health\s+cent)", re.I),
}

def skel(t):
    """consonant skeleton for Hindi place-name spelling variants: Khandoli/Khandauli, Meza/Meja, Samshabad/Shamsabad"""
    t = t.lower().replace("z", "j").replace("w", "v").replace("q", "k").replace("ph", "f")
    t = re.sub(r"[aeiouhy]", "", t)
    return re.sub(r"(.)\1+", r"\1", t)

def km(lat1, lon1, lat2, lon2):
    p = math.pi / 180
    d = 0.5 - math.cos((lat2 - lat1) * p) / 2 + math.cos(lat1 * p) * math.cos(lat2 * p) * (1 - math.cos((lon2 - lon1) * p)) / 2
    return 12742 * math.asin(math.sqrt(d))

STOP = set("""lucknow uttar pradesh india road near shop opposite front behind beside floor ground complex market
sector block nagar colony chauraha marg jan aushadhi kendra medical store pradhan mantri bhartiya janaushadhi
generic district dist post office main plot extn extension phase lane gali opp""".split())

def addr_score(ours, theirs):
    """Code check that Google's address is really this Kendra: shared locality words + shared house numbers."""
    ours = re.sub(r"\b2\d{5}\b", " ", ours)            # drop PIN
    sq = re.sub(r"[^a-z0-9]", "", ours.lower())          # PDF addresses are often run together
    digits = re.sub(r"[^0-9]", " ", ours)
    words = {t for t in re.findall(r"[a-z]{4,}", theirs.lower()) if t not in STOP}
    loc = {t for t in words if t in sq}
    nums = {n for n in re.findall(r"\d{2,}", theirs) if not re.fullmatch(r"2\d{5}", n)}   # skip PIN
    our_nums = set(re.findall(r"\d{2,}", digits)) | set(re.findall(r"\d{2,}", ours))
    num_hit = any(n in our_nums or (len(n) >= 3 and n in sq) for n in nums)
    return len(loc), num_hit

CALL_LOG = os.path.expanduser("~/.dk/places_calls.csv")   # month,count — hard stop below Google's free cap
MONTH_CAP = 30000   # India free cap for Text Search Pro is 35,000/month; keep a margin

DAY_CAP = a.day_cap

def count_call():
    month = time.strftime("%Y-%m")
    day = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 8 * 3600))   # Google quota day = US Pacific
    dc = {}
    dlog = CALL_LOG.replace(".csv", "_daily.csv")
    if os.path.exists(dlog):
        dc = dict(l.strip().split(",") for l in open(dlog) if "," in l)
    if int(dc.get(day, 0)) + 1 > DAY_CAP:
        sys.exit(f"STOP: daily cap {DAY_CAP} reached for {day}.")
    dc[day] = str(int(dc.get(day, 0)) + 1)
    open(dlog, "w").write("".join(f"{k},{v}\n" for k, v in dc.items()))
    c = {}
    if os.path.exists(CALL_LOG):
        c = dict(l.strip().split(",") for l in open(CALL_LOG) if "," in l)
    n = int(c.get(month, 0)) + 1
    if n > MONTH_CAP:
        sys.exit(f"STOP: {n-1} Places calls already this month (cap {MONTH_CAP}).")
    c[month] = str(n)
    open(CALL_LOG, "w").write("".join(f"{k},{v}\n" for k, v in c.items()))

def search(q, lat, lon):
    body = {"textQuery": q, "regionCode": "IN", "maxResultCount": 5}
    if lat:
        body["locationBias"] = {"circle": {"center": {"latitude": lat, "longitude": lon}, "radius": 15000.0}}
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), method="POST", headers={
        "Content-Type": "application/json", "X-Goog-Api-Key": KEY, "X-Goog-FieldMask": FIELDS})
    for attempt in range(4):
        count_call()
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.load(r).get("places", [])
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 503):
                time.sleep(2 ** attempt); continue
            raise
        except (urllib.error.URLError, ConnectionError, TimeoutError, OSError):
            time.sleep(2 ** attempt); continue
    return []

rows = list(csv.DictReader(open(a.places)))
RETRY = {"too_far", "address_mismatch", "name_mismatch"}
if a.retry_from:
    prev = {r["code"]: r["status"] for r in csv.DictReader(open(a.retry_from))}
    rows = [r for r in rows if prev.get(r["code"]) in RETRY]
if a.codes:
    want = {l.strip() for l in open(a.codes) if l.strip()}
    rows = [r for r in rows if r["code"] in want]
if a.district:
    rows = [r for r in rows if r["district"].lower() == a.district.lower()]
done = set()
if os.path.exists(a.out):
    done = {r["code"] for r in csv.DictReader(open(a.out))}
cols = ["code", "type", "status", "place_id", "g_name", "g_address", "lat", "lon", "km_from_pin", "business_status", "fetched_at", "score", "cand_name", "cand_address", "cand_km", "cand_place_id", "cand_lat", "cand_lon"]
f = open(a.out, "a", newline="")
w = csv.DictWriter(f, fieldnames=cols)
if not done:
    w.writeheader()
n = 0
stats = {}
for r in rows:
    if r["code"] in done:
        continue
    if a.limit and n >= a.limit:
        break
    kind = "Jan Aushadhi Kendra" if r["type"] == "ja_kendra" else (r.get("name") or "")
    addr = re.sub(r"Jan Aushadhi Medical Store", " ", r.get("address") or "", flags=re.I)
    q = f"{kind} {addr} {r['district']} {r['pincode']} Uttar Pradesh"
    if a.retry_from:   # pass 2: looser query (no PIN), wider radius only for strong address matches
        q = f"Jan Aushadhi {addr} {r['district']}" if r["type"] == "ja_kendra" else f"{kind} {addr} {r['district']}"
    lat = float(r["lat"]) if r.get("lat") else None
    lon = float(r["lon"]) if r.get("lon") else None
    out = dict(code=r["code"], type=r["type"], status="no_result", fetched_at=time.strftime("%Y-%m-%d"))
    best = None
    if r["type"] == "govt":
        town = re.sub(r"\b(chc|phc|sdh|dh|community|primary|health|centre|center|hospital|district|combined|women|general|medical|college|and|govt|sub|divisional)\b", " ", (r.get("name") or "").lower())
        town_toks = [t for t in re.findall(r"[a-z]{4,}", town) + re.findall(r"[a-z]{4,}", addr.lower()) if t not in STOP]
        lvl = {"CHC": "Community Health Centre", "PHC": "Primary Health Centre"}.get(r.get("facility_level"), "")
        q = f"{lvl} {r.get('name')} {addr} {r['district']} Uttar Pradesh"
    if r["type"] != "govt" and len(re.sub(r"[^a-z]", "", addr.lower().replace("lucknow", "").replace("uttarpradesh", ""))) < 12:
        out["status"] = "address_too_vague"; w.writerow(out); n += 1
        stats[out["status"]] = stats.get(out["status"], 0) + 1; continue
    for i, p in enumerate(search(q, lat, lon)):
        name = (p.get("displayName") or {}).get("text", "")
        loc = p.get("location") or {}
        d = km(lat, lon, loc["latitude"], loc["longitude"]) if lat and loc else None
        if i == 0:
            out.update(cand_name=name, cand_address=p.get("formattedAddress", ""), cand_km=round(d, 2) if d is not None else "",
                       cand_place_id=p.get("id", ""), cand_lat=loc.get("latitude", ""), cand_lon=loc.get("longitude", ""))
        if not OK_NAME[r["type"]].search(name):
            out["status"] = out["status"] if best else "name_mismatch"; continue
        if r["type"] == "govt":
            gname, gaddr2 = name.lower(), p.get("formattedAddress", "").lower()
            GENERIC = set("community primary health centre center hospital govt government district combined women general sub divisional medical college chc phc sadar samudayik swasthya swasthiya kendra".split())
            sk = {skel(t) for t in town_toks if len(skel(t)) >= 3}
            gname_sk = {skel(t) for t in re.findall(r"[a-z]{3,}", gname)}
            extra = [t for t in re.findall(r"[a-z]{3,}", gname) if t not in GENERIC and t not in STOP and skel(t) not in sk]
            in_name = any(t in gname for t in town_toks) or bool(sk & gname_sk)
            hit = bool(town_toks) and (in_name or (any(t in gaddr2 for t in town_toks) and not extra))
            gpin = re.findall(r"\b(2\d{5})\b", gaddr2)
            same = (r["district"].lower() in gaddr2) or bool(gpin and r["pincode"] and gpin[-1][:3] == str(r["pincode"])[:3])
            if not (hit and same) or d is None or d > 25:
                out["status"] = out["status"] if best else ("too_far" if hit else "address_mismatch"); continue
            sc = 1
            if not best:
                best = (p, name, loc, d, sc)
            continue
        nloc, num_hit = addr_score(addr, p.get("formattedAddress", ""))
        gaddr = p.get("formattedAddress", "")
        same_area = (r["pincode"] and r["pincode"] in gaddr) or (r["district"].lower() in gaddr.lower())
        # PIN centroids are often far off in rural UP; trust a strong address match in the same district/PIN
        strong = (nloc >= 3 or (nloc >= 2 and num_hit)) and same_area
        if d is None or d > (60.0 if (a.retry_from and strong) else MAX_KM):
            out["status"] = out["status"] if best else "too_far"; continue
        if not (nloc >= 2 or (nloc >= 1 and num_hit)):
            out["status"] = out["status"] if best else "address_mismatch"; continue
        sc = nloc + 2 * num_hit
        if not best or sc > best[4]:
            best = (p, name, loc, d, sc)
    if best:
        p, name, loc, d, sc = best
        out.update(status="matched", place_id=p["id"], g_name=name, g_address=p.get("formattedAddress", ""),
                   lat=loc["latitude"], lon=loc["longitude"], km_from_pin=round(d, 2),
                   business_status=p.get("businessStatus", ""), score=sc)
    w.writerow(out); f.flush()
    stats[out["status"]] = stats.get(out["status"], 0) + 1
    n += 1
    time.sleep(0.1)
print(stats)
