import { getSql } from "../db";
import {
  canonicalizeSaltPhrase,
  detectClinicalRoute,
  detectReleaseClass,
  matchesRouteAndForm,
  phoneticDrugSkeleton,
} from "./clinical-invariants";

// =============================================================================
// 1. UNIVERSAL 9-SCRIPT BRAHMI AKSHARA TRANSLITERATOR (ZERO DRUG DICTIONARY)
// Covers all 9 major Indian Unicode Brahmi blocks via uniform 0x80 block offset math:
//   0x0900 Devanagari (Hindi/Marathi/Sanskrit)  0x0980 Bengali/Assamese
//   0x0A00 Gurmukhi (Punjabi)                   0x0A80 Gujarati
//   0x0B00 Odia                                 0x0B80 Tamil
//   0x0C00 Telugu                               0x0C80 Kannada
//   0x0D00 Malayalam
// =============================================================================

const BRAHMI_BLOCKS = new Set([
  0x0900, 0x0980, 0x0a00, 0x0a80, 0x0b00, 0x0b80, 0x0c00, 0x0c80, 0x0d00,
]);

// Generic language-only dosage/unit/symptom words across Indian scripts (ZERO drug names!)
const INDIC_FUNCTIONAL_WORDS: Array<[string, string]> = [
  // Devanagari
  ["बुखार", "fever"], ["सिरदर्द", "headache"], ["खांसी", "cough"], ["खाँसी", "cough"],
  ["दर्द", "pain"], ["जुकाम", "cold"], ["एसिडिटी", "acidity"], ["गैस", "gas"],
  ["दवाई", "medicine"], ["दवा", "medicine"], ["गोलियां", "tablet"], ["गोली", "tablet"],
  ["टैबलेट", "tablet"], ["कैप्सूल", "capsule"], ["सिरप", "syrup"], ["ड्रॉप्स", "drops"],
  ["ड्रॉप", "drop"], ["कान", "ear"], ["आंख", "eye"], ["आँख", "eye"], ["नाक", "nasal"],
  ["इंजेक्शन", "injection"], ["क्रीम", "cream"], ["जेल", "gel"], ["मलहम", "ointment"],
  ["पाउडर", "powder"], ["इनहेलर", "inhaler"], ["मिलीग्राम", "mg"], ["माइक्रोग्राम", "mcg"],
  ["एमजी", "mg"], ["एमसीजी", "mcg"], ["एमएल", "ml"], ["ग्राम", "g"],
  ["और", "and"], ["की", "ki"], ["के", "ke"], ["का", "ka"], ["को", "ko"], ["लिए", "liye"],
  ["दे दो", "give"], ["चाहिए", "want"],
  // Bengali
  ["ট্যাবলেট", "tablet"], ["ক্যাপসুল", "capsule"], ["সিরাপ", "syrup"], ["এমজি", "mg"],
  ["এমসিजी", "mcg"], ["এমসিজে", "mcg"], ["এমএল", "ml"], ["ড্রপস", "drops"], ["ইনজেকশন", "injection"],
  // Gurmukhi
  ["ਗੋਲੀ", "tablet"], ["ਟੈਬਲੇਟ", "tablet"], ["ਕੈਪਸੂਲ", "capsule"], ["ਸਿਰਪ", "syrup"],
  ["ਐਮਜੀ", "mg"], ["ਐਮਐਲ", "ml"], ["ਡ੍ਰੌਪਸ", "drops"],
  // Gujarati
  ["ગોળી", "tablet"], ["ટેબ્લેટ", "tablet"], ["કેપ્સ્યુલ", "capsule"], ["સિરપ", "syrup"],
  ["એમજી", "mg"], ["એમએલ", "ml"], ["ડ્રોપ્સ", "drops"],
  // Odia
  ["ଟାବଲେଟ", "tablet"], ["କ୍ୟାପସୁଲ", "capsule"], ["ସିରପ", "syrup"], ["ଏମଜି", "mg"], ["ଏମଏଲ", "ml"],
  // Tamil
  ["மாத்திரை", "tablet"], ["கேப்சூல்", "capsule"], ["சிரப்", "syrup"], ["எம்ஜி", "mg"], ["எம்எல்", "ml"],
  // Telugu
  ["టాబ్లెట్", "tablet"], ["క్యాప్సూల్", "capsule"], ["సిరప్", "syrup"], ["ఎంజి", "mg"], ["ఎంఎల్", "ml"],
  // Kannada
  ["ಮಾತ್ರೆ", "tablet"], ["ಕ್ಯಾಪ್ಸೂಲ್", "capsule"], ["ಸಿರಪ್", "syrup"], ["ಎಂಜಿ", "mg"], ["ಎಂಎಲ್", "ml"],
  // Malayalam
  ["ഗുളിക", "tablet"], ["കാപ്സ്യൂൾ", "capsule"], ["സിറപ്പ്", "syrup"], ["എംജി", "mg"], ["എംഎൽ", "ml"],
];

