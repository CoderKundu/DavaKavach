"""
CODE DECIDES. Takes the model's reading and turns each line into a decision using our DB files:
  name (+strength, form) -> salt_key -> locked? banned? Rx schedule? -> switch allowed or not.
The model never chooses a salt_key, a substitute or a price. Same logic goes into lib/ (TypeScript) on site.

Line outcomes (status):
  matched      one salt_key; read clear; both reads agree        -> app may show options (unless locked/banned)
  confirm_by_symptom  one salt_key but fuzzy spelling / unsure read / reads disagree -> patient picks what it is for
               from a fixed icon grid (name not shown first); verify_symptom() passes only if the pick is in
               the salt's therapeutic class (Jan Aushadhi group), else पक्का नहीं. Never a bare yes/no.
  ambiguous    several salt_keys fit (e.g. "Pan" with no strength)  -> user picks from the list, or पक्का नहीं
  not_found    name not in DB                                       -> पक्का नहीं + symptom icons + e-Sanjeevani
  unreadable   model could not read                                 -> पक्का नहीं + symptom icons
"""
import csv, datetime, difflib, re, sys, unicodedata
from pathlib import Path

import os
DB = Path(os.environ.get("DK_DB") or Path(__file__).resolve().parent.parent.parent / "davakavach-db")
sys.path.insert(0, str(DB / "scripts"))
from saltkey import norm_salt, norm_strength  # noqa: E402

FORM_OF = {"tablet": {"tablet"}, "capsule": {"capsule"}, "syrup": {"oral liquid"}, "suspension": {"oral liquid"},
           "injection": {"injection"}, "drops": {"oral drops", "eye drops", "ear drops", "nasal drops"},
           "cream_ointment_gel": {"cream", "ointment", "gel", "lotion"}, "inhaler": {"inhaler", "respules", "capsule"},
           "sachet_powder": {"granules", "powder", "dusting powder"}}
STOP = {"tab", "tabs", "tablet", "tablets", "t", "cap", "caps", "capsule", "capsules", "c", "syp", "syr", "syrup",
        "susp", "suspension", "inj", "injection", "drops", "drop", "cream", "gel", "ointment", "oint", "oral",
        "strip", "bottle", "shampoo", "lotion", "soap", "wash", "facewash", "sunscreen", "of", "mg", "mcg", "ml", "gm", "g", "iu",
        # release/disintegration modifiers: dropped from the NAME key only. If a brand exists in two
        # releases (Glycomet 500 vs Glycomet 500 SR) both land on one key -> ambiguous -> user picks. Safe.
        "pr", "sr", "er", "xr", "cr", "mr", "xl", "la", "dt", "md", "ec", "prolonged", "release"}   # not "dr": "Dr. D3"
GENERIC_FORM = {"tablet": "tablet", "capsule": "capsule", "syrup": "oral liquid", "suspension": "oral liquid",
                "injection": "injection", "drops": "oral drops", "inhaler": "inhaler", "sachet_powder": "granules"}
NAME_ALIAS = {"d3": "cholecalciferol", "vit d3": "cholecalciferol", "vitamin d3": "cholecalciferol", "pcm": "paracetamol"}
SR_TOK = {"sr", "er", "xr", "cr", "pr", "mr", "xl", "od"}
UNIT = re.compile(r"(\d+(?:\.\d+)?)\s*(mg|mcg|µg|ug|gm|g|ml|iu|%)\b")
SYMPTOM_DEFAULT = ["fever_pain", "acidity_gas", "infection", "bp_heart", "diabetes", "cough_cold_allergy"]
# Symptom-icon check (Kundu, 6 Dec 2026): a handwriting match that is NOT an exact brands.csv hit is never confirmed
# with a bare "Is it X?" button. The patient picks what the medicine is for from a fixed grid (no hint, no candidate
# name shown first); code accepts only if the pick is in the candidate's therapeutic class, else पक्का नहीं.
SYMPTOM_GRID = ["fever_pain", "acidity_gas", "cough_cold_allergy", "infection", "diabetes", "bp_heart",
                "thyroid", "mind_sleep", "skin", "vitamins_supplements", "women_health", "dont_know"]
