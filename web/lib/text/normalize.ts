import type { RawSpokenLine } from "@/lib/match/resolve-line";

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

/**
 * Common Indian medicine & clinical words written in Devanagari -> exact Latin spelling.
 * Applied before generic phonetic transliteration so high-frequency drugs match cleanly
 * with ZERO AI tokens.
 */
const HINDI_MED_PHRASE_MAP: Array<[RegExp, string]> = [
  [/पैरासिटामोल|पेरासिटामोल|पारासिटामोल/g, "paracetamol"],
  [/पैन\s*[-]?\s*डी\s*एस\s*आर/g, "pan dsr"],
  [/पैन\s*[-]?\s*डी(?=\s|$|[।|,])/g, "pan d"],
  [/पैन\s*40|पैन\s*चालीस/g, "pan 40"],
  [/पैंटोसिड|पेंटोसिड/g, "pantocid"],
  [/पैंटोप्रा[ज़ज]ोल|पेंटोप्राजोल/g, "pantoprazole"],
  [/ओमेप्रा[ज़ज]ोल/g, "omeprazole"],
  [/रैबेप्रा[ज़ज]ोल|रेबेप्राजोल/g, "rabeprazole"],
  [/इसोमेप्रा[ज़ज]ोल/g, "esomeprazole"],
  [/थायरोनॉर्म|थायरोनार्म|थाइरोनॉर्म/g, "thyronorm"],
  [/डोलो/g, "dolo"],
  [/क्रोसिन/g, "crocin"],
  [/मेटफॉर्मिन|मेटफार्मिन/g, "metformin"],
  [/ग्लिमेपिराइड|ग्लिमीपिराइड/g, "glimepiride"],
  [/ए[ज़ज]िथ्रोमाइसिन|अजिथ्रोमाइसिन/g, "azithromycin"],
  [/अमोक्सिसिलिन|एमोक्सिसिलिन/g, "amoxicillin"],
  [/ऑगमेंटिन|अगमेंटिन/g, "augmentin"],
  [/सेटिरि[ज़ज]िन|सिट्रीजिन/g, "cetirizine"],
  [/लिवोसेटिरि[ज़ज]िन/g, "levocetirizine"],
  [/मोंटेलुकास्ट|मोंटेक/g, "montelukast"],
  [/एम्लोडिपिन|अम्लोडिपिन/g, "amlodipine"],
  [/टेलमीसार्टन|टेल्मा/g, "telmisartan"],
  [/एटोरवास्टेटिन/g, "atorvastatin"],
  [/इकोस्प्रिन/g, "ecosprin"],
  [/इकोरेस्ट/g, "ecorest"],
  [/कॉम्बिफ्लेम|कोम्बिफ्लेम/g, "combiflam"],
  [/आइबुप्रोफेन|इबुप्रोफेन/g, "ibuprofen"],
  [/डाइक्लोफेनाक/g, "diclofenac"],
  [/प्रिगाबालिन/g, "pregabalin"],
  [/क्लोना[ज़ज]ेपाम/g, "clonazepam"],
  [/अल्प्रा[ज़ज]ोलम/g, "alprazolam"],
  [/एलसी/g, "lc"],
  [/डीएसआर/g, "dsr"],
  [/एसआर/g, "sr"],
  [/एमजी|मिग्रा/g, "mg"],
  [/एमसीजी/g, "mcg"],
  [/एमएल/g, "ml"],
];

const DEV_VOWELS: Record<string, string> = {
  अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ऋ: "ri",
  ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऑ: "o",
};

const DEV_MATRAS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e",
  "ं": "n", "ँ": "n", "ः": "h",
};

const DEV_CONSONANTS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "ng",
  च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "ny",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n",
  त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "ph", ब: "b", भ: "bh", म: "m",
  य: "y", र: "r", ल: "l", व: "v",
  श: "sh", ष: "sh", स: "s", ह: "h",
  क़: "q", ख़: "kh", ग़: "g", ज़: "z", ड़: "r", ढ़: "rh", फ़: "f",
};

export function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

/**
 * Deterministic Devanagari -> Latin transliterator for Indian medicine names.
 */
export function transliterateHindiToLatin(input: string): string {
  let s = input.replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] || d);

  for (const [re, rep] of HINDI_MED_PHRASE_MAP) {
    s = s.replace(re, ` ${rep} `);
  }

  let out = "";
  const chars = Array.from(s);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "्" || ch === "़") continue;
    if (DEV_VOWELS[ch]) {
      out += DEV_VOWELS[ch];
      continue;
    }
    if (DEV_MATRAS[ch]) {
      out += DEV_MATRAS[ch];
      continue;
    }
    if (DEV_CONSONANTS[ch]) {
      const next = chars[i + 1];
      const hasNukta = next === "़";
      const base = hasNukta ? DEV_CONSONANTS[ch + "़"] || DEV_CONSONANTS[ch] : DEV_CONSONANTS[ch];
      const after = hasNukta ? chars[i + 2] : next;
      out += base;
      if (after === "्" || (after && DEV_MATRAS[after])) {
        // virama or explicit matra follows; no inherent 'a'
      } else if (after && (DEV_CONSONANTS[after] || DEV_VOWELS[after])) {
        out += "a";
      }
      continue;
    }
    out += ch;
  }

  return out.replace(/\s+/g, " ").trim();
}

