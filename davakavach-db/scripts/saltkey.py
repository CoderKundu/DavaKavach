"""
DavaKavach salt_key normaliser — shared by every importer.

salt_key format (handoff):
    "<salt> <strength> + <salt> <strength> | <form>[ <modifier>]"
    salts sorted alphabetically, e.g.
    "domperidone 30mg + pantoprazole 40mg | capsule sr"

Rules (keep these identical across datasets, or joins break):
  * salt names: lowercase, ASCII, synonyms folded (SYNONYMS), pharmacopoeia
    tags (IP/BP/USP) dropped, trailing counter-ions dropped (COUNTER_IONS)
    unless that would leave nothing or only an ion.
  * strengths: mass -> mg ("0.5mg" stays mg; <1mg shown as mcg, e.g. 25mcg);
    g -> mg; IU kept as "iu"; % kept as "%";
    liquids are per ml: "125mg/5ml" -> "25mg/ml".
  * form: one of FORM_MAP values.
  * modifier: only "sr" (any SR/ER/XR/XL/CR/PR/MR/LA/CD/TR/retard /
    prolonged/sustained/extended/controlled/modified release).
    DT/MD/DR/EC/GR are NOT in the key (kept in modifier_raw).
"""
import re
import unicodedata

# ---------------------------------------------------------------- synonyms
SYNONYMS = {
    "amoxycillin": "amoxicillin",
    "thyroxine": "levothyroxine",
    "l-thyroxine": "levothyroxine",
    "acetaminophen": "paracetamol",
    "frusemide": "furosemide",
    "cephalexin": "cefalexin",
    "cephadroxil": "cefadroxil",
    "cefadroxyl": "cefadroxil",
    "beclomethasone": "beclometasone",
    "lignocaine": "lidocaine",
    "chlorpheniramine": "chlorphenamine",
    "dicyclomine": "dicycloverine",
    "glibenclamide": "glibenclamide",
    "mecobalamin": "methylcobalamin",
    "vitamin d3": "cholecalciferol",
    "vitamin b12": "cyanocobalamin",
    "vitamin c": "ascorbic acid",
    "vitamin b6": "pyridoxine",
    "vitamin b1": "thiamine",
    "thiamin": "thiamine",
    "riboflavine": "riboflavin",
    "folic acid": "folic acid",
    "salbutamol sulphate": "salbutamol",
    "albuterol": "salbutamol",
    "levosalbutamol sulphate": "levosalbutamol",
    "potassium clavulanate": "clavulanic acid",
    "clavulanate potassium": "clavulanic acid",
    "clavulanate": "clavulanic acid",
    "diluted potassium clavulanate": "clavulanic acid",
    "oestradiol": "estradiol",
    "adrenaline": "epinephrine",
    "noradrenaline": "norepinephrine",
    "aluminium hydroxide": "aluminium hydroxide",
    "aluminum hydroxide": "aluminium hydroxide",
    "magnesium hydroxide": "magnesium hydroxide",
    "simethicone": "simethicone",
    "dimethicone": "simethicone",
    "activated dimethicone": "simethicone",
    "activated simethicone": "simethicone",
    "isoniazid": "isoniazid",
    "rifampin": "rifampicin",
    "divalproex sodium": "divalproex",
    "cetrizine": "cetirizine",
    "levo thyroxine": "levothyroxine",
    "methyl ergometrine": "methylergometrine",
    "nimesulid": "nimesulide",
    "cyanocobalamine": "cyanocobalamin",
    "diclofenac dithylamine": "diclofenac",
    "diclofenac diethylamine": "diclofenac",
    "oral rehydration salts": "oral rehydration salts",
    "rehydration salts": "oral rehydration salts",
    "levocetrizine": "levocetirizine",
    "etophylline": "etofylline",
    "etophyllin": "etofylline",
    "mometasone furoate": "mometasone",
    "insulin human soluble": "human insulin",
    "soluble insulin": "human insulin",
    "human insulin soluble insulin": "human insulin",
    "guaiphenesin": "guaifenesin",
    "torsemide": "torasemide",
    "mesalamine": "mesalazine",
    "aciclovir": "acyclovir",
    "phenobarbitone": "phenobarbital",
    "benzhexol": "trihexyphenidyl",
    "carboxymethlycellulose": "carboxymethylcellulose",
    "carboxymethyl cellulose": "carboxymethylcellulose",
    "megaldrate": "magaldrate",
    "co-trimoxazole": "sulfamethoxazole + trimethoprim",
    "metformin hydrochloride": "metformin",
    "esomeprazole magnesium trihydrate": "esomeprazole",
    "pantoprazole sodium sesquihydrate": "pantoprazole",
    "doxycycline hyclate": "doxycycline",
    "ofloxacin": "ofloxacin",
    # valproate family kept apart on purpose: sodium valproate, valproic acid, divalproex are not mg-for-mg swaps
    "levocetirizine dihydrochloride": "levocetirizine",
    "montelukast sodium": "montelukast",
    "ursodeoxycholic acid": "ursodeoxycholic acid",
    "ursodiol": "ursodeoxycholic acid",
    "acetylsalicylic acid": "aspirin",
    "glyceryl trinitrate": "nitroglycerin",
    "nitroglycerine": "nitroglycerin",
    "ondansetron hydrochloride": "ondansetron",
    "ferrous fumarate": "ferrous fumarate",
    "l-methylfolate": "levomefolate",
    "l-methylfolate calcium": "levomefolate",
    "methylfolate": "levomefolate",
    "calcium carbonate": "calcium carbonate",
    "pyridoxine hydrochloride": "pyridoxine",
    "lactic acid bacillus": "lactobacillus",
    "lactic acid bacillus spores": "lactobacillus",
    "omega 3 fatty acids": "omega-3 fatty acids",
    "insulin human": "human insulin",
}