SYMPTOM_HI = {"fever_pain": "बुखार / दर्द", "acidity_gas": "गैस / एसिडिटी / पेट / उल्टी", "cough_cold_allergy": "खाँसी / ज़ुकाम / एलर्जी",
              "infection": "इन्फ़ेक्शन", "diabetes": "शुगर", "bp_heart": "बीपी / दिल", "thyroid": "थायरॉइड",
              "mind_sleep": "घबराहट / नींद / दिमाग़", "skin": "त्वचा", "vitamins_supplements": "ताक़त / विटामिन",
              "women_health": "महिला स्वास्थ्य", "dont_know": "पता नहीं"}
# Jan Aushadhi group_name (therapeutic class) -> icon. Salts outside JA have no class -> cannot be verified -> पक्का नहीं.
GROUP_ICON = [
    (r"analgesic|antipyretic|anti-inflammatory|ortho|migraine|gout", "fever_pain"),
    (r"gastro|anti-emetic|hepato|hemorrhoid|enzyme", "acidity_gas"),
    (r"respiratory|anti-histamin|throat", "cough_cold_allergy"),
    (r"antibiotic|anti-?fungal|anti-?viral|anti-?retroviral|malarial|anthelmintic|t\.b|covid", "infection"),
    (r"diabetic", "diabetes"),
    (r"cardiovascular|diuretic|anticoagulant", "bp_heart"),
    (r"thyroid", "thyroid"),
    (r"central nervous|alcoholism|smoking", "mind_sleep"),
    (r"derma|footcare|burn|mouth ulcer", "skin"),
    (r"supplement|vitamin|nutraceutical|electrolyte", "vitamins_supplements"),
    (r"gynaecolog|polycystic", "women_health"),
]
SALT_ICON_EXTRA = {"levothyroxine": {"thyroid"}, "thyroxine": {"thyroid"}, "carbimazole": {"thyroid"},
                   "methimazole": {"thyroid"}, "propylthiouracil": {"thyroid"}}
LOCK_TEXT_HI = "यह दवा डॉक्टर से पूछे बिना न बदलें। लिखा हुआ ब्रांड ही लें।"
ORD_HI = ["पहली", "दूसरी", "तीसरी", "चौथी", "पाँचवीं", "छठी", "सातवीं", "आठवीं"]


def ascii_lower(s):
    return unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()


def mkey(s):
    """'Thyronorm 50mcg Tablet' -> 'thyronorm 50'; 'Pan-D' -> 'pan d'."""
    s = UNIT.sub(r"\1", ascii_lower(s))
    s = re.sub(r"[^a-z0-9. ]", " ", s)
    toks = [t.strip(".") for t in s.split()]
    return " ".join(t for t in toks if t and t not in STOP)


def base_of(k):
    return " ".join(t for t in k.split() if not re.fullmatch(r"[\d.]+", t))


def nums(s):
    return {float(x) for x in re.findall(r"\d+(?:\.\d+)?", s or "")}


def load_high_risk(db=DB):
    with (db / "data" / "high_risk_salts.csv").open(encoding="utf-8", newline="") as f:
        return {
            row["salt"]: (row["category"], set(re.findall(r'"([^"]+)"', row["lock_forms"] or "")) or None,
                          row["sr_only"] == "t")
            for row in csv.DictReader(f)
        }


def lock_reasons(salt_key, high_risk):
    salts_part, _, tail = salt_key.partition(" | ")
    form = re.sub(r" (sr|gr|dt|md)$", "", tail).strip()
    why = []
    for part in salts_part.split(" + "):
        salt = re.sub(r"\s+[\d.]+\S*$", "", part).strip()
        rule = high_risk.get(salt)
        if rule:
            category, forms, sr_only = rule
            if (forms is None or form in forms) and (not sr_only or tail.endswith(" sr")):
                why.append(f"high_risk:{salt}:{category}")
    return why


