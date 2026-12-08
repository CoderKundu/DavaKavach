import type { Lang } from "@/lib/useLang";
import packCacheRaw from "@/lib/pack-cache.json";
import {
  normalizePackKey,
  validateNormalizedPack,
  type CanonicalPackUnit,
  type PackDimension,
  type ValidatedPackEntry,
} from "@/lib/pack-normalizer-core";

export type UnitDimension = PackDimension;

const packCache = packCacheRaw as Record<string, ValidatedPackEntry>;

function unitLabel(unit: CanonicalPackUnit, lang: Lang): string {
  const hi = lang === "hi";
  switch (unit) {
    case "tab":
      return hi ? "गोली" : "tab";
    case "cap":
      return hi ? "कैप्सूल" : "cap";
    case "sachet":
      return hi ? "पुड़िया" : "sachet";
    case "spray":
      return hi ? "स्प्रे" : "spray";
    case "dose":
      return hi ? "खुराक" : "dose";
    case "ml":
      return hi ? "मि.ली." : "ml";
    case "g":
      return hi ? "ग्राम" : "g";
    case "vial":
      return hi ? "वायल" : "vial";
    case "amp":
      return hi ? "एम्प्यूल" : "amp";
    case "inj":
      return hi ? "इंजेक्शन" : "inj";
  }
}