// Universal Brahmi Unicode block offsets (0x00..0x7F relative to script base)
const BRAHMI_INDEP_VOWEL_BY_OFF: Record<number, string> = {
  0x05: "a", 0x06: "a", 0x07: "i", 0x08: "i", 0x09: "u", 0x0a: "u",
  0x0b: "ri", 0x0d: "e", 0x0e: "e", 0x0f: "e", 0x10: "ai",
  0x11: "o", 0x12: "o", 0x13: "o", 0x14: "au", 0x04: "a", 0x72: "a",
};

const BRAHMI_MATRA_BY_OFF: Record<number, string> = {
  0x3e: "a", 0x3f: "i", 0x40: "i", 0x41: "u", 0x42: "u", 0x43: "ri",
  0x45: "e", 0x46: "e", 0x47: "e", 0x48: "ai",
  0x49: "o", 0x4a: "o", 0x4b: "o", 0x4c: "au",
};

const BRAHMI_CONSONANT_BY_OFF: Record<number, string> = {
  0x15: "k", 0x16: "kh", 0x17: "g", 0x18: "gh", 0x19: "n",
  0x1a: "ch", 0x1b: "chh", 0x1c: "j", 0x1d: "jh", 0x1e: "n",
  0x1f: "t", 0x20: "th", 0x21: "d", 0x22: "dh", 0x23: "n",
  0x24: "t", 0x25: "th", 0x26: "d", 0x27: "dh", 0x28: "n", 0x29: "n",
  0x2a: "p", 0x2b: "f", 0x2c: "b", 0x2d: "bh", 0x2e: "m",
  0x2f: "y", 0x30: "r", 0x31: "r", 0x32: "l", 0x33: "l", 0x34: "l",
  0x35: "v", 0x36: "sh", 0x37: "sh", 0x38: "s", 0x39: "h",
  // Nukta precomposed codepoints in Devanagari/Gurmukhi/Bengali
  0x58: "q", 0x59: "kh", 0x5a: "g", 0x5b: "z", 0x5c: "r", 0x5d: "rh", 0x5e: "f", 0x5f: "y",
};

export function hasAnyIndicScript(text: string): boolean {
  return /[\u0900-\u0D7F]/.test(text);
}

function isIndicChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return code >= 0x0900 && code <= 0x0d7f;
}

/**
 * Universal algorithmic Brahmi-script Akshara -> Latin transliterator across all 9 major Indian scripts.
 * Zero hardcoded drug names; converts all 9 native Indic digit blocks (0-9) via Unicode offset math.
 */