def _k(x): return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]", " ", x)).strip()
SYN = None  # built below after SPELLING

# general spelling folds applied word-wise before synonyms
SPELLING = [
    (r"sulph", "sulf"),
    (r"\boestr", "estr"),
    (r"cephal", "cefal"),
    (r"\bbeta methasone\b", "betamethasone"),
]

SYN = {_k(k): v for k, v in SYNONYMS.items()}

COUNTER_IONS = {
    "hydrochloride", "hcl", "dihydrochloride", "hydrobromide", "hbr",
    "sodium", "disodium", "potassium", "magnesium", "calcium",
    "maleate", "besylate", "besilate", "mesylate", "mesilate",
    "succinate", "tartrate", "bitartrate", "fumarate", "hemifumarate",
    "sulfate", "phosphate", "diphosphate", "acetate", "citrate",
    "bromide", "dihydrate", "monohydrate", "trihydrate", "sesquihydrate",
    "hemihydrate", "anhydrous", "hydrate", "hyclate", "lactate",
    "gluconate", "malate", "oxalate", "napsylate", "tosylate",
    "dipotassium", "trometamol", "tromethamine", "erbumine",
    "monosodium", "hemisulfate", "pamoate", "embonate", "stearate",
    "ip", "bp", "usp", "ep", "ph", "eur", "micronized", "micronised",
    "eq", "equivalent", "as",
    # esters/prodrug tails that brands and JA write inconsistently
    "propionate", "dipropionate", "valerate", "butyrate", "acetonide",
    "proxetil", "axetil", "medoxomil", "pivoxil", "cilexetil", "dipivoxil",
}
DESCRIPTORS = {"paediatric", "pediatric", "intravenous", "iv", "dried", "purified",
               "sterile", "co trimoxazole", "cotrimoxazole", "for", "injection", "oral"}
