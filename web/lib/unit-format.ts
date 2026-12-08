import type { Lang } from "@/lib/useLang";

export type UnitDimension = "count" | "volume_ml" | "weight_g" | "vial_pack";

/**
 * Classifies a pack_size / unit_size string (from `brands` or `ja_products`)
 * into its measurement dimension and human-readable per-unit label.
 */
export function parsePackUnit(
  packOrUnit: string | null | undefined,
  lang: Lang
): { dimension: UnitDimension; label: string } {
  const p = (packOrUnit || "").toLowerCase().trim();

  // A strength in the product name does not describe the size of a tablet or capsule pack.
  if (/\bcap(?:s|sules?)?\b/.test(p)) {
    return { dimension: "count", label: lang === "hi" ? "कैप्सूल" : "cap" };
  }
  if (/\btab(?:s|lets?)?\b/.test(p)) {
    return { dimension: "count", label: lang === "hi" ? "गोली" : "tab" };
  }

  // Volume (syrups, suspensions, drops, liquid injections like "100 ml", "5ml Drops", "vial of 2 ml Injection")
  if (/\b\d+(?:\.\d+)?\s*ml\b/.test(p) || /\bml\b/.test(p)) {
    return {
      dimension: "volume_ml",
      label: lang === "hi" ? "मि.ली." : "ml",
    };
  }

  // Weight (creams, ointments, gels, powders like "tube of 15 gm Cream", "30g", "15 g")
  if (/\b\d+(?:\.\d+)?\s*(?:gm|g|mg)\b/.test(p) || /\b(?:cream|ointment|gel|powder)\b/.test(p)) {
    // Exclude "powder for injection" (which is a vial)
    if (p.includes("vial") || p.includes("injection")) {
      return {
        dimension: "vial_pack",
        label: lang === "hi" ? "वायल" : "vial",
      };
    }
    return {
      dimension: "weight_g",
      label: lang === "hi" ? "ग्राम" : "g",
    };
  }

  // Vials / Ampoules / Injections / Inhalers / Sachets
  if (p.includes("vial") || p.includes("wfi")) {
    return {
      dimension: "vial_pack",
      label: lang === "hi" ? "वायल" : "vial",
    };
  }
  if (p.includes("ampoule") || p.includes("amp")) {
    return {
      dimension: "vial_pack",
      label: lang === "hi" ? "एम्प्यूल" : "amp",
    };
  }
  if (p.includes("injection") || p.includes("syringe")) {
    return {
      dimension: "vial_pack",
      label: lang === "hi" ? "इंजेक्शन" : "inj",
    };
  }
  if (p.includes("inhaler") || p.includes("rotacap") || p.includes("mdi")) {
    return {
      dimension: "vial_pack",
      label: lang === "hi" ? "इनहेलर" : "inhaler",
    };
  }
  if (p.includes("sachet")) {
    return {
      dimension: "count",
      label: lang === "hi" ? "पुड़िया" : "sachet",
    };
  }

  // Single-unit mono-packs ("1's", "One in Mono-Pack", "1's mono-carton")
  if (/^1's\b/.test(p) || p.includes("one in mono") || p.includes("pair in mono")) {
    return {
      dimension: "vial_pack",
      label: lang === "hi" ? "पैक" : "pack",
    };
  }

  // Standard strips ("10's", "15's")
  if (/\b\d+\s*'s\b/.test(p)) {
    return {
      dimension: "count",
      label: lang === "hi" ? "गोली" : "tab",
    };
  }

  return {
    dimension: "count",
    label: lang === "hi" ? "यूनिट" : "unit",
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