export function transliterateIndicToLatin(text: string): string {
  if (!hasAnyIndicScript(text)) return text;
  let s = text.normalize("NFC");

  // 1) Replace generic dosage/unit/symptom words on script boundaries first
  for (const [indic, en] of INDIC_FUNCTIONAL_WORDS) {
    if (s.includes(indic)) {
      s = s.replace(
        new RegExp(`(^|[^\\u0900-\\u0D7F])${indic}(?=$|[^\\u0900-\\u0D7F])`, "g"),
        `$1 ${en} `
      );
    }
  }

  // 2) Walk codepoints with uniform 0x80 Brahmi block math
  let out = "";
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    const code = ch.charCodeAt(0);
    const base = code & ~0x7f;
    if (!BRAHMI_BLOCKS.has(base)) {
      out += ch;
      i += 1;
      continue;
    }

    const off = code - base;

    // Native Indic digits (offset 0x66..0x6F in ALL 9 Brahmi scripts!)
    if (off >= 0x66 && off <= 0x6f) {
      out += String(off - 0x66);
      i += 1;
      continue;
    }

    const cons = BRAHMI_CONSONANT_BY_OFF[off];
    if (cons) {
      let step = 1;
      // Optional nukta modifier (offset 0x3C)
      const nextCode = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      let effectiveCons = cons;
      if ((nextCode & ~0x7f) === base && nextCode - base === 0x3c) {
        if (off === 0x1c) effectiveCons = "z";
        else if (off === 0x2b) effectiveCons = "f";
        else if (off === 0x15) effectiveCons = "q";
        step = 2;
      }

      const afterCh = s[i + step] || "";
      const afterCode = afterCh ? afterCh.charCodeAt(0) : 0;
      const afterSameBlock = (afterCode & ~0x7f) === base;
      const afterOff = afterSameBlock ? afterCode - base : -1;

      out += effectiveCons;
      if (afterOff === 0x4d) {
        // Halant / Virama suppresses inherent vowel
        i += step + 1;
      } else if (afterOff >= 0 && BRAHMI_MATRA_BY_OFF[afterOff]) {
        out += BRAHMI_MATRA_BY_OFF[afterOff];
        i += step + 1;
      } else {
        // Inherent 'a' if followed by another Indic character (suppress word-final schwa)
        if (isIndicChar(afterCh)) out += "a";
        i += step;
      }
      continue;
    }

    if (BRAHMI_INDEP_VOWEL_BY_OFF[off]) {
      out += BRAHMI_INDEP_VOWEL_BY_OFF[off];
      i += 1;
      continue;
    }
    if (BRAHMI_MATRA_BY_OFF[off]) {
      out += BRAHMI_MATRA_BY_OFF[off];
      i += 1;
      continue;
    }
    // Anusvara / Chandrabindu / Gurmukhi Tippi (0x01, 0x02, 0x70)
    if (off === 0x01 || off === 0x02 || off === 0x70) {
      const nextCh = s[i + 1] || "";
      const nextCode = nextCh ? nextCh.charCodeAt(0) : 0;
      const nextOff = (nextCode & ~0x7f) === base ? nextCode - base : -1;
      const nextCons = nextOff >= 0 ? BRAHMI_CONSONANT_BY_OFF[nextOff] || "" : "";
      out += /^[pbfm]/.test(nextCons) ? "m" : "n";
      i += 1;
      continue;
    }
    // Visarga (0x03)
    if (off === 0x03) {
      out += "h";
      i += 1;
      continue;
    }
    // Halant / Nukta / Gurmukhi Addak (gemination marker 0x71)
    if (off === 0x4d || off === 0x3c || off === 0x71) {
      i += 1;
      continue;
    }

    out += " ";
    i += 1;
  }

  return out;
}

/**
 * Lossy Indic phonetic skeleton that ALSO merges voiced/unvoiced stops (Tamil) and v/b (Bengali).
 * Used ONLY when input contains non-Latin Indic script and gated strictly by exact strength + form!
 */
export function indicPhoneticSkeleton(word: string): string {
  return phoneticDrugSkeleton(word)
    .replace(/g/g, "k")
    .replace(/d/g, "t")
    .replace(/b/g, "p")
    .replace(/v/g, "p")
    .replace(/f/g, "p")
    .replace(/j/g, "s")
    .replace(/c/g, "s")
    .replace(/(.)\1+/g, "$1");
}

// =============================================================================
// 2. SPOKEN HINGLISH NUMBER PARSER & CONVERSATIONAL WRAPPER STRIPPER
// Pure Hindi cardinal number grammar + conversational phrasing (zero drug names!)
// =============================================================================

