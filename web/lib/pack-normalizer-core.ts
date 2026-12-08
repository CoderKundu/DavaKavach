export type PackDimension = "count" | "dose" | "volume_ml" | "weight_g" | "vial_pack";

export type CanonicalPackUnit =
  | "tab"
  | "cap"
  | "sachet"
  | "spray"
  | "dose"
  | "ml"
  | "g"
  | "vial"
  | "amp"
  | "inj";

export interface RawAiPackExtraction {
  container_count?: unknown;
  quantity_per_container?: unknown;
  unit?: unknown;
  dimension?: unknown;
  verbatim_evidence?: unknown;
  uncertain?: unknown;
}

export interface ValidatedPackEntry {
  status: "ok" | "unknown";
  dimension: PackDimension | null;
  unit: CanonicalPackUnit | null;
  container_count: number | null;
  quantity_per_container: number | null;
  total_quantity: number | null;
  verbatim_evidence: string | null;
  reason?: string;
}

export function normalizePackKey(label: string | null | undefined): string {
  return (label || "").toLowerCase().replace(/\s+/g, " ").trim();
}

const UNIT_TO_DIMENSION: Record<CanonicalPackUnit, PackDimension> = {
  tab: "count",
  cap: "count",
  sachet: "count",
  spray: "dose",
  dose: "dose",
  ml: "volume_ml",
  g: "weight_g",
  vial: "vial_pack",
  amp: "vial_pack",
  inj: "vial_pack",
};

const VALID_UNITS = new Set<string>(Object.keys(UNIT_TO_DIMENSION));

const UNIT_SUFFIX_RE: Record<CanonicalPackUnit, string> = {
  tab: "(?:tab(?:s|lets?)?|'s)\\b",
  cap: "cap(?:s|sules?)?\\b",
  sachet: "sachets?\\b",
  spray: "(?:mdi|sprays?|metered\\s*doses?|puffs?|actuations?)\\b",
  dose: "(?:mdi|metered\\s*doses?|doses?|sprays?|puffs?|actuations?)\\b",
  ml: "ml\\b",
  g: "(?:gm|g|grams?)\\b",
  vial: "vials?\\b",
  amp: "amp(?:s|oules?)?\\b",
  inj: "(?:inj(?:ections?)?|syringes?)\\b",
};

const STRENGTH_SPAN_RE =
  /\b\d+(?:\.\d+)?\s*(?:mcg|mg|ug|iu)\s*(?:per|\/)\s*\d*(?:\.\d+)?\s*(?:actuation|puff|spray|dose|ml|inhalation|gm|g)\b/gi;

const EXPLICIT_MULTIPLIER_RE =
  /\b(\d+)\s*(?:bottles?|tubes?|vials?|ampoules?|strips?|packs?|boxes?|sachets?)\s*of\b/i;

function escapeNum(n: number): string {
  return String(n).replace(".", "\\.");
}

function numbersInText(s: string): number[] {
  return Array.from(s.matchAll(/\d+(?:\.\d+)?/g))
    .map((m) => Number(m[0]))
    .filter((n) => Number.isFinite(n));
}

/**
 * Strictly validates an offline AI extraction against the WHOLE original public catalogue pack label
 * AND the quoted verbatim evidence span.
 * Abstains ("unknown") if:
 * - AI flagged uncertain
 * - verbatim_evidence is missing or not actually present in the original label
 * - stripping strength spans from the WHOLE label leaves no pack information (e.g. "125 mg per 5 ml")
 * - quantity_per_container is not directly adjacent to the claimed unit inside evidence (e.g. "2 bottles of 30 ml" cannot bind "2" to "ml")
 * - an explicit container multiplier in the full label ("2 bottles of 30 ml each") is ignored or mismatched
 * - container_count (>1) cannot be bound to a DISTINCT numeric occurrence in evidence
 */
