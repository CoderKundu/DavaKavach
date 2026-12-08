import { getSql } from "../db";
import {
  buildMatchedLine,
  LineResult,
  PrescribedBrandInfo,
  SchemeCard,
} from "../levels";
import {
  formatSaltKeyDisplay,
} from "../rules";
import { openTicket, sealTicket } from "../ticket";
import { rankShortlistAdvisoryOnly } from "./rank-shortlist";
import {
  canonicalizeSaltPhrase,
  editDistance,
  isSymptomOrNonMedicineQuery,
  matchesRouteAndForm,
  normalizeClinicalQuery,
  parsePrescriptionLine,
  phoneticDrugSkeleton,
} from "./clinical-invariants";

export interface RawSpokenLine {
  line_no: number;
  raw_text: string;
  medicine_name: string | null;
  strength: string | null;
  form: string;
  confidence: number;
}

interface BrandHitRow {
  id: number;
  name: string;
  name_norm: string;
  manufacturer: string | null;
  mrp: string | null;
  pack_size: string | null;
  mrp_per_unit: string | null;
  salt_key: string;
  banned_fdc: boolean;
  sim?: number;
}

const catalogFormsByInput: Record<string, readonly string[]> = {
  tablet: ["tablet"],
  capsule: ["capsule"],
  syrup: ["oral liquid"],
  suspension: ["oral liquid"],
  injection: ["injection"],
  drops: ["oral drops", "eye drops", "ear drops", "eye/ear drops", "nasal drops"],
  cream_ointment_gel: ["cream", "ointment", "eye ointment", "gel", "oral gel", "lotion"],
  inhaler: ["inhaler", "respules"],
  sachet_powder: ["granules", "powder", "dusting powder"],
};