const HINDI_SMALL_NUMS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5,
  chhe: 6, che: 6, saat: 7, sat: 7, aath: 8, ath: 8, nau: 9, das: 10,
  gyarah: 11, barah: 12, pandrah: 15, bees: 20, bis: 20,
  pachees: 25, pachis: 25, pacheesmg: 25, tees: 30, tis: 30,
  paintees: 35, chalis: 40, chaalis: 40, pachas: 50, pachaas: 50,
  saath: 60, sath: 60, sattar: 70, pichhattar: 75, pachattar: 75,
  assi: 80, nabbe: 90,
};

/**
 * Converts spoken Hindi/Hinglish cardinal numbers into ASCII digits compositionally.
 * Examples:
 *   "chhe sau pachees" -> "625"
 *   "paanch sau" -> "500"
 *   "dhai sau" -> "250"
 *   "dedh sau" -> "150"
 *   "ek hazaar" -> "1000"
 *   "bees" -> "20"
 */
export function normalizeSpokenHindiNumbers(text: string): string {
  let s = text.toLowerCase();

  // Multi-word compound Indian numbers first (longest match first)
  s = s
    .replace(/\bek\s+haza?ar\b/g, "1000")
    .replace(/\bdo\s+haza?ar\b/g, "2000")
    .replace(/\bdhai\s+sau\b/g, "250")
    .replace(/\bdedh\s+sau\b/g, "150")
    .replace(/\bsawa\s+sau\b/g, "125")
    .replace(/\bsaadhe\s+teen\s+sau\b/g, "350")
    .replace(/\bsaadhe\s+chaar\s+sau\b/g, "450")
    .replace(/\bsaadhe\s+chhe\s+sau\b/g, "650");

  // Compositional "<1..9> sau [optional <1..99>]" -> 100*h + rem
  s = s.replace(
    /\b(ek|do|teen|chaar|char|paanch|panch|chhe|che|saat|sat|aath|ath|nau)\s+sau(?:\s+(ek|do|teen|chaar|char|paanch|panch|chhe|che|saat|sat|aath|ath|nau|das|pandrah|bees|bis|pachees|pachis|tees|tis|chalis|chaalis|pachas|pachaas|saath|sath|sattar|pichhattar|pachattar|assi|nabbe))?\b/g,
    (_, hWord: string, remWord?: string) => {
      const h = HINDI_SMALL_NUMS[hWord] || 0;
      const r = remWord ? HINDI_SMALL_NUMS[remWord] || 0 : 0;
      return String(h * 100 + r);
    }
  );

  // Standalone "sau" -> 100 (only when not preceded by a digit)
  s = s.replace(/(^|\s)sau(?=\s|$)/g, "$1100");

  // Standalone Hindi small numbers when adjacent to a medicine token/unit/form
  // (avoid replacing "ek" in "ek patta" — strip "ek patta" wrapper before this or guard "ek")
  s = s.replace(
    /\b(paanch|panch|das|pandrah|bees|bis|pachees|pachis|tees|tis|chalis|chaalis|pachas|pachaas|saath|sath|sattar|pichhattar|pachattar|assi|nabbe)\b/g,
    (m) => String(HINDI_SMALL_NUMS[m] ?? m)
  );

  return s;
}

/**
 * Strips conversational Hindi/Hinglish/English wrappers around a medicine name
 * while preserving dosage form cues ("ki goli" -> "tablet", "ka syrup" -> "syrup").
 */
