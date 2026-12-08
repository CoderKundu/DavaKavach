"""Parse a Jan Aushadhi generic name into (salts, form, modifier, salt_key).

Handles the shapes seen in the official Product & MRP list:
  "Aceclofenac 100mg and Paracetamol 325mg Tablets"
  "Chlorzoxazone 500mg, Diclofenac 50mg and Paracetamol 325mg Tablets"
  "Aceclofenac Tablets IP 100 mg"
  "Albendazole Oral Suspension IP 200 mg per 5ml"
  "Atenolol + Losartan Tablet (50/50 Mg)"
  "Esomeprazole 40mg (Enteric-Coated) and Domperidone 30mg (Sustained Release) Capsules"
  "Diclofenac Gel IP 1.16%w/w (Diclofenac Diethylamine)"
"""
import re, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import saltkey as K

UNIT = r"(?:mg|mcg|µg|g|gm|iu|i\.u\.|%|million\s*iu|million\s*spores|billion\s*spores|lakh\s*spores|spores|cfu|units?)"
NUM = r"\d+(?:\.\d+)?"
STRENGTH = re.compile(rf"({NUM})\s*({UNIT})(?:\s*(?:w/w|w/v|v/v))?(?:\s*/\s*({NUM})?\s*(ml|g|gm))?", re.I)
SLASH_GROUP = re.compile(rf"\(\s*((?:{NUM}\s*/\s*)+{NUM})\s*({UNIT})\s*\)", re.I)

NOISE = r"""\b(tablets?|capsules?|caps?|oral|suspension|syrup|solution|injection|infusion|
 drops?|eye|ear|nasal|spray|cream|gel|ointment|lotion|dispersible|gastro[\s-]*resistant|
 (prolonged|extended|sustained|controlled|modified|delayed|immediate|long\s+acting)[\s-]*release|
 film[\s-]*coated|enteric[\s-]*coated|chewable|soft\s+gelatin|hard\s+gelatin|sachets?|powder|for|per|
 granules|sugar\s*free|flavou?r(ed)?|ip|i\.p\.?|bp|usp|ph\.?\s*eur|sr|er|xr|ir|cr|pr|mr|dt|md|
 dry|ophthalmic|opthalmic|inhalation|inhaler|rotacaps?|respules?|suppositor(y|ies)|vaginal|
 pessar(y|ies)|mouthwash|gargle|paint|shampoo|soap|facewash|skin|topical|plain|lyophili[sz]ed|
 orally\s+disintegrating|oral\s+disintegrating|strips?|mouth\s+dissolving|drops|liquid|elixir|
 emulsion|transdermal|patch|nebuli[sz]er|solution|vial|ampoule|with\s+wfi|wfi|kit|
 water\s+for\s+reconstitution|tabs?|cap|usp|ec|gr|dr|la)\b"""
NOISE_RE = re.compile(NOISE, re.I | re.X)
SEP_RE = re.compile(r"\s*(?:,|\+|\band\b|\bwith\b|&)\s*", re.I)


def _clean_name(s: str) -> str:
    s = re.sub(r"\([^)]*\)", " ", s)
    s = STRENGTH.sub(" ", s)
    s = re.sub(r"\b\d*(?:\.\d+)?\s*ml\b", " ", s, flags=re.I)
    s = NOISE_RE.sub(" ", s)
    s = re.sub(r"[-–]+\s*$|^\s*[-–]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" -,.")
    return s


def parse(generic: str, unit_size: str = ""):
    raw = generic.strip()
    if re.search(r"combi\s*kit|combipack|\bkit\b", raw, re.I):
        return None, "combikit"
    form = K.detect_form(raw)
    if form == "other":
        form = "inhaler" if re.search(r"\bmd\b|mdi|metered", unit_size, re.I) else K.detect_form(unit_size)
    modifier, _ = K.detect_modifier(raw)
    liquid = "oral" if form in K.ORAL_LIQUIDS else ""
    s = re.sub(r"(?<=\d),(?=\d{2,3}\b)", "", raw)          # 15,00,000 IU -> 1500000 IU
    s = re.sub(r"\btabelts\b", "Tablets", s, flags=re.I)
    # "200 mg per 5ml" / "30 mg per ml" -> "200mg/5ml", "30mg/ml"
    s = re.sub(rf"({NUM})\s*({UNIT})\s*per\s*({NUM})?\s*ml", lambda m: f"{m.group(1)}{m.group(2)}/{m.group(3) or ''}ml", s, flags=re.I)
    trailing_per = re.search(rf"per\s*({NUM})?\s*ml\b", s, re.I)   # "... Syrup per 5ml"
    # drop parentheticals that are alternate names / notes (no strength inside, or a full repeat)
    s = re.sub(r"\((?:[^()]*?(?:IP|BP|USP)[^()]*)\)", " ", s) if len(STRENGTH.findall(s)) > 1 else s

    salts = []
    sg = SLASH_GROUP.search(s)
    if sg:   # "Atenolol + Losartan Tablet (50/50 Mg)"
        nums = re.split(r"\s*/\s*", sg.group(1))
        names = [n for n in (_clean_name(p) for p in SEP_RE.split(s[:sg.start()])) if n]
        if len(names) != len(nums):
            return None, "unparsed"
        for n, v in zip(names, nums):
            salts.append((n, f"{v}{sg.group(2)}"))
    else:
        parts = [p for p in SEP_RE.split(s) if p.strip()]
        # glue name-only fragments to the next fragment that has a strength ("Amitriptyline Hydrochloride 25mg Chlordiazepoxide 10mg")
        pieces = []
        for p in parts:
            hits = list(STRENGTH.finditer(p))
            if len(hits) > 1:      # two strengths in one fragment -> split at strength boundaries
                last = 0
                for h in hits:
                    pieces.append(p[last:h.end()]); last = h.end()
                if p[last:].strip():
                    pieces[-1] += p[last:]
            else:
                pieces.append(p)
        pending = ""
        for p in pieces:
            m = STRENGTH.search(p)
            if not m:
                nm = _clean_name(p)
                if nm:
                    pending = (pending + " " + nm).strip()
                continue
            nm = _clean_name(pending + " " + p)
            pending = ""
            st = m.group(0)
            if not nm:
                if salts and salts[-1][1] is None:
                    salts[-1] = (salts[-1][0], st)
                continue
            salts.append((nm, st))
        if pending and not salts:
            return None, "no_strength"
        if pending:          # a salt with no readable strength -> never emit a partial key
            return None, "unparsed"
    if not salts:
        return None, "no_strength"
    out = []
    for nm, st in salts:
        st2 = st
        if trailing_per and "/" not in st2 and liquid:
            st2 = f"{st2}/{trailing_per.group(1) or ''}ml"
        canon, _ = K.norm_strength(st2, liquid)
        if canon is None:
            return None, "unparsed"
        out.append((K.norm_salt(nm), canon))
    if any(not n for n, _ in out):
        return None, "unparsed"
    if K.unsafe_reason(out):
        return None, K.unsafe_reason(out)
    return dict(salts=out, form=form, modifier=modifier,
                salt_key=K.make_salt_key(out, form, modifier)), "ok"


if __name__ == "__main__":
    for line in sys.stdin:
        g = line.strip()
        if g:
            r, st = parse(g)
            print(f"{st:10} {r['salt_key'] if r else '':70} <= {g}")
