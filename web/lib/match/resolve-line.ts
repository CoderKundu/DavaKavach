import { getSql } from "../db";
import {
  buildMatchedLine,
  LineResult,
  PrescribedBrandInfo,
  SchemeCard,
} from "../levels";
import {
  formatSaltKeyDisplay,
  mapGroupToIcons,
  SYMPTOM_PROMPT,
} from "../rules";
import { openTicket, sealTicket } from "../ticket";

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
  return s
    .toLowerCase()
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

/**
 * Strictly checks whether a candidate salt_key or brand name_norm contains the
 * exact numeric strength & unit (or equivalent concentration, e.g. 650mg/5ml == 130mg/ml).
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
        Math.abs(candRate.ratio - hintRate.ratio) <= Math.max(1e-6, hintRate.ratio * 1e-4)
      );
    });
  }

  // 2) Single strength (number + optional unit)
  const parsed = normHint.match(/^(\d+(?:\.\d+)?)(mg|mcg|g|ml|iu|%)?$/i);
  if (!parsed) return false; // Fail closed on unparseable strength
  const num = parsed[1];
  const unit = parsed[2]?.toLowerCase() || null;
  const escapedNum = num.replace(".", "\\.");
  if (unit) {
    const escapedUnit = unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const reWithUnit = new RegExp(`(^|[^0-9.])${escapedNum}\\s*${escapedUnit}(?![a-z0-9/])`, "i");
    return reWithUnit.test(normCand);
  }
  const reNumOnly = new RegExp(`(^|[^0-9.])${escapedNum}(?![0-9.])`, "i");
  return reNumOnly.test(normCand);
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

async function getIconsForSaltKey(saltKey: string): Promise<string[]> {
  const sql = getSql();
  const jaGroups = (await sql`
    SELECT DISTINCT group_name FROM ja_products WHERE salt_key = ${saltKey} AND group_name IS NOT NULL LIMIT 3
  `) as Array<{ group_name: string }>;

  const set = new Set<string>();
  for (const r of jaGroups) {
    for (const ic of mapGroupToIcons(r.group_name, saltKey)) set.add(ic);
  }
  if (set.size === 0) {
    for (const ic of mapGroupToIcons(null, saltKey)) set.add(ic);
  }
  return Array.from(set);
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
  forceConfirmBySymptom?: boolean;
}): Promise<{
  line: LineResult;
  schemes: SchemeCard[];
  esanjeevaniTriggers: string[];
  lockReasonSummary: string[];
}> {
  const sql = getSql();
  const { readId, line, source, forceConfirmBySymptom } = params;
  const rawName = (line.medicine_name || "").trim();

  if (!rawName) {
    return {
      line: {
        line_no: line.line_no,
        status: "not_found",
        read_as: line.raw_text || null,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "gray",
          text_en: "Could not hear a medicine name — edit or speak again",
          text_hi: "दवा का नाम साफ़ नहीं सुनाई दिया — नाम बदलें या दोबारा बोलें",
        },
        levels: null,
        ticket: null,
        symptom_check: null,
        choices: null,
        voice_hi: "दवा का नाम साफ़ नहीं सुनाई दिया। कृपया दोबारा बोलें या नाम लिखें।",
      },
      schemes: [],
      esanjeevaniTriggers: ["unsure"],
      lockReasonSummary: ["unclear medicine name"],
    };
  }

  const strengthHint = extractStrengthHint(rawName, line.strength, line.raw_text);
  const queryText =
    strengthHint && !rawName.toLowerCase().includes(strengthHint)
      ? `${rawName} ${strengthHint}`
      : rawName;
  const qNorm = normQuery(queryText);
  const baseNorm = normQuery(rawName);
  const inputForm = line.form.trim().toLowerCase();
  const writtenForms = Object.hasOwn(catalogFormsByInput, inputForm) ? catalogFormsByInput[inputForm] : undefined;
  const matchesWrittenForm = ({ salt_key }: { salt_key: string }) =>
    !writtenForms || writtenForms.includes((salt_key.split(" | ")[1] ?? "").replace(/ (sr|gr|dt|md)$/, ""));

  // 1) Check generic salt match first (e.g. "Paracetamol", "Metformin 500mg", "Paracetamol 500")
  const genericName = baseNorm.replace(/(\d)\s+(mg|mcg|g|ml|iu)\b/g, "$1$2");
  const baseHasStrength =
    strengthHint !== null && genericName.endsWith(strengthHint);
  const genericPrefix = strengthHint
    ? baseHasStrength
      ? genericName
      : `${genericName} ${strengthHint}`
    : `${genericName} `;
  // The exact generic lookup ends at the strength boundary, including any concentration denominator.
  const genericSearch = strengthHint && /[^\d.]/.test(strengthHint) ? `${genericPrefix} | ` : genericPrefix;
  const genericMatches = (await sql`
    SELECT salt_key, n_brands::int AS n
    FROM medicine_options
    WHERE starts_with(salt_key, ${genericSearch})
      AND salt_key NOT LIKE '%+%'
    ORDER BY n_brands::int DESC
    LIMIT 6
  `) as Array<{ salt_key: string; n: number }>;
  const genericRows = genericMatches.filter(
    (r) => matchesWrittenForm(r) && matchesStrengthHint(r.salt_key, strengthHint)
  );

  if (genericRows.length === 1 && strengthHint) {
    if (forceConfirmBySymptom) {
      const acceptIcons = await getIconsForSaltKey(genericRows[0].salt_key);
      const ticket = sealTicket({
        read_id: readId,
        line_no: line.line_no,
        kind: "symptom",
        salt_key: genericRows[0].salt_key,
        brand_id: null,
        brand_name: queryText,
        accept_icons: acceptIcons,
      });
      return {
        line: {
          line_no: line.line_no,
          status: "confirm_by_symptom",
          read_as: null,
          input_text: queryText,
          medicine: null,
          flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
          switch_allowed: false,
          display: {
            badge: "amber",
            text_en: "Handwriting unclear — pick what this medicine is for",
            text_hi: "लिखावट साफ़ नहीं है — चुनें कि यह दवा किस लिए है",
          },
          levels: null,
          ticket,
          symptom_check: {
            prompt_en: SYMPTOM_PROMPT.en,
            prompt_hi: SYMPTOM_PROMPT.hi,
          },
          choices: null,
          voice_hi: SYMPTOM_PROMPT.hi,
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
        read_as: queryText,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "amber",
          text_en: "Select exact strength / form",
          text_hi: "सही ताकत (mg) या रूप चुनें",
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
  // Also match unit-attached suffixes seen across Neon `brands` (mg, mcg, gm, g, ml, iu, miu)
  // AND bare-number brand names when user typed trailing "mg" (e.g. "Augmentin 625mg" -> "augmentin 625 duo tablet")
  const qNormNoMg = qNorm.replace(/\b(\d+(?:\.\d+)?)\s*mg\b/g, "$1").trim();
  const exactPrefixMatches = (await sql`
    SELECT id, name, name_norm, manufacturer, mrp, pack_size, mrp_per_unit, salt_key, banned_fdc
    FROM brands
    WHERE salt_key IS NOT NULL
      AND (
        name_norm = ${qNorm}
        OR name_norm LIKE ${qNorm + " %"}
        OR name_norm LIKE ${qNorm + "mg%"}
        OR name_norm LIKE ${qNorm + "mcg%"}
        OR name_norm LIKE ${qNorm + "gm%"}
        OR name_norm LIKE ${qNorm + "g %"}
        OR name_norm LIKE ${qNorm + "ml%"}
        OR name_norm LIKE ${qNorm + "iu%"}
        OR name_norm LIKE ${qNorm + "miu%"}
        OR (${qNormNoMg !== qNorm} AND (name_norm = ${qNormNoMg} OR name_norm LIKE ${qNormNoMg + " %"}))
      )
    ORDER BY length(name_norm) ASC
    LIMIT 20
  `) as BrandHitRow[];
  const exactPrefixRows = exactPrefixMatches.filter(
    (r) =>
      matchesWrittenForm(r) &&
      (matchesStrengthHint(r.salt_key, strengthHint) ||
        matchesBrandNameStrength(r.name_norm, strengthHint))
  );

  if (exactPrefixRows.length > 0) {
    // Group by distinct salt_key
    const bySalt = new Map<string, BrandHitRow>();
    for (const r of exactPrefixRows) {
      if (!bySalt.has(r.salt_key)) bySalt.set(r.salt_key, r);
    }

    if (bySalt.size === 1) {
      const winner = Array.from(bySalt.values())[0];
      // If voice/photo confidence is low OR photo double-read disagreed, gate through 12-icon symptom check (candidate hidden!)
      if (
        forceConfirmBySymptom ||
        ((source === "voice" || source === "photo") && line.confidence < 0.78)
      ) {
        const acceptIcons = await getIconsForSaltKey(winner.salt_key);
        const ticket = sealTicket({
          read_id: readId,
          line_no: line.line_no,
          kind: "symptom",
          salt_key: winner.salt_key,
          brand_id: winner.id,
          brand_name: winner.name,
          accept_icons: acceptIcons,
        });
        return {
          line: {
            line_no: line.line_no,
            status: "confirm_by_symptom",
            read_as: null, // NEVER reveal candidate name before symptom pick!
            input_text: queryText,
            medicine: null,
            flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
            switch_allowed: false,
            display: {
              badge: "amber",
              text_en:
                source === "photo"
                  ? "Handwriting unclear — pick what this medicine is for"
                  : "Confirm what this medicine is for",
              text_hi:
                source === "photo"
                  ? "लिखावट साफ़ नहीं है — चुनें कि यह दवा किस लिए है"
                  : "पुष्टि करें कि यह दवा किस लिए है",
            },
            levels: null,
            ticket,
            symptom_check: {
              prompt_en: SYMPTOM_PROMPT.en,
              prompt_hi: SYMPTOM_PROMPT.hi,
            },
            choices: null,
            voice_hi: SYMPTOM_PROMPT.hi,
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
        read_as: queryText,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "amber",
          text_en: `Multiple variants for "${queryText}" — choose one`,
          text_hi: `"${queryText}" की कई दवाएँ हैं — सही वाली चुनें`,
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

    const candidates = await Promise.all(
      candidateRows.map(async (r) => ({
        salt_key: r.salt_key,
        brand_id: r.id,
        brand_name: r.name,
        accept_icons: await getIconsForSaltKey(r.salt_key),
      }))
    );

    const first = candidates[0];
    const ticket = sealTicket({
      read_id: readId,
      line_no: line.line_no,
      kind: "symptom",
      query_label: queryText,
      salt_key: first.salt_key,
      brand_id: first.brand_id,
      brand_name: first.brand_name,
      accept_icons: first.accept_icons,
      candidates,
    });

    return {
      line: {
        line_no: line.line_no,
        status: "confirm_by_symptom",
        read_as: null, // NEVER reveal candidate name before symptom pick!
        input_text: queryText,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "amber",
          text_en: "Could not match exact spelling — pick what it is for",
          text_hi: "नाम ठीक से मेल नहीं खाया — चुनें कि यह दवा किस लिए है",
        },
        levels: null,
        ticket,
        symptom_check: {
          prompt_en: SYMPTOM_PROMPT.en,
          prompt_hi: SYMPTOM_PROMPT.hi,
        },
        choices: null,
        voice_hi: SYMPTOM_PROMPT.hi,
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

    const candidates = await Promise.all(
      chosenSalts.map(async (r) => ({
        salt_key: r.salt_key,
        brand_id: null,
        brand_name: null,
        accept_icons: await getIconsForSaltKey(r.salt_key),
      }))
    );

    const first = candidates[0];
    const ticket = sealTicket({
      read_id: readId,
      line_no: line.line_no,
      kind: "symptom",
      query_label: queryText,
      salt_key: first.salt_key,
      brand_id: null,
      brand_name: null,
      accept_icons: first.accept_icons,
      candidates,
    });

    return {
      line: {
        line_no: line.line_no,
        status: "confirm_by_symptom",
        read_as: null,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
        switch_allowed: false,
        display: {
          badge: "amber",
          text_en: "Could not match exact spelling — pick what it is for",
          text_hi: "नाम ठीक से मेल नहीं खाया — चुनें कि यह दवा किस लिए है",
        },
        levels: null,
        ticket,
        symptom_check: {
          prompt_en: SYMPTOM_PROMPT.en,
          prompt_hi: SYMPTOM_PROMPT.hi,
        },
        choices: null,
        voice_hi: SYMPTOM_PROMPT.hi,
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
  const sql = getSql();

  const makeUnsure = () => ({
    ok: true as const,
    line: {
      line_no: p.line_no,
      status: "unsure" as const,
      read_as: null,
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
      voice_hi:
        "यह दवा पक्की नहीं हो सकी। कृपया इसे न बदलें और डॉक्टर से पूछें।",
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

  if (p.kind === "symptom") {
    const icon = params.pick.icon;
    if (!icon) return makeUnsure();

    // Multi-candidate fuzzy ticket: filter by chosen symptom icon.
    // 0 -> unsure; 1 -> matched; 2+ -> transition to ambiguous strength/variant picker!
    if (p.candidates && p.candidates.length > 0) {
      const matching = p.candidates.filter((c) => c.accept_icons.includes(icon));
      if (matching.length === 0) {
        return makeUnsure();
      }
      if (matching.length === 1) {
        chosenSaltKey = matching[0].salt_key;
        chosenBrandId = matching[0].brand_id;
        chosenBrandName = matching[0].brand_name;
      } else {
        const nextTicket = sealTicket({
          read_id: p.read_id,
          line_no: p.line_no,
          kind: "ambiguous",
          options: matching.map((m) => ({
            salt_key: m.salt_key,
            brand_id: m.brand_id ?? null,
            brand_name: m.brand_name ?? null,
          })),
        });
        const label = p.query_label || "this medicine";
        return {
          ok: true,
          line: {
            line_no: p.line_no,
            status: "ambiguous",
            read_as: p.query_label || null,
            medicine: null,
            flags: {
              locked: false,
              lock_reasons: [],
              rx_schedule: null,
              banned_fdc: false,
            },
            switch_allowed: false,
            display: {
              badge: "amber",
              text_en: "Symptom matched — now select exact strength / variant",
              text_hi: "लक्षण मेल खाया — अब सही ताकत (mg) या दवा चुनें",
            },
            levels: null,
            ticket: nextTicket,
            symptom_check: null,
            choices: matching.map((m, idx) => {
              const d = formatSaltKeyDisplay(m.salt_key);
              return {
                index: idx,
                display_en: d.display_en,
                display_hi: d.display_hi,
                example_brand: m.brand_name ?? null,
              };
            }),
            voice_hi: `${label} के लिए कई ताकतें मिली हैं। कृपया नीचे से सही ताकत चुनें।`,
          },
          schemes: [],
          esanjeevaniTriggers: [],
          lockReasonSummary: [],
        };
      }
    } else {
      if (!p.salt_key || !p.accept_icons || !p.accept_icons.includes(icon)) {
        return makeUnsure();
      }
      chosenSaltKey = p.salt_key;
      chosenBrandId = p.brand_id;
      chosenBrandName = p.brand_name;
    }
  } else if (p.kind === "ambiguous") {
    const idx = params.pick.choice_index;
    if (
      typeof idx !== "number" ||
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
  }

  if (!chosenSaltKey) {
    return makeUnsure();
  }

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

  const resolved = await buildMatchedLine({
    lineNo: p.line_no,
    readAs: chosenBrandName || formatSaltKeyDisplay(chosenSaltKey).display_en,
    saltKey: chosenSaltKey,
    prescribedBrand,
    bannedFdc,
  });

  return { ok: true, ...resolved };
}