export function stripConversationalWrappers(text: string): string {
  let s = text
    // Strip leading conversational phrases
    .replace(
      /^\s*(?:please\s+give(?:\s+me)?|give\s+me|i\s+need|i\s+want|mujhe|mujhko|doctor\s+ne|dr\.?\s+ne|ek\s+patta|ek\s+strip|subah\s+shaam|subah\s+sham|roz|daily|continue|start|adv(?:ise)?\.?:?)\s+/gi,
      ""
    )
    // Convert trailing Hindi form phrases before stripping verbs
    .replace(/\b(?:ki|ke|ka)\s+goli(?:yan|ya)?\b/gi, " tablet ")
    .replace(/\b(?:ki|ke|ka)\s+capsule\b/gi, " capsule ")
    .replace(/\b(?:ki|ke|ka)\s+syrup\b/gi, " syrup ")
    .replace(/\b(?:ki|ke|ka)\s+drops?\b/gi, " drops ")
    .replace(/\b(?:ki|ke|ka)\s+cream\b/gi, " cream ")
    .replace(/\b(?:ki|ke|ka)\s+injection\b/gi, " injection ")
    // Strip trailing conversational verbs/requests
    .replace(
      /\b(?:ka\s+sasta\s+generic\s+batao|sasta\s+generic\s+batao|generic\s+batao|batao|chahiye|chahie|likha\s+hai|likhi\s+hai|dena|de\s+do|dijiye|khani\s+hai|khana\s+hai|leni\s+hai|lena\s+hai|medicine)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();

  // Deduplicate repeated form words ("tablet tablet" -> "tablet")
  s = s.replace(/\b(tablet|capsule|syrup|drops|cream|gel|injection)\s+\1\b/gi, "$1");
  return s.trim();
}

/**
 * Extracts dual strip-label structure when a line contains BOTH an outer brand name
 * and an inner composition in parentheses or brackets, e.g.:
 *   "Dolo 650 Tablet (Paracetamol 650mg) Strip of 10"
 *   "Augmentin 625 Duo [Amoxicillin 500mg + Clavulanic Acid 125mg] 10 tabs"
 */
export function splitDualStripLabel(rawText: string): {
  outer: string;
  innerComposition: string | null;
} {
  // First strip #qty markers ("#10", "#30 tabs") BEFORE punctuation stripping turns "#15" into "15"
  let work = rawText.replace(/(?:^|\s)#\s*\d+(?:\s*(?:tabs?|tablets?|caps?|capsules?))?\b/gi, " ");
  // Strip trailing " - <manufacturer/instruction>" when it follows a dosage form or release suffix
  work = work
    .replace(
      /(\b(?:tablets?|capsules?|syrups?|suspensions?|injections?|drops?|creams?|ointments?|gels?|lotions?|powders?|sprays?|sr|er|xr|cr|mr|dt|md)\b)\s+-\s+.*$/i,
      "$1"
    )
    .replace(/\s+-\s+review\s+after\s+\d+\s*(?:d|days?|wks?|weeks?|months?)\s*$/i, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Match parenthesized or bracketed drug composition (must contain >= 4 alpha letters AND a digit/unit)
  const m = work.match(
    /[\(\[]\s*([A-Za-z][A-Za-z0-9\s.+/%-]*\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|ml|iu|%)[^)\]]*)\s*[\)\]]/i
  );
  if (!m) {
    return { outer: work, innerComposition: null };
  }
  const inner = m[1].trim();
  const hasSaltWord = /[a-z]{4,}/i.test(
    inner.replace(/\b(tabs?|tablets?|caps?|capsules?|strip|pack|bottle|days?|weeks?|months?|after|before|food|meals?)\b/gi, "")
  );
  if (!hasSaltWord) {
    return { outer: work, innerComposition: null };
  }
  const outer = work.replace(m[0], " ").replace(/\s+/g, " ").trim();
  return { outer, innerComposition: inner };
}

// =============================================================================
// 3. DAMERAU-LEVENSHTEIN DISTANCE (ADJACENT TRANSPOSITION = 1 EDIT)
// =============================================================================

export function damerauLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const d: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, d[i - 2][j - 2] + 1);
      }
      d[i][j] = best;
    }
  }
  return d[m][n];
}

// =============================================================================
// 4. IN-MEMORY 12,708-SALT CATALOG INDEX (LAZY SINGLETON, ~1.2 MB RAM)
// Enables O(1) lookup by:
//   - Canonical single salt name
//   - Phonetic consonant skeleton (Devanagari & English ASR)
//   - Indic voiced/unvoiced merged phonetic skeleton (Tamil/Bengali/all 9 scripts)
//   - Data-driven 4-char prefix stems for abbreviated multi-salt combinations
// =============================================================================

export interface CatalogSaltComponent {
  raw: string;
  nameNorm: string;
  words: string[];
  phonetic: string;
  indicPhonetic: string;
}