# Salt form changes the dose or release for these, so the counter-ion stays in the key
# (e.g. diclofenac potassium = fast-release, diclofenac sodium = enteric/slow; metoprolol succinate ER vs tartrate IR).
import os as _os, csv as _csv
# MERGE_MAP: full salt name -> base name, ONLY for drugs where a single salt form exists across
# brands + Jan Aushadhi (built by build_merge_map.py). Anything else keeps its full name.
MERGE_MAP = {}
_mm = _os.environ.get("DK_MERGE_MAP", _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "..", "data", "merge_map.csv"))
if _os.path.exists(_mm):
    with open(_mm) as _f:
        MERGE_MAP = {r["full_name"]: r["base"] for r in _csv.DictReader(_f) if r["decision"] == "merge"}
STRICT = _os.environ.get("DK_STRICT", "1") == "1"   # strict (default): never merge salt forms; DK_STRICT=0 = merge safe-looking ones
KEEP_VARIANT = {"diclofenac", "metoprolol", "phenytoin", "erythromycin", "naproxen", "quinine",
                "morphine", "chloroquine", "divalproex", "valproate", "valproic", "iron", "ferrous", "ferric"}
HYDRATES = {"dihydrate", "monohydrate", "trihydrate", "sesquihydrate", "hemihydrate", "anhydrous", "hydrate"}
# A sensitive salt written WITHOUT its form ("Diclofenac (50mg)") is ambiguous -> never switchable.
UNSPECIFIED_IF_PLAIN = {"diclofenac", "metoprolol", "s metoprolol", "phenytoin", "erythromycin", "naproxen",
                        "quinine", "morphine", "chloroquine", "iron", "valproate"}
# Acid-labile drugs that only exist as gastro-resistant oral forms: "GR" adds no information for them.
ALWAYS_ENTERIC = {"pantoprazole", "rabeprazole", "omeprazole", "esomeprazole", "lansoprazole",
                  "dexlansoprazole", "ilaprazole"}
IONS_ALONE = {"sodium", "potassium", "magnesium", "calcium", "zinc", "iron",
              "ferrous", "ferric", "lithium", "aluminium"}

# ---------------------------------------------------------------- forms
FORM_MAP = [  # (regex on lowercase text, canonical form) — first match wins
    (r"powder for (oral )?suspension|dry syrup", "oral liquid"),  # reconstituted = same
    (r"powder for injection|injection|injections|infusion|vial|ampoule|prefilled syringe|\binj\b", "injection"),
    (r"eye/ear drop|ear/eye drop", "eye/ear drops"),
    (r"eye drop|ophthalmic|opthalmic|eye drops", "eye drops"),
    (r"eye ointment|ophthalmic ointment", "eye ointment"),
    (r"ear drop", "ear drops"),
    (r"nasal spray", "nasal spray"),
    (r"nasal drop", "nasal drops"),
    (r"oral drop|paediatric drop|pediatric drop", "oral drops"),
    (r"mouth ?wash|gargle", "mouthwash"),
    (r"respule|nebuli[sz]|inhalation solution|inhalation suspension", "respules"),
    (r"rotacap|respicap|transcap|dry powder inhal|powder for inhalation|\bdpi\b", "capsule"),  # inhalation capsules
    (r"inhaler|mdi|aerosol", "inhaler"),
    (r"vaginal|pessar|\bvt\b", "vaginal"),
    (r"suppositor", "suppository"),
    (r"syrup|suspension|oral solution|solution oral|oral liquid|\bliquid\b|expectorant|linctus|elixir|\bsyp\b|\bsusp\b", "oral liquid"),
    (r"capsule|\bcap\b|caps\b|softgel|soft gelatin", "capsule"),
    (r"tablet|\btab\b|tabs\b|caplet", "tablet"),
    (r"dental gel|oral gel", "oral gel"),
    (r"cream", "cream"),
    (r"ointment|\boint\b", "ointment"),
    (r"\bgel\b|jelly", "gel"),
    (r"lotion", "lotion"),
    (r"shampoo", "shampoo"),
    (r"soap", "soap"),
    (r"dusting powder", "dusting powder"),
    (r"granule|sachet", "granules"),
    (r"spray", "spray"),
    (r"patch", "patch"),
    (r"solution", "solution"),
    (r"powder", "powder"),
    (r"drop", "oral drops"),
]
ORAL_LIQUIDS = {"oral liquid", "oral drops"}
LIQUID_FORMS = {"oral liquid", "oral drops", "injection",
                "eye drops", "ear drops", "eye/ear drops", "nasal drops",
                "nasal spray", "respules", "solution", "mouthwash"}