export function validateNormalizedPack(
  rawLabel: string,
  ai: RawAiPackExtraction | null | undefined
): ValidatedPackEntry {
  const abstain = (reason: string): ValidatedPackEntry => ({
    status: "unknown",
    dimension: null,
    unit: null,
    container_count: null,
    quantity_per_container: null,
    total_quantity: null,
    verbatim_evidence: null,
    reason,
  });

  const labelNorm = normalizePackKey(rawLabel);
  if (!labelNorm || !ai || typeof ai !== "object") return abstain("empty_or_malformed");
  if (ai.uncertain === true) return abstain("ai_abstained");

  const evidenceRaw = typeof ai.verbatim_evidence === "string" ? ai.verbatim_evidence : "";
  const evidenceNorm = normalizePackKey(evidenceRaw);
  if (!evidenceNorm || !labelNorm.includes(evidenceNorm)) {
    return abstain("evidence_not_verbatim");
  }

  // Reject bare "1 inhaler" / "box of 1 inhaler" with no metered dose count
  if (
    /\binhaler\b/i.test(labelNorm) &&
    !/\b\d+\s*(?:mdi|metered|doses?|puffs?|sprays?|actuations?)\b/i.test(labelNorm)
  ) {
    return abstain("inhaler_without_dose_count");
  }

  // Strip strength spans from the WHOLE label first (blocks "125 mg per 5 ml" with evidence "5 ml")
  const labelNoStrength = labelNorm.replace(STRENGTH_SPAN_RE, " ").replace(/\s+/g, " ").trim();
  const evidenceNoStrength = evidenceNorm.replace(STRENGTH_SPAN_RE, " ").replace(/\s+/g, " ").trim();
  if (!labelNoStrength || !evidenceNoStrength || !labelNoStrength.includes(evidenceNoStrength)) {
    return abstain("strength_not_pack_quantity");
  }

  const unitRaw = typeof ai.unit === "string" ? ai.unit.toLowerCase().trim() : "";
  if (!VALID_UNITS.has(unitRaw)) return abstain("invalid_unit");
  const unit = unitRaw as CanonicalPackUnit;
  const expectedDim = UNIT_TO_DIMENSION[unit];

  if (typeof ai.dimension === "string" && ai.dimension.trim() && ai.dimension.trim() !== expectedDim) {
    return abstain("dimension_mismatch");
  }

  const containerCount =
    ai.container_count == null ? 1 : Number(ai.container_count);
  const qtyPerContainer = Number(ai.quantity_per_container);

  if (
    !Number.isInteger(containerCount) ||
    containerCount < 1 ||
    containerCount > 100
  ) {
    return abstain("invalid_container_count");
  }
  if (!Number.isFinite(qtyPerContainer) || qtyPerContainer <= 0 || qtyPerContainer > 5000) {
    return abstain("invalid_quantity_per_container");
  }

  // Bind quantity_per_container DIRECTLY adjacent to the claimed unit inside evidenceNoStrength
  // (e.g. "2 bottles of 30 ml each" binds 30 to ml, NEVER 2 to ml; "30 ml" NEVER binds to "spray")
  const qtyUnitRe = new RegExp(
    `(^|[^0-9.])${escapeNum(qtyPerContainer)}\\s*${UNIT_SUFFIX_RE[unit]}`,
    "i"
  );
  if (!qtyUnitRe.test(evidenceNoStrength)) {
    return abstain("qty_unit_not_bound_in_evidence");
  }

  // Enforce any explicit container multiplier present in the WHOLE label (e.g. "2 bottles of 30 ml each")
  const explicitMultMatch = labelNoStrength.match(EXPLICIT_MULTIPLIER_RE);
  if (explicitMultMatch) {
    const expectedMult = Number(explicitMultMatch[1]);
    if (Number.isInteger(expectedMult) && expectedMult > 1 && containerCount !== expectedMult) {
      return abstain("explicit_multiplier_mismatch");
    }
  }

  // Bind container_count (>1) to a DISTINCT numeric occurrence in evidenceNoStrength
  const remainingNums = numbersInText(evidenceNoStrength);
  const qtyIdx = remainingNums.findIndex((n) => Math.abs(n - qtyPerContainer) < 1e-6);
  if (qtyIdx === -1) {
    return abstain("quantity_not_in_evidence");
  }
  remainingNums.splice(qtyIdx, 1);

  if (containerCount > 1) {
    const multIdx = remainingNums.findIndex((n) => Math.abs(n - containerCount) < 1e-6);
    if (multIdx === -1) {
      return abstain("multiplier_not_distinct_in_evidence");
    }
  }

  const total = Math.round(containerCount * qtyPerContainer * 1000) / 1000;
  return {
    status: "ok",
    dimension: expectedDim,
    unit,
    container_count: containerCount,
    quantity_per_container: qtyPerContainer,
    total_quantity: total,
    verbatim_evidence: evidenceNorm,
  };
}