function extractPackCount(p: string, dimension: UnitDimension): number | null {
  if (!p) return null;

  // Reject strength-per-actuation traps ("120 mcg per actuation")
  if (
    /\b\d+(?:\.\d+)?\s*(?:mcg|mg|ug|iu)\s*(?:per|\/)\s*(?:actuation|puff|spray|dose|inhalation)\b/i.test(
      p
    ) &&
    !/\b\d+\s*(?:mdi|metered\s*doses?|sprays?|puffs?)\b/i.test(p)
  ) {
    return null;
  }

  // Multi-container multiplier: e.g. "2 bottles of 30 ml each" -> 60
  const multiVol = p.match(
    /\b(\d+)\s*(?:bottles?|tubes?|vials?|packs?|strips?)\s*of\s*(\d+(?:\.\d+)?)\s*(ml|gm|g)\b/i
  );
  if (multiVol) {
    const mult = Number(multiVol[1]);
    const qty = Number(multiVol[2]);
    if (Number.isFinite(mult) && Number.isFinite(qty) && mult > 0 && qty > 0) {
      return Math.round(mult * qty * 1000) / 1000;
    }
  }

  if (dimension === "dose") {
    const m = p.match(/\b(\d+)\s*(?:mdi|metered\s*doses?|doses?|sprays?|puffs?|actuations?)\b/i);
    return m ? Number(m[1]) : null;
  }
  if (dimension === "volume_ml") {
    // Strip leading concentration like "20 mg per ml, bottle of 30 ml" -> match "30 ml"
    const cleaned = p.replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|iu)\s*(?:per|\/)\s*\d*(?:\.\d+)?\s*ml\b/gi, "");
    const m = cleaned.match(/\b(\d+(?:\.\d+)?)\s*ml\b/i);
    return m ? Number(m[1]) : null;
  }
  if (dimension === "weight_g") {
    const cleaned = p.replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg)\s*(?:per|\/)\s*\d*(?:\.\d+)?\s*(?:gm|g)\b/gi, "");
    const m = cleaned.match(/\b(\d+(?:\.\d+)?)\s*(?:gm|g)\b/i);
    return m ? Number(m[1]) : null;
  }
  if (dimension === "vial_pack") {
    // Never invent count=1 for bare "box of 1 inhaler" or unknown containers
    if (/\binhaler\b/i.test(p)) return null;
    const m = p.match(/\b(\d+)\s*(?:vials?|ampoules?|amps?)\b/i);
    return m ? Number(m[1]) : null;
  }
  // count (tablets, capsules, sachets, strips like "10's", "strip of 15 tablets")
  const mStrip =
    p.match(/\b(\d+)\s*'s\b/i) ||
    p.match(/\bof\s+(\d+)\b/i) ||
    p.match(/^(\d+)\s*(?:tab|cap|sachet)/i);
  if (mStrip) {
    const n = Number(mStrip[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

/**
 * Classifies a pack_size / unit_size string (from `brands` or `ja_products`)
 * into its measurement dimension, human-readable per-unit label, and validated numeric count.
 * Checks the offline-validated persistent cache (`pack-cache.json`) first — zero AI calls at runtime.
 */
export function parsePackUnit(
  packOrUnit: string | null | undefined,
  lang: Lang
): { dimension: UnitDimension; label: string; count: number | null } {
  const key = normalizePackKey(packOrUnit);
  const cached = key ? packCache[key] : undefined;
  if (cached) {
    if (cached.status === "ok") {
      // Revalidate persisted cache entry on load so stale/tampered entries never bypass validation
      const rechecked = validateNormalizedPack(key, {
        container_count: cached.container_count,
        quantity_per_container: cached.quantity_per_container,
        unit: cached.unit,
        dimension: cached.dimension,
        verbatim_evidence: cached.verbatim_evidence,
        uncertain: false,
      });
      if (rechecked.status === "ok" && rechecked.dimension && rechecked.unit && rechecked.total_quantity != null) {
        return {
          dimension: rechecked.dimension,
          label: unitLabel(rechecked.unit, lang),
          count: rechecked.total_quantity,
        };
      }
    }
    return {
      dimension: "vial_pack",
      label: lang === "hi" ? "पैक" : "pack",
      count: null,
    };
  }

  const p = key;
  const make = (dimension: UnitDimension, label: string) => ({
    dimension,
    label,
    count: extractPackCount(p, dimension),
  });

  // Explicit metered-dose sprays & inhalers ("bottle of 100 MDI Nasal Spray", "120 metered doses")
  if (/\b\d+\s*(?:mdi|metered\s*doses?|sprays?|puffs?)\b/i.test(p)) {
    return make("dose", lang === "hi" ? "स्प्रे" : "spray");
  }

  // Strength-per-actuation without total count ("120 mcg per actuation") -> abstain
  if (/\b(?:per|\/)\s*(?:actuation|puff|spray|inhalation)\b/i.test(p)) {
    return { dimension: "vial_pack", label: lang === "hi" ? "पैक" : "pack", count: null };
  }

  // A strength in the product name does not describe the size of a tablet or capsule pack.
  if (/\bcap(?:s|sules?)?\b/.test(p)) {
    return make("count", lang === "hi" ? "कैप्सूल" : "cap");
  }
  if (/\btab(?:s|lets?)?\b/.test(p)) {
    return make("count", lang === "hi" ? "गोली" : "tab");
  }

  // Volume (syrups, suspensions, drops, liquid bottles like "20 mg per ml, bottle of 30 ml")
  const pNoConc = p.replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|iu)\s*(?:per|\/)\s*\d*(?:\.\d+)?\s*ml\b/gi, "");
  if (/\b\d+(?:\.\d+)?\s*ml\b/.test(pNoConc) || /\bml\b/.test(pNoConc)) {
    return make("volume_ml", lang === "hi" ? "मि.ली." : "ml");
  }

  // Weight (creams, ointments, gels, powders like "tube of 15 gm Cream", "30g", "15 g")
  if (/\b\d+(?:\.\d+)?\s*(?:gm|g)\b/.test(p) || /\b(?:cream|ointment|gel|powder)\b/.test(p)) {
    if (p.includes("vial") || p.includes("injection")) {
      return make("vial_pack", lang === "hi" ? "वायल" : "vial");
    }
    return make("weight_g", lang === "hi" ? "ग्राम" : "g");
  }

  // Vials / Ampoules / Injections / Inhalers / Sachets
  if (p.includes("inhaler") || p.includes("rotacap") || p.includes("mdi")) {
    return { dimension: "vial_pack", label: lang === "hi" ? "इनहेलर" : "inhaler", count: null };
  }
  if (p.includes("vial") || p.includes("wfi")) {
    return make("vial_pack", lang === "hi" ? "वायल" : "vial");
  }
  if (p.includes("ampoule") || p.includes("amp")) {
    return make("vial_pack", lang === "hi" ? "एम्प्यूल" : "amp");
  }
  if (p.includes("injection") || p.includes("syringe")) {
    return make("vial_pack", lang === "hi" ? "इंजेक्शन" : "inj");
  }
  if (p.includes("sachet")) {
    return make("count", lang === "hi" ? "पुड़िया" : "sachet");
  }

  // Standard strips ("10's", "15's")
  if (/\b\d+\s*'s\b/.test(p)) {
    return make("count", lang === "hi" ? "गोली" : "tab");
  }

  return {
    dimension: "vial_pack",
    label: lang === "hi" ? "पैक" : "pack",
    count: null,
  };
}

export function formatPerUnitPrice(
  perUnit: number | null | undefined,
  packOrUnit: string | null | undefined,
  lang: Lang
): string | null {
  if (perUnit == null || !Number.isFinite(perUnit) || perUnit <= 0) return null;
  const { label } = parsePackUnit(packOrUnit, lang);
  const rounded = perUnit < 10 ? perUnit.toFixed(2) : perUnit.toFixed(1);
  return `₹${rounded}/${label}`;
}

export function formatPackPriceComparison(params: {
  retailMrp: number | null | undefined;
  retailPack: string | null | undefined;
  altLabel: string;
  altMrp: number | null | undefined;
  altPack: string | null | undefined;
  lang: Lang;
}): {
  lineText: string | null;
  exactSameQuantity: boolean;
  unitComparable: boolean;
} {
  const { retailMrp, retailPack, altLabel, altMrp, altPack, lang } = params;
  if (altMrp == null || altMrp <= 0) {
    return { lineText: null, exactSameQuantity: false, unitComparable: false };
  }
  const rParsed = parsePackUnit(retailPack, lang);
  const aParsed = parsePackUnit(altPack, lang);
  const unitComparable =
    rParsed.count != null &&
    aParsed.count != null &&
    rParsed.count > 0 &&
    aParsed.count > 0 &&
    rParsed.dimension === aParsed.dimension;
  const exactSameQuantity = unitComparable && rParsed.count === aParsed.count;

  const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
  const pluralUnit = (cnt: number, lbl: string) =>
    lang === "hi" ? lbl : cnt === 1 ? lbl : lbl.endsWith("s") || lbl === "ml" || lbl === "g" ? lbl : `${lbl}s`;

  if (unitComparable && retailMrp != null && retailMrp > 0 && rParsed.count && aParsed.count) {
    const rPer = (retailMrp / rParsed.count).toFixed(2);
    const aPer = (altMrp / aParsed.count).toFixed(2);
    const rDesc = `₹${fmtNum(retailMrp)} for ${rParsed.count} ${pluralUnit(rParsed.count, rParsed.label)} (₹${rPer}/${rParsed.label})`;
    const aDesc = `${altLabel} ₹${fmtNum(altMrp)} for ${aParsed.count} ${pluralUnit(aParsed.count, aParsed.label)} (₹${aPer}/${aParsed.label})`;
    return {
      lineText: `${rDesc} · ${aDesc}`,
      exactSameQuantity,
      unitComparable: true,
    };
  }

  return {
    lineText:
      lang === "hi"
        ? `${altLabel}: ₹${fmtNum(altMrp)} (केवल पैक दाम)`
        : `${altLabel}: ₹${fmtNum(altMrp)} (pack price only)`,
    exactSameQuantity: false,
    unitComparable: false,
  };
}