SR_TOKENS = {"sr", "er", "xr", "xl", "cr", "pr", "mr", "la", "cd", "tr",
             "retard", "dsr", "od-sr"}
SR_PHRASES = r"(prolonged|sustained|extended|controlled|modified|slow)[ -]release"
OTHER_MOD_TOKENS = {"dt", "md", "odt", "dr", "ec", "gr"}


def ascii_lower(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode()
    return s.lower()


def norm_salt(name: str) -> str:
    s = ascii_lower(name)
    s = re.sub(r"\([^)]*\)", " ", s)          # drop parentheticals
    s = re.sub(r"[^a-z0-9 ]", " ", s)          # hyphens -> space (povidone-iodine)
    for pat, rep in SPELLING:
        s = re.sub(pat, rep, s)
    s = re.sub(r"\s+", " ", s).strip()
    for d in DESCRIPTORS:
        s = re.sub(rf"\b{d}\b", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    if s in SYN:
        return SYN[s]
    words = s.split()
    # drop pharmacopoeia tags anywhere
    words = [w for w in words if w not in {"ip", "bp", "usp", "ep", "eur"}]
    # strip trailing counter-ions, and leading ones if a real base follows
    if STRICT or any(w in KEEP_VARIANT for w in words):
        # same salt, only spelled/hydrated differently -> not a different form
        words = ["hydrochloride" if w == "hcl" else w for w in words]
        if len(words) > 1:
            words = [w for w in words if w not in HYDRATES] or words
        full = SYN.get(" ".join(words))
        if full is None:
            full = " ".join(SYN.get(w, w) for w in words)
            full = SYN.get(full, full)
        if not any(w in KEEP_VARIANT for w in full.split()):
            full = MERGE_MAP.get(full, full)
        return full
    base = list(words)
    while len(base) > 1 and base[-1] in COUNTER_IONS:
        base.pop()
    while len(base) > 1 and base[0] in COUNTER_IONS and base[0] not in IONS_ALONE:
        base.pop(0)
    if not base or (len(base) == 1 and base[0] in IONS_ALONE and len(words) > 1):
        base = words
    s = " ".join(base)
    return SYN.get(s, s)


_num = r"(\d+(?:\.\d+)?)"


def _fmt(x: float) -> str:
    x = float("%.3g" % x) if x else 0.0        # 3 significant figures: 666.6667 -> 667
    return ("%.4f" % x).rstrip("0").rstrip(".")


def norm_strength(raw: str, liquid: str = ""):
    """'(500mg)' -> '500mg'; '125mg/5ml' -> '25mg/ml'; '1% w/w' -> '1%'.
    Returns (canonical, assumed_flag) or (None, False)."""
    s = ascii_lower(raw).replace(" ", "").replace("µ", "mc")
    s = s.replace("w/w", "").replace("w/v", "").replace("v/v", "")
    m = re.match(_num + r"(million|billion|lakh|crore)?(spores|cfu|cells)", s)
    if m:  # probiotics -> count in millions
        mult = {"million": 1, "billion": 1000, "lakh": 0.1, "crore": 10, None: 1e-6}[m.group(2)]
        return _fmt(float(m.group(1)) * mult) + "m-cfu", False
    m = re.match(_num + r"(%)", s)
    if m:
        return _fmt(float(m.group(1))) + "%", False
    m = re.match(_num + r"(mcg|mg|ug|gram|gm|g|millioniu|lakhiu|miu|iu|units?|u)"
                 r"(?:/" + r"(\d+(?:\.\d+)?)?" + r"(ml|g|gm|dose|actuation|puff|tab)?)?", s)
    if not m:
        return None, False
    v, unit, den_n, den_u = float(m.group(1)), m.group(2), m.group(3), m.group(4)
    if unit in ("g", "gm", "gram"):
        v, unit = v * 1000, "mg"
    if unit in ("ug",):
        unit = "mcg"
    if unit in ("units", "unit", "u"):
        unit = "iu"
    if unit == "miu" or unit == "millioniu":
        v, unit = v * 1e6, "iu"
    assumed = False
    per = ""
    if den_u in ("ml",):
        d = float(den_n) if den_n else 1.0
        v, per = v / d, "/ml"
    elif den_u in ("g", "gm"):
        d = float(den_n) if den_n else 1.0
        v, per = v / d, "/g"
    elif den_u:
        per = "/" + den_u
    elif liquid == "oral" and unit in ("mg", "mcg"):
        v, per, assumed = v / 5.0, "/ml", True     # Indian convention: per 5 ml
    if unit == "mg" and v < 1 and not per:
        v, unit = v * 1000, "mcg"
    if unit == "mcg" and v >= 1000 and not per:
        v, unit = v / 1000, "mg"
    return _fmt(v) + unit + per, assumed


def detect_form(*texts: str) -> str:
    t = " ".join(ascii_lower(x) for x in texts if x)
    for pat, form in FORM_MAP:
        if re.search(pat, t):
            return form
    return "other"


def detect_modifier(*texts: str):
    """Returns ('sr' or '', raw_modifier)."""
    t = " ".join(ascii_lower(x) for x in texts if x)
    toks = set(re.findall(r"[a-z\-]+", t))
    raw = sorted((toks & (SR_TOKENS | OTHER_MOD_TOKENS)))
    if re.search(SR_PHRASES, t):
        raw.append("release")
        return "sr", " ".join(raw)
    if toks & SR_TOKENS:
        return "sr", " ".join(raw)
    if re.search(r"gastro[ -]?resistant|delayed[ -]release|enteric", t) or toks & {"dr", "ec", "gr"}:
        raw.append("gr")
    if re.search(r"dispersible", t) or "dt" in toks:
        raw.append("dt")
    if re.search(r"orally disintegrating|oral disintegrating|mouth dissolving", t) or toks & {"md", "odt"}:
        raw.append("md")
    raw = sorted(set(raw))
    key_mod = next((m for m in ("gr", "dt", "md") if m in raw), "")
    return key_mod, " ".join(raw)


def unsafe_reason(salts):
    """Returns a reason string when the salt list must not get a switchable key, else ''."""
    for n, _ in salts:
        if n in UNSPECIFIED_IF_PLAIN:
            return "salt_form_unspecified"
    return ""


def make_salt_key(salts, form: str, modifier: str = "") -> str:
    """salts: list of (salt_name_normalised, strength_canonical)."""
    if modifier == "gr" and all(n in ALWAYS_ENTERIC for n, _ in salts):
        modifier = ""
    if modifier == "gr" and any(n in ALWAYS_ENTERIC for n, _ in salts) and len(salts) > 1:
        modifier = ""   # PPI combos: the PPI part is enteric anyway; the partner's release is stated as sr if it matters
    parts = sorted({f"{n} {st}".strip() for n, st in salts})
    tail = form + (" " + modifier if modifier else "")
    return " + ".join(parts) + " | " + tail


STOP_WORDS = {"tablet", "tablets", "tab", "capsule", "capsules", "cap", "syrup",
              "suspension", "injection", "inj", "cream", "gel", "ointment",
              "drop", "drops", "solution", "lotion", "oral", "dry", "kit",
              "infusion", "powder", "spray", "sr", "er", "xr", "cr", "xl", "pr",
              "mr", "dt", "md", "od", "dr", "ec", "strip", "bottle", "vial"}


def name_norm(name: str) -> str:
    s = ascii_lower(name)
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    words = [w for w in s.split() if w not in STOP_WORDS]
    return " ".join(words) or " ".join(s.split())   # e.g. brand literally named "Cap"
