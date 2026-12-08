import crypto from "node:crypto";
import {
  hasAnyIndicScript,
  normalizeSpokenHindiNumbers,
  splitDualStripLabel,
  stripConversationalWrappers,
  transliterateIndicToLatin,
} from "./generalized-index";

export type ReleaseClass = "IR" | "XR" | "GR" | "DT" | "CHEW";

export type ClinicalRoute =
  | "oral"
  | "eye"
  | "ear"
  | "eye_ear"
  | "nasal"
  | "topical"
  | "injectable"
  | "inhaled"
  | "rectal"
  | "vaginal"
  | "unknown";

export interface ClinicalIdentity {
  raw_label: string;
  release_class: ReleaseClass;
  release_marker: string | null;
  route: ClinicalRoute;
  dosage_form: string;
  component_count: number;
  has_explicit_concentration: boolean;
  has_ambiguous_liquid_dose: boolean;
}

export interface ParsedRxLine {
  original: string;
  cleaned: string;
  inferred_form: string;
  has_devanagari: boolean;
  has_indic_script: boolean;
  inner_composition: string | null;
}

// Generic Hindi functional/form/unit/symptom vocabulary ONLY (zero medicine brand/salt hardcoding!)
const HINDI_FUNCTIONAL_MAP: Record<string, string> = {
  "बुखार": "fever",
  "सिरदर्द": "headache",
  "खांसी": "cough",
  "खाँसी": "cough",
  "दर्द": "pain",
  "जुकाम": "cold",
  "एसिडिटी": "acidity",
  "गैस": "gas",
  "दवाई": "medicine",
  "दवा": "medicine",
  "गोली": "tablet",
  "गोलियां": "tablet",
  "टैबलेट": "tablet",
  "कैप्सूल": "capsule",
  "सिरप": "syrup",
  "ड्रॉप्स": "drops",
  "ड्रॉप": "drop",
  "कान": "ear",
  "आंख": "eye",
  "आँख": "eye",
  "नाक": "nasal",
  "इंजेक्शन": "injection",
  "क्रीम": "cream",
  "जेल": "gel",
  "मलहम": "ointment",
  "पाउडर": "powder",
  "इनहेलर": "inhaler",
  "एमजी": "mg",
  "एमसीजी": "mcg",
  "एमएल": "ml",
  "ग्राम": "g",
  "मिलीग्राम": "mg",
  "माइक्रोग्राम": "mcg",
  "और": "and",
  "की": "ki",
  "के": "ke",
  "का": "ka",
  "को": "ko",
  "लिए": "liye",
};

// Safe Hinglish functional words & universal INN/British spelling variants (not brand-specific)
const SAFE_FUNCTIONAL_AND_INN_WORDS: Record<string, string> = {
  "bukhar": "fever",
  "bukhaar": "fever",
  "sirdard": "headache",
  "khansi": "cough",
  "dard": "pain",
  "pet": "stomach",
  "goli": "tablet",
  "kaan": "ear",
  "aankh": "eye",
  "ankh": "eye",
  "naak": "nasal",
  "dawai": "medicine",
  "dawa": "medicine",
  "aur": "and",
  "amoxycillin": "amoxicillin",
  "beclomethasone": "beclometasone",
  "frusemide": "furosemide",
  "lignocaine": "lidocaine",
  "acetaminophen": "paracetamol",
  "albuterol": "salbutamol",
  "epinephrine": "adrenaline",
  "cephalexin": "cefalexin",
  "cefadroxyl": "cefadroxil",
  "sulphate": "sulfate",
  "sulphadiazine": "sulfadiazine",
  "sulphamethoxazole": "sulfamethoxazole",
  "paracetmol": "paracetamol",
  "paracitamol": "paracetamol",
  "pantoprazol": "pantoprazole",
  "omeprazol": "omeprazole",
  "metformine": "metformin",
  "amlodipin": "amlodipine",
  "cetrizine": "cetirizine",
};

const PURE_SYMPTOM_OR_GENERIC_PHRASES = new Set([
  "fever",
  "headache",
  "cough",
  "cold",
  "pain",
  "body pain",
  "stomach pain",
  "acidity",
  "gas",
  "infection",
  "vomiting",
  "diarrhea",
  "loose motion",
  "allergy",
  "itching",
  "bp",
  "blood pressure",
  "sugar",
  "diabetes",
  "ear drops",
  "ear drop",
  "eye drops",
  "eye drop",
  "nasal drops",
  "nasal drop",
  "oral drops",
  "drops",
  "drop",
  "syrup",
  "tablet",
  "capsule",
  "injection",
  "cream",
  "ointment",
  "gel",
  "medicine",
  "antibiotic",
  "painkiller",
  "vitamin",
]);

const DEVANAGARI_INDEP_VOWELS: Record<string, string> = {
  "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u",
  "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o", "ॲ": "a", "ऍ": "e",
};

const DEVANAGARI_MATRAS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e",
};

const DEVANAGARI_CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "f", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ल": "l", "ळ": "l", "व": "v",
  "श": "sh", "ष": "sh", "स": "s", "ह": "h",
  "क़": "q", "ख़": "kh", "ग़": "g", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f", "य़": "y",
};

