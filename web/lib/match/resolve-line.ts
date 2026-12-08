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
  detectReleaseClass,
  editDistance,
  isSymptomOrNonMedicineQuery,
  matchesRouteAndForm,
  normalizeClinicalQuery,
  parsePrescriptionLine,
  phoneticDrugSkeleton,
} from "./clinical-invariants";
import {
  damerauLevenshtein,
  lookupComboSaltInMemory,
  lookupSingleSaltInMemory,
} from "./generalized-index";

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
  // Match standard single strengths (e.g. "500mcg", "2.5mg", "0.3%") — note "%" is \W so never use \b after "%"
  const m = name.match(/\b(\d+(?:\.\d+)?\s*(?:(?:mg|mcg|gm|g|ml|iu)\b|%))/i);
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
  // Pattern 1: N-salt trailing slash-strength format (2, 3, or 4 salts!):
  //   "A + B 500mg/125mg", "Trime-Sulfa 40/200 tab", "Telmi + Chlor + Bened 40mg/6.25mg/4mg tablet"
  // Exclude liquid concentrations where denominator unit is ml or l.
  const nSlashMatch = cleanedText.match(
    /^([a-z][a-z\s+\/-]+?)\s+(\d+(?:\.\d+)?(?:\s*(?:mg|mcg|g|iu|%))?(?:\s*\/\s*\d+(?:\.\d+)?(?:\s*(?:mg|mcg|g|iu|%))?)+)(?:\s+.*)?$/i
  );
  if (nSlashMatch && !/\b(?:ml|l)\b/i.test(nSlashMatch[2])) {
    const rawSalts = nSlashMatch[1]
      .split(/\s*(?:\+|\/|-|\band\b|\bwith\b)\s*/i)
      .map((x) => canonicalizeSaltPhrase(x))
      .filter((x) => x.length >= 3 && /[a-z]{3,}/.test(x));
    const rawDoses = nSlashMatch[2]
      .split("/")
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    if (rawSalts.length >= 2 && rawSalts.length === rawDoses.length) {
      // Propagate shared unit if any dose has explicit unit and others are bare numbers
      const sharedUnit =
        rawDoses.map((d) => d.match(/(mg|mcg|g|iu|%)$/)?.[1] || "").find(Boolean) || "";
      return rawSalts.map((salt, i) => {
        const d = rawDoses[i];
        const hasUnit = /(mg|mcg|g|iu|%)$/.test(d);
        return { salt, strength: hasUnit ? d : sharedUnit ? `${d}${sharedUnit}` : d };
      });
    }
  }

  // Pattern 2: Slash-separated inline-dose combo ("Montel 10mg / Fexofe 120mg capsule")
  // Distinguish from liquid concentration ("10mg/5ml") by requiring alpha salt word (>= 3 chars) after "/"
  if (/\d+(?:\.\d+)?\s*(?:mg|mcg|g|iu|%)\s*\/\s*[a-z]{3,}/i.test(cleanedText)) {
    const slashParts = cleanedText.split(/\s*\/\s*(?=[a-z]{3,})/i).map((p) => p.trim()).filter(Boolean);
    if (slashParts.length >= 2) {
      const parsedSlash: ParsedComboComponent[] = [];
      for (const part of slashParts) {
        const mUnit = part.match(/\b(\d+(?:\.\d+)?)\s*(mg|mcg|g|ml|iu|%)\b/i);
        let strength: string | null = null;
        let namePart = part;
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
        const salt = canonicalizeSaltPhrase(namePart);
        if (salt.length >= 3 && /[a-z]{3,}/.test(salt)) {
          parsedSlash.push({ salt, strength });
        }
      }
      if (parsedSlash.length >= 2) return parsedSlash;
    }
  }

  // Pattern 3: Standard "+", "and", "with", or multi-salt comma separators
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

  // Every significant word in parsed salt must match a catalog component word via exact prefix stem (>= 4 chars)
  // or full-word match (handles both full INN names and natural doctor prefix stems like "amox", "trime", "montel").
  const saltOk = parsedWords.every((pw) => {
    const stem = pw.slice(0, Math.min(6, pw.length));
    return keyWords.some(
      (kw) =>
        (pw.length >= 4 && kw.startsWith(pw)) ||
        kw.startsWith(stem) ||
        pw.startsWith(kw.slice(0, Math.min(6, kw.length)))
    );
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
 * Generates deterministic OCR visual homoglyph & split-word repairs ONLY for alphabetic tokens
 * (0->o, 1->l/i, 5->s, rn->m, cl->d, vv->w, and split adjacent brand words like "Telm isat 20" -> "telmisat 20").
 * Never mutates numeric strength tokens.
 */
function generateOcrHomoglyphRepairs(text: string): string[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  const set = new Set<string>();

  // 1) Split-word joiner: if two adjacent alphabetic words appear before a strength (e.g. "telm isat 20" -> "telmisat 20")
  if (tokens.length >= 2) {
    for (let i = 0; i < tokens.length - 1; i++) {
      if (/^[a-z]{2,}$/.test(tokens[i]) && /^[a-z]{2,}$/.test(tokens[i + 1])) {
        const joined = [
          ...tokens.slice(0, i),
          tokens[i] + tokens[i + 1],
          ...tokens.slice(i + 2),
        ].join(" ");
        if (joined !== text) set.add(joined);
      }
    }
  }

  // 2) Visual OCR homoglyphs inside alphabetic words (never touches pure numeric strengths)
  const hasHomoglyph = tokens.some(
    (t) =>
      (/^[a-z0-9]+$/i.test(t) &&
        /[a-z]/i.test(t) &&
        /[015]/.test(t) &&
        !/^\d+(?:\.\d+)?(?:mg|mcg|g|ml|iu)$/.test(t)) ||
      /[a-z](?:rn|cl|vv)[a-z]/i.test(t) ||
      /[a-z](?:rn|cl)$/i.test(t)
  );
  if (hasHomoglyph) {
    const repairToken = (t: string, oneAs: "l" | "i", fixDigraphs: boolean) => {
      if (/^\d+(?:\.\d+)?(?:mg|mcg|g|ml|iu|%)?$/i.test(t)) return t;
      if (!/[a-z]/i.test(t)) return t;
      let r = t.replace(/0/g, "o").replace(/1/g, oneAs).replace(/5/g, "s");
      if (fixDigraphs) r = r.replace(/rn/g, "m").replace(/cl/g, "d").replace(/vv/g, "w");
      return r;
    };
    for (const oneAs of ["l", "i"] as const) {
      for (const fixDigraphs of [true, false]) {
        const candidate = tokens.map((t) => repairToken(t, oneAs, fixDigraphs)).join(" ");
        if (candidate !== text) set.add(candidate);
      }
    }
  }

  return Array.from(set);
}

/**
 * Generates equivalent SI-converted brand name_norm lookup strings when user wrote e.g.
 * "Brand 0.5g" (equivalent to "brand 500" / "brand 500mg"), "Brand 1g" ("brand 1gm" / "brand 1000"),
 * or "Brand 0.05mg" ("brand 50mcg" / "brand 50"). Always strictly verified against salt_key!
 */
function generateCrossUnitBrandVariants(normText: string): string[] {
  const out = new Set<string>();
  const addWithNoMg = (v: string) => {
    out.add(v);
    const noMg = v.replace(/\b(\d+(?:\.\d+)?)\s*mg\b/g, "$1").replace(/\s+/g, " ").trim();
    if (noMg !== v) out.add(noMg);
  };
  // Replace ALL g -> mg / gm / bare (handles both "Brand 0.5g" and "Brand 100mg 0.5g")
  if (/\b\d+(?:\.\d+)?g\b/.test(normText)) {
    const asMg = normText.replace(/\b(\d+(?:\.\d+)?)g\b/g, (_, num: string) => {
      const mg = Math.round(Number(num) * 1000 * 1000) / 1000;
      return `${mg}mg`;
    });
    const asGm = normText.replace(/\b(\d+(?:\.\d+)?)g\b/g, "$1gm");
    addWithNoMg(asMg);
    out.add(asGm);
    // Also dot->space variant for decimal gm like "1.4gm" -> "1 4gm"
    out.add(asGm.replace(/(\d)\.(\d)/g, "$1 $2"));
  }
  // fractional mg -> mcg (e.g. "0.05mg" -> "50mcg", "50")
  if (/\b0\.\d+mg\b/.test(normText)) {
    const asMcg = normText.replace(/\b(0\.\d+)mg\b/g, (_, num: string) => {
      const mcg = Math.round(Number(num) * 1000 * 1000) / 1000;
      return `${mcg}mcg`;
    });
    const asBare = normText.replace(/\b(0\.\d+)mg\b/g, (_, num: string) => {
      const mcg = Math.round(Number(num) * 1000 * 1000) / 1000;
      return `${mcg}`;
    });
    addWithNoMg(asMcg);
    addWithNoMg(asBare);
  }
  // mcg -> mg / bare
  if (/\b\d+(?:\.\d+)?mcg\b/.test(normText)) {
    const asBare = normText.replace(/\b(\d+(?:\.\d+)?)mcg\b/g, "$1");
    const asMg = normText.replace(/\b(\d+(?:\.\d+)?)mcg\b/g, (_, num: string) => {
      const mg = Math.round((Number(num) / 1000) * 10000) / 10000;
      return `${mg}mg`;
    });
    out.add(asBare);
    addWithNoMg(asMg);
  }
  // Normalize dot-decimals to space ("12.5mg 0.5mg" -> "12 5mg 0 5mg") to match PostgreSQL brands.name_norm!
  const dotSpaced = Array.from(out).map((v) => v.replace(/(\d)\.(\d)/g, "$1 $2"));
  for (const ds of dotSpaced) out.add(ds);
  if (/\d\.\d/.test(normText)) {
    addWithNoMg(normText.replace(/(\d)\.(\d)/g, "$1 $2"));
  }
  out.delete(normText);
  return Array.from(out);
}

/**
 * Strips dosage-form and release-class descriptors ONLY for building `brands.name_norm` lookup keys
 * (because the catalog's `brands.name_norm` column already strips SR/ER/DT/Tablet/Capsule/Eye Drops
 * and normalizes hyphens, slashes, and decimal dots into spaces!).
 * Actual release-class & route parity is ALWAYS enforced strictly by `matchesWrittenForm` on full input!
 */
function toBrandNameNormKey(text: string): string {
  return text
    .toLowerCase()
    .replace(
      /\b(extended[\s-]*release|sustained[\s-]*release|controlled[\s-]*release|prolonged[\s-]*release|modified[\s-]*release|mouth[\s-]*dissolving|orally[\s-]*disintegrating|dispersible|chewable|eye\s+drops?|ear\s+drops?|nasal\s+drops?|nasal\s+spray|oral\s+drops?|oral\s+solution|oral\s+liquid|oral\s+suspension|oral\s+syrup|tablets?|capsules?|syrups?|suspensions?|solutions?|injections?|drops?|creams?|ointments?|gels?|lotions?|powders?|sprays?|inhalers?|sr|er|xr|cr|mr|pr|xl|tr|dt|md|odt|tab|cap)\b/g,
      " "
    )
    .replace(/[\/.%-]/g, " ")
    .replace(/[^a-z0-9+ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extracts the primary alphabetic brand stem (excluding numeric strengths & form/release words)
 * for joint phonetic + Damerau-Levenshtein scoring on OCR / Voice ASR candidates.
 */
function extractPrimaryBrandWord(text: string): string {
  const tokens = toBrandNameNormKey(text)
    .replace(/\b\d+(?:\.\d+)?(?:mg|mcg|g|gm|ml|iu|%)?\b/g, " ")
    .replace(/[^a-z ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (tokens.length === 0) return "";
  return tokens.sort((a, b) => b.length - a.length)[0];
}

function firstCharCompatible(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a[0] === b[0]) return true;
  const pairs = new Set([
    "ck", "kc", "cs", "sc", "fp", "pf", "vw", "wv", "vb", "bv", "wb", "bw",
    "jz", "zj", "zs", "sz", "iy", "yi", "dt", "td", "kg", "gk",
  ]);
  return pairs.has(a[0] + b[0]);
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

  // 1) Check generic salt match first using the O(1) in-memory 12,708-salt catalog index
  //    (supports single-salt, pharmacopoeial esters, concentrations, order-independent & prefix-stem
  //    multi-salt combinations, and universal zero-dictionary 9-script Indian Brahmi phonetics!)
  const parsedCombo = parseComboComponents(effectiveCleaned);
  const isComboInput = Boolean(parsedCombo && parsedCombo.length >= 2);
  let genericMatches: Array<{ salt_key: string; n: number }> = [];
  if (isComboInput && parsedCombo) {
    genericMatches = await lookupComboSaltInMemory({
      parsedCombo,
      bijectionCheck: matchesComboBijection,
    });
  } else {
    // Strip strength, counter-ions (hydrochloride/sodium/besylate...), and release/form tokens from lookup stem ONLY
    // (release/route/form are strictly verified via matchesWrittenForm on full normalizedRawInput!)
    const nameWithoutStrength = effectiveCleaned
      .replace(CONC_PATTERN, " ")
      .replace(/\b\d+(?:\.\d+)?\s*(?:(?:mg|mcg|g|ml|iu)\b|%)/gi, " ")
      .replace(/\b\d+(?:\.\d+)?\b/g, " ");
    const canonicalSalt = canonicalizeSaltPhrase(nameWithoutStrength);
    if (canonicalSalt.length >= 3) {
      genericMatches = await lookupSingleSaltInMemory({
        canonicalSalt,
        strengthHint,
        hasIndicScript: parsedRx.has_indic_script,
        inputForm,
        inputRawText: normalizedRawInput,
        matchesStrength: matchesStrengthHint,
      });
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

    // Exact topical sub-form tie-break (cream vs gel vs ointment vs lotion when explicitly stated)
    if (genericRows.length > 1) {
      const topSub = normalizedRawInput.match(/\b(cream|ointment|gel|lotion)\b/i)?.[1]?.toLowerCase();
      if (topSub) {
        const subOnly = genericRows.filter((r) => (r.salt_key.split(" | ")[1] || "").trim() === topSub);
        if (subOnly.length >= 1 && subOnly.length < genericRows.length) genericRows = subOnly;
      }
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
        if (exactComboSaltHits.length === 1) {
          genericRows = exactComboSaltHits;
        } else {
          // Stereoisomer tie-break: when user did NOT specify "s-" / "levo" / "dex" enantiomer,
          // prefer base racemic salt over stereoisomer-prefixed salt (e.g. "amlodipine" over "s amlodipine").
          if (!/\b(s[\s-]|levo|dex|es|r[\s-])/.test(normalizedRawInput)) {
            const nonEnantiomer = genericRows.filter(
              (r) => !/(?:^|\+\s*)s\s+[a-z]{4,}/.test(r.salt_key.split(" | ")[0] || "")
            );
            if (nonEnantiomer.length >= 1 && nonEnantiomer.length < genericRows.length) {
              genericRows = nonEnantiomer;
            }
          }
        }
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

  // Safety invariant: if the input is an explicit multi-salt generic combo with multiple dosed salts
  // (either explicit "+" OR hyphenated/slashed where every stem is >= 5 chars, excluding brand suffixes like -CLV/-SP)
  // that failed combo bijection, NEVER drop a component by falling through into single-salt brand fuzzy matching!
  if (
    isComboInput &&
    parsedCombo &&
    parsedCombo.every((c) => Boolean(c.strength)) &&
    (/\+/.test(effectiveCleaned) || parsedCombo.every((c) => c.salt.length >= 5))
  ) {
    return unmatchedLine(line.line_no, queryText, false);
  }

  // 2) Fast GIN-indexed brand lookup in `brands` via `name_norm` (brands_name_trgm index: ~2ms vs ~1500ms seq scan!)
  //    Strips form & release descriptors ONLY from the `name_norm` lookup key (because catalog `name_norm`
  //    strips SR/ER/DT/Tablet/Capsule/Eye Drops and dots), while `matchesWrittenForm` strictly enforces release & route
  //    parity on the full input vs candidate `name` + `salt_key`!
  const qBrandKey = toBrandNameNormKey(parsedRx.cleaned);
  const qNoForm = toBrandNameNormKey(qNorm);
  const qKeyBase = qBrandKey || qNoForm;
  const qNormNoMg = qKeyBase.replace(/\b(\d+(?:\.\d+)?)\s*mg\b/g, "$1").trim();
  // Spaced-unit variant ("500mg 60mg" -> "500 mg 60 mg") matches catalog name_norm rows built from "500 mg/60 mg"!
  const qSpacedUnits = qKeyBase.replace(/(\d)(mg|mcg|gm|g|ml|iu)\b/g, "$1 $2").trim();
  // Run cross-unit conversion BEFORE stripping decimal dots so "0.5g" / "0.05mg" / "1.4gm" convert cleanly!
  const crossUnitRaw = generateCrossUnitBrandVariants(
    parsedRx.cleaned
      .toLowerCase()
      .replace(/\b(tablets?|capsules?|syrups?|suspensions?|injections?|drops?|creams?|ointments?|gels?|lotions?|sr|er|xr|cr|mr|dt|md|tab|cap)\b/g, " ")
      .replace(/[\/-]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
  const crossUnitKeys = crossUnitRaw.flatMap((k) => {
    const norm = toBrandNameNormKey(k);
    const spaced = norm.replace(/(\d)(mg|mcg|gm|g|ml|iu)\b/g, "$1 $2").trim();
    return spaced !== norm ? [norm, spaced] : [norm];
  }).filter((k) => k.length >= 2);

  const rawCleanLower = parsedRx.cleaned.toLowerCase();
  const rawCleanNoForm = rawCleanLower
    .replace(/\b(tablet|tablets|capsule|capsules|syrup|suspension|solution|injection|drop|drops|cream|ointment|gel|lotion)\b/g, "")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const rawLowerFull = normalizedRawInput.toLowerCase();
  const fullBrandLabels: string[] = [];
  if (/\d/.test(typedLabel) && /\b(?:tablets?|capsules?|injection|syrup|drops?|cream|ointment|gel)$/.test(typedLabel)) {
    fullBrandLabels.push(typedLabel);
    const spaced = typedLabel.replace(/([a-z])-(?=\d+(?:\.\d+)?\s*(?:mg|mcg|g|iu)\b)/g, "$1 ");
    if (spaced !== typedLabel) fullBrandLabels.push(spaced);
  }

  const lookupKeys = Array.from(
    new Set([qKeyBase, qSpacedUnits, qNormNoMg, qNoForm, ...crossUnitKeys].filter((k) => k.length >= 2))
  );
  const k0 = lookupKeys[0] || "";
  const k1 = lookupKeys[1] || k0;
  const k2 = lookupKeys[2] || k0;
  const k3 = lookupKeys[3] || k0;
  const k4 = lookupKeys[4] || k0;
  const k5 = lookupKeys[5] || k0;
  const k6 = lookupKeys[6] || k0;
  const k7 = lookupKeys[7] || k0;

  // Query via GIN-indexed `name_norm LIKE` (Bitmap Index Scan on brands_name_trgm: ~2ms!)
  let exactPrefixMatches: BrandHitRow[] = [];
  if (k0.length >= 2) {
    exactPrefixMatches = (await sql`
      SELECT id, name, name_norm, manufacturer, mrp, pack_size, mrp_per_unit, salt_key, banned_fdc
      FROM brands
      WHERE name_norm LIKE ${k0 + "%"}
         OR (${k1 !== k0} AND name_norm LIKE ${k1 + "%"})
         OR (${k2 !== k0} AND name_norm LIKE ${k2 + "%"})
         OR (${k3 !== k0} AND name_norm LIKE ${k3 + "%"})
         OR (${k4 !== k0} AND name_norm LIKE ${k4 + "%"})
         OR (${k5 !== k0} AND name_norm LIKE ${k5 + "%"})
         OR (${k6 !== k0} AND name_norm LIKE ${k6 + "%"})
         OR (${k7 !== k0} AND name_norm LIKE ${k7 + "%"})
      ORDER BY length(name) ASC
      LIMIT 60
    `) as BrandHitRow[];
  }

  // Preserve strict boundary semantics in JS: prefix must match exact name_norm or word/unit boundary
  const keyBoundaryOk = (nameNorm: string) =>
    lookupKeys.some((k) => {
      if (nameNorm === k) return true;
      if (!nameNorm.startsWith(k)) return false;
      const rest = nameNorm.slice(k.length);
      return /^(\s|mg|mcg|gm|g\b|ml|iu|miu)/.test(rest);
    });
  exactPrefixMatches = exactPrefixMatches.filter(
    (r) =>
      fullBrandLabels.includes(r.name.toLowerCase()) ||
      (r.salt_key !== null && keyBoundaryOk(r.name_norm))
  );

  const fullLabelRows = exactPrefixMatches.filter((row) =>
    fullBrandLabels.includes(row.name.toLowerCase())
  );
  if (fullLabelRows.length) {
    if (fullLabelRows.length !== 1 || !fullLabelRows[0].salt_key) {
      return unmatchedLine(line.line_no, queryText);
    }
    exactPrefixMatches = fullLabelRows;
  }

  // 2b) Safe OCR visual homoglyph & split-word repair (0->o, 1->l/i, 5->s, rn->m, cl->d, vv->w, split-word join)
  let matchedByHomoglyph = false;
  if (exactPrefixMatches.length === 0 && k0.length >= 3) {
    const repairs = generateOcrHomoglyphRepairs(qKeyBase);
    const repairsNoMg = qNormNoMg !== qKeyBase ? generateOcrHomoglyphRepairs(qNormNoMg) : [];
    const repairsSpaced = qSpacedUnits !== qKeyBase ? generateOcrHomoglyphRepairs(qSpacedUnits) : [];
    const allRepairs = Array.from(new Set([...repairs, ...repairsNoMg, ...repairsSpaced])).slice(0, 6);
    if (allRepairs.length > 0) {
      const r0 = allRepairs[0];
      const r1 = allRepairs[1] || r0;
      const r2 = allRepairs[2] || r0;
      const r3 = allRepairs[3] || r0;
      const r4 = allRepairs[4] || r0;
      const r5 = allRepairs[5] || r0;
      const homoglyphHits = (await sql`
        SELECT id, name, name_norm, manufacturer, mrp, pack_size, mrp_per_unit, salt_key, banned_fdc
        FROM brands
        WHERE salt_key IS NOT NULL
          AND (
            name_norm LIKE ${r0 + "%"}
            OR (${r1 !== r0} AND name_norm LIKE ${r1 + "%"})
            OR (${r2 !== r0} AND name_norm LIKE ${r2 + "%"})
            OR (${r3 !== r0} AND name_norm LIKE ${r3 + "%"})
            OR (${r4 !== r0} AND name_norm LIKE ${r4 + "%"})
            OR (${r5 !== r0} AND name_norm LIKE ${r5 + "%"})
          )
        ORDER BY length(name) ASC
        LIMIT 25
      `) as BrandHitRow[];
      const exactRepHits = homoglyphHits.filter((h) =>
        allRepairs.some((rep) => h.name_norm === rep || h.name_norm.startsWith(rep + " ") || h.name_norm === rep + "mg")
      );
      if (exactRepHits.length > 0) {
        exactPrefixMatches = exactRepHits;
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
    const isStrictExactBrand = (r: BrandHitRow) => {
      const rLower = r.name.toLowerCase().trim();
      const rBrandNorm = toBrandNameNormKey(rLower);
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
        lookupKeys.includes(r.name_norm) ||
        lookupKeys.includes(rBrandNorm) ||
        rNoForm === qNoForm ||
        rNoForm === qNormNoMg
      );
    };
    const strictExactRows = exactPrefixRows.filter(isStrictExactBrand);
    const candidateBrandPool =
      (strengthHint || matchedByHomoglyph) && strictExactRows.length > 0
        ? strictExactRows
        : exactPrefixRows;

    const bySalt = new Map<string, BrandHitRow>();
    for (const r of candidateBrandPool) {
      if (!bySalt.has(r.salt_key)) bySalt.set(r.salt_key, r);
    }

    if (bySalt.size === 1) {
      const winner = Array.from(bySalt.values())[0];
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

  // 2c) Dual strip-label composition fallback: e.g. "Brand (Amoxicillin 500mg + Clavulanic Acid 125mg)"
  if (parsedRx.inner_composition) {
    const innerCleaned = parsePrescriptionLine(parsedRx.inner_composition).cleaned;
    const innerCombo = parseComboComponents(innerCleaned);
    let innerHits: Array<{ salt_key: string; n: number }> = [];
    if (innerCombo && innerCombo.length >= 2) {
      innerHits = await lookupComboSaltInMemory({
        parsedCombo: innerCombo,
        bijectionCheck: matchesComboBijection,
      });
    } else {
      const innerStr = extractStrengthHint(innerCleaned, null, parsedRx.inner_composition);
      const innerName = innerCleaned
        .replace(CONC_PATTERN, " ")
        .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)\b/gi, " ")
        .replace(/\b\d+(?:\.\d+)?\b/g, " ");
      const innerSalt = canonicalizeSaltPhrase(innerName);
      if (innerSalt.length >= 3) {
        innerHits = await lookupSingleSaltInMemory({
          canonicalSalt: innerSalt,
          strengthHint: innerStr,
          hasIndicScript: false,
          inputForm,
          inputRawText: normalizedRawInput,
          matchesStrength: matchesStrengthHint,
        });
      }
    }
    const validInner = innerHits.filter((r) => matchesWrittenForm(r));
    if (validInner.length === 1) {
      return await buildMatchedLine({
        lineNo: line.line_no,
        readAs: queryText,
        saltKey: validInner[0].salt_key,
        clinicalVerified: { readId, sourceLabel: fullRawInput },
      });
    }
  }

  if ((genericMatches.length && !genericRows.length) || exactPrefixMatches.length) {
    return unmatchedLine(line.line_no, queryText, true);
  }

  // 3) Generalized Hybrid Structural + Phonetic Fuzzy Brand Retriever (pg_trgm GIN index)
  //    Generates phonetic ASR query variants (ph<->f, v<->w, z<->j, k<->c) so voice & OCR
  //    corruptions are retrieved accurately, then enforces HARD clinical parity + strict LASA margin gate!
  const fuzzySearchBase = qKeyBase || qNorm;
  const ocrFixedBase = generateOcrHomoglyphRepairs(fuzzySearchBase)[0] || fuzzySearchBase;
  const phoneticQueryAlt = ocrFixedBase
    .replace(/ph/g, "f")
    .replace(/w/g, "v")
    .replace(/j/g, "z")
    .replace(/ks/g, "x")
    .replace(/k/g, "c");
  const phoneticQueryAlt2 = ocrFixedBase
    .replace(/f/g, "ph")
    .replace(/v/g, "w")
    .replace(/c/g, "k")
    .replace(/z/g, "j");
  const trgmQueries = Array.from(
    new Set([fuzzySearchBase, ocrFixedBase, qNormNoMg, phoneticQueryAlt, phoneticQueryAlt2].filter((x) => x.length >= 3))
  );
  const tq0 = trgmQueries[0] || qNorm;
  const tq1 = trgmQueries[1] || tq0;
  const tq2 = trgmQueries[2] || tq0;
  const tq3 = trgmQueries[3] || tq0;

  let fuzzyRows = (await sql`
    SELECT id, name, name_norm, manufacturer, mrp, pack_size, mrp_per_unit, salt_key, banned_fdc,
           GREATEST(
             similarity(name_norm, ${tq0}),
             word_similarity(${tq0}, name_norm),
             CASE WHEN ${tq1 !== tq0} THEN similarity(name_norm, ${tq1}) ELSE 0 END,
             CASE WHEN ${tq2 !== tq0} THEN similarity(name_norm, ${tq2}) ELSE 0 END,
             CASE WHEN ${tq3 !== tq0} THEN similarity(name_norm, ${tq3}) ELSE 0 END
           ) AS sim
    FROM brands
    WHERE salt_key IS NOT NULL
      AND (
        name_norm % ${tq0}
        OR (${tq1 !== tq0} AND name_norm % ${tq1})
        OR (${tq2 !== tq0} AND name_norm % ${tq2})
        OR (${tq3 !== tq0} AND name_norm % ${tq3})
      )
    ORDER BY sim DESC, length(name_norm) ASC
    LIMIT 45
  ` as BrandHitRow[]).filter(matchesWrittenForm);

  // Secondary recall path for severe 2-edit OCR typos (e.g. dropped vowel + transposition where full-string
  // trigram similarity falls below 0.3): query by first 2 chars + exact numeric strength via GIN index (~5ms)!
  const inputBrandWordForFallback = extractPrimaryBrandWord(ocrFixedBase);
  const strengthNumOnly = strengthHint?.match(/^(\d+(?:\.\d+)?)/)?.[1] || null;
  if (
    strengthNumOnly &&
    inputBrandWordForFallback.length >= 5 &&
    !fuzzyRows.some(
      (r) =>
        matchesStrengthHint(r.salt_key, strengthHint) ||
        matchesBrandNameStrength(r.name_norm, strengthHint)
    )
  ) {
    const pfx2 = inputBrandWordForFallback.slice(0, 2);
    const numPattern = strengthNumOnly.replace(".", " ");
    const prefixStrRows = (await sql`
      SELECT id, name, name_norm, manufacturer, mrp, pack_size, mrp_per_unit, salt_key, banned_fdc,
             similarity(name_norm, ${tq0}) AS sim
      FROM brands
      WHERE salt_key IS NOT NULL
        AND name_norm LIKE ${pfx2 + "%" + numPattern + "%"}
      ORDER BY sim DESC, length(name_norm) ASC
      LIMIT 40
    ` as BrandHitRow[]).filter(matchesWrittenForm);
    if (prefixStrRows.length > 0) {
      fuzzyRows = prefixStrRows;
    }
  }

  const best = fuzzyRows[0];
  if (best && Number(best.sim || 0) >= 0.22) {
    const inputBrandWord = extractPrimaryBrandWord(ocrFixedBase);
    const inputSkel = phoneticDrugSkeleton(inputBrandWord);

    // Filter strictly by strength FIRST when strengthHint is provided (never allow wrong strength!)
    let poolRows = fuzzyRows;
    if (strengthHint) {
      poolRows = fuzzyRows.filter(
        (r) =>
          matchesStrengthHint(r.salt_key, strengthHint) ||
          matchesBrandNameStrength(r.name_norm, strengthHint) ||
          matchesBrandNameStrength(r.name.toLowerCase(), strengthHint)
      );
      if (poolRows.length === 0) {
        return unmatchedLine(line.line_no, queryText, false);
      }
    }

    // Score each candidate by joint Damerau-Levenshtein + Phonetic Consonant Skeleton on primary brand word
    const scoredAll = poolRows
      .map((r) => {
        const candWord = extractPrimaryBrandWord(r.name_norm || r.name);
        const candSkel = phoneticDrugSkeleton(candWord);
        const dlDist =
          inputBrandWord && candWord ? damerauLevenshtein(inputBrandWord, candWord) : 99;
        const phDist =
          inputSkel && candSkel ? damerauLevenshtein(inputSkel, candSkel) : 99;
        const firstOk = firstCharCompatible(inputBrandWord, candWord);
        const penalty = phDist * 2 + dlDist - (firstOk ? 0.5 : -2.5);
        return { row: r, candWord, dlDist, phDist, firstOk, penalty, sim: Number(r.sim || 0) };
      })
      .sort((a, b) => a.penalty - b.penalty || b.sim - a.sim || a.row.name.length - b.row.name.length);

    // Group best scoring candidate per distinct salt_key
    const bySaltScored = new Map<string, (typeof scoredAll)[number]>();
    for (const s of scoredAll) {
      if (!bySaltScored.has(s.row.salt_key)) bySaltScored.set(s.row.salt_key, s);
    }
    const distinctScored = Array.from(bySaltScored.values());
    const top = distinctScored[0];
    const runnerUp = distinctScored[1];

    // STRICT LASA ZERO-UNSAFE AUTO-RESOLVE GATE (ONLY for photo OCR / voice ASR with exact strength + form/route/release!)
    // Manually typed spellings (source === "typed") with spelling typos ALWAYS surface in the explicit picker.
    const canAutoResolveOcrAsr =
      source !== "typed" &&
      Boolean(strengthHint) &&
      !requireLabelCheck &&
      Boolean(top) &&
      inputBrandWord.length >= 5 &&
      top.candWord.length >= 5 &&
      top.firstOk &&
      Math.abs(inputBrandWord.length - top.candWord.length) <= 2 &&
      ((top.phDist === 0 && top.dlDist <= 3) ||
        (top.dlDist <= 2 && top.phDist <= 1 && inputBrandWord.length >= 5)) &&
      (!runnerUp ||
        (top.phDist === 0 && runnerUp.phDist >= 1 && runnerUp.dlDist >= top.dlDist + 1) ||
        (top.dlDist <= 2 && runnerUp.dlDist >= top.dlDist + 2) ||
        runnerUp.penalty >= top.penalty + 2.5);

    if (canAutoResolveOcrAsr && top) {
      return await buildMatchedLine({
        lineNo: line.line_no,
        readAs: top.row.name,
        saltKey: top.row.salt_key,
        prescribedBrand: toPrescribedBrand(top.row),
        bannedFdc: top.row.banned_fdc,
        clinicalVerified: { readId, sourceLabel: `${top.row.name} ${fullRawInput}`.trim() },
      });
    }

    // Otherwise surface high-similarity shortlist in explicit visual picker (never guess on LASA/ambiguous!)
    const topSim = Number(poolRows[0]?.sim || 0);
    if (topSim >= 0.48) {
      const minSim = Math.max(0.48, topSim - 0.14);
      const candidateRows = distinctScored
        .filter((s) => s.sim >= minSim || s.phDist <= 1)
        .slice(0, 6)
        .map((s) => s.row);

      if (candidateRows.length > 0) {
        const rankedOrder = await rankShortlistAdvisoryOnly(
          qNorm,
          candidateRows.map((r) => ({ brand_name: r.name, salt_key: r.salt_key }))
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
    }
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