const FORM_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:tablets?|tabs?|goli|goliya|goliyan|गोली|गोलियां|टेबलेट)\b/i, "tablet"],
  [/\b(?:capsules?|caps?|कैप्सूल)\b/i, "capsule"],
  [/\b(?:syrups?|syp|peene ki dawa|सिरप)\b/i, "syrup"],
  [/\b(?:suspensions?|susp)\b/i, "suspension"],
  [/\b(?:injections?|inj|suyi|सुई|इंजेक्शन)\b/i, "injection"],
  [/\b(?:drops?|eye drops?|ear drops?|ड्रॉप्स)\b/i, "drops"],
  [/\b(?:creams?|ointments?|gels?|malham|क्रीम|मलहम|जेल)\b/i, "cream_ointment_gel"],
  [/\b(?:inhalers?|rotacaps?|इनहेलर)\b/i, "inhaler"],
  [/\b(?:sachets?|powders?|पुड़िया|पाउडर)\b/i, "sachet_powder"],
];

const FILLER_WORDS = new Set([
  // English fillers
  "i", "me", "my", "need", "want", "please", "doctor", "dr", "prescribed",
  "recommended", "recommend", "gave", "given", "take", "taking", "medicine",
  "medicines", "med", "meds", "drug", "drugs", "for", "the", "a", "an",
  "is", "are", "was", "were", "has", "have", "been", "to", "of", "in",
  "check", "price", "cheaper", "generic", "substitute", "find", "search",
  // Hindi / Hinglish fillers (after transliteration)
  "mujhe", "mujhko", "mera", "meri", "mere", "hamko", "hume", "dawa", "dawai",
  "dawaiya", "dawaiyan", "dava", "davai", "chahiye", "chahie", "chaiye",
  "chaahiye", "dena", "dedo", "dijiye", "likhi",
  "likha", "di", "diya", "diyi", "gayi", "gaya", "gai", "hai", "hain", "tha",
  "thi", "ki", "ka", "ke", "ko", "se", "me", "mein", "ne", "par", "liye",
  "kari", "kar", "karke", "batao", "bataiye", "dikhao", "sasti", "sasta",
  "daktar", "hospital", "aspatal", "parchi", "panchi", "khali", "pet",
  "subah", "shaam", "raat", "roz", "din", "bar", "ek", "do",
  // Form words (extracted separately)
  "tablet", "tablets", "tab", "tabs", "goli", "goliya", "goliyan",
  "capsule", "capsules", "cap", "caps", "syrup", "syrups", "syp",
  "injection", "inj", "suyi", "drops", "drop", "cream", "ointment",
  "gel", "malham", "inhaler", "sachet", "powder",
]);

/**
 * Common Hindi/Hinglish/English symptom & body-part words.
 * If a segment consists ONLY of these words (plus fillers), it is a symptom
 * description — NEVER a medicine name. We never prescribe medicines for symptoms.
 */
const SYMPTOM_WORDS = new Set([
  // Hindi / Hinglish symptoms & body parts (after Devanagari transliteration)
  "sar", "sir", "sira", "matha", "dard", "darda", "bukhar", "bukhaar", "tap",
  "khansi", "khasi", "khaansi", "jukam", "zukam", "sardi", "jukaam", "zukaam",
  "pet", "pait", "gala", "gale", "kamar", "ghutne", "pair", "hath", "aankh",
  "kaan", "dant", "daant", "seene", "chhati", "badan", "jism", "sharir",
  "jalan", "gas", "gais", "acidity", "khatti", "dakar", "kabz", "kabj",
  "ulti", "ultee", "matli", "dast", "loose", "motion", "chakkar", "ghabrahat",
  "kamzori", "thakan", "khujli", "sujan", "ghav", "chot", "neend", "nind",
  "tanav", "saans", "sans", "dama", "allergy", "elarji",
  "ho", "raha", "rahi", "rahe", "lag", "bahut", "tez", "halka", "halki",
  "zyada", "jyada", "nahi", "aa", "aata", "aati",
  // English symptoms
  "fever", "headache", "cold", "cough", "pain", "ache", "aching", "body",
  "stomach", "throat", "sore", "vomit", "vomiting", "nausea", "diarrhea",
  "diarrhoea", "dizzy", "dizziness", "weakness", "fatigue", "itch", "itching",
  "rash", "swelling", "burn", "burning", "heartburn", "constipation",
  "migraine", "flu", "viral", "chills", "shivering", "breathless", "asthma",
  "insomnia", "stress", "anxiety", "feeling", "sick", "unwell", "ill", "bad",
  "high", "low", "severe", "mild", "having", "suffering", "from", "with",
]);