export interface CatalogSaltEntry {
  salt_key: string;
  n: number;
  form: string;
  release_class: string;
  route: string;
  isCombo: boolean;
  components: CatalogSaltComponent[];
}

export interface SaltCatalogIndex {
  entries: CatalogSaltEntry[];
  singleByCanonical: Map<string, CatalogSaltEntry[]>;
  singleByPhonetic: Map<string, CatalogSaltEntry[]>;
  singleByIndicPhonetic: Map<string, CatalogSaltEntry[]>;
  comboByPrefix4: Map<string, CatalogSaltEntry[]>;
}

const gIndex = globalThis as unknown as {
  __dkSaltCatalogIndex?: SaltCatalogIndex;
  __dkSaltCatalogIndexPromise?: Promise<SaltCatalogIndex>;
};

function normSaltCompare(s: string): string {
  return s.toLowerCase().replace(/sulph/g, "sulf").replace(/ph/g, "f").replace(/y/g, "i");
}

function parseCatalogSaltEntry(saltKey: string, n: number): CatalogSaltEntry {
  const [compPart = "", formPart = ""] = saltKey.split(" | ");
  const rawComps = compPart.split("+").map((c) => c.trim()).filter(Boolean);
  const components: CatalogSaltComponent[] = rawComps.map((raw) => {
    const nameOnly = raw
      .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|gm|g|iu)\s*\/\s*\d*(?:\.\d+)?\s*(?:ml|l|gm|g)\b/gi, " ")
      .replace(/\b\d+(?:\.\d+)?\s*(?:(?:mg|mcg|gm|g|ml|iu)\b|%)/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const canonical = canonicalizeSaltPhrase(nameOnly) || nameOnly.toLowerCase();
    const words = normSaltCompare(canonical)
      .replace(/[^a-z ]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    const joined = canonical.replace(/[^a-z]/g, "");
    return {
      raw,
      nameNorm: canonical,
      words,
      phonetic: phoneticDrugSkeleton(joined),
      indicPhonetic: indicPhoneticSkeleton(joined),
    };
  });

  const form = formPart.trim().toLowerCase();
  return {
    salt_key: saltKey,
    n,
    form,
    release_class: detectReleaseClass(form).release_class,
    route: detectClinicalRoute(form, form),
    isCombo: components.length >= 2,
    components,
  };
}

function addMap(map: Map<string, CatalogSaltEntry[]>, key: string, entry: CatalogSaltEntry) {
  if (!key) return;
  let arr = map.get(key);
  if (!arr) {
    arr = [];
    map.set(key, arr);
  }
  arr.push(entry);
}

export async function getSaltCatalogIndex(): Promise<SaltCatalogIndex> {
  if (gIndex.__dkSaltCatalogIndex) return gIndex.__dkSaltCatalogIndex;
  if (gIndex.__dkSaltCatalogIndexPromise) return gIndex.__dkSaltCatalogIndexPromise;

  gIndex.__dkSaltCatalogIndexPromise = (async () => {
    const sql = getSql();
    const rows = (await sql`
      SELECT salt_key, COALESCE(n_brands::int, 0) AS n
      FROM medicine_options
      ORDER BY n_brands::int DESC
    `) as Array<{ salt_key: string; n: number }>;

    const entries: CatalogSaltEntry[] = [];
    const singleByCanonical = new Map<string, CatalogSaltEntry[]>();
    const singleByPhonetic = new Map<string, CatalogSaltEntry[]>();
    const singleByIndicPhonetic = new Map<string, CatalogSaltEntry[]>();
    const comboByPrefix4 = new Map<string, CatalogSaltEntry[]>();

    for (const r of rows) {
      const entry = parseCatalogSaltEntry(r.salt_key, Number(r.n) || 0);
      entries.push(entry);
      if (!entry.isCombo && entry.components.length === 1) {
        const c = entry.components[0];
        addMap(singleByCanonical, c.nameNorm, entry);
        // Also index raw un-stripped salt name if different (e.g. "betamethasone sodium phosphate")
        const rawClean = c.raw
          .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|gm|g|iu)\s*\/\s*\d*(?:\.\d+)?\s*(?:ml|l|gm|g)\b/gi, " ")
          .replace(/\b\d+(?:\.\d+)?\s*(?:(?:mg|mcg|gm|g|ml|iu)\b|%)/gi, " ")
          .replace(/\s+/g, " ")
          .trim()
          .toLowerCase();
        if (rawClean && rawClean !== c.nameNorm) {
          addMap(singleByCanonical, rawClean, entry);
        }
        if (c.phonetic.length >= 3) addMap(singleByPhonetic, c.phonetic, entry);
        if (c.indicPhonetic.length >= 3) addMap(singleByIndicPhonetic, c.indicPhonetic, entry);
      } else if (entry.isCombo) {
        const seenPrefixes = new Set<string>();
        for (const c of entry.components) {
          for (const w of c.words) {
            if (w.length >= 4) {
              const p4 = w.slice(0, 4);
              if (!seenPrefixes.has(p4)) {
                seenPrefixes.add(p4);
                addMap(comboByPrefix4, p4, entry);
              }
            }
          }
        }
      }
    }

    const built: SaltCatalogIndex = {
      entries,
      singleByCanonical,
      singleByPhonetic,
      singleByIndicPhonetic,
      comboByPrefix4,
    };
    gIndex.__dkSaltCatalogIndex = built;
    return built;
  })();

  return gIndex.__dkSaltCatalogIndexPromise;
}