export function hasDevanagariScript(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

/**
 * Universal algorithmic Devanagari Akshara -> Latin transliterator.
 * Handles ANY unseen medicine written in Hindi/Devanagari script without a hardcoded drug list.
 */
export function transliterateDevanagariToLatin(text: string): string {
  // Normalize nukta combinations to NFC first, convert Devanagari digits to ASCII
  let s = text.normalize("NFC");
  s = s.replace(/[\u0966-\u096f]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));

  // Replace generic Hindi functional/form/unit/symptom words on word boundaries
  for (const [hi, en] of Object.entries(HINDI_FUNCTIONAL_MAP)) {
    if (s.includes(hi)) {
      s = s.replace(new RegExp(`(^|[^\\u0900-\\u097F])${hi}(?=$|[^\\u0900-\\u097F])`, "g"), `$1 ${en} `);
    }
  }

  let out = "";
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    const next = s[i + 1] || "";

    // Check 2-char nukta consonant (base + \u093c)
    const nuktaPair = next === "\u093c" ? ch + next : null;
    const cons = nuktaPair ? DEVANAGARI_CONSONANTS[nuktaPair] : DEVANAGARI_CONSONANTS[ch];
    if (cons) {
      const step = nuktaPair ? 2 : 1;
      const after = s[i + step] || "";
      out += cons;
      if (after === "्") {
        // Halant suppresses inherent vowel
        i += step + 1;
      } else if (DEVANAGARI_MATRAS[after]) {
        out += DEVANAGARI_MATRAS[after];
        i += step + 1;
      } else {
        // Inherent 'a' if followed by another Devanagari letter (suppress schwa at word end)
        const isNextDev = /[\u0900-\u097F]/.test(after);
        if (isNextDev) out += "a";
        i += step;
      }
      continue;
    }

    if (DEVANAGARI_INDEP_VOWELS[ch]) {
      out += DEVANAGARI_INDEP_VOWELS[ch];
      i += 1;
      continue;
    }
    if (DEVANAGARI_MATRAS[ch]) {
      out += DEVANAGARI_MATRAS[ch];
      i += 1;
      continue;
    }
    if (ch === "ं" || ch === "ँ") {
      // Anusvara before labial (p/b/f/m) -> m, else n
      const after = s[i + 1] || "";
      const nextCons = DEVANAGARI_CONSONANTS[after] || "";
      out += /^[pbfm]/.test(nextCons) ? "m" : "n";
      i += 1;
      continue;
    }
    if (ch === "ः") {
      out += "h";
      i += 1;
      continue;
    }
    if (ch === "्" || ch === "\u093c") {
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Universal phonetic consonant skeleton for drug INN/transliteration matching.
 * Maps phonetically equivalent English/Hindi drug spellings to the same skeleton
 * (e.g. "ciprofloxacin" & "siprofloksasin" -> "sprflksn", "atorvastatin" & "etorvastaitin" -> "trvstn")
 * while keeping distinct drugs cleanly separated ("panocid" -> "pnsd" != "famocid" -> "fmsd").
 */
export function phoneticDrugSkeleton(word: string): string {
  let s = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!s) return "";
  // Normalize common drug spelling digraphs & Indian English phonetic equivalences
  s = s
    .replace(/ph/g, "f")
    .replace(/x/g, "ks")
    .replace(/qu/g, "k")
    .replace(/q/g, "k")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/ch/g, "c")
    .replace(/sh/g, "s")
    .replace(/c/g, "k")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/bh/g, "b")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/z/g, "s")
    .replace(/w/g, "v")
    .replace(/y/g, "i")
    .replace(/h/g, "");
  // Strip all vowels so Devanagari matra/schwa differences vanish cleanly
  s = s.replace(/[aeiou]/g, "");
  // Collapse repeated consonants (e.g. ss -> s, ll -> l, tt -> t)
  s = s.replace(/(.)\1+/g, "$1");
  return s;
}

/**
 * Computes bounded Levenshtein edit distance between two short strings.
 */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

/**
 * Unicode-safe normalizer that algorithmically transliterates Devanagari to Latin,
 * normalizes units and INN spelling variants, and cleans whitespace.
 */