function normQuery(s: string): string {
  return normalizeClinicalQuery(s)
    .replace(/[^a-z0-9.+ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const CONC_PATTERN =
  /\b(\d+(?:\.\d+)?)\s*(mg|mcg|gm|g|iu)\s*(?:\/|\bper\b)\s*(\d+(?:\.\d+)?)?\s*(ml|l|gm|g)\b/i;

function normalizeConcMatch(m: RegExpMatchArray): string {
  const u1 = m[2].toLowerCase() === "gm" ? "g" : m[2].toLowerCase();
  const u2 = m[4].toLowerCase() === "gm" ? "g" : m[4].toLowerCase();
  return `${m[1]}${u1}/${m[3] || ""}${u2}`;
}

export function extractStrengthHint(
  name: string,
  strength: string | null,
  rawText?: string | null
): string | null {
  // Always prefer full slash / "per" concentration from raw_text or strength first
  // so an AI fallback splitting "125mg/50ml" into strength="125mg" never loses "/50ml".
  for (const src of [rawText || "", strength || "", name]) {
    const conc = src.match(CONC_PATTERN);
    if (conc) return normalizeConcMatch(conc);
  }
  if (strength && strength.trim()) {
    return strength
      .toLowerCase()
      .replace(/\s*\bper\b\s*/g, "/")
      .replace(/\s+/g, "")
      .replace(/\bgm\b/g, "g");
  }
  // Match standard single strengths (e.g. "500mcg", "2.5mg", "0.3%")
  const m = name.match(/\b(\d+(?:\.\d+)?\s*(?:mg|mcg|gm|g|ml|iu|%))\b/i);
  if (m) return m[1].toLowerCase().replace(/\s+/g, "").replace(/\bgm\b/g, "g");
  const bareNum = name.match(/\b(\d+(?:\.\d+)?)\b/);
  return bareNum ? bareNum[1] : null;
}

function toMgRatio(num: number, numUnit: string, den: number, denUnit: string): { ratio: number; family: string } | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  const u1 = numUnit.toLowerCase();
  const u2 = denUnit.toLowerCase();
  let scaledNum = num;
  let fam1 = u1;
  if (u1 === "g" || u1 === "gm") { scaledNum = num * 1000; fam1 = "mg"; }
  else if (u1 === "mcg") { scaledNum = num / 1000; fam1 = "mg"; }
  else if (u1 === "mg") { fam1 = "mg"; }

  let scaledDen = den;
  let fam2 = u2;
  if (u2 === "l") { scaledDen = den * 1000; fam2 = "ml"; }
  else if (u2 === "gm" || u2 === "g") { fam2 = "g"; }
  else if (u2 === "ml") { fam2 = "ml"; }

  return { ratio: scaledNum / scaledDen, family: `${fam1}/${fam2}` };
}

function toMgScalar(val: number, unit: string): number | null {
  const u = unit.toLowerCase();
  if (u === "g" || u === "gm") return val * 1000;
  if (u === "mg") return val;
  if (u === "mcg" || u === "ug") return val / 1000;
  return null;
}

/**
 * Strictly checks whether a candidate salt_key or brand name_norm contains the
 * exact numeric strength & unit (or equivalent concentration / SI mass scaling, e.g.
 * 500mg/5ml == 100mg/ml, 500mcg == 0.5mg, 1000mg == 1g).
 * Fails CLOSED on unparseable or contradictory strengths/units/concentrations so:
 * - "33" NEVER matches "333mg"
 * - "2.5mg" NEVER matches "25mg"
 * - "500mcg" NEVER matches "500mg"
 * - "650mg/5ml" (130mg/ml) NEVER matches "50mg/ml"
 */
export function matchesStrengthHint(candidateText: string, strengthHint: string | null): boolean {
  if (!strengthHint) return true;
  const normHint = strengthHint.toLowerCase().replace(/\s+/g, "").replace(/\bgm\b/g, "g");
  const normCand = candidateText.toLowerCase().replace(/\bgm\b/g, "g");

  // 1) Concentration hint (contains "/")
  if (normHint.includes("/")) {
    const hConc = normHint.match(/^(\d+(?:\.\d+)?)(mg|mcg|g|iu)\/(\d+(?:\.\d+)?)?(ml|l|g)$/);
    if (!hConc) return false; // Fail closed on unparseable concentration
    const hintRate = toMgRatio(Number(hConc[1]), hConc[2], hConc[3] ? Number(hConc[3]) : 1, hConc[4]);
    if (!hintRate) return false;

    const candMatches = Array.from(
      normCand.matchAll(/(\d+(?:\.\d+)?)\s*(mg|mcg|g|iu)\s*\/\s*(\d+(?:\.\d+)?)?\s*(ml|l|g)(?![a-z0-9])/g)
    );
    if (candMatches.length === 0) return false;
    return candMatches.some((cm) => {
      const candRate = toMgRatio(Number(cm[1]), cm[2], cm[3] ? Number(cm[3]) : 1, cm[4]);
      return (
        candRate !== null &&
        candRate.family === hintRate.family &&
        Math.abs(candRate.ratio - hintRate.ratio) <= Math.max(1e-4, hintRate.ratio * 0.015)
      );
    });
  }

  // 2) Single strength (number + optional unit) with SI mass scaling (g <-> mg <-> mcg)
  const parsed = normHint.match(/^(\d+(?:\.\d+)?)(mg|mcg|g|ml|iu|%)?$/i);
  if (!parsed) return false; // Fail closed on unparseable strength
  const num = parsed[1];
  const unit = parsed[2]?.toLowerCase() || null;
  const escapedNum = num.replace(".", "\\.");
  if (unit) {
    const escapedUnit = unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const reWithUnit = new RegExp(`(^|[^0-9.])${escapedNum}\\s*${escapedUnit}(?![a-z0-9/])`, "i");
    if (reWithUnit.test(normCand)) return true;

    // SI metric equivalence (e.g. 500mcg == 0.5mg, 1000mg == 1g) — never crosses unit families!
    const hintMg = toMgScalar(Number(num), unit);
    if (hintMg !== null) {
      const candMasses = Array.from(normCand.matchAll(/(^|[^0-9.])(\d+(?:\.\d+)?)\s*(mg|mcg|g)(?![a-z0-9/])/gi));
      return candMasses.some((m) => {
        const cMg = toMgScalar(Number(m[2]), m[3]);
        return cMg !== null && Math.abs(cMg - hintMg) <= Math.max(1e-5, hintMg * 0.005);
      });
    }
    return false;
  }
  const reNumOnly = new RegExp(`(^|[^0-9.])${escapedNum}(?![0-9.])`, "i");
  return reNumOnly.test(normCand);
}

interface ParsedComboComponent {
  salt: string;
  strength: string | null;
}

/**
 * Parses multi-salt combination strings across orderings and formats:
 * - "SaltB 125mg + SaltA 500mg"
 * - "SaltA 500mg and SaltB 125mg"
 * - "SaltA 100mg, SaltB 50mg and SaltC 10mg"
 * - "SaltA + SaltB 500mg/125mg" or "SaltA/SaltB 500/125"
 * - "SaltA 500 + SaltB 125"
 */
function parseComboComponents(cleanedText: string): ParsedComboComponent[] | null {
  // Pattern 1: Trailing slash-strength 2-salt format ("A + B 500mg/125mg" or "A/B 500/125")
  // Exclude liquid concentrations where denominator unit is ml or l.
  const slashCombo = cleanedText.match(
    /^([a-z][a-z\s-]+?)\s*(?:\+|\/|\band\b|\bwith\b)\s*([a-z][a-z\s-]+?)\s+(\d+(?:\.\d+)?)\s*(mg|mcg|g|iu|%)?\s*\/\s*(\d+(?:\.\d+)?)\s*(mg|mcg|g|iu|%)?(?:\s+.*)?$/i
  );
  if (slashCombo) {
    const s1 = canonicalizeSaltPhrase(slashCombo[1]);
    const s2 = canonicalizeSaltPhrase(slashCombo[2]);
    if (s1.length >= 3 && s2.length >= 3) {
      const u1 = (slashCombo[4] || slashCombo[6] || "").toLowerCase();
      const u2 = (slashCombo[6] || slashCombo[4] || "").toLowerCase();
      return [
        { salt: s1, strength: u1 ? `${slashCombo[3]}${u1}` : slashCombo[3] },
        { salt: s2, strength: u2 ? `${slashCombo[5]}${u2}` : slashCombo[5] },
      ];
    }
  }

  // Pattern 2: Standard "+", "and", "with", or multi-salt comma separators
  if (!/\+|,|\band\b|\bwith\b/i.test(cleanedText)) return null;
  const rawParts = cleanedText
    .split(/\s*(?:\+|,|\band\b|\bwith\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (rawParts.length < 2) return null;

  const parsed: ParsedComboComponent[] = [];
  for (const part of rawParts) {
    const conc = part.match(CONC_PATTERN);
    let strength: string | null = null;
    let namePart = part;
    if (conc) {
      strength = normalizeConcMatch(conc);
      namePart = part.replace(CONC_PATTERN, " ");
    } else {
      const mUnit = part.match(/\b(\d+(?:\.\d+)?)\s*(mg|mcg|g|ml|iu|%)\b/i);
      if (mUnit) {
        strength = `${mUnit[1]}${mUnit[2].toLowerCase()}`;
        namePart = part.replace(mUnit[0], " ");
      } else {
        const mBare = part.match(/\b(\d+(?:\.\d+)?)\b/);
        if (mBare) {
          strength = mBare[1];
          namePart = part.replace(mBare[0], " ");
        }
      }
    }
    const salt = canonicalizeSaltPhrase(namePart);
    if (salt.length >= 3 && /[a-z]{3,}/.test(salt)) {
      parsed.push({ salt, strength });
    }
  }
  return parsed.length >= 2 ? parsed : null;
}

function normalizeSaltTokenCompare(s: string): string {
  return s.toLowerCase().replace(/sulph/g, "sulf").replace(/ph/g, "f").replace(/y/g, "i");
}

function comboSaltComponentMatches(saltKeyComp: string, parsedComp: ParsedComboComponent): boolean {
  const normKeyComp = normalizeSaltTokenCompare(saltKeyComp);
  const normParsedSalt = normalizeSaltTokenCompare(parsedComp.salt);
  const keyWords = normKeyComp.replace(/[^a-z ]+/g, " ").split(/\s+/).filter((w) => w.length >= 3);
  const parsedWords = normParsedSalt.replace(/[^a-z ]+/g, " ").split(/\s+/).filter((w) => w.length >= 3);
  if (parsedWords.length === 0) return false;

  // Every significant word in parsed salt must match a word/stem in the catalog component
  const saltOk = parsedWords.every((pw) => {
    const stem = pw.slice(0, Math.min(6, pw.length));
    return keyWords.some((kw) => kw.includes(stem) || pw.includes(kw.slice(0, Math.min(6, kw.length))));
  });
  if (!saltOk) return false;

  if (!parsedComp.strength) return true;
  if (matchesStrengthHint(saltKeyComp, parsedComp.strength)) return true;
  // Allow bare number in combo input to match "mg" in catalog (e.g. "500" -> "500mg"), never contradicting mcg/g/ml/%
  if (/^\d+(?:\.\d+)?$/.test(parsedComp.strength)) {
    return matchesStrengthHint(saltKeyComp, `${parsedComp.strength}mg`);
  }
  return false;
}

/**
 * Enforces exact 1-to-1 bijection between parsed combination components and catalog salt_key components
 * regardless of component ordering.
 */
function matchesComboBijection(saltKey: string, parsedComps: ParsedComboComponent[]): boolean {
  const keyComps = saltKey
    .split(" | ")[0]
    .split("+")
    .map((s) => s.trim())
    .filter(Boolean);
  if (keyComps.length !== parsedComps.length) return false;

  const used = new Array<boolean>(keyComps.length).fill(false);
  const dfs = (idx: number): boolean => {
    if (idx === parsedComps.length) return true;
    for (let j = 0; j < keyComps.length; j++) {
      if (used[j]) continue;
      if (comboSaltComponentMatches(keyComps[j], parsedComps[idx])) {
        used[j] = true;
        if (dfs(idx + 1)) return true;
        used[j] = false;
      }
    }
    return false;
  };
  return dfs(0);
}

/**
 * Generates deterministic OCR visual homoglyph repairs ONLY for alphabetic tokens
 * containing embedded lookalike digits/digraphs (0->o, 1->l/i, rn->m).
 * Never mutates numeric strength tokens.
 */
function generateOcrHomoglyphRepairs(text: string): string[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  const hasHomoglyph = tokens.some(
    (t) =>
      (/^[a-z0-9]+$/i.test(t) && /[a-z]/i.test(t) && /[01]/.test(t) && !/^\d+(?:\.\d+)?(?:mg|mcg|g|ml|iu)$/.test(t)) ||
      /[a-z]rn[a-z]/i.test(t)
  );
  if (!hasHomoglyph) return [];

  const repairToken = (t: string, oneAs: "l" | "i", fixRn: boolean) => {
    if (/^\d+(?:\.\d+)?(?:mg|mcg|g|ml|iu|%)?$/i.test(t)) return t;
    if (!/[a-z]/i.test(t)) return t;
    let r = t.replace(/0/g, "o").replace(/1/g, oneAs);
    if (fixRn) r = r.replace(/rn/g, "m");
    return r;
  };

  const set = new Set<string>();
  for (const oneAs of ["l", "i"] as const) {
    for (const fixRn of [true, false]) {
      const candidate = tokens.map((t) => repairToken(t, oneAs, fixRn)).join(" ");
      if (candidate !== text) set.add(candidate);
    }
  }
  return Array.from(set);
}

/**
 * Checks whether an Indian brand `name_norm` (which often omits "mg", e.g. "augmentin 625 duo tablet",
 * "dolo 650 tablet", "pan 40 tablet") matches a user's `mg` strength hint without contradicting any unit.
 * Never allows mcg/g/ml/% or concentrations to bypass strict unit checks.
 */
function matchesBrandNameStrength(nameNorm: string, strengthHint: string | null): boolean {
  if (!strengthHint) return true;
  if (matchesStrengthHint(nameNorm, strengthHint)) return true;
  const mgOnly = strengthHint.toLowerCase().replace(/\s+/g, "").match(/^(\d+(?:\.\d+)?)mg$/);
  if (!mgOnly) return false;
  const escapedNum = mgOnly[1].replace(".", "\\.");
  const bareRe = new RegExp(`(^|[^0-9.])${escapedNum}(?![0-9.])`, "i");
  const conflictRe = new RegExp(`(^|[^0-9.])${escapedNum}\\s*(?:mcg|ml|g|gm|iu|%|\\/)`, "i");
  return bareRe.test(nameNorm) && !conflictRe.test(nameNorm);
}

function toPrescribedBrand(b: BrandHitRow): PrescribedBrandInfo {
  return {
    brand_id: b.id,
    name: b.name,
    manufacturer: b.manufacturer,
    mrp: b.mrp ? Number(b.mrp) : null,
    pack: b.pack_size,
    per_unit: b.mrp_per_unit ? Number(b.mrp_per_unit) : null,
    price_source: "dataset_2024",
    price_as_of: "2024",
  };
}

function unmatchedLine(lineNo: number, queryText: string, formConflict = false) {
  return {
    line: {
      line_no: lineNo,
      status: "not_found" as const,
      read_as: queryText,
      medicine: null,
      flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
      switch_allowed: false,
      display: {
        badge: "gray" as const,
        text_en: formConflict ? "No catalog match for the written form. Check the prescription."
          : `"${queryText}" not found — edit name or consult doctor`,
        text_hi: formConflict ? "लिखे हुए दवा के रूप का मिलान नहीं मिला। पर्ची जाँचें।"
          : `"${queryText}" नहीं मिली — नाम सुधारें या डॉक्टर से पूछें`,
      },
      levels: null,
      ticket: null,
      symptom_check: null,
      choices: null,
      voice_hi: formConflict ? "लिखे हुए दवा के रूप का मिलान नहीं मिला। पर्ची जाँचें।"
        : `${queryText} डेटाबेस में नहीं मिली। कृपया नाम सुधारें या दोबारा बोलें।`,
    },
    schemes: [],
    esanjeevaniTriggers: ["unsure"],
    lockReasonSummary: [formConflict ? `${queryText} does not match the written form` : `${queryText} not found`],
  };
}

/**
 * Deterministic Neon matcher for one spoken or typed medicine line.
 * Every ambiguity or fuzzy phonetic hit is sealed in an AES-256-GCM ticket so
 * no wrong medicine is ever silently switched.
 */
export async function decideInputLine(params: {
  readId: string;
  line: RawSpokenLine;
  source: "voice" | "typed" | "photo";
  requireLabelCheck?: boolean;
  forceConfirmBySymptom?: boolean;
}): Promise<{
  line: LineResult;
  schemes: SchemeCard[];
  esanjeevaniTriggers: string[];
  lockReasonSummary: string[];
}> {
  const sql = getSql();
  const { readId, line, source } = params;
  const requireLabelCheck = Boolean(params.requireLabelCheck || params.forceConfirmBySymptom);
  const rawName = (line.medicine_name || "").trim();
  const fullRawInput = (line.raw_text || rawName || "").trim();
  // A user's complete typed label can distinguish products that normalization
  // collapses. Keep the actual typed text separate from OCR and parsed fields.
  const typedLabel = source === "typed" ? line.raw_text.trim().toLowerCase() : "";

  if (!rawName || isSymptomOrNonMedicineQuery(fullRawInput)) {
    return {
      line: {
        line_no: line.line_no,
        status: "not_found",
        read_as: fullRawInput || null,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "gray",
          text_en: !rawName
            ? "Could not hear a medicine name — edit or speak again"
            : "Please enter a specific medicine name printed on your prescription",
          text_hi: !rawName
            ? "दवा का नाम साफ़ नहीं सुनाई दिया — नाम बदलें या दोबारा बोलें"
            : "कृपया पर्ची पर लिखा सटीक दवा का नाम लिखें (केवल लक्षण नहीं)",
        },
        levels: null,
        ticket: null,
        symptom_check: null,
        choices: null,
        voice_hi: !rawName
          ? "दवा का नाम साफ़ नहीं सुनाई दिया। कृपया दोबारा बोलें या नाम लिखें।"
          : "कृपया पर्ची पर लिखा सटीक दवा का नाम बताएँ।",
      },
      schemes: [],
      esanjeevaniTriggers: ["unsure"],
      lockReasonSummary: [!rawName ? "unclear medicine name" : "symptom or non-medicine query"],
    };
  }

  const parsedRx = parsePrescriptionLine(fullRawInput);
  const normalizedRawInput = normalizeClinicalQuery(fullRawInput);
  // For typed inputs, raw_text is the ground-truth text typed by the human;
  // never let a corrupted upstream parsed medicine_name/strength silently swap the drug or dose.
  // For photo/voice inputs, strip any numeric strength token from parsed medicine_name/strength
  // that does NOT appear in raw_text (prevents OCR/STT from hallucinating a dose like "650mg").
  const rawHasAnyDigit = /\d/.test(parsedRx.cleaned);
  const rawNameCleaned = parsePrescriptionLine(rawName).cleaned || normalizedRawInput;
  const sanitizedPhotoVoiceName =
    source !== "typed" && parsedRx.cleaned && !rawHasAnyDigit
      ? rawNameCleaned
          .replace(CONC_PATTERN, " ")
          .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)\b/gi, " ")
          .replace(/\b\d+(?:\.\d+)?\b/g, " ")
          .replace(/\s+/g, " ")
          .trim() || parsedRx.cleaned
      : rawNameCleaned;
  const effectiveCleaned =
    source === "typed" && parsedRx.cleaned
      ? parsedRx.cleaned
      : sanitizedPhotoVoiceName;
  const normalizedRawName = effectiveCleaned
    .replace(/\b(dispersible|mouth dissolving|orally disintegrating|chewable|tablet|tablets|capsule|capsules|syrup|suspension|solution|injection|drop|drops)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim() || effectiveCleaned;
  // For typed inputs, extract strength from cleaned raw_text (not a potentially corrupted parsed strength field).
  // For photo/voice inputs, ignore any parsed strength whose numeric value is absent from raw_text (prevents hallucinated doses).
  let trustedStrength: string | null = source === "typed" && parsedRx.cleaned ? null : line.strength;
  if (trustedStrength && parsedRx.cleaned) {
    const numInStrength = trustedStrength.match(/\d+(?:\.\d+)?/)?.[0];
    if (numInStrength && !new RegExp(`(^|[^0-9.])${numInStrength.replace(".", "\\.")}(?![0-9.])`).test(parsedRx.cleaned)) {
      trustedStrength = null;
    }
  }
  const strengthHint = extractStrengthHint(normalizedRawName, trustedStrength, parsedRx.cleaned);
  // Avoid duplicating strength when rawName already contains the numeric strength (e.g. "Dolo 650" + "650mg")
  const bareStrengthNum = strengthHint?.match(/^(\d+(?:\.\d+)?)/)?.[1] ?? null;
  const rawAlreadyHasStrength =
    Boolean(strengthHint && normalizedRawName.includes(strengthHint)) ||
    Boolean(
      bareStrengthNum &&
        !strengthHint?.includes("/") &&
        new RegExp(`(^|[^0-9.])${bareStrengthNum.replace(".", "\\.")}(?![0-9.])`).test(normalizedRawName)
    );
  const queryText =
    strengthHint && !rawAlreadyHasStrength
      ? `${normalizedRawName} ${strengthHint}`
      : normalizedRawName;
  const qNorm = normQuery(queryText);
  const baseNorm = normQuery(normalizedRawName);
  const rawInputForm = line.form.trim().toLowerCase();
  const inputForm =
    !rawInputForm || rawInputForm === "unknown" || rawInputForm === "other"
      ? parsedRx.inferred_form
      : rawInputForm;
  const matchesWrittenForm = ({ salt_key, name }: { salt_key: string; name?: string | null }) =>
    matchesRouteAndForm({
      inputForm,
      inputRawText: normalizedRawInput,
      candidateSaltKey: salt_key,
      candidateName: name,
    });

  // 1) Check generic salt match first (supports single-salt, pharmacopoeial esters, concentrations,
  //    order-independent multi-salt combinations, and universal zero-dictionary Devanagari phonetics)
  const parsedCombo = parseComboComponents(effectiveCleaned);
  const isComboInput = Boolean(parsedCombo && parsedCombo.length >= 2);
  let genericMatches: Array<{ salt_key: string; n: number }> = [];
  if (isComboInput && parsedCombo) {
    // Pick the 2 longest salt stems for fast indexed ILIKE candidate retrieval (order-independent)
    const searchStems = parsedCombo
      .map((c) => c.salt.split(" ").sort((a, b) => b.length - a.length)[0] || c.salt)
      .sort((a, b) => b.length - a.length);
    const s1 = searchStems[0].slice(0, Math.min(7, searchStems[0].length));
    const s2 = searchStems[1].slice(0, Math.min(7, searchStems[1].length));
    const rawCombos = (await sql`
      SELECT salt_key, n_brands::int AS n
      FROM medicine_options
      WHERE salt_key LIKE '%+%'
        AND salt_key ILIKE ${"%" + s1 + "%"}
        AND salt_key ILIKE ${"%" + s2 + "%"}
      ORDER BY n_brands::int DESC
      LIMIT 40
    `) as Array<{ salt_key: string; n: number }>;
    // Enforce exact 1-to-1 component bijection (component count + salt + strength parity, order-independent!)
    genericMatches = rawCombos.filter((r) => matchesComboBijection(r.salt_key, parsedCombo));
  } else {
    // Strip strength, counter-ions (hydrochloride/sodium/besylate...), and release/form tokens from SQL prefix ONLY
    // (release/route/form are strictly verified via matchesWrittenForm on full normalizedRawInput!)
    const nameWithoutStrength = effectiveCleaned
      .replace(CONC_PATTERN, " ")
      .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)\b/gi, " ")
      .replace(/\b\d+(?:\.\d+)?\b/g, " ");
    const canonicalSalt = canonicalizeSaltPhrase(nameWithoutStrength);
    if (canonicalSalt.length >= 3) {
      const needsBroadPrefix =
        !strengthHint ||
        strengthHint.includes("/") ||
        /\b(g|mcg)\b/i.test(strengthHint) ||
        /\b(sr|xr|er|cr|mr|pr|dt|md|odt|dispersible|sustained|extended|prolonged|controlled|chewable)\b/i.test(
          normalizedRawInput
        );
      const genericSearch = needsBroadPrefix
        ? `${canonicalSalt} `
        : /[^\d.]/.test(strengthHint)
          ? `${canonicalSalt} ${strengthHint} | `
          : `${canonicalSalt} ${strengthHint}`;
      genericMatches = (await sql`
        SELECT salt_key, n_brands::int AS n
        FROM medicine_options
        WHERE starts_with(salt_key, ${genericSearch})
          AND salt_key NOT LIKE '%+%'
        ORDER BY n_brands::int DESC
        LIMIT 40
      `) as Array<{ salt_key: string; n: number }>;
      // Fallback: if strict prefix missed (e.g. SI unit scaling or ester retained in salt_key), try base salt prefix
      if (genericMatches.length === 0 && !needsBroadPrefix) {
        genericMatches = (await sql`
          SELECT salt_key, n_brands::int AS n
          FROM medicine_options
          WHERE starts_with(salt_key, ${canonicalSalt + " "})
            AND salt_key NOT LIKE '%+%'
          ORDER BY n_brands::int DESC
          LIMIT 40
        `) as Array<{ salt_key: string; n: number }>;
      }
    }

    // 1b) Universal zero-dictionary Devanagari phonetic skeleton match (only when input had Devanagari script!)
    // Handles ANY unseen medicine in Hindi script without ever auto-matching English typos.
    if (genericMatches.length === 0 && parsedRx.has_devanagari && strengthHint && canonicalSalt.length >= 4) {
      const targetWord = canonicalSalt.replace(/[^a-z]/g, "");
      const targetSkel = phoneticDrugSkeleton(targetWord);
      if (targetSkel.length >= 4 && targetWord.length >= 6) {
        const strengthToken = /[^\d.]/.test(strengthHint) ? strengthHint : `${strengthHint}mg`;
        const poolRows = (await sql`
          SELECT salt_key, n_brands::int AS n
          FROM medicine_options
          WHERE salt_key NOT LIKE '%+%'
            AND salt_key ILIKE ${"% " + strengthToken + " | %"}
          ORDER BY n_brands::int DESC
          LIMIT 300
        `) as Array<{ salt_key: string; n: number }>;
        const filteredPool = poolRows.filter(
          (r) => matchesWrittenForm(r) && matchesStrengthHint(r.salt_key, strengthHint)
        );
        const scored = filteredPool
          .map((r) => {
            const saltWord = (r.salt_key.split(" | ")[0] || "")
              .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)\b/gi, "")
              .replace(/[^a-z]/gi, "");
            const skel = phoneticDrugSkeleton(saltWord);
            const dist = skel ? editDistance(targetSkel, skel) : 99;
            return { row: r, dist, skelLen: skel.length };
          })
          .filter((x) => x.dist <= 1 && Math.abs(x.skelLen - targetSkel.length) <= 1)
          .sort((a, b) => a.dist - b.dist || b.row.n - a.row.n);

        const exactHits = scored.filter((x) => x.dist === 0);
        if (exactHits.length > 0) {
          genericMatches = exactHits.map((x) => x.row);
        } else if (scored.length === 1 && targetSkel.length >= 6) {
          genericMatches = [scored[0].row];
        } else if (scored.length > 1) {
          // Multiple close phonetic matches -> surface them in picker (never auto-guess)
          genericMatches = scored.slice(0, 6).map((x) => x.row);
        }
      }
    }
  }
  let genericRows = genericMatches.filter(
    (r) => matchesWrittenForm(r) && (isComboInput || matchesStrengthHint(r.salt_key, strengthHint))
  );

  if (typedLabel && genericRows.length > 1 && (strengthHint || isComboInput)) {
    // Counter-ion stripping can find several salts. Only an exact published
    // label for the actual offered JA code can resolve that collision here.
    const published = await sql`
      SELECT j.salt_key, j.drug_code = m.cheapest_ja_code AND j.parse_status = 'ok'
        AND NOT j.banned_fdc AND NOT j.is_surgical AND j.mrp > 0 AS usable
      FROM ja_products j LEFT JOIN medicine_options m ON m.salt_key = j.salt_key
      WHERE lower(j.generic_name) = ${typedLabel} LIMIT 2
    ` as Array<{ salt_key: string | null; usable: boolean | null }>;
    if (published.length === 1 && published[0].usable) {
      const exact = genericRows.find(row => row.salt_key === published[0].salt_key);
      if (exact) genericRows = [exact];
    }
  }

  // Deterministic tie-breaking ONLY when multiple salt_keys matched a fully specified strength/combo input:
  // 1) Prefer exact sub-form when user wrote explicit form ("dispersible"/"dt" vs "md", plain "tablet"/"capsule" vs "gr")
  // 2) Prefer exact un-stripped salt name (e.g. "betamethasone sodium phosphate" over plain "betamethasone",
  //    or exact "calcium" over "calcium carbonate")
  if (genericRows.length > 1 && (strengthHint || isComboInput)) {
    // Sub-form tie-break: DT vs MD
    if (/\b(dispersible|dt)\b/i.test(normalizedRawInput)) {
      const dtOnly = genericRows.filter((r) => /\bdt\b/.test(r.salt_key.split(" | ")[1] || ""));
      if (dtOnly.length >= 1 && dtOnly.length < genericRows.length) genericRows = dtOnly;
    } else if (/\b(md|odt|mouth[\s-]*dissolving|orally[\s-]*disintegrating)\b/i.test(normalizedRawInput)) {
      const mdOnly = genericRows.filter((r) => /\bmd\b/.test(r.salt_key.split(" | ")[1] || ""));
      if (mdOnly.length >= 1 && mdOnly.length < genericRows.length) genericRows = mdOnly;
    }

    // Plain IR form tie-break (tablet/capsule vs tablet gr/capsule gr when user didn't ask for GR/EC/DR)
    if (genericRows.length > 1 && !/\b(gr|ec|dr|gastro|enteric|delayed)\b/i.test(normalizedRawInput)) {
      const nonGr = genericRows.filter((r) => !/\bgr\b/.test(r.salt_key.split(" | ")[1] || ""));
      if (nonGr.length >= 1 && nonGr.length < genericRows.length) genericRows = nonGr;
    }

    // Exact un-stripped salt name tie-break (when counter-ion stripping matched both base and ester salt)
    if (genericRows.length > 1) {
      const cleanedNoDose = effectiveCleaned
        .replace(CONC_PATTERN, " ")
        .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)\b/gi, " ")
        .replace(/\b(tablet|tablets|capsule|capsules|syrup|suspension|solution|injection|drop|drops|sr|xr|er|cr|dt|md|dispersible|extended|sustained|release)\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
      const exactSaltHits = genericRows.filter((r) => {
        const candBase = (r.salt_key.split(" | ")[0] || "")
          .replace(CONC_PATTERN, " ")
          .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)\b/gi, " ")
          .replace(/\s+/g, " ")
          .trim();
        return candBase === cleanedNoDose;
      });
      if (exactSaltHits.length === 1) {
        genericRows = exactSaltHits;
      } else if (isComboInput && parsedCombo) {
        // For combos, prefer exact component salt word match (e.g. "calcium" over "calcium carbonate")
        const exactComboSaltHits = genericRows.filter((r) => {
          const candSalts = (r.salt_key.split(" | ")[0] || "")
            .split("+")
            .map((c) =>
              c
                .replace(CONC_PATTERN, " ")
                .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)\b/gi, " ")
                .replace(/\s+/g, " ")
                .trim()
            )
            .sort();
          const inputSalts = parsedCombo.map((p) => p.salt).sort();
          return (
            candSalts.length === inputSalts.length &&
            candSalts.every((cs, idx) => normalizeSaltTokenCompare(cs) === normalizeSaltTokenCompare(inputSalts[idx]))
          );
        });
        if (exactComboSaltHits.length === 1) genericRows = exactComboSaltHits;
      }
    }
  }

  if (genericRows.length === 1 && (strengthHint || isComboInput)) {
    if (requireLabelCheck || ((source === "voice" || source === "photo") && line.confidence < 0.78)) {
      const options = [{ salt_key: genericRows[0].salt_key, brand_id: null, brand_name: queryText }];
      const ticket = sealTicket({
        read_id: readId,
        line_no: line.line_no,
        kind: "ambiguous",
        options,
      });
      const d = formatSaltKeyDisplay(genericRows[0].salt_key);
      return {
        line: {
          line_no: line.line_no,
          status: "ambiguous",
          requires_label_check: true,
          read_as: queryText,
          input_text: queryText,
          medicine: null,
          flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
          switch_allowed: false,
          display: {
            badge: "amber",
            text_en: "Please confirm this exact medicine from your prescription/pack, or tap Edit.",
            text_hi: "कृपया पर्चे या पत्ते से इस सही दवा की पुष्टि करें, या 'बदलें' दबाएँ।",
          },
          levels: null,
          ticket,
          symptom_check: null,
          choices: [{ index: 0, display_en: d.display_en, display_hi: d.display_hi, example_brand: null }],
          voice_hi: "लेबल से दवा का पूरा नाम, ताकत और रूप लिखें।",
        },
        schemes: [],
        esanjeevaniTriggers: [],
        lockReasonSummary: [],
      };
    }

    return await buildMatchedLine({
      lineNo: line.line_no,
      readAs: queryText,
      saltKey: genericRows[0].salt_key,
      clinicalVerified: { readId, sourceLabel: fullRawInput },
    });
  }

  if (genericRows.length > 1) {
    // Missing strength or form (e.g. "Paracetamol" -> 500mg vs 650mg) -> AMBIGUOUS picker!
    const options = genericRows.slice(0, 6).map((r) => ({
      salt_key: r.salt_key,
      brand_id: null,
      brand_name: queryText,
    }));
    const ticket = sealTicket({
      read_id: readId,
      line_no: line.line_no,
      kind: "ambiguous",
      options,
    });
    return {
      line: {
        line_no: line.line_no,
        status: "ambiguous",
        requires_label_check: true,
        read_as: queryText,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "amber",
          text_en: "Check the strength and form on the label",
          text_hi: "लेबल पर ताकत और रूप जाँचें",
        },
        levels: null,
        ticket,
        symptom_check: null,
        choices: options.map((o, idx) => {
          const d = formatSaltKeyDisplay(o.salt_key);
          return {
            index: idx,
            display_en: d.display_en,
            display_hi: d.display_hi,
            example_brand: null,
          };
        }),
        voice_hi: `${rawName} की कौन सी ताकत लिखी है? नीचे से चुनें।`,
      },
      schemes: [],
      esanjeevaniTriggers: [],
      lockReasonSummary: [],
    };
  }

  // 2) Exact or prefix brand lookup in brands
  // Check LOWER(name) first to preserve release/concentration tokens (XR, SR, 10mg/40mg) stripped from name_norm.
  const qNoForm = qNorm
    .replace(/\b(tablet|tablets|capsule|capsules|syrup|suspension|solution|injection|drop|drops|cream|ointment|gel|lotion)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const qNormNoMg = qNoForm.replace(/\b(\d+(?:\.\d+)?)\s*mg\b/g, "$1").trim();
  const rawCleanLower = parsedRx.cleaned.toLowerCase();
  const rawCleanNoForm = rawCleanLower
    .replace(/\b(tablet|tablets|capsule|capsules|syrup|suspension|solution|injection|drop|drops|cream|ointment|gel|lotion)\b/g, "")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const rawLowerFull = normalizedRawInput.toLowerCase();
  const fullBrandLabels: string[] = [];
  if (/\b(?:tablets?|capsules?|injection|syrup|drops?|cream|ointment|gel)$/.test(typedLabel)) {
    fullBrandLabels.push(typedLabel);
    // A separator before a written strength may be a hyphen on the
    // prescription and a space in the catalog. Preserve all digits and units.
    const spaced = typedLabel.replace(/([a-z])-(?=\d+(?:\.\d+)?\s*(?:mg|mcg|g|iu)\b)/g, "$1 ");
    if (spaced !== typedLabel) fullBrandLabels.push(spaced);
  }
  let exactPrefixMatches = (await sql`
    SELECT id, name, name_norm, manufacturer, mrp, pack_size, mrp_per_unit, salt_key, banned_fdc
    FROM brands
    WHERE LOWER(name) = ANY(${fullBrandLabels}::text[]) OR (salt_key IS NOT NULL
      AND (
        LOWER(name) = ${rawLowerFull}
        OR LOWER(name) = ${rawCleanLower}
        OR LOWER(name) LIKE ${rawCleanNoForm + " %"}
        OR LOWER(name) LIKE ${qNoForm + " %"}
        OR name_norm = ${qNoForm}
        OR name_norm LIKE ${qNoForm + " %"}
        OR name_norm LIKE ${qNoForm + "mg%"}
        OR name_norm LIKE ${qNoForm + "mcg%"}
        OR name_norm LIKE ${qNoForm + "gm%"}
        OR name_norm LIKE ${qNoForm + "g %"}
        OR name_norm LIKE ${qNoForm + "ml%"}
        OR name_norm LIKE ${qNoForm + "iu%"}
        OR name_norm LIKE ${qNoForm + "miu%"}
        OR (${qNormNoMg !== qNoForm} AND (name_norm = ${qNormNoMg} OR name_norm LIKE ${qNormNoMg + " %"}))
      ))
    ORDER BY (CASE WHEN LOWER(name) = ANY(${fullBrandLabels}::text[]) THEN -1 WHEN LOWER(name) = ${rawLowerFull} OR LOWER(name) = ${rawCleanLower} OR LOWER(name) LIKE ${rawCleanNoForm + " %"} OR name_norm = ${qNoForm} OR name_norm = ${qNormNoMg} THEN 0 WHEN LOWER(name) LIKE ${qNoForm + " %"} THEN 1 ELSE 2 END), length(name) ASC
    LIMIT 25
  `) as BrandHitRow[];
  const fullLabelRows = exactPrefixMatches.filter(row => fullBrandLabels.includes(row.name.toLowerCase()));
  if (fullLabelRows.length) {
    // Include unparsed and duplicate full labels when checking uniqueness.
    // Never fall through to a different prefix product on an unusable exact hit.
    if (fullLabelRows.length !== 1 || !fullLabelRows[0].salt_key) return unmatchedLine(line.line_no, queryText);
    exactPrefixMatches = fullLabelRows;
  }

  // 2b) Safe OCR visual homoglyph repair (only embedded 0/1/rn inside alphabetic tokens, never touches doses!)
  let matchedByHomoglyph = false;
  if (exactPrefixMatches.length === 0) {
    const repairs = generateOcrHomoglyphRepairs(qNoForm);
    const repairsNoMg = qNormNoMg !== qNoForm ? generateOcrHomoglyphRepairs(qNormNoMg) : [];
    const allRepairs = Array.from(new Set([...repairs, ...repairsNoMg]));
    if (allRepairs.length > 0) {
      const homoglyphHits = (await sql`
        SELECT id, name, name_norm, manufacturer, mrp, pack_size, mrp_per_unit, salt_key, banned_fdc
        FROM brands
        WHERE salt_key IS NOT NULL
          AND name_norm = ANY(${allRepairs})
        ORDER BY length(name) ASC
        LIMIT 12
      `) as BrandHitRow[];
      if (homoglyphHits.length > 0) {
        exactPrefixMatches = homoglyphHits;
        matchedByHomoglyph = true;
      }
    }
  }

  const exactPrefixRows = exactPrefixMatches.filter(
    (r) =>
      matchesWrittenForm(r) &&
      (matchesStrengthHint(r.salt_key, strengthHint) ||
        matchesBrandNameStrength(r.name_norm, strengthHint) ||
        matchesBrandNameStrength(r.name.toLowerCase(), strengthHint))
  );

  if (exactPrefixRows.length > 0) {
    // Prioritize exact base-brand matches over prefix-extended variants ONLY when the user provided a strength
    // (or matched via homoglyph repair). Bare brand names without strength (e.g. "Pantocid", "Sumo") MUST stay
    // ambiguous whenever multiple variants/strengths share the prefix!
    const isStrictExactBrand = (r: BrandHitRow) => {
      const rLower = r.name.toLowerCase().trim();
      const rNoForm = rLower
        .replace(/\s+(tablet|tablets|capsule|capsules|syrup|suspension|solution|injection|drop|drops|cream|ointment|gel|lotion)$/i, "")
        .replace(/[^a-z0-9.+ ]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const rSlashNoForm = rLower
        .replace(/\s+(tablet|tablets|capsule|capsules|syrup|suspension|solution|injection|drop|drops|cream|ointment|gel|lotion)$/i, "")
        .replace(/-/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return (
        matchedByHomoglyph ||
        rLower === rawLowerFull ||
        rLower === rawCleanLower ||
        rSlashNoForm === rawCleanNoForm ||
        r.name_norm === qNoForm ||
        r.name_norm === qNormNoMg ||
        rNoForm === qNoForm ||
        rNoForm === qNormNoMg
      );
    };
    const strictExactRows = exactPrefixRows.filter(isStrictExactBrand);
    const candidateBrandPool =
      (strengthHint || matchedByHomoglyph) && strictExactRows.length > 0
        ? strictExactRows
        : exactPrefixRows;

    // Group by distinct salt_key
    const bySalt = new Map<string, BrandHitRow>();
    for (const r of candidateBrandPool) {
      if (!bySalt.has(r.salt_key)) bySalt.set(r.salt_key, r);
    }

    if (bySalt.size === 1) {
      const winner = Array.from(bySalt.values())[0];
      // Low-confidence voice/photo reads require explicit visual confirmation (never silent symptom-only authorization!)
      if (
        requireLabelCheck ||
        ((source === "voice" || source === "photo") && line.confidence < 0.78)
      ) {
        const ticket = sealTicket({
          read_id: readId,
          line_no: line.line_no,
          kind: "ambiguous",
          options: [{ salt_key: winner.salt_key, brand_id: winner.id, brand_name: winner.name }],
        });
        const d = formatSaltKeyDisplay(winner.salt_key);
        return {
          line: {
            line_no: line.line_no,
            status: "ambiguous",
            requires_label_check: true,
            read_as: queryText,
            input_text: queryText,
            medicine: null,
            flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
            switch_allowed: false,
            display: {
              badge: "amber",
              text_en: "Please confirm this exact medicine from your prescription/pack, or tap Edit.",
              text_hi: "कृपया पर्चे या पत्ते से इस सही दवा की पुष्टि करें, या 'बदलें' दबाएँ।",
            },
            levels: null,
            ticket,
            symptom_check: null,
            choices: [{ index: 0, display_en: d.display_en, display_hi: d.display_hi, example_brand: winner.name }],
            voice_hi: "लेबल से दवा का पूरा नाम, ताकत और रूप लिखें।",
          },
          schemes: [],
          esanjeevaniTriggers: [],
          lockReasonSummary: [],
        };
      }

      return await buildMatchedLine({
        lineNo: line.line_no,
        readAs: winner.name,
        saltKey: winner.salt_key,
        prescribedBrand: toPrescribedBrand(winner),
        bannedFdc: winner.banned_fdc,
        clinicalVerified: { readId, sourceLabel: `${winner.name} ${fullRawInput}`.trim() },
      });
    }

    // Multiple distinct salt_keys share this brand prefix (e.g. "Pantocid" -> 20, 40, D, DSR, L...)
    const choicesArr = Array.from(bySalt.values()).slice(0, 6);
    const ticket = sealTicket({
      read_id: readId,
      line_no: line.line_no,
      kind: "ambiguous",
      options: choicesArr.map((b) => ({
        salt_key: b.salt_key,
        brand_id: b.id,
        brand_name: b.name,
      })),
    });

    return {
      line: {
        line_no: line.line_no,
        status: "ambiguous",
        requires_label_check: true,
        read_as: queryText,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "amber",
          text_en: `Multiple variants for "${queryText}" — check the label`,
          text_hi: `"${queryText}" की कई दवाएँ हैं — लेबल जाँचें`,
        },
        levels: null,
        ticket,
        symptom_check: null,
        choices: choicesArr.map((b, idx) => {
          const d = formatSaltKeyDisplay(b.salt_key);
          return {
            index: idx,
            display_en: d.display_en,
            display_hi: d.display_hi,
            example_brand: b.name,
          };
        }),
        voice_hi: `${queryText} की कई दवाएँ मिली हैं। नीचे से सही दवा चुनें या नाम बदलें।`,
      },
      schemes: [],
      esanjeevaniTriggers: [],
      lockReasonSummary: [],
    };
  }

  if ((genericMatches.length && !genericRows.length) || exactPrefixMatches.length) {
    return unmatchedLine(line.line_no, queryText, true);
  }

  // 3) Fuzzy pg_trgm search -> ALWAYS gated by 12-icon symptom check (candidate name hidden!)
  // Uses word_similarity so "Ecoret 40" matches "ecorest 40 tablet" despite the form suffix.
  // If multiple distinct strengths/variants match (e.g. misspelled + no strength like "Pentosid"
  // or "Thironorm", or invalid strength like "Pantocid 50"), seal ALL close candidates so
  // passing the symptom check transitions to a strength/variant clarification picker.
  const fuzzyRows = (await sql`
    SELECT id, name, name_norm, manufacturer, mrp, pack_size, mrp_per_unit, salt_key, banned_fdc,
           GREATEST(similarity(name_norm, ${qNorm}), word_similarity(${qNorm}, name_norm)) AS sim
    FROM brands
    WHERE salt_key IS NOT NULL
      AND (name_norm % ${qNorm} OR ${qNorm} <% name_norm)
    ORDER BY sim DESC, length(name_norm) ASC
    LIMIT 25
  ` as BrandHitRow[]).filter(matchesWrittenForm);

  const best = fuzzyRows[0];
  if (best && Number(best.sim || 0) >= 0.5) {
    const topSim = Number(best.sim || 0);
    const minSim = Math.max(0.5, topSim - 0.14);

    // Group close hits by distinct salt_key (up to 6)
    const bySalt = new Map<string, BrandHitRow>();
    for (const r of fuzzyRows) {
      if (Number(r.sim || 0) < minSim) continue;
      if (!bySalt.has(r.salt_key)) bySalt.set(r.salt_key, r);
      if (bySalt.size >= 6) break;
    }

    let candidateRows = Array.from(bySalt.values());

    // If user specified a strength/concentration, enforce exact unit & concentration match.
    // Never seal wrong-strength/wrong-unit candidates into a symptom ticket that could mint a hold.
    if (strengthHint) {
      const exactStrengthMatches = candidateRows.filter(
        (r) =>
          matchesStrengthHint(r.salt_key, strengthHint) ||
          matchesBrandNameStrength(r.name_norm, strengthHint)
      );
      if (exactStrengthMatches.length === 0) {
        return unmatchedLine(line.line_no, queryText, false);
      }
      candidateRows = exactStrengthMatches;
    }

    // Fuzzy hits NEVER auto-authorize via symptom icon (which can confuse same-symptom drugs like Famocid vs Pantocid).
    // Instead, optionally use advisory AI to rank the existing shortlist and return an explicit visual confirmation picker.
    const rankedOrder = await rankShortlistAdvisoryOnly(qNorm,
      candidateRows.map((r) => ({ brand_name: r.name, salt_key: r.salt_key })),
    );
    const orderedRows = rankedOrder ? rankedOrder.map((i) => candidateRows[i]) : candidateRows;

    const options = orderedRows.map((r) => ({
      salt_key: r.salt_key,
      brand_id: r.id,
      brand_name: r.name,
    }));

    const ticket = sealTicket({
      read_id: readId,
      line_no: line.line_no,
      kind: "ambiguous",
      options,
    });

    return {
      line: {
        line_no: line.line_no,
        status: "ambiguous",
        requires_label_check: true,
        read_as: queryText,
        input_text: queryText,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "amber",
          text_en: "Check the spelling against the printed label.",
          text_hi: "पर्ची से दवा का पूरा नाम पढ़कर लिखें।",
        },
        levels: null,
        ticket,
        symptom_check: null,
        choices: options.map((o, idx) => {
          const d = formatSaltKeyDisplay(o.salt_key);
          return {
            index: idx,
            display_en: d.display_en,
            display_hi: d.display_hi,
            example_brand: o.brand_name,
          };
        }),
        voice_hi: `${queryText} का नाम पूरी तरह मेल नहीं खाया। लेबल से पूरा नाम लिखें।`,
      },
      schemes: [],
      esanjeevaniTriggers: [],
      lockReasonSummary: [],
    };
  }

  // 3b) Fuzzy pg_trgm fallback on generic salt_key in medicine_options
  // Catches misspelled generics whose brands don't contain the salt word (e.g. "Pantoprazol", "Levothyroxin")
  const fuzzySaltRows = (await sql`
    SELECT salt_key, n_brands::int AS n,
           GREATEST(similarity(salt_key, ${qNorm}), word_similarity(${qNorm}, salt_key)) AS sim
    FROM medicine_options
    WHERE salt_key NOT LIKE '%+%'
      AND (salt_key % ${qNorm} OR ${qNorm} <% salt_key)
    ORDER BY sim DESC, n_brands::int DESC
    LIMIT 10
  ` as Array<{ salt_key: string; n: number; sim: number }>).filter(matchesWrittenForm);

  const bestSalt = fuzzySaltRows[0];
  if (bestSalt && Number(bestSalt.sim || 0) >= 0.48) {
    const topSim = Number(bestSalt.sim || 0);
    const minSim = Math.max(0.48, topSim - 0.14);
    let chosenSalts = fuzzySaltRows
      .filter((r) => Number(r.sim || 0) >= minSim)
      .slice(0, 6);

    if (strengthHint) {
      const exactStrengthMatches = chosenSalts.filter((r) =>
        matchesStrengthHint(r.salt_key, strengthHint)
      );
      if (exactStrengthMatches.length === 0) {
        return unmatchedLine(line.line_no, queryText, false);
      }
      chosenSalts = exactStrengthMatches;
    }

    const rankedOrder = await rankShortlistAdvisoryOnly(qNorm,
      chosenSalts.map((r) => ({ brand_name: null, salt_key: r.salt_key })),
    );
    const orderedSalts = rankedOrder ? rankedOrder.map((i) => chosenSalts[i]) : chosenSalts;

    const options = orderedSalts.map((r) => ({
      salt_key: r.salt_key,
      brand_id: null,
      brand_name: null,
    }));

    const ticket = sealTicket({
      read_id: readId,
      line_no: line.line_no,
      kind: "ambiguous",
      options,
    });

    return {
      line: {
        line_no: line.line_no,
        status: "ambiguous",
        requires_label_check: true,
        read_as: queryText,
        input_text: queryText,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "amber",
          text_en: "Check the spelling against the printed label.",
          text_hi: "पर्ची से दवा का पूरा नाम पढ़कर लिखें।",
        },
        levels: null,
        ticket,
        symptom_check: null,
        choices: options.map((o, idx) => {
          const d = formatSaltKeyDisplay(o.salt_key);
          return {
            index: idx,
            display_en: d.display_en,
            display_hi: d.display_hi,
            example_brand: null,
          };
        }),
        voice_hi: `${queryText} का नाम पूरी तरह मेल नहीं खाया। लेबल से पूरा नाम लिखें।`,
      },
      schemes: [],
      esanjeevaniTriggers: [],
      lockReasonSummary: [],
    };
  }

  return unmatchedLine(line.line_no, queryText);
}