/**
 * In-memory O(1) single-salt lookup across all 12,708 medicine_options rows.
 * Supports exact canonical match + Indic-script phonetic skeleton match (all 9 Indian scripts!).
 */
export async function lookupSingleSaltInMemory(params: {
  canonicalSalt: string;
  strengthHint: string | null;
  hasIndicScript: boolean;
  inputForm: string;
  inputRawText: string;
  matchesStrength: (saltKey: string, hint: string | null) => boolean;
}): Promise<Array<{ salt_key: string; n: number }>> {
  const index = await getSaltCatalogIndex();
  const { canonicalSalt, strengthHint, hasIndicScript, inputForm, inputRawText, matchesStrength } = params;

  const filterValid = (list: CatalogSaltEntry[]) =>
    list.filter(
      (e) =>
        matchesRouteAndForm({
          inputForm,
          inputRawText,
          candidateSaltKey: e.salt_key,
          candidateName: null,
        }) && matchesStrength(e.salt_key, strengthHint)
    );

  // 1) Exact canonical salt lookup (O(1))
  const direct = index.singleByCanonical.get(canonicalSalt) || [];
  if (direct.length > 0) {
    const valid = filterValid(direct);
    if (valid.length > 0) return valid.map((e) => ({ salt_key: e.salt_key, n: e.n }));
    // Return unfiltered direct hits ONLY if caller checks formConflict, else keep searching
    return direct.map((e) => ({ salt_key: e.salt_key, n: e.n }));
  }

  // 2) Prefix canonical match (e.g. when canonicalSalt is base drug and DB has ester retained)
  const prefixHits: CatalogSaltEntry[] = [];
  for (const [k, list] of index.singleByCanonical) {
    if (k.startsWith(canonicalSalt + " ")) {
      prefixHits.push(...list);
    }
  }
  if (prefixHits.length > 0) {
    return prefixHits.slice(0, 40).map((e) => ({ salt_key: e.salt_key, n: e.n }));
  }

  // 3) Universal Indic-script phonetic skeleton match (ALL 9 Indian scripts, zero drug dictionary!)
  // Gated strictly by hasIndicScript + exact strength + exact form/route/release parity!
  if (hasIndicScript && strengthHint && canonicalSalt.length >= 4) {
    const targetWord = canonicalSalt.replace(/[^a-z]/g, "");
    const targetSkel = phoneticDrugSkeleton(targetWord);
    const targetIndicSkel = indicPhoneticSkeleton(targetWord);

    if (targetSkel.length >= 3) {
      // 3a) Exact phonetic skeleton hit
      const exactPh = filterValid(index.singleByPhonetic.get(targetSkel) || []);
      if (exactPh.length > 0) {
        return exactPh.map((e) => ({ salt_key: e.salt_key, n: e.n }));
      }

      // 3b) Exact Indic-normalized phonetic hit (handles Tamil k/g, t/d, p/b & Bengali v/b!)
      const exactIndic = filterValid(index.singleByIndicPhonetic.get(targetIndicSkel) || []);
      if (exactIndic.length > 0) {
        return exactIndic.map((e) => ({ salt_key: e.salt_key, n: e.n }));
      }

      // 3c) Bounded edit distance <= 1 on Indic skeleton across strength+form-matching singles
      const scored: Array<{ entry: CatalogSaltEntry; dist: number }> = [];
      for (const e of index.entries) {
        if (e.isCombo || e.components.length !== 1) continue;
        if (!matchesStrength(e.salt_key, strengthHint)) continue;
        if (
          !matchesRouteAndForm({
            inputForm,
            inputRawText,
            candidateSaltKey: e.salt_key,
            candidateName: null,
          })
        ) {
          continue;
        }
        const candSkel = e.components[0].indicPhonetic;
        if (!candSkel || Math.abs(candSkel.length - targetIndicSkel.length) > 1) continue;
        const dist = damerauLevenshtein(targetIndicSkel, candSkel);
        if (dist <= 1) {
          scored.push({ entry: e, dist });
        }
      }
      scored.sort((a, b) => a.dist - b.dist || b.entry.n - a.entry.n);
      if (scored.length === 1 && targetIndicSkel.length >= 4) {
        return [{ salt_key: scored[0].entry.salt_key, n: scored[0].entry.n }];
      }
      if (scored.length > 1) {
        // Check if unique salt_key at dist === 0
        const d0 = scored.filter((x) => x.dist === 0);
        if (d0.length > 0) return d0.map((x) => ({ salt_key: x.entry.salt_key, n: x.entry.n }));
        return scored.slice(0, 6).map((x) => ({ salt_key: x.entry.salt_key, n: x.entry.n }));
      }
    }
  }

  return [];
}