function detectForm(segment: string): string {
  for (const [re, form] of FORM_PATTERNS) {
    if (re.test(segment)) return form;
  }
  return "unknown";
}

const CONCENTRATION_RE =
  /\b(\d+(?:\.\d+)?)\s*(mg|mcg|gm|g|iu)\s*(?:\/|\bper\b)\s*(\d+(?:\.\d+)?)?\s*(ml|l|gm|g)\b/i;

const SINGLE_STRENGTH_RE =
  /\b(\d+(?:\.\d+)?)\s*(mg|mcg|gm|g|ml|iu|%)\b/i;

function extractStrengthWithSpan(segment: string): {
  strength: string | null;
  matchedText: string | null;
} {
  const conc = segment.match(CONCENTRATION_RE);
  if (conc) {
    const num1 = conc[1];
    const u1 = conc[2].toLowerCase() === "gm" ? "g" : conc[2].toLowerCase();
    const num2 = conc[3] || "";
    const u2 = conc[4].toLowerCase() === "gm" ? "g" : conc[4].toLowerCase();
    return {
      strength: `${num1}${u1}/${num2}${u2}`,
      matchedText: conc[0],
    };
  }
  const withUnit = segment.match(SINGLE_STRENGTH_RE);
  if (withUnit) {
    const u = withUnit[2].toLowerCase() === "gm" ? "g" : withUnit[2].toLowerCase();
    return {
      strength: `${withUnit[1]}${u}`,
      matchedText: withUnit[0],
    };
  }
  return { strength: null, matchedText: null };
}

export function detectTextLanguage(
  raw: string
): "hi" | "en" | "hinglish" | "other" {
  const dev = hasDevanagari(raw);
  const lat = /[a-zA-Z]/.test(raw);
  if (dev && lat) return "hinglish";
  if (dev) return "hi";
  if (/\b(?:mujhe|chahiye|goli|dawa|aur|kari|gayi|hai|likhi)\b/i.test(raw)) {
    return "hinglish";
  }
  return lat ? "en" : "other";
}

/**
 * Parses a free-form Hindi, Hinglish, or English text query (1 to 5 medicines)
 * into structured RawSpokenLine[] items for decideInputLine().
 */
export function parseBilingualTextToLines(rawText: string): {
  language_detected: "hi" | "en" | "hinglish" | "other";
  normalized_text: string;
  lines: RawSpokenLine[];
  symptom_only: boolean;
} {
  const language_detected = detectTextLanguage(rawText);
  // First normalize Devanagari delimiters before transliterating
  const preSplit = rawText
    .replace(/[।|;]/g, ",")
    .replace(/\s+(?:और|तथा|एवं|व)\s+/g, " , ");

  const latin = hasDevanagari(preSplit)
    ? transliterateHindiToLatin(preSplit)
    : preSplit;

  // Split multi-medicine clauses on comma, newline, "+", "aur", "and"
  const rawSegments = latin
    .split(/\s*(?:,|\n|\+|\band\b|\baur\b|&)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const lines: RawSpokenLine[] = [];
  let sawSymptomSegment = false;

  for (const seg of rawSegments) {
    if (lines.length >= 5) break;

    const form = detectForm(seg);
    const { strength, matchedText } = extractStrengthWithSpan(seg);

    // Remove the exact matched strength/concentration span BEFORE stripping punctuation
    // so denominators like "/50ml" or "per 10 ml" never leak into medicine_name.
    const segWithoutStrength = matchedText
      ? seg.replace(matchedText, " ")
      : seg;

    // Strip punctuation and filler words while keeping brand letters/numbers (e.g. "Pan D", "Pan 40", "Paracetamol 500")
    const tokens = segWithoutStrength
      .replace(/[^a-zA-Z0-9.+ -]+/g, " ")
      .replace(/-/g, " ")
      .split(/\s+/)
      .filter(Boolean);

    const kept: string[] = [];
    for (const tok of tokens) {
      const low = tok.toLowerCase();
      if (FILLER_WORDS.has(low)) continue;
      // Keep single-letter suffixes like "D" when attached to a brand ("Pan D"), drop stray filler letters
      if (low.length === 1 && !/^[a-z0-9]$/.test(low)) continue;
      kept.push(tok);
    }

    if (kept.length === 0) continue;

    // If every remaining token in this segment is a symptom/body-part word (and no mg/mcg strength),
    // treat it as a symptom description, NOT a medicine name.
    if (!strength && kept.every((t) => SYMPTOM_WORDS.has(t.toLowerCase()))) {
      sawSymptomSegment = true;
      continue;
    }

    const cleanedName = kept.join(" ").trim();
    if (!cleanedName || cleanedName.length < 2) continue;

    const medName = cleanedName;

    lines.push({
      line_no: lines.length + 1,
      raw_text: seg,
      medicine_name: medName,
      strength,
      form,
      confidence: 1.0,
    });
  }

  return {
    language_detected,
    normalized_text: latin,
    lines,
    symptom_only: lines.length === 0 && sawSymptomSegment,
  };
}