class DBIndex:
    def __init__(self, db=DB, *, brands_path=None):
        self.full, self.base, self.brand = {}, {}, {}
        brands_path = Path(brands_path) if brands_path else db / "data" / "brands.csv"
        if not brands_path.is_file():
            raise FileNotFoundError(f"Brand catalog not found at {brands_path}. Restore the data bundle or set DK_DB.")
        with brands_path.open(encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                if r["salt_key_status"] != "ok" or not r["salt_key"]:
                    continue
                k = mkey(r["name"])
                rec = (r["salt_key"], int(r["id"]), r["mrp"], r["units_per_pack"], r["name"])
                self.full.setdefault(k, []).append(rec)
                self.base.setdefault(base_of(k), []).append(rec)
        self.base_keys = list(self.base)
        self.salts = set()
        with open(db / "data" / "all_salts.csv", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                self.salts.add(r["salt"])
        self.high_risk = load_high_risk(db)
        self.schedule = {}
        with open(db / "data" / "rx_schedule.csv", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                self.schedule[r["salt"]] = r["schedule"]
        self.salt_icons = {k: set(v) for k, v in SALT_ICON_EXTRA.items()}
        single, combo = {}, {}
        with open(db / "data" / "ja_products.csv", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                icons = {ic for pat, ic in GROUP_ICON if re.search(pat, r["group_name"] or "", re.I)}
                salts = [x for x in (r["salts"] or "").split("|") if x]
                if icons:
                    tgt = single if len(salts) == 1 else combo
                    for salt in salts:
                        tgt.setdefault(salt, set()).update(icons)
        # a salt's class comes from its single-ingredient JA products; combos only when no single product exists
        # (paracetamol alone = fever_pain, not the GI/respiratory classes of its combos)
        for salt in set(single) | set(combo):
            self.salt_icons.setdefault(salt, set()).update(single.get(salt) or combo.get(salt))
        with (db / "rules" / "pediatric_rules.csv").open(encoding="utf-8", newline="") as f:
            self.ped = list(csv.DictReader(f))
        self.banned_brand = set()
        with open(db / "rules" / "banned_fdc_brand_hits.csv", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r["match"] == "exact":
                    self.banned_brand.add(int(r["brand_id"]))

    # ------------------------------------------------------------ name -> candidates
    def candidates(self, name, strength, form):
        """Returns (records, how). how: exact | exact_base | generic | fuzzy | none."""
        if not name:
            return [], "none"
        k = mkey(name)
        st = nums(strength)
        if base_of(k) in NAME_ALIAS:
            return [("__generic__", NAME_ALIAS[base_of(k)], None, None, base_of(k))], "generic"
        if st and not nums(k):
            k2 = mkey(f"{name} {strength}")
            if k2 in self.full:
                return self.full[k2], "exact"
        allowed = FORM_OF.get(form)
        form_fits = lambda recs: not allowed or any(r[0].partition(" | ")[2].split(" ")[0] in allowed or
                                                    " ".join(r[0].partition(" | ")[2].split(" ")[:2]) in allowed for r in recs)
        if k in self.full and form_fits(self.full[k]):
            return self.full[k], "exact"
        b = base_of(k)
        if k in self.full and b not in self.base:
            return self.full[k], "exact"      # let the form check reject it
        if b in self.base:
            recs = self.base[b]
            want = st or nums(k)
            if want:
                recs = [r for r in recs if want <= nums(r[0].split("|")[0])]
            return recs, "exact_base"
        g = NAME_ALIAS.get(b) or norm_salt(b)
        if g in self.salts:
            return [("__generic__", g, None, None, b)], "generic"
        close = difflib.get_close_matches(b, self.base_keys, n=3, cutoff=0.86)
        recs = [r for c in close for r in self.base[c]]
        want = st or nums(k)
        if want:
            recs = [r for r in recs if want <= nums(r[0].split("|")[0])]
        return recs, ("fuzzy" if recs else "none")

    def locked(self, salt_key):
        """Returns list of reasons this salt_key must never be switched."""
        return lock_reasons(salt_key, self.high_risk)

    def icons_of(self, salt_key):
        """Therapeutic-class icons of every salt in the key (union). Empty set = class unknown."""
        out = set()
        for part in salt_key.partition(" | ")[0].split(" + "):
            out |= self.salt_icons.get(re.sub(r"\s+[\d.]+\S*$", "", part).strip(), set())
        return out

    def schedule_of(self, salt_key):
        order = {"X": 3, "H1": 2, "H": 1}
        best = ""
        for part in salt_key.partition(" | ")[0].split(" + "):
            s = self.schedule.get(re.sub(r"\s+[\d.]+\S*$", "", part).strip(), "")
            if order.get(s, 0) > order.get(best, 0):
                best = s
        return best


def _sr_filter(recs, text):
    toks = set(re.findall(r"[a-z]+", ascii_lower(text)))
    if toks & SR_TOK:
        kept = [r for r in recs if r[0] == "__generic__" or r[0].endswith(" sr")]
        return kept or recs
    for mod in ("md", "dt"):                      # mouth-dissolving / dispersible written -> only those
        if mod in toks:
            kept = [r for r in recs if r[0] == "__generic__" or r[0].endswith(" " + mod)]
            return kept or recs
    return recs


def _form_filter(recs, form):
    allowed = FORM_OF.get(form)
    if not allowed:
        return recs
    kept = [r for r in recs if r[0] == "__generic__" or r[0].partition(" | ")[2].replace(" sr", "").replace(" dt", "").replace(" md", "").replace(" gr", "").strip() in allowed]
    return kept or recs


def _symptom_gate(idx, out):
    if out["status"] == "confirm":
        # No bare yes/no. Fuzzy spelling, unsure read or disagreeing reads -> symptom-icon check.
        accept = sorted(idx.icons_of(out["salt_key"])) if out["salt_key"] else []
        if accept:
            out["status"] = "confirm_by_symptom"
            out["symptom_check"] = {"grid": SYMPTOM_GRID, "accept": accept,
                                    "show_name_before_pick": False}
        else:
            out["status"] = "not_found"
            out["why"].append("cannot verify by symptom: therapeutic class unknown")
        out["switch_allowed"] = out["status"] == "matched" and not out["locked"] and not out["banned"]


def decide_line(idx, line, second=None):
    """line: one item of the model's `lines`. second: the matching line from the double read (or None)."""
    out = {"line_no": line.get("line_no"), "read_as": line.get("medicine_name"), "strength_read": line.get("strength"),
           "status": None, "salt_key": None, "options": [], "locked": [], "schedule": "", "banned": False,
           "switch_allowed": False, "why": [], "symptom_icons": [], "voice_hi": ""}
    if line.get("crossed_out"):
        out.update(status="crossed_out", why=["line struck out by doctor"])
        return out
    raw = ascii_lower(f"{line.get('raw_text') or ''} {line.get('dose_pattern') or ''}")
    if line.get("given_in_clinic") or re.search(r"\bstat\b|\bivf\b|\bi\.?v\.? ?(stat|drip|infusion)", raw):
        # given at the hospital: nothing to buy or switch (code double-checks the model's flag with "stat"/"IVF")
        out.update(status="given_in_clinic", why=["given at the clinic (STAT / IV); not for the patient to buy"])
        out["voice_hi"] = f"{(ORD_HI + [''] * 20)[(out['line_no'] or 1) - 1]} दवा अस्पताल में ही दी गई है। इसे ख़रीदना नहीं है।".strip()
        return out
    if line.get("read_status") == "unreadable" or not line.get("medicine_name"):
        out["status"] = "unreadable"
    else:
        recs, how = idx.candidates(line["medicine_name"], line.get("strength"), line.get("form"))
        before = recs
        recs = _form_filter(recs, line.get("form"))
        form_clash = bool(FORM_OF.get(line.get("form"))) and recs is before and recs and not any(
            r[0] == "__generic__" or r[0].partition(" | ")[2].split(" ")[0] in FORM_OF[line["form"]] or
            " ".join(r[0].partition(" | ")[2].split(" ")[:2]) in FORM_OF[line["form"]] for r in recs)
        if form_clash:
            # drops must never become a tablet or an injection, whatever the spelling match (Crocin drop -> Crocin 1000 tab)
            out["why"].append(f"written form '{line.get('form')}' not found for this name in DB")
            recs, how = [], "none"
        st_txt = line.get("strength") or ""
        st_read = set() if re.fullmatch(r"\s*[\d.]+\s*(ml|drops?)\s*", st_txt, re.I) else nums(st_txt)   # "5ml" is a dose, not a strength
        if st_read and recs and how != "generic":
            def st_ok(r):   # "625" on Moxikind-CV = 500 + 125; brand-name numbers count too
                sk = nums(r[0].split("|")[0])
                return st_read <= sk or st_read <= nums(r[4]) or st_read == {sum(sk)}
            kept = [r for r in recs if st_ok(r)]
            if not kept:
                out["why"].append(f"written strength {line.get('strength')} not found for this name in DB")
            recs = kept
            how = how if recs else "none"
        base_guess = how == "exact_base" and not st_read and not nums(line.get("medicine_name"))
        recs = _sr_filter(recs, f"{line.get('medicine_name')} {line.get('strength') or ''} {line.get('raw_text') or ''}")
        out["match_how"] = how
        if how == "generic":
            g = recs[0][1]
            st, _ = norm_strength(line.get("strength") or "")
            out["generic_salt"] = g
            if st:
                form = GENERIC_FORM.get(line.get("form"), "tablet")
                out["salt_key"] = f"{g} {st} | {form}"
                out["status"] = "matched" if line.get("read_status") == "clear" else "confirm"
            else:
                out["status"] = "ambiguous"
                out["why"].append("generic name without strength")
        else:
            keys = sorted({r[0] for r in recs})
            out["options"] = [{"salt_key": k, "example_brand": next(r[4] for r in recs if r[0] == k)} for k in keys[:6]]
            if not keys:
                out["status"] = "not_found"
            elif len(keys) > 1 and how == "fuzzy":
                # spelling only looks like several brands: never offer a pick-list of look-alikes
                out["status"] = "not_found"
                out["options"] = []
                out["why"].append(f"'{line['medicine_name']}' only looks like other brands; not offered")
            elif len(keys) > 1:
                out["status"] = "ambiguous"
                out["why"].append(f"{len(keys)} different compositions fit '{line['medicine_name']}'")
            else:
                out["salt_key"] = keys[0]
                out["banned"] = any(r[1] in idx.banned_brand for r in recs)
                out["status"] = "matched" if (how == "exact" or (how == "exact_base" and not base_guess)) and line.get("read_status") == "clear" else "confirm"
                if base_guess:
                    out["why"].append("strength not written; DB brand has a strength")
                if how == "fuzzy":
                    out["why"].append(f"spelling close to '{recs[0][4]}', ask the patient")
        # double-read check: the second read must give the same name+strength
        if second is not None and out["status"] in ("matched", "confirm"):
            # reads agree when the second read resolves to the same salt_key (formatting may differ)
            other = decide_line(idx, second) if second.get("medicine_name") else {"salt_key": None}
            if other["salt_key"] != out["salt_key"]:
                out["status"] = "confirm"
                out["why"].append(f"two reads disagree: '{line.get('medicine_name')} {line.get('strength') or ''}' vs '{second.get('medicine_name')} {second.get('strength') or ''}'")
        if line.get("read_status") == "unsure" and out["status"] == "matched":
            out["status"] = "confirm"
        if (line.get("confidence") or 0) < 0.8 and out["status"] == "matched":
            out["status"] = "confirm"
            out["why"].append("model confidence < 0.8")
    if out["salt_key"]:
        out["locked"] = idx.locked(out["salt_key"])
        out["schedule"] = idx.schedule_of(out["salt_key"])
    _symptom_gate(idx, out)
    out["switch_allowed"] = out["status"] == "matched" and not out["locked"] and not out["banned"]
    if out["status"] in ("unreadable", "not_found", "ambiguous"):
        first = line.get("likely_use")
        icons = ([first] if first and first not in ("unknown", "other") else []) + [s for s in SYMPTOM_DEFAULT if s != first]
        out["symptom_icons"] = icons[:3]
    out["voice_hi"] = voice_hi(out, line)
    return out


def verify_symptom(d, picked):
    """Patient tapped `picked` on the symptom grid. Returns the updated decision (copy)."""
    d = dict(d, why=list(d["why"]))
    if d.get("status") != "confirm_by_symptom":
        return d
    if picked in d["symptom_check"]["accept"]:
        d["status"] = "matched"
        if d.get("options"):
            d["read_as"] = d["options"][0]["example_brand"]   # speak the real brand, not the misreading
            d["strength_read"] = None
        d["why"].append(f"patient's use '{picked}' matches the class of {d['salt_key']}")
        d["switch_allowed"] = not d["locked"] and not d["banned"]
    else:
        d["status"] = "unsure"
        d["salt_key"], d["options"], d["switch_allowed"] = None, [], False
        d["why"].append(f"patient's use '{picked}' does not match; पक्का नहीं")
        d["symptom_icons"] = []
    d["voice_hi"] = voice_hi(d, {})
    return d


def voice_hi(d, line):
    n = d["line_no"] or 1
    ordw = ORD_HI[n - 1] if 0 < n <= len(ORD_HI) else f"{n}वीं"
    name = (d["read_as"] or "").strip()
    st = (d["strength_read"] or "").strip()
    name = f"{name} {st}".strip() if st and st not in name else name
    st = ""
    if d["status"] == "crossed_out":
        return f"{ordw} लाइन डॉक्टर ने काट दी है।"
    if d["status"] == "confirm_by_symptom":
        return f"{ordw} दवा ठीक से नहीं पढ़ पाए। यह दवा किस लिए है? नीचे से चुनें।"
    if d["status"] in ("unreadable", "not_found", "unsure"):
        return f"{ordw} दवा पक्का नहीं पढ़ पाए। यह दवा किस लिए है, नीचे चुनें, या डॉक्टर से पूछें।"
    if d["status"] == "ambiguous":
        return f"{ordw} दवा {name} के कई रूप हैं। सही वाला चुनें, या पक्का नहीं दबाएँ।"
    if d["locked"]:
        return f"{ordw} दवा {name}। {LOCK_TEXT_HI}"
    if d["banned"]:
        return f"{ordw} दवा {name} पर सरकार ने रोक लगाई है। कृपया डॉक्टर को दिखाएँ।"
    return f"{ordw} दवा {name}। इसके सस्ते और मुफ़्त विकल्प नीचे हैं।"


# ------------------------------------------------------------ strip MRP (old-strip rescue)
MRP_RE = re.compile(r"(?:m\.?\s*r\.?\s*p\.?|mrp)[^0-9]{0,25}?(\d{1,5}(?:\.\d{1,2})?)", re.I)


def check_mrp(idx, strip, salt_key, brand_hint=None):
    """Code validates the MRP the model read. Returns dict(status, value, why)."""
    out = {"status": "none", "value": None, "why": []}
    if not strip or not strip.get("mrp_text"):
        return out
    m = MRP_RE.search(strip["mrp_text"].replace("₹", " ").replace("Rs", " "))
    v = float(m.group(1)) if m else None
    out["value"] = v
    if v is None:
        out.update(status="rejected", why=["no number after MRP"])
        return out
    if strip.get("mrp_value") is None or abs(float(strip["mrp_value"]) - v) > 0.01:
        out["why"].append(f"model value {strip.get('mrp_value')} != text {v}")
        out["status"] = "rejected"
        return out
    if not strip.get("mrp_fully_visible"):
        out.update(status="needs_store_confirm", why=["MRP partly hidden"])
        return out
    if not (0.5 <= v <= 20000):
        out.update(status="rejected", why=["outside sane range"])
        return out
    # compare with DB MRPs of brands with this salt_key (2023-24 index, so allow drift)
    if salt_key:
        dbm = [float(r[2]) for recs in idx.full.values() for r in recs if r[0] == salt_key and r[2]] if brand_hint is None else \
              [float(r[2]) for r in idx.full.get(mkey(brand_hint), []) if r[0] == salt_key and r[2]]
        if dbm:
            lo, hi = min(dbm), max(dbm)
            if not (lo * 0.5 <= v <= hi * 2.0):
                out.update(status="needs_store_confirm", why=[f"₹{v} far from DB range ₹{lo}-{hi}"])
                return out
    out["status"] = "verified_read"
    out["why"].append("number matches text, fully visible, in range; trusted after 2 sites or the store agree")
    return out


def age_years(text):
    """'9 months' -> 0.75, '38 yrs' -> 38, '6 साल' -> 6. None if unknown."""
    if not text:
        return None
    t = ascii_lower(text) + " " + (text or "")
    m = re.search(r"(\d+(?:\.\d+)?)\s*(m\b|mo|mon|month|mahin|महीन)", t)
    if m:
        return round(float(m.group(1)) / 12, 2)
    m = re.search(r"(\d+(?:\.\d+)?)\s*(d\b|day|din|दिन)", t)
    if m:
        return round(float(m.group(1)) / 365, 3)
    m = re.search(r"(\d+(?:\.\d+)?)", t)
    return float(m.group(1)) if m else None


def pediatric(idx, d, age):
    """Apply rules/pediatric_rules.csv to one decided line. Returns list of hits (rule_id, action, message_hi)."""
    if age is None or age >= 18 or not d.get("salt_key"):
        return []
    salts_part, _, tail = d["salt_key"].partition(" | ")
    salts = {re.sub(r"\s+[\d.]+\S*$", "", p).strip() for p in salts_part.split(" + ")}
    strengths = {re.sub(r"\s+[\d.]+\S*$", "", p).strip(): nums(p) for p in salts_part.split(" + ")}
    form = tail.split(" ")[0] if not tail.startswith("oral") else " ".join(tail.split(" ")[:2])
    hits = []
    for r in idx.ped:
        if r["age_below_years"] and age >= float(r["age_below_years"]):
            continue
        rs = r["salts"]
        if rs != "*":
            need = rs.split("+") if "+" in rs else None
            if need and not set(need) <= salts:
                continue
            if not need and not (set(rs.split("|")) & salts):
                continue
        if r["forms"]:
            if r["forms"].startswith("sr"):
                if not tail.endswith(" sr"):
                    continue
            elif form not in r["forms"].split("|"):
                continue
        if r["strength_over_mg"]:
            hit_salts = salts if rs == "*" else (set(rs.split("|")) & salts)
            if not any(max(strengths.get(x) or {0}) > float(r["strength_over_mg"]) for x in hit_salts):
                continue
        hits.append({"rule": r["rule_id"], "action": r["action"], "text_hi": r["message_hi"], "text_en": r["message_en"]})
    return hits


def decide(idx, read, second=None, age=None):
    """Full decision for one image. read/second: model JSON outputs."""
    v = read["image_check"]["verdict"]
    res = {"verdict": v, "lines": [], "strip_mrp": None}
    if v != "ok":
        res["voice_hi"] = {"blurry": "फ़ोटो धुंधली है। फ़ोन स्थिर रखकर, रोशनी में दोबारा फ़ोटो लें।",
                           "cropped_or_dark": "फ़ोटो कटी या अंधेरी है। पूरी पर्ची रोशनी में दोबारा फ़ोटो लें।",
                           "selfie_or_person": "यह पर्ची की फ़ोटो नहीं लगती। कृपया दवा की पर्ची या पत्ते की फ़ोटो लें।",
                           "not_medical": "यह दवा की पर्ची नहीं लगती। कृपया पर्ची या दवा के पत्ते की फ़ोटो लें।"}[v]
        return res
    if second is not None and second["image_check"]["verdict"] != "ok":
        res["double_read_note"] = f"second read said {second['image_check']['verdict']}"
    sec_lines = (second or {}).get("lines", []) if second else []
    for i, ln in enumerate(read.get("lines", [])):
        partner = None
        if second is not None:
            partner = next((s for s in sec_lines if s.get("line_no") == ln.get("line_no")), sec_lines[i] if i < len(sec_lines) else {})
        res["lines"].append(decide_line(idx, ln, partner))
    if second is not None and len(sec_lines) != len(read.get("lines", [])):
        res["double_read_note"] = f"line count differs: {len(read.get('lines', []))} vs {len(sec_lines)}"
        for d in res["lines"]:
            if d["status"] == "matched":
                d["status"] = "confirm"
                d["why"].append("line count differs between reads")
                _symptom_gate(idx, d)
    age = age if age is not None else age_years(read.get("patient_age_text"))
    res["patient_age_years"] = age
    for d in res["lines"]:
        d["pediatric"] = pediatric(idx, d, age)
        if any(h["action"] in ("lock_and_verify", "banned") for h in d["pediatric"]):
            d["switch_allowed"] = False
        if any(h["action"] == "banned" for h in d["pediatric"]):
            d["banned"] = True
    strip = read.get("strip") or {}
    exp = re.search(r"(\d{1,2})\s*[/.-]\s*(\d{4}|\d{2})\b", strip.get("expiry_text") or "")
    if exp:
        mm, yy = int(exp.group(1)), int(exp.group(2))
        yy += 2000 if yy < 100 else 0
        today = datetime.date.today()
        res["strip_expired"] = (yy, mm) < (today.year, today.month)
        if res["strip_expired"]:
            res["strip_note_hi"] = "यह पत्ता एक्सपायर हो चुका है। इसकी दवा न खाएँ; सिर्फ़ नाम और दाम देखने के लिए इस्तेमाल हुआ।"
    if strip.get("mrp_text"):
        sk = next((d["salt_key"] for d in res["lines"] if d["salt_key"]), None)
        res["strip_mrp"] = check_mrp(idx, strip, sk, strip.get("brand_text"))
    return res