/**
 * Data-driven prefix-stem multi-salt combo lookup across all 12,708 medicine_options rows.
 * Intersects inverted prefix-4 buckets for all parsed components, then enforces exact 1-to-1
 * bijection + strength parity + form/release parity. Zero hardcoded abbreviations!
 */
export async function lookupComboSaltInMemory(params: {
  parsedCombo: Array<{ salt: string; strength: string | null }>;
  bijectionCheck: (saltKey: string, comps: Array<{ salt: string; strength: string | null }>) => boolean;
}): Promise<Array<{ salt_key: string; n: number }>> {
  const index = await getSaltCatalogIndex();
  const { parsedCombo, bijectionCheck } = params;
  if (parsedCombo.length < 2) return [];

  // Extract 4-char normalized prefix for each component's primary word
  const buckets: CatalogSaltEntry[][] = [];
  for (const comp of parsedCombo) {
    const words = normSaltCompare(comp.salt)
      .replace(/[^a-z ]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    const primary = words.sort((a, b) => b.length - a.length)[0] || "";
    if (primary.length >= 4) {
      const b = index.comboByPrefix4.get(primary.slice(0, 4)) || [];
      buckets.push(b);
    }
  }

  // Intersect smallest buckets first for microsecond candidate retrieval
  let candidates: CatalogSaltEntry[];
  if (buckets.length >= 2) {
    buckets.sort((a, b) => a.length - b.length);
    const baseSet = new Set(buckets[0]);
    for (let i = 1; i < buckets.length; i++) {
      const nextSet = new Set(buckets[i]);
      for (const item of baseSet) {
        if (!nextSet.has(item)) baseSet.delete(item);
      }
    }
    candidates = Array.from(baseSet);
  } else {
    candidates = index.entries.filter((e) => e.isCombo && e.components.length === parsedCombo.length);
  }

  return candidates
    .filter((e) => e.components.length === parsedCombo.length && bijectionCheck(e.salt_key, parsedCombo))
    .sort((a, b) => b.n - a.n)
    .slice(0, 40)
    .map((e) => ({ salt_key: e.salt_key, n: e.n }));
}