export async function resolveSealedTicket(params: {
  ticket: string;
  pick: { icon?: string; choice_index?: number; unsure?: boolean };
}): Promise<
  | {
      ok: true;
      line: LineResult;
      schemes: SchemeCard[];
      esanjeevaniTriggers: string[];
      lockReasonSummary: string[];
    }
  | { ok: false; status: 400 | 410; code: "bad_request" | "ticket_expired" }
> {
  const opened = openTicket(params.ticket);
  if (!opened.ok) {
    return opened.reason === "expired"
      ? { ok: false, status: 410, code: "ticket_expired" }
      : { ok: false, status: 400, code: "bad_request" };
  }

  const p = opened.payload;
  if (p.kind !== "ambiguous" && p.kind !== "symptom") {
    return { ok: false, status: 400, code: "bad_request" };
  }

  const makeUnsure = () => ({
    ok: true as const,
    line: {
      line_no: p.line_no,
      status: "unsure" as const,
      read_as: p.query_label || null,
      input_text: p.query_label || null,
      medicine: null,
      flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
      switch_allowed: false,
      display: {
        badge: "amber" as const,
        text_en: "Not sure — do not switch. Edit name or consult e-Sanjeevani.",
        text_hi: "पक्का नहीं — दवा न बदलें। नाम सुधारें या ई-संजीवनी डॉक्टर से पूछें।",
      },
      levels: null,
      ticket: null,
      symptom_check: null,
      choices: null,
      voice_hi: "यह दवा पक्की नहीं हो सकी। कृपया इसे न बदलें और डॉक्टर से पूछें।",
    },
    schemes: [] as SchemeCard[],
    esanjeevaniTriggers: ["unsure"],
    lockReasonSummary: ["uncertain medicine match"],
  });

  if (params.pick.unsure || params.pick.icon === "dont_know") {
    return makeUnsure();
  }

  let chosenSaltKey: string | undefined;
  let chosenBrandId: number | null | undefined;
  let chosenBrandName: string | null | undefined;

  if (p.kind === "ambiguous") {
    const idx = params.pick.choice_index;
    if (
      typeof idx !== "number" ||
      !Number.isInteger(idx) ||
      !p.options ||
      idx < 0 ||
      idx >= p.options.length
    ) {
      return { ok: false, status: 400, code: "bad_request" };
    }
    const opt = p.options[idx];
    chosenSaltKey = opt.salt_key;
    chosenBrandId = opt.brand_id;
    chosenBrandName = opt.brand_name;
  } else {
    // Legacy symptom tickets are never minted by the hardened matcher; fail closed safely.
    return makeUnsure();
  }

  if (!chosenSaltKey) {
    return makeUnsure();
  }

  const sql = getSql();
  let prescribedBrand: PrescribedBrandInfo | null = null;
  let bannedFdc = false;

  if (chosenBrandId) {
    const bRows = (await sql`
      SELECT id, name, name_norm, manufacturer, mrp, pack_size, mrp_per_unit, salt_key, banned_fdc
      FROM brands
      WHERE id = ${chosenBrandId}
      LIMIT 1
    `) as BrandHitRow[];
    if (bRows[0]) {
      prescribedBrand = toPrescribedBrand(bRows[0]);
      bannedFdc = bRows[0].banned_fdc;
      chosenBrandName = bRows[0].name;
    }
  }

  const resolvedLabel =
    chosenBrandName || formatSaltKeyDisplay(chosenSaltKey).display_en;

  const resolved = await buildMatchedLine({
    lineNo: p.line_no,
    readAs: resolvedLabel,
    saltKey: chosenSaltKey,
    prescribedBrand,
    bannedFdc,
    clinicalVerified: {
      readId: p.read_id,
      sourceLabel: resolvedLabel,
    },
  });

  return { ok: true, ...resolved };
}
