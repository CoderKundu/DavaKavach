"use client";

import type { LineResult } from "@/lib/levels";
import { formatPackPriceComparison, parsePackUnit } from "@/lib/unit-format";
import type { Lang } from "@/lib/useLang";

interface PlanItem {
  name: string;
  cost: number | null;
  source: "govt_free" | "ja_hold" | "ja_walkin" | "l3_brand" | "retail";
  packNote?: string | null;
}

function roundMoney(v: number): number {
  return Math.round(v);
}

export type SelectedPlanKind = "cheapest" | "confirmed";

export default function PrescriptionPlansCard({
  lines,
  lang,
  selectedPlan,
  onSelectPlan,
  onBookConfirmedPlan,
}: {
  lines: LineResult[];
  lang: Lang;
  selectedPlan?: SelectedPlanKind;
  onSelectPlan?: (plan: SelectedPlanKind) => void;
  onBookConfirmedPlan?: () => void;
}) {
  const hi = lang === "hi";

  const matchedSwitchable = lines.filter(
    (l) => l.status === "matched" && !l.flags.locked && l.medicine
  );
  const lockedLines = lines.filter((l) => l.status === "matched" && l.flags.locked);
  const pendingLines = lines.filter(
    (l) => l.status === "confirm_by_symptom" || l.status === "ambiguous"
  );

  // Don't show the plans card until at least 1 switchable medicine is matched
  if (matchedSwitchable.length === 0) return null;

  // Compute baseline retail cost (only across lines where prescribed_brand.mrp is known)
  let retailBaseline = 0;
  let retailKnownCount = 0;
  let hasDifferentOrUnknownPackSizes = false;

  // Plan 1: Cheapest Possible (Govt Hospital Free L1 exact + Jan Aushadhi L2 + L3)
  let cheapestTotal = 0;
  let cheapestRetailComparable = 0;
  let cheapestComparableCost = 0;
  const cheapestItems: PlanItem[] = [];
  let p1GovtCount = 0;
  let p1JaCount = 0;
  let p1ChemistCount = 0;

  // Plan 2: Search for live holds for eligible L2 Jan Aushadhi medicines.
  let confirmedTotal = 0;
  let confirmedRetailComparable = 0;
  let confirmedComparableCost = 0;
  const confirmedItems: PlanItem[] = [];
  let p2ReservedCount = 0;
  let p2OtherCount = 0;

  for (const l of matchedSwitchable) {
    const label =
      l.medicine?.prescribed_brand?.name ||
      l.medicine?.display_en ||
      l.read_as ||
      "Medicine";
    const retailMrp = l.medicine?.prescribed_brand?.mrp ?? null;
    const retailPerUnit = l.medicine?.prescribed_brand?.per_unit ?? null;
    const retailDim = parsePackUnit(l.medicine?.prescribed_brand?.pack, lang).dimension;
    // Derive prescribed unit count (tablets, capsules, ml, grams, vials)
    const prescribedUnits =
      retailMrp != null && retailPerUnit != null && retailPerUnit > 0
        ? Math.max(1, Math.round(retailMrp / retailPerUnit))
        : null;

    if (retailMrp != null && retailMrp > 0) {
      retailBaseline += retailMrp;
      retailKnownCount += 1;
    }

    const exactL1 =
      l.levels?.L1_free_govt?.kind === "exact" &&
      l.levels.L1_free_govt.counts_in_savings;
    const l2 = l.levels?.L2_jan_aushadhi ?? null;
    const l3 = l.levels?.L3_cheaper_brand?.brands?.[0] ?? null;

    // Unit-normalized cost for L2 / L3 ONLY when both sides share the same unit dimension
    // Automatically derives per_unit from unit_size (e.g. "60 ml", "15 gm", "10's") when DB per_unit is null.
    const retailParsed = parsePackUnit(l.medicine?.prescribed_brand?.pack, lang);
    const derivedPrescribedUnits =
      prescribedUnits ?? (retailParsed.count && retailParsed.count > 0 ? retailParsed.count : null);

    const l2Parsed = l2 ? parsePackUnit(l2.unit_size, lang) : null;
    const l2Dim = l2Parsed ? l2Parsed.dimension : null;
    const l2DerivedPerUnit = l2
      ? l2.per_unit != null && l2.per_unit > 0
        ? l2.per_unit
        : l2Parsed && l2Parsed.count && l2Parsed.count > 0 && l2.mrp > 0
          ? l2.mrp / l2Parsed.count
          : null
      : null;
    const l2SameCount = Boolean(
      l2 &&
        derivedPrescribedUnits != null &&
        l2Parsed?.count != null &&
        l2Dim === retailDim &&
        derivedPrescribedUnits === l2Parsed.count
    );
    const l2Normalized = Boolean(
      l2 && derivedPrescribedUnits != null && l2DerivedPerUnit != null && l2Dim === retailDim
    );
    // Display actual pack checkout price when pack sizes differ (e.g. 100 sprays vs 120 sprays),
    // and only treat whole-pack savings as exact-quantity when counts match or are normalized tablets/caps.
    const l2EquivCost = l2
      ? l2Normalized && l2SameCount && l2DerivedPerUnit != null && derivedPrescribedUnits != null
        ? l2DerivedPerUnit * derivedPrescribedUnits
        : l2.mrp
      : null;
    const l2Comparison = l2
      ? formatPackPriceComparison({
          retailMrp,
          retailPack: l.medicine?.prescribed_brand?.pack,
          altLabel: hi ? "जन औषधि" : "Jan Aushadhi",
          altMrp: l2.mrp,
          altPack: l2.unit_size,
          lang,
        })
      : null;
    if (l2 && (!l2SameCount || !l2Comparison?.exactSameQuantity)) {
      hasDifferentOrUnknownPackSizes = true;
    }

    const l3Parsed = l3 ? parsePackUnit(l3.pack, lang) : null;
    const l3Dim = l3Parsed ? l3Parsed.dimension : null;
    const l3DerivedPerUnit = l3
      ? l3.per_unit != null && l3.per_unit > 0
        ? l3.per_unit
        : l3Parsed && l3Parsed.count && l3Parsed.count > 0 && l3.mrp != null && l3.mrp > 0
          ? l3.mrp / l3Parsed.count
          : null
      : null;
    const l3SameCount = Boolean(
      l3 &&
        derivedPrescribedUnits != null &&
        l3Parsed?.count != null &&
        l3Dim === retailDim &&
        derivedPrescribedUnits === l3Parsed.count
    );
    const l3Normalized = Boolean(
      l3 && derivedPrescribedUnits != null && l3DerivedPerUnit != null && l3Dim === retailDim
    );
    const l3EquivCost = l3
      ? l3Normalized && l3SameCount && l3DerivedPerUnit != null && derivedPrescribedUnits != null
        ? l3DerivedPerUnit * derivedPrescribedUnits
        : l3.mrp
      : null;
    const l3Comparison = l3
      ? formatPackPriceComparison({
          retailMrp,
          retailPack: l.medicine?.prescribed_brand?.pack,
          altLabel: l3.name,
          altMrp: l3.mrp,
          altPack: l3.pack,
          lang,
        })
      : null;
    if (l3 && !l2 && (!l3SameCount || !l3Comparison?.exactSameQuantity)) {
      hasDifferentOrUnknownPackSizes = true;
    }

    // --- Plan 1 (Cheapest Possible: strictly picks the lowest-cost option among L1 ₹0, L2 JA, L3 Brand) ---
    let p1Cost: number | null = null;
    let p1Source: PlanItem["source"] = "retail";
    if (exactL1) {
      p1Cost = 0;
      p1Source = "govt_free";
      p1GovtCount += 1;
    } else if (
      l3EquivCost != null &&
      (l2EquivCost == null || l3EquivCost < l2EquivCost)
    ) {
      p1Cost = l3EquivCost;
      p1Source = "l3_brand";
      p1ChemistCount += 1;
    } else if (l2EquivCost != null && l2) {
      p1Cost = l2EquivCost;
      p1Source = l2.hold_allowed ? "ja_hold" : "ja_walkin";
      p1JaCount += 1;
    } else {
      p1Cost = retailMrp;
      p1Source = "retail";
      p1ChemistCount += 1;
    }
    if (p1Cost != null) {
      cheapestTotal += p1Cost;
      const p1Comparable =
        p1Source === "govt_free" ||
        p1Source === "retail" ||
        (p1Source === "l3_brand" ? l3SameCount : l2SameCount);
      if (retailMrp != null && retailMrp > 0 && p1Comparable) {
        cheapestRetailComparable += retailMrp;
        cheapestComparableCost += p1Cost;
      }
    }
    const p1PackNote =
      p1Source === "ja_hold" || p1Source === "ja_walkin"
        ? l2Comparison?.lineText ?? null
        : p1Source === "l3_brand"
          ? l3Comparison?.lineText ?? null
          : null;
    cheapestItems.push({ name: label, cost: p1Cost, source: p1Source, packNote: p1PackNote });

    // --- Plan 2 (Confirmed Pickup — prioritizes live-confirmed JA Hold) ---
    let p2Cost: number | null = null;
    let p2Source: PlanItem["source"] = "retail";
    if (l2 && l2.hold_allowed && l2EquivCost != null) {
      p2Cost = l2EquivCost;
      p2Source = "ja_hold";
      p2ReservedCount += 1;
    } else if (l2 && l2EquivCost != null) {
      p2Cost = l2EquivCost;
      p2Source = "ja_walkin";
      p2OtherCount += 1;
    } else if (l3EquivCost != null) {
      p2Cost = l3EquivCost;
      p2Source = "l3_brand";
      p2OtherCount += 1;
    } else if (exactL1) {
      p2Cost = 0;
      p2Source = "govt_free";
      p2OtherCount += 1;
    } else {
      p2Cost = retailMrp;
      p2Source = "retail";
      p2OtherCount += 1;
    }
    if (p2Cost != null) {
      confirmedTotal += p2Cost;
      const p2Comparable =
        p2Source === "govt_free" ||
        p2Source === "retail" ||
        (p2Source === "l3_brand" ? l3SameCount : l2SameCount);
      if (retailMrp != null && retailMrp > 0 && p2Comparable) {
        confirmedRetailComparable += retailMrp;
        confirmedComparableCost += p2Cost;
      }
    }
    const p2PackNote =
      p2Source === "ja_hold" || p2Source === "ja_walkin"
        ? l2Comparison?.lineText ?? null
        : p2Source === "l3_brand"
          ? l3Comparison?.lineText ?? null
          : null;
    confirmedItems.push({ name: label, cost: p2Cost, source: p2Source, packNote: p2PackNote });
  }

  const p1Savings = Math.max(
    0,
    roundMoney(cheapestRetailComparable - cheapestComparableCost)
  );
  const p1SavingsPct =
    cheapestRetailComparable > 0 && p1Savings > 0
      ? Math.round((p1Savings / cheapestRetailComparable) * 100)
      : 0;

  const p2Savings = Math.max(
    0,
    roundMoney(confirmedRetailComparable - confirmedComparableCost)
  );
  const p2SavingsPct =
    confirmedRetailComparable > 0 && p2Savings > 0
      ? Math.round((p2Savings / confirmedRetailComparable) * 100)
      : 0;

  // Collapse into 1 unified plan card when Plan 1 and Plan 2 are identical
  const plansAreIdentical =
    roundMoney(cheapestTotal) === roundMoney(confirmedTotal) &&
    p1GovtCount === 0 &&
    p1ChemistCount === 0 &&
    p2ReservedCount > 0;

  const handleBookClick = () => {
    if (onBookConfirmedPlan) {
      onBookConfirmedPlan();
      return;
    }
    onSelectPlan?.("confirmed");
    const el = document.getElementById("pharmacy-pickup");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.focus({ preventScroll: true });
    }
  };

  return (
    <section
      aria-label={hi ? "आपकी बचत और 2 प्लान" : "Your savings and 2 plans"}
      className="rounded-3xl bg-white border-2 border-teal-700/20 shadow-sm p-4 space-y-3.5"
    >
      {/* Header Summary */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="inline-block rounded-full bg-teal-50 text-teal-800 px-2.5 py-0.5 text-[11px] font-bold">
            {plansAreIdentical
              ? hi
                ? "आपकी पर्ची का सबसे सस्ता और पक्का प्लान"
                : "Your Best & Confirmed Prescription Plan"
              : hi
                ? "आपकी पर्ची का सारांश · 2 प्लान"
                : "Prescription Summary · 2 Plans"}
          </span>
          <h2 className="text-base font-extrabold text-slate-900 mt-1">
            {p1Savings > 0
              ? hi
                ? `आप ₹${p1Savings} तक बचा सकते हैं`
                : `You can save up to ₹${p1Savings}`
              : hi
                ? `${matchedSwitchable.length} दवाओं के लिए सस्ते विकल्प मिले`
                : `Affordable options found for ${matchedSwitchable.length} medicine${matchedSwitchable.length > 1 ? "s" : ""}`}
          </h2>
          {retailKnownCount > 0 && (
            <p className="text-[11px] text-slate-500">
              {hasDifferentOrUnknownPackSizes
                ? hi
                  ? `अनुमानित बाज़ार दाम: ₹${roundMoney(retailBaseline)} (${retailKnownCount} दवाओं का · पैक दाम और प्रति-यूनिट तुलना नीचे)`
                  : `Estimated retail pack MRP: ₹${roundMoney(retailBaseline)} (${retailKnownCount} priced item${retailKnownCount > 1 ? "s" : ""} · pack prices & per-unit comparison below)`
                : hi
                  ? `अनुमानित बाज़ार दाम: ₹${roundMoney(retailBaseline)} (${retailKnownCount} दवाओं का · बराबर मात्रा पर तुलना)`
                  : `Estimated retail MRP: ₹${roundMoney(retailBaseline)} (${retailKnownCount} priced item${retailKnownCount > 1 ? "s" : ""} · matched to same quantity)`}
            </p>
          )}
          {confirmedItems.some((it) => it.packNote) && (
            <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-600">
              {confirmedItems
                .filter((it) => it.packNote)
                .map((it, idx) => (
                  <div key={`pack-note-${idx}`}>
                    <span className="font-semibold text-slate-800">{it.name}:</span>{" "}
                    {it.packNote}
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* 2 Side-by-side / Stacked Plans (collapses to 1 unified card if identical) */}
      <div className="grid gap-3">
        {/* PLAN 1: CHEAPEST POSSIBLE (hidden if identical to Confirmed Plan) */}
        {!plansAreIdentical && (
        <div
          onClick={() => onSelectPlan?.("cheapest")}
          className={`rounded-2xl p-3.5 space-y-2 transition ${
            onSelectPlan ? "cursor-pointer" : ""
          } ${
            selectedPlan === "cheapest"
              ? "border-2 border-emerald-700 bg-emerald-50 shadow-xs"
              : "border border-emerald-300 bg-emerald-50/60 hover:border-emerald-500"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              {selectedPlan === "cheapest" && (
                <span className="inline-block rounded-full bg-emerald-700 text-white px-2 py-0.5 text-[10px] font-bold mb-1">
                  ✓ {hi ? "चुना गया प्लान" : "Selected Plan"}
                </span>
              )}
              <div className="text-xs font-extrabold text-emerald-950">
                💰 {hi ? "प्लान 1: सबसे सस्ता प्लान" : "Plan 1: Cheapest Possible"}
              </div>
              <p className="text-[11px] text-emerald-900 mt-0.5">
                {p1GovtCount > 0
                  ? hi
                    ? "सरकारी अस्पताल (मुफ़्त) + जन औषधि / सस्ता ब्रांड"
                    : "Govt Hospital (Free) + Jan Aushadhi / Cheaper Brand"
                  : p1ChemistCount > 0
                    ? hi
                      ? "स्थानीय केमिस्ट पर सबसे सस्ता समान ब्रांड (2024 अनुमानित दाम)"
                      : "Cheapest identical private brand at chemist (2024 est. MRP)"
                    : hi
                      ? "सरकारी अस्पताल (मुफ़्त) + जन औषधि"
                      : "Govt Hospital (Free) + Jan Aushadhi"}
              </p>
            </div>
            <div className="text-right shrink-0">
              <div className="flex items-baseline justify-end gap-1.5">
                {retailKnownCount > 0 && cheapestRetailComparable > cheapestTotal && (
                  <span className="font-mono text-xs text-slate-500 line-through">
                    ₹{roundMoney(cheapestRetailComparable)}
                  </span>
                )}
                <span className="font-mono text-lg font-extrabold text-emerald-900">
                  ₹{roundMoney(cheapestTotal)}
                </span>
              </div>
              {p1Savings > 0 && (
                <div className="text-[11px] font-bold text-emerald-700">
                  {p1SavingsPct > 0
                    ? hi
                      ? `${p1SavingsPct}% कम · ₹${p1Savings} बचत`
                      : `${p1SavingsPct}% off · Save ₹${p1Savings}`
                    : hi
                      ? `₹${p1Savings} बचत`
                      : `Save ₹${p1Savings}`}
                </div>
              )}
            </div>
          </div>

          <ul className="text-[11px] text-emerald-950 space-y-1 bg-white/80 rounded-xl p-2.5 border border-emerald-200/80">
            {p1GovtCount > 0 && (
              <li>
                🏥{" "}
                {hi
                  ? `${p1GovtCount} दवा सरकारी अस्पताल में मुफ़्त (₹0)`
                  : `${p1GovtCount} medicine${p1GovtCount > 1 ? "s" : ""} FREE (₹0) at UP Govt Hospital`}
              </li>
            )}
            {p1JaCount > 0 && (
              <li>
                🏛{" "}
                {hi
                  ? `${p1JaCount} दवा जन औषधि केंद्र से`
                  : `${p1JaCount} medicine${p1JaCount > 1 ? "s" : ""} at Jan Aushadhi Kendra`}
              </li>
            )}
            {p1ChemistCount > 0 && (
              <li>
                💊{" "}
                {hi
                  ? `${p1ChemistCount} दवा पास की केमिस्ट दुकान से (सस्ता ब्रांड — उपलब्धता पूछनी होगी)`
                  : `${p1ChemistCount} medicine${p1ChemistCount > 1 ? "s" : ""} at local chemist (cheaper brand — check availability)`}
              </li>
            )}
          </ul>

          <p className="text-[11px] text-emerald-900/90 leading-snug">
            {p1GovtCount > 0
              ? hi
                ? "⚠️ ध्यान दें: सरकारी अस्पताल में दवा पहले से बुक नहीं होती — सीधे जाकर उपलब्धता देखनी होगी।"
                : "⚠️ Note: Govt hospital stock is walk-in only and cannot be reserved online."
              : p1ChemistCount > 0
                ? hi
                  ? "⚠️ ध्यान दें: छोटे निजी ब्रांड हर दुकान पर नहीं मिलते और पहले से बुक नहीं होते।"
                  : "⚠️ Note: Smaller private brands vary by shop and cannot be pre-reserved."
                : hi
                  ? "यह आपकी पर्ची का सबसे कम खर्च वाला तरीका है।"
                  : "Lowest out-of-pocket cost for your prescription."}
          </p>
        </div>
        )}

        {/* PLAN 2: CONFIRMED PICKUP PLAN */}
        <div
          onClick={() => onSelectPlan?.("confirmed")}
          className={`rounded-2xl p-3.5 space-y-2.5 transition ${
            onSelectPlan ? "cursor-pointer" : ""
          } ${
            selectedPlan === "confirmed" || plansAreIdentical
              ? "border-2 border-teal-700 bg-teal-50/70 shadow-xs"
              : "border border-teal-300 bg-teal-50/40 hover:border-teal-500"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="inline-block rounded-full bg-teal-700 text-white px-2 py-0.5 text-[10px] font-bold mb-1">
                ✓{" "}
                {selectedPlan === "confirmed" || plansAreIdentical
                  ? hi
                    ? "चुना गया · स्टॉक की जाँच"
                    : "Selected · Stock Check"
                  : hi
                    ? "सुझाया गया · स्टॉक की जाँच"
                    : "Recommended · Stock Check"}
              </span>
              <div className="text-xs font-extrabold text-teal-950">
                🎟️{" "}
                {plansAreIdentical
                  ? hi
                    ? "सबसे सस्ता और पक्का प्लान (DK टोकन)"
                    : "Best & Confirmed Pickup Plan (DK Token)"
                  : hi
                    ? "प्लान 2: पक्का प्लान (DK टोकन)"
                    : "Plan 2: Confirmed Pickup Plan"}
              </div>
              <p className="text-[11px] text-teal-900 mt-0.5">
                {hi
                  ? "पास की जन औषधि दुकानों में स्टॉक जाँचें। ज़रूरत पड़ने पर दवाएँ अलग-अलग दुकानों से लें।"
                  : "Check nearby Jan Aushadhi pharmacies. You may get pickup tokens for more than one pharmacy."}
              </p>
            </div>
            <div className="text-right shrink-0">
              <div className="flex items-baseline justify-end gap-1.5">
                {retailKnownCount > 0 && confirmedRetailComparable > confirmedTotal && (
                  <span className="font-mono text-xs text-slate-500 line-through">
                    ₹{roundMoney(confirmedRetailComparable)}
                  </span>
                )}
                <span className="font-mono text-lg font-extrabold text-teal-950">
                  ₹{roundMoney(confirmedTotal)}
                </span>
              </div>
              {p2Savings > 0 && (
                <div className="text-[11px] font-bold text-teal-800">
                  {p2SavingsPct > 0
                    ? hi
                      ? `${p2SavingsPct}% कम · ₹${p2Savings} बचत`
                      : `${p2SavingsPct}% off · Save ₹${p2Savings}`
                    : hi
                      ? `₹${p2Savings} बचत`
                      : `Save ₹${p2Savings}`}
                </div>
              )}
            </div>
          </div>

          <ul className="text-[11px] text-teal-950 space-y-1 bg-white/90 rounded-xl p-2.5 border border-teal-200">
            {p2ReservedCount > 0 && (
              <li>
                ✅{" "}
                {hi
                  ? `${p2ReservedCount} दवाएँ खोजने के लिए उपलब्ध हैं। दुकान की पुष्टि के बाद टोकन मिलेगा।`
                  : `${p2ReservedCount} medicine${p2ReservedCount > 1 ? "s" : ""} eligible for a stock check. You’ll get a token when a pharmacy confirms a hold.`}
              </li>
            )}
            {p2OtherCount > 0 && (
              <li>
                ℹ️{" "}
                {hi
                  ? `${p2OtherCount} अन्य दवा सीधे दुकान/अस्पताल से लेनी होगी`
                  : `${p2OtherCount} other medicine${p2OtherCount > 1 ? "s" : ""} walk-in only`}
              </li>
            )}
            <li className="text-slate-600 pt-0.5">
              {confirmedItems
                .slice(0, 4)
                .map((it) => `${it.name}${it.cost != null ? ` (₹${roundMoney(it.cost)})` : ""}`)
                .join(" · ")}
              {confirmedItems.length > 4 ? " …" : ""}
            </li>
          </ul>

          {p2ReservedCount > 0 && (
            <button
              type="button"
              onClick={handleBookClick}
              className="w-full rounded-xl bg-teal-700 hover:bg-teal-800 text-white py-2.5 px-4 text-xs font-extrabold shadow-xs active:scale-[0.99]"
            >
              {hi
                ? `🎟️ पक्का प्लान बुक करें (${p2ReservedCount} दवाएँ) ↓`
                : `🎟️ Reserve Confirmed Plan (${p2ReservedCount} medicine${p2ReservedCount > 1 ? "s" : ""}) ↓`}
            </button>
          )}
        </div>
      </div>

      {/* Excluded Locked / Pending Disclaimer */}
      {(lockedLines.length > 0 || pendingLines.length > 0) && (
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-700 space-y-1">
          {lockedLines.length > 0 && (
            <p>
              🔒{" "}
              {hi
                ? `${lockedLines.length} खास/बंद दवा इस प्लान में शामिल नहीं है — डॉक्टर का लिखा ब्रांड ही लें या डॉक्टर से पूछें।`
                : `${lockedLines.length} locked/restricted medicine${lockedLines.length > 1 ? "s are" : " is"} excluded from savings — keep the prescribed brand or consult your doctor.`}
            </p>
          )}
          {pendingLines.length > 0 && (
            <p>
              ⏳{" "}
              {hi
                ? `${pendingLines.length} दवा की पुष्टि अभी बाकी है — नीचे चुनने पर प्लान अपने-आप अपडेट हो जाएगा।`
                : `${pendingLines.length} medicine${pendingLines.length > 1 ? "s need" : " needs"} confirmation below — plans will update automatically.`}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