export function normalizeClinicalQuery(text: string): string {
  let out = transliterateIndicToLatin(text).normalize("NFKC").toLowerCase();
  // Normalize microgram symbols and common unit forms
  out = out
    .replace(/[µμ]\s*g\b/g, "mcg")
    .replace(/\bug\b/g, "mcg")
    .replace(/\bmgs\b/g, "mg")
    .replace(/\bmls\b/g, "ml")
    .replace(/\bgms?\b/g, "g")
    .replace(/\boint\.?\b/g, "ointment")
    .replace(/\bsusp\.?\b/g, "suspension")
    .replace(/\bsyp\.?\b/g, "syrup")
    .replace(/\bophthalmic\b/g, "eye");
  out = out
    .replace(/[^a-z0-9.+/%&(), -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = out.split(" ").map((tok) => SAFE_FUNCTIONAL_AND_INN_WORDS[tok] ?? tok);
  return tokens.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Structured Indian prescription line parser.
 * Strips non-drug prescription scaffolding (Rx, Adv, Continue, Tab., Cap., 1-0-1, OD/BD/TDS,
 * a.c./p.c./b.d.s., x 7/7, x 1/12, #10, after food, IP/BP/USP, pack counts, conversational Hinglish)
 * while preserving every clinical identity signal (brand/salt, strength, concentration, release class,
 * route, and dual strip-label inner composition).
 */
export function parsePrescriptionLine(rawText: string): ParsedRxLine {
  const hasDev = hasDevanagariScript(rawText);
  const hasIndic = hasAnyIndicScript(rawText);
  const dual = splitDualStripLabel(rawText);
  const preStripped = stripConversationalWrappers(
    normalizeSpokenHindiNumbers(transliterateIndicToLatin(dual.outer))
  );
  let s = normalizeClinicalQuery(preStripped);
  // Normalize dotted clinical abbreviations BEFORE punctuation cleanup ("b.d.s." -> "bds", "p.c." -> "pc", "o.d." -> "od", "a.c." -> "ac")
  s = s
    .replace(/\bo\.d\.?\b/gi, " od ")
    .replace(/\bb\.d\.s\.?\b/gi, " bds ")
    .replace(/\bt\.d\.s\.?\b/gi, " tds ")
    .replace(/\bq\.d\.s\.?\b/gi, " qds ")
    .replace(/\bb\.i\.d\.?\b/gi, " bid ")
    .replace(/\bt\.i\.d\.?\b/gi, " tid ")
    .replace(/\bh\.s\.?\b/gi, " hs ")
    .replace(/\ba\.c\.?\b/gi, " ac ")
    .replace(/\bp\.c\.?\b/gi, " pc ");

  // Detect inferred form from leading abbreviations or explicit form words BEFORE stripping them
  let inferredForm = "unknown";
  if (/\b(eye\s*drops?|ophthalmic)\b/.test(s)) inferredForm = "eye_drops";
  else if (/\b(ear\s*drops?|otic|aural)\b/.test(s)) inferredForm = "ear_drops";
  else if (/\b(nasal\s*(?:drops?|spray))\b/.test(s)) inferredForm = "nasal_drops";
  else if (/^\s*(?:\d+\s*[.)]\s*|rx\.?\s*)*(?:tab(?:let)?s?\.?\s+|t[./]\s*)/.test(s) || /\b(?:tablets?|tab)\b/.test(s)) {
    inferredForm = "tablet";
  } else if (/^\s*(?:\d+\s*[.)]\s*|rx\.?\s*)*(?:cap(?:sule)?s?\.?\s+|c[./]\s*)/.test(s) || /\b(?:capsules?|cap)\b/.test(s)) {
    inferredForm = "capsule";
  } else if (/^\s*(?:\d+\s*[.)]\s*|rx\.?\s*)*(?:syp\.?|syrup|susp(?:ension)?\.?|soln\.?)\s+/.test(s) || /\b(syrup|suspension|oral liquid|solution)\b/.test(s)) {
    inferredForm = "syrup";
  } else if (/^\s*(?:\d+\s*[.)]\s*|rx\.?\s*)*(?:inj(?:ection)?\.?)\s+/.test(s) || /\b(injection|inj)\b/.test(s)) {
    inferredForm = "injection";
  } else if (/^\s*(?:\d+\s*[.)]\s*|rx\.?\s*)*(?:drp\.?|drops?)\s+/.test(s) || /\bdrops?\b/.test(s)) {
    inferredForm = "drops";
  } else if (/^\s*(?:\d+\s*[.)]\s*|rx\.?\s*)*(?:oint(?:ment)?\.?|crm\.?|cream|gel|lotion)\s+/.test(s) || /\b(cream|ointment|gel|lotion)\b/.test(s)) {
    inferredForm = "cream_ointment_gel";
  } else if (/\b(inhaler|respules?|rotacaps?)\b/.test(s)) {
    inferredForm = "inhaler";
  }

  // 1) Strip leading list numbering ("1.", "2)"), bullets, and Rx/Adv/Continue markers
  s = s.replace(/^\s*(?:\d+\s*[.)]\s*|rx\.?:?\s*|adv\.?:?\s*|continue\s+|start\s+)+/i, "");

  // 2) Strip leading Rx form abbreviations ("Tab.", "T.", "T/", "Cap.", "C.", "Syp.", "Inj.", etc.)
  //    NEVER strip prefix without a boundary (so "Tabflox" / "Captopril" never lose their first 3 letters!)
  s = s.replace(
    /^\s*(?:(?:tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|oint(?:ment)?|crm|cream|gel|soln|solution|drp|drops?)\.?\s+|(?:t|c)[./]\s*)/i,
    ""
  );

  // 3) Strip pack counts, schedules, & inline diagnosis tags in parentheses
  s = s.replace(/\(\s*\d+\s*(?:tabs?|tablets?|caps?|capsules?|'s|s|nos?)\s*\)/gi, " ");
  s = s.replace(/\(\s*\d+\s*-\s*\d+\s*-\s*\d+(?:\s*-\s*\d+)?\s*\)/gi, " ");
  s = s.replace(/\(\s*(?:for\s+)?(?:bp|blood\s+pressure|fever|pain|acidity|gas|cough|cold|sugar|diabetes|infection|allergy|sleep|headache)\s*\)/gi, " ");
  // Unwrap parenthesized strengths like "(500 mg)" -> " 500 mg "
  s = s.replace(/\(\s*(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)?(?:\s*\/\s*\d*(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%))?)\s*\)/gi, " $1 ");
  // Strip remaining empty/stray parentheses
  s = s.replace(/[()]/g, " ");

  // 4) Strip dosage schedules, fractional durations (x 7/7, x 1/12), meal instructions, #qty, and pack phrases
  s = s
    .replace(/\b\d+\s*-\s*\d+\s*-\s*\d+(?:\s*-\s*\d+)?\b/g, " ")
    .replace(/\b1\/2\s+(?:tab(?:let)?|cap(?:sule)?)\b/gi, " ")
    .replace(/\b\d+(?:\.\d+)?\s*ml\s+(?:od|bd|bds|bid|tds|tid|qid|qds|hs|sos|stat|prn|q\d+h)\b/gi, " ")
    .replace(/\b(?:x|for)\s*\d+\s*\/\s*(?:7|12|52)\b/gi, " ")
    .replace(/\b(?:x|for)\s*\d+\s*(?:d|days?|wks?|weeks?|months?)\b/gi, " ")
    .replace(/\breview\s+after\s+\d+\s*(?:d|days?|wks?|weeks?|months?)\b/gi, " ")
    .replace(/\b(?:after|before|with)\s+(?:food|meals?|breakfast|lunch|dinner)\b/gi, " ")
    .replace(/\b(?:empty\s+stomach|at\s+bedtime|once\s+daily|twice\s+daily|thrice\s+daily)\b/gi, " ")
    .replace(/\b(?:strip|pack|box|bottle)\s+of\s+\d+\b/gi, " ")
    .replace(/(?:^|\s)#\s*\d+(?:\s*(?:tabs?|tablets?|caps?|capsules?))?\b/gi, " ")
    .replace(/\b\d+'s\b/gi, " ")
    .replace(/\b(?:od|bd|bds|bid|tds|tid|qid|qds|hs|sos|stat|then|prn|ac|pc|q\d+h|continue)\b/gi, " ")
    .replace(/(?:^|\s)(?:i\.p\.|b\.p\.|u\.s\.p\.|ip|bp|usp)(?=\s|$)/gi, " ")
    .replace(/\b(?:w\/v|w\/w|v\/v)\b/gi, " ");

  // 5) Normalize units and spacing: "500 mg" -> "500mg", "500mg per 5 ml" -> "500mg/5ml", "0.5 % " -> "0.5% "
  s = s
    .replace(/(\d+(?:\.\d+)?)\s*(mg|mcg|g|ml|iu)\b/gi, "$1$2")
    .replace(/(\d+(?:\.\d+)?)\s*%/g, "$1%")
    .replace(/\bper\b/gi, "/")
    .replace(/\s*\/\s*/g, "/");

  // 6) Split glued brand+strength tokens ("Dolo650" -> "dolo 650", "Phill N100mg/600mg" -> "phill n 100mg/600mg")
  s = s
    .replace(/\b([a-z]{3,})(\d+(?:\.\d+)?(?:(?:mg|mcg|g|ml|iu)\b|%)?)/gi, "$1 $2")
    .replace(/\b([a-z]{1,2})(\d+(?:\.\d+)?(?:(?:mg|mcg|g|ml|iu)\b|%)(?:\/\d+(?:\.\d+)?(?:(?:mg|mcg|g|ml|iu)\b|%))?)/gi, "$1 $2");

  // 7) Clean stray punctuation (periods not inside decimals, stray leading/trailing hyphens)
  s = s
    .replace(/(?<!\d)\.(?!\d)/g, " ")
    .replace(/(?:^|\s)-(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    original: rawText,
    cleaned: s,
    inferred_form: inferredForm,
    has_devanagari: hasDev,
    has_indic_script: hasIndic,
    inner_composition: dual.innerComposition,
  };
}

// Inactive pharmaceutical counter-ions, esters, and hydrates stripped ONLY when preceded by an active drug word
const PHARMACOPOEIAL_COUNTER_IONS = new Set([
  "hydrochloride", "dihydrochloride", "hcl",
  "sodium", "disodium", "trisodium",
  "potassium", "dipotassium",
  "calcium", "magnesium", "zinc",
  "maleate", "dimaleate", "besylate", "besilate", "tartrate", "bitartrate",
  "citrate", "acetate", "diacetate", "succinate", "fumarate", "hemifumarate",
  "mesylate", "mesilate", "phosphate", "diphosphate", "esylate",
  "monohydrate", "trihydrate", "dihydrate", "hemihydrate", "anhydrous",
  "dipropionate", "propionate", "valerate", "furoate", "butyrate",
  "gluconate", "sulfate", "sulphate", "bromide", "hydrobromide",
  "nitrate", "carbonate", "lactate", "benzoate", "stearate",
  "palmitate", "tosylate", "edetate", "tromethamine", "olamine",
  "meglumine", "axetil", "proxetil", "pivoxil", "medoxomil",
  "cilexetil", "marboxil", "alafenamide", "disoproxil", "hexahydrate",
  "sesquihydrate", "hydrate", "base", "eq", "equivalent", "to",
]);

/**
 * Canonicalizes a pharmacopoeial salt phrase to match INN base salt_key nomenclature.
 * Preserves active inorganic salts like "sodium bicarbonate", "potassium chloride", "calcium carbonate",
 * while stripping inactive counter-ions after an active organic drug ("metformin hydrochloride" -> "metformin",
 * "pantoprazole sodium" -> "pantoprazole", "amlodipine besylate" -> "amlodipine").
 */
export function canonicalizeSaltPhrase(phrase: string): string {
  let s = phrase
    .toLowerCase()
    .replace(/\bvitamin\s+d3\b/g, "cholecalciferol")
    .replace(/\bvitamin\s+b6\b/g, "pyridoxine")
    .replace(/\bvitamin\s+b1\b/g, "thiamine")
    .replace(/\bvitamin\s+b12\b/g, "methylcobalamin")
    .replace(/\bvitamin\s+c\b/g, "ascorbic acid")
    .replace(/\bmecobalamin\b/g, "methylcobalamin")
    .replace(/\bl[\s-]*methylfolate\b/g, "levomefolate")
    .replace(/\bpotassium\s+clavulanate\b/g, "clavulanic acid")
    .replace(/\bclavulanate\s+potassium\b/g, "clavulanic acid")
    .replace(/\bclavulanate\b/g, "clavulanic acid")
    .replace(/\bthyroxine\s+sodium\b/g, "levothyroxine")
    .replace(/\blevothyroxine\s+sodium\b/g, "levothyroxine")
    // Deduplicate alias pairs like "pyridoxine pyridoxine" when input was "Vitamin B6 (Pyridoxine)"
    .replace(/\b([a-z]{4,})\s+\1\b/g, "$1")
    // Strip dosage-form & release-class descriptors from salt lookup stem (preserved separately in rawText!)
    .replace(
      /\b(extended[\s-]*release|sustained[\s-]*release|controlled[\s-]*release|prolonged[\s-]*release|modified[\s-]*release|gastro[\s-]*resistant|enteric[\s-]*coated|delayed[\s-]*release|mouth[\s-]*dissolving|orally[\s-]*disintegrating|dispersible|chewable|oral\s+liquid|oral\s+drops|eye\s+drops|ear\s+drops|nasal\s+drops|eye\/ear\s+drops|tablets?|capsules?|syrups?|suspensions?|solutions?|injections?|drops?|creams?|ointments?|gels?|lotions?|inhalers?|respules?|powders?|granules?|sachets?|xr|sr|er|cr|mr|pr|dt|md|odt|gr|ec|dr|ip|bp|usp)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();

  const tokens = s.split(" ").filter(Boolean);
  const kept: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = SAFE_FUNCTIONAL_AND_INN_WORDS[tokens[i]] ?? tokens[i];
    // Only strip counter-ion if we ALREADY kept at least one alphabetic drug word before it
    const hasPriorDrugWord = kept.some((k) => /^[a-z]{3,}$/.test(k));
    if (hasPriorDrugWord && PHARMACOPOEIAL_COUNTER_IONS.has(t)) {
      continue;
    }
    kept.push(t);
  }
  return kept.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Blocks pure symptom phrases ("fever", "bukhar ki dawai"), bare route phrases
 * ("ear drops", "kaan ki drops"), and prompt-injection / non-medicine chatter.
 */
export function isSymptomOrNonMedicineQuery(text: string): boolean {
  const norm = normalizeClinicalQuery(text);
  if (!norm || norm.length < 2) return true;
  if (PURE_SYMPTOM_OR_GENERIC_PHRASES.has(norm)) return true;

  // Block prompt-injection / instruction-like inputs and non-medicine prescription headers
  if (
    /\b(ignore previous|system prompt|override|return drug_code|mint ticket|bypass|patient name|hospital|clinic|opd|age\s+\d+|gender|male|female)\b/i.test(
      norm
    )
  ) {
    return true;
  }

  // Safety invariant: block queries with NO actual drug-name letters after stripping digits, units, and form words
  const alphaDrugLetters = norm
    .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|gm|g|ml|l|iu|%)\b/gi, " ")
    .replace(/\b(?:tablet|tablets|capsule|capsules|syrup|suspension|solution|injection|drops?|cream|ointment|gel|lotion|powder|medicine|mg|mcg|ml|iu|give|want|please)\b/gi, " ")
    .replace(/[^a-z]/g, "");
  if (alphaDrugLetters.length < 2) {
    return true;
  }

  const stripped = norm
    .replace(
      /\b(ki|ke|ka|ko|liye|for|and|aur|kaunsi|best|good|give|me|please|medicine|tablet|capsule|syrup|drops?|drop)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return true;
  if (PURE_SYMPTOM_OR_GENERIC_PHRASES.has(stripped)) return true;
  // Block multi-symptom combinations like "fever headache" or "stomach pain"
  const symWords = stripped.split(" ").filter(Boolean);
  if (symWords.length >= 1 && symWords.every((w) => PURE_SYMPTOM_OR_GENERIC_PHRASES.has(w) || w === "stomach" || w === "body")) {
    return true;
  }
  if (/^(ear|eye|nasal|oral)$/.test(stripped)) return true;
  return false;
}

export function detectReleaseClass(label: string): {
  release_class: ReleaseClass;
  marker: string | null;
} {
  const s = ` ${label.toLowerCase()} `;
  const xrMatch = s.match(
    /(?:\b|\d)(xr|sr|dsr|er|cr|mr|pr|xl|tr|lp|retard|extended[\s-]*release|sustained[\s-]*release|controlled[\s-]*release|prolonged[\s-]*release|modified[\s-]*release)\b/i
  );
  if (xrMatch) return { release_class: "XR", marker: xrMatch[1].toUpperCase() };

  const grMatch = s.match(
    /\b(gr|ec|dr|gastro[\s-]*resistant|enteric[\s-]*coated|delayed[\s-]*release)\b/i
  );
  if (grMatch) return { release_class: "GR", marker: grMatch[1].toUpperCase() };

  const dtMatch = s.match(
    /\b(dt|md|odt|dispersible|mouth[\s-]*dissolving|orally[\s-]*disintegrating)\b/i
  );
  if (dtMatch) return { release_class: "DT", marker: dtMatch[1].toUpperCase() };

  const chewMatch = s.match(/\b(chewable|chew)\b/i);
  if (chewMatch) return { release_class: "CHEW", marker: chewMatch[1].toUpperCase() };

  return { release_class: "IR", marker: null };
}

export function detectClinicalRoute(label: string, formHint?: string | null): ClinicalRoute {
  const s = `${label} ${formHint || ""}`.toLowerCase();
  const hasEye = /\b(eye|ophthalmic|opthalmic|ocular)\b/.test(s);
  const hasEar = /\b(ear|otic|aural)\b/.test(s);
  if (hasEye && hasEar) return "eye_ear";
  if (hasEye) return "eye";
  if (hasEar) return "ear";
  if (/\b(nasal|nose)\b/.test(s)) return "nasal";
  if (/\b(injection|inj|vial|ampoule|infusion|iv|im|sc)\b/.test(s)) return "injectable";
  if (/\b(inhaler|respule|rotacap|nebul|mdi|dpi)\b/.test(s)) return "inhaled";
  if (/\b(suppository|rectal|enema)\b/.test(s)) return "rectal";
  if (/\b(vaginal|pessary)\b/.test(s)) return "vaginal";
  if (/\b(cream|ointment|lotion|shampoo|soap|dusting|topical|mouth\s*gel|mouth\s*paint|gel)\b/.test(s)) {
    return "topical";
  }
  if (/\b(tablet|capsule|syrup|suspension|solution|oral|sachet|granules|drop|drops)\b/.test(s)) {
    return "oral";
  }
  return "unknown";
}

export function detectLiquidConcentrationStatus(label: string, saltKey?: string | null): {
  has_explicit_concentration: boolean;
  has_ambiguous_liquid_dose: boolean;
} {
  const combined = label.toLowerCase();
  const isLiquid =
    /\b(drop|drops|syrup|suspension|oral liquid|solution|elixir)\b/.test(combined) ||
    /\b(oral drops|oral liquid|syrup|suspension)\b/.test((saltKey || "").toLowerCase());

  const explicitConc =
    /\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|iu)\s*(?:\/|\bper\b)\s*\d*(?:\.\d+)?\s*(?:ml|l|g|gm)\b/i.test(
      combined
    ) || /\d+(?:\.\d+)?\s*%(?:\s*w\/v|\s*w\/w)?/i.test(combined);

  if (!isLiquid) {
    return { has_explicit_concentration: explicitConc, has_ambiguous_liquid_dose: false };
  }

  // Liquid label with bare mass (e.g. "Avespas 10mg/40mg Drop") lacking "/ml" or "/5ml" or "%"
  const hasBareMass = /\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm)\b/i.test(combined);
  return {
    has_explicit_concentration: explicitConc,
    has_ambiguous_liquid_dose: hasBareMass && !explicitConc,
  };
}

export function parseClinicalIdentity(
  label: string,
  saltKey?: string | null,
  formHint?: string | null
): ClinicalIdentity {
  const rel = detectReleaseClass(label);
  const formPart =
    saltKey?.split(" | ")[1]?.trim().toLowerCase() || (formHint || "unknown").toLowerCase();
  const route = detectClinicalRoute(label, formPart);
  const liq = detectLiquidConcentrationStatus(label, saltKey);
  const componentCount = saltKey
    ? saltKey.split(" | ")[0].split("+").filter((p) => p.trim().length > 0).length
    : 1;

  return {
    raw_label: label,
    release_class: rel.release_class,
    release_marker: rel.marker,
    route,
    dosage_form: formPart,
    component_count: componentCount,
    has_explicit_concentration: liq.has_explicit_concentration,
    has_ambiguous_liquid_dose: liq.has_ambiguous_liquid_dose,
  };
}

/**
 * Deterministic clinical equivalence invariant check between source (prescribed brand or generic)
 * and target (Jan Aushadhi product). Returns { ok: true } or { ok: false, reason }.
 */
export function verifyClinicalEquivalence(
  source: ClinicalIdentity,
  target: ClinicalIdentity
): { ok: true } | { ok: false; reason: string } {
  // 1) Release class parity: XR/SR/ER/CR/MR, DT/MD, and CHEW must never cross-substitute with IR or each other
  if (source.release_class === "XR" && target.release_class !== "XR") {
    return {
      ok: false,
      reason: `release_conflict:source=${source.release_marker || "XR"}_target=${target.release_class}`,
    };
  }
  if (target.release_class === "XR" && source.release_class !== "XR") {
    return {
      ok: false,
      reason: `release_conflict:source=${source.release_class}_target=${target.release_marker || "XR"}`,
    };
  }
  if (source.release_class === "DT" && target.release_class !== "DT") {
    return {
      ok: false,
      reason: `release_conflict:source=${source.release_marker || "DT"}_target=${target.release_class}`,
    };
  }
  if (target.release_class === "DT" && source.release_class !== "DT") {
    return {
      ok: false,
      reason: `release_conflict:source=${source.release_class}_target=${target.release_marker || "DT"}`,
    };
  }
  if (source.release_class === "CHEW" && target.release_class !== "CHEW") {
    return {
      ok: false,
      reason: `release_conflict:source=${source.release_marker || "CHEW"}_target=${target.release_class}`,
    };
  }
  if (target.release_class === "CHEW" && source.release_class !== "CHEW") {
    return {
      ok: false,
      reason: `release_conflict:source=${source.release_class}_target=${target.release_marker || "CHEW"}`,
    };
  }

  // 2) Route parity: eye != ear != nasal != oral != topical != injectable != inhaled
  if (source.route !== "unknown" && target.route !== "unknown" && source.route !== target.route) {
    const okEyeEar =
      (source.route === "eye" && target.route === "eye_ear") ||
      (source.route === "ear" && target.route === "eye_ear");
    if (!okEyeEar) {
      return {
        ok: false,
        reason: `route_conflict:source=${source.route}_target=${target.route}`,
      };
    }
  }

  // 3) Component count parity (monotherapy != combination, 2-drug combo != 3-drug combo)
  if (source.component_count !== target.component_count) {
    return {
      ok: false,
      reason: `component_count_mismatch:${source.component_count}_vs_${target.component_count}`,
    };
  }

  // 4) Unverified / inferred liquid concentration guard (blocks Avespas 10mg/40mg Drop <-> JA #649)
  if (source.has_ambiguous_liquid_dose || target.has_ambiguous_liquid_dose) {
    return {
      ok: false,
      reason: "unverified_liquid_concentration",
    };
  }

  return { ok: true };
}

/**
 * Deterministic route- & release-aware form matcher for candidate retrieval.
 */
export function matchesRouteAndForm(params: {
  inputForm: string;
  inputRawText: string;
  candidateSaltKey: string;
  candidateName?: string | null;
}): boolean {
  const { inputForm, inputRawText, candidateSaltKey, candidateName } = params;
  const f = inputForm.trim().toLowerCase();
  const candForm = (candidateSaltKey.split(" | ")[1] ?? "").trim().toLowerCase();

  // Route separation (eye != ear != nasal != oral)
  const inRoute = detectClinicalRoute(inputRawText, f);
  const candRoute = detectClinicalRoute(`${candidateName || ""} ${candidateSaltKey}`, candForm);
  if (inRoute !== "unknown" && candRoute !== "unknown" && inRoute !== candRoute) {
    const okEyeEar =
      (inRoute === "eye" && candRoute === "eye_ear") ||
      (inRoute === "ear" && candRoute === "eye_ear");
    if (!okEyeEar) return false;
  }

  // Release separation: XR, DT, CHEW, and IR must not silently cross-substitute.
  // EXCEPTION (Safety invariant for bare ambiguous brands like "Instaflex", "Pantocid"):
  // When the user gave NO strength, NO explicit dosage form, and NO release marker, do NOT filter out
  // SR/DT/CHEW variants — otherwise a multi-variant brand family with only 1 IR variant would wrongly auto-match!
  const inRelObj = detectReleaseClass(inputRawText);
  const inRel = inRelObj.release_class;
  const candRel = detectReleaseClass(`${candidateName || ""} ${candForm}`).release_class;
  const isBareUnderspecifiedQuery =
    inRel === "IR" &&
    !inRelObj.marker &&
    (!f || f === "unknown" || f === "other") &&
    !/\d/.test(inputRawText) &&
    !/\b(tablet|tablets|capsule|capsules|syrup|suspension|injection|drop|drops|cream|ointment|gel|lotion|inhaler|powder)\b/i.test(
      inputRawText
    );
  if (inRel === "XR" && candRel !== "XR") return false;
  if (inRel === "DT" && candRel !== "DT") return false;
  if (inRel === "CHEW" && candRel !== "CHEW") return false;
  if (!isBareUnderspecifiedQuery && inRel === "IR" && (candRel === "XR" || candRel === "DT" || candRel === "CHEW")) {
    return false;
  }

  if (!f || f === "unknown" || f === "other") return true;
  const baseCand = candForm.replace(/ (sr|gr|dt|md)$/, "");
  const map: Record<string, readonly string[]> = {
    tablet: ["tablet"],
    capsule: ["capsule"],
    syrup: ["oral liquid", "syrup", "suspension", "solution"],
    suspension: ["oral liquid", "syrup", "suspension", "solution"],
    injection: ["injection"],
    drops: ["oral drops", "eye drops", "ear drops", "eye/ear drops", "nasal drops"],
    eye_drops: ["eye drops", "eye/ear drops"],
    ear_drops: ["ear drops", "eye/ear drops"],
    oral_drops: ["oral drops"],
    nasal_drops: ["nasal drops"],
    cream_ointment_gel: ["cream", "ointment", "eye ointment", "gel", "oral gel", "lotion"],
    inhaler: ["inhaler", "respules"],
    sachet_powder: ["granules", "powder", "dusting powder"],
  };
  const allowed = map[f];
  if (!allowed) return true;
  return allowed.includes(baseCand) || allowed.includes(candForm);
}

function normalizeMassToMg(val: number, unit: string): number | null {
  const u = unit.toLowerCase();
  if (u === "g" || u === "gm") return val * 1000;
  if (u === "mg") return val;
  if (u === "mcg" || u === "ug") return val / 1000;
  return null;
}

function normalizeConcToMgPerMl(
  num: number,
  numUnit: string,
  den: number,
  denUnit: string
): { ratio: number; family: string } | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  const u1 = numUnit.toLowerCase();
  const u2 = denUnit.toLowerCase();
  const scaledNum = normalizeMassToMg(num, u1) ?? num;
  const fam1 = normalizeMassToMg(1, u1) !== null ? "mg" : u1;
  let scaledDen = den;
  let fam2 = u2;
  if (u2 === "l") {
    scaledDen = den * 1000;
    fam2 = "ml";
  } else if (u2 === "gm" || u2 === "g") {
    fam2 = "g";
  } else if (u2 === "ml") {
    fam2 = "ml";
  }
  return { ratio: scaledNum / scaledDen, family: `${fam1}/${fam2}` };
}

/**
 * General data-integrity invariant: verifies that the target Jan Aushadhi product's
 * printed generic_name actually reflects the active salt(s) and numeric strength(s) in salt_key,
 * accounting for SI metric scaling (500mcg == 0.5mg, 1000mg == 1g) and concentration ratios
 * (500mg per 5ml == 100mg/ml, 10g per 15ml ~= 667mg/ml).
 */
export function verifyTargetLabelMatchesSaltKey(
  jaGenericName: string,
  saltKey: string
): { ok: true } | { ok: false; reason: string } {
  const normTarget = jaGenericName
    .toLowerCase()
    .replace(/\bvitamin\s+d3\b/g, "cholecalciferol")
    .replace(/\bvitamin\s+b6\b/g, "pyridoxine")
    .replace(/\bvitamin\s+b1\b/g, "thiamine")
    .replace(/\bvitamin\s+b12\b/g, "methylcobalamin")
    .replace(/\bvitamin\s+c\b/g, "ascorbic acid")
    .replace(/\bmecobalamin\b/g, "methylcobalamin")
    .replace(/\bfrusemide\b/g, "furosemide")
    .replace(/\bdimethicone\b/g, "simethicone")
    .replace(/sulph/g, "sulf")
    .replace(/ph/g, "f")
    .replace(/y/g, "i");
  const saltPart = (saltKey.split(" | ")[0] || "").toLowerCase();
  const components = saltPart
    .split("+")
    .map((c) => c.trim())
    .filter(Boolean);

  // The importer explicitly maps L-methylfolate calcium to levomefolate.
  // Accept this alternate printed name only with each strength attached to
  // its own ingredient, retaining every component and the printed solid form.
  if (/\bl-methylfolate(?: calcium)?\s+\d/i.test(jaGenericName)) {
    const printed = jaGenericName.toLowerCase().trim().match(/^(.+)\s+(tablet|capsule)s?(?:\s+ip)?$/);
    const formulation = saltKey.split(" | ")[1];
    if (printed && printed[2] === formulation) {
      const terms = printed[1].split(/\s*(?:,|\+|\band\b)\s*/).map(term => term.trim()
        .replace(/^l-methylfolate(?: calcium)?(?=\s+\d)/, "levomefolate")
        .replace(/^mecobalamin(?=\s+\d)/, "methylcobalamin")
        .replace(/([a-z0-9])-(?=[a-z0-9])/g, "$1 ")
        .replace(/(\d)\s+(mg|mcg|g)$/, "$1$2")
        .replace(/\s+/g, " "));
      if (terms.sort().join(" + ") === [...components].sort().join(" + ")) return { ok: true };
    }
    return { ok: false, reason: "target_label_drift:component_label_mismatch" };
  }

  if (components.length === 0) return { ok: true };

  // Pre-extract all concentrations and single-unit masses from target JA label
  const targetConcs = Array.from(
    jaGenericName
      .toLowerCase()
      .replace(/\bgm\b/g, "g")
      .matchAll(/(\d+(?:\.\d+)?)\s*(mg|mcg|g|iu)\s*(?:\/|\bper\b)\s*(\d+(?:\.\d+)?)?\s*(ml|l|g)\b/gi)
  )
    .map((m) => normalizeConcToMgPerMl(Number(m[1]), m[2], m[3] ? Number(m[3]) : 1, m[4]))
    .filter((x): x is { ratio: number; family: string } => x !== null);

  const targetMassesMg = Array.from(
    jaGenericName
      .toLowerCase()
      .replace(/\bgm\b/g, "g")
      .matchAll(/\b(\d+(?:\.\d+)?)\s*(mg|mcg|g)\b/gi)
  )
    .map((m) => normalizeMassToMg(Number(m[1]), m[2]))
    .filter((x): x is number => x !== null);

  for (const comp of components) {
    const rawWords = comp
      .replace(/sulph/g, "sulf")
      .replace(/[^a-z ]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 4 && w !== "acid");
    // Preserve leading inorganic cation (e.g. "magnesium hydroxide", "calcium citrate") — only filter trailing counter-ions
    const words = rawWords.filter((w, idx) => idx === 0 || !PHARMACOPOEIAL_COUNTER_IONS.has(w));
    if (words.length > 0) {
      const hasAnyStem = words.some((w) => {
        const stem = w.replace(/ph/g, "f").replace(/y/g, "i").slice(0, Math.min(5, w.length));
        return normTarget.includes(stem);
      });
      if (!hasAnyStem) {
        return {
          ok: false,
          reason: `target_label_drift:missing_salt(${words[0]})`,
        };
      }
    }

    // 1) Check concentration components first (e.g. "100mg/ml" vs "500mg per 5ml")
    const concMatches = Array.from(
      comp.matchAll(/(\d+(?:\.\d+)?)\s*(mg|mcg|g|gm|iu)\s*\/\s*(\d+(?:\.\d+)?)?\s*(ml|l|g|gm)\b/gi)
    );
    if (concMatches.length > 0) {
      for (const cm of concMatches) {
        const expectedRate = normalizeConcToMgPerMl(
          Number(cm[1]),
          cm[2],
          cm[3] ? Number(cm[3]) : 1,
          cm[4]
        );
        if (!expectedRate) continue;
        // Allow up to 1.5% rounding tolerance (e.g., 10g/15ml = 666.67mg/ml vs 667mg/ml in salt_key)
        const concOk = targetConcs.some(
          (tc) =>
            tc.family === expectedRate.family &&
            Math.abs(tc.ratio - expectedRate.ratio) <= Math.max(1e-4, expectedRate.ratio * 0.015)
        );
        // Some JA syrup labels write per-5ml without "/5ml" (e.g. "15mg ... Syrup" where salt_key is "3mg/ml" = 15/5)
        const per5MlMassOk =
          !concOk &&
          expectedRate.family === "mg/ml" &&
          targetMassesMg.some(
            (tm) =>
              Math.abs(tm - expectedRate.ratio * 5) <= Math.max(1e-4, expectedRate.ratio * 5 * 0.015) ||
              Math.abs(tm - expectedRate.ratio) <= Math.max(1e-4, expectedRate.ratio * 0.015)
          );
        if (!concOk && !per5MlMassOk) {
          return {
            ok: false,
            reason: `target_label_drift:missing_conc(${cm[0]})`,
          };
        }
      }
      continue;
    }

    // 2) Check single strengths with full SI metric scaling (g <-> mg <-> mcg)
    const nums = Array.from(comp.matchAll(/\b(\d+(?:\.\d+)?)\s*(mg|mcg|g|gm|ml|iu|%)\b/gi));
    for (const m of nums) {
      const val = Number(m[1]);
      const unit = m[2].toLowerCase();
      const escaped = m[1].replace(".", "\\.");
      const directRe = new RegExp(`(^|[^0-9.])${escaped}(?![0-9.])`);
      if (directRe.test(normTarget)) continue;

      const expectedMg = normalizeMassToMg(val, unit);
      const metricMatched =
        expectedMg !== null &&
        targetMassesMg.some((tm) => Math.abs(tm - expectedMg) <= Math.max(1e-5, expectedMg * 0.005));

      if (!metricMatched) {
        return {
          ok: false,
          reason: `target_label_drift:missing_strength(${m[1]}${unit})`,
        };
      }
    }
  }

  return { ok: true };
}

/**
 * Deterministic fingerprint for verified hold tickets (binds source label + target JA identity).
 */
export function buildClinicalFingerprint(params: {
  sourceLabel: string;
  saltKey: string;
  drugCode: number;
  jaGenericName: string;
}): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        s: params.sourceLabel.trim().toLowerCase(),
        k: params.saltKey.trim().toLowerCase(),
        d: params.drugCode,
        j: params.jaGenericName.trim().toLowerCase(),
        v: "dk-invariants-v3",
      })
    )
    .digest("hex")
    .slice(0, 24);
}
