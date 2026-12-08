"use client";

import type { LineResult } from "@/lib/levels";
import { formatPackPriceComparison, parsePackUnit } from "@/lib/unit-format";
import type { Lang } from "@/lib/useLang";
import {
  ArrowDown,
  Check,
  Clock,
  Footprints,
  Hospital,
  Info,
  Lock,
  PiggyBank,
  Pill,
  Tablets,
  Ticket,
} from "lucide-react";
import { Badge, Button, Notice, cx } from "@/components/ui";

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

  const isConfirmed = selectedPlan === "confirmed" || plansAreIdentical;
  const isCheapest = !plansAreIdentical && selectedPlan === "cheapest";
  const packNotes = confirmedItems.filter((it) => it.packNote);

  const selectOnKey = (plan: SelectedPlanKind) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelectPlan?.(plan);
    }
  };

  const optionCls = (selected: boolean, tone: "free" | "brand") =>
    cx(
      "relative block w-full rounded-2xl border-2 p-4 text-left transition",
      onSelectPlan && "cursor-pointer",
      selected
        ? tone === "free"
          ? "border-free-700 bg-free-50"
          : "border-brand-700 bg-brand-50"
        : "border-line bg-white hover:border-line-strong"
    );

  const Radio = ({ on, tone }: { on: boolean; tone: "free" | "brand" }) => (
    <span
      aria-hidden="true"
      className={cx(
        "grid h-6 w-6 shrink-0 place-items-center rounded-full border-2",
        on
          ? tone === "free"
            ? "border-free-700 bg-free-700 text-white"
            : "border-brand-700 bg-brand-700 text-white"
          : "border-line-strong bg-white"
      )}
    >
      {on && <Check size={14} strokeWidth={3.5} />}
    </span>
  );

  const PriceBlock = ({
    total,
    comparable,
    savings,
    pct,
    tone,
  }: {
    total: number;
    comparable: number;
    savings: number;
    pct: number;
    tone: "free" | "brand";
  }) => (
    <div className="shrink-0 text-right">
      <div className="flex items-baseline justify-end gap-1.5">
        {retailKnownCount > 0 && comparable > total && (
          <span className="tabular text-sm text-ink-500 line-through">
            ₹{roundMoney(comparable)}
          </span>
        )}
        <span
          className={cx(
            "tabular text-2xl font-extrabold",
            tone === "free" ? "text-free-800" : "text-brand-800"
          )}
        >
          ₹{roundMoney(total)}
        </span>
      </div>
      {savings > 0 && (
        <div className="text-sm font-bold text-free-700">
          {pct > 0
            ? hi
              ? `${pct}% कम`
              : `${pct}% less`
            : hi
              ? `₹${savings} बचत`
              : `Save ₹${savings}`}
        </div>
      )}
    </div>
  );

  return (
    <section
      aria-label={hi ? "आपकी बचत" : "Your savings"}
      className="space-y-4 overflow-hidden rounded-card border border-line bg-card pb-4 shadow-card"
    >
      {/* Savings hero */}
      <div className="space-y-1 bg-free-50 px-4 pb-4 pt-4 border-b border-free-100">
        <div className="flex items-center gap-2 text-[15px] font-semibold text-free-800">
          <PiggyBank size={20} aria-hidden="true" />
          {p1Savings > 0
            ? hi
              ? "आप इतना बचा सकते हैं"
              : "You can save up to"
            : hi
              ? "सस्ते विकल्प मिले"
              : "Cheaper options found"}
        </div>
        {p1Savings > 0 ? (
          <div className="tabular text-[40px] font-extrabold leading-none tracking-tight text-free-800">
            ₹{p1Savings}
          </div>
        ) : (
          <div className="text-xl font-extrabold text-ink-900">
            {hi
              ? `${matchedSwitchable.length} दवाओं के लिए`
              : `For ${matchedSwitchable.length} medicine${matchedSwitchable.length > 1 ? "s" : ""}`}
          </div>
        )}
        {retailKnownCount > 0 && (
          <p className="text-[15px] text-ink-600">
            {hi
              ? `बाज़ार में लगभग ₹${roundMoney(retailBaseline)} (${retailKnownCount} दवाएँ)`
              : `About ₹${roundMoney(retailBaseline)} at a regular shop (${retailKnownCount} item${retailKnownCount > 1 ? "s" : ""})`}
            {hasDifferentOrUnknownPackSizes && (
              <span className="block text-sm text-ink-500">
                {hi
                  ? "कुछ पैक का साइज़ अलग है, तुलना नीचे है।"
                  : "Some pack sizes differ; see the comparison below."}
              </span>
            )}
          </p>
        )}
        {packNotes.length > 0 && (
          <ul className="mt-2 space-y-1 rounded-xl bg-white/80 p-3 text-sm text-ink-600">
            {packNotes.map((it, idx) => (
              <li key={`pack-note-${idx}`}>
                <span className="font-semibold text-ink-900">{it.name}:</span> {it.packNote}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-3 px-4">
        <h2 className="text-lg font-bold text-ink-900">
          {plansAreIdentical
            ? hi
              ? "आपके लिए सबसे अच्छा तरीका"
              : "The best way for you"
            : hi
              ? "दवा कैसे लें, चुनें"
              : "Choose how to get your medicine"}
        </h2>

        <div
          role="radiogroup"
          aria-label={hi ? "दवा लेने का तरीका" : "How to get your medicine"}
          className="grid gap-3"
        >
          {/* Cheapest: walk in yourself */}
          {!plansAreIdentical && (
            <div
              role="radio"
              aria-checked={isCheapest}
              tabIndex={0}
              onClick={() => onSelectPlan?.("cheapest")}
              onKeyDown={selectOnKey("cheapest")}
              className={optionCls(isCheapest, "free")}
            >
              <div className="flex items-start gap-3">
                <Radio on={isCheapest} tone="free" />
                <div className="min-w-0 flex-1">
                  <div className="text-[17px] font-extrabold leading-tight text-ink-900">
                    {hi ? "सबसे सस्ता" : "Cheapest"}
                  </div>
                  <p className="mt-0.5 text-[15px] text-ink-600">
                    {p1GovtCount > 0
                      ? hi
                        ? "सरकारी अस्पताल (मुफ़्त) + जन औषधि"
                        : "Govt hospital (free) + Jan Aushadhi"
                      : p1ChemistCount > 0
                        ? hi
                          ? "पास की दुकान पर सस्ता ब्रांड"
                          : "Cheaper brand at a nearby chemist"
                        : hi
                          ? "सरकारी अस्पताल (मुफ़्त) + जन औषधि"
                          : "Govt hospital (free) + Jan Aushadhi"}
                  </p>
                </div>
                <PriceBlock
                  total={cheapestTotal}
                  comparable={cheapestRetailComparable}
                  savings={p1Savings}
                  pct={p1SavingsPct}
                  tone="free"
                />
              </div>

              <ul className="mt-3 space-y-2 text-[15px] text-ink-700">
                {p1GovtCount > 0 && (
                  <li className="flex items-center gap-2">
                    <Hospital size={18} className="shrink-0 text-free-700" aria-hidden="true" />
                    {hi
                      ? `${p1GovtCount} दवा सरकारी अस्पताल में मुफ़्त`
                      : `${p1GovtCount} free at a govt hospital`}
                  </li>
                )}
                {p1JaCount > 0 && (
                  <li className="flex items-center gap-2">
                    <Pill size={18} className="shrink-0 text-brand-700" aria-hidden="true" />
                    {hi
                      ? `${p1JaCount} दवा जन औषधि केंद्र से`
                      : `${p1JaCount} from a Jan Aushadhi Kendra`}
                  </li>
                )}
                {p1ChemistCount > 0 && (
                  <li className="flex items-center gap-2">
                    <Tablets size={18} className="shrink-0 text-ink-600" aria-hidden="true" />
                    {hi
                      ? `${p1ChemistCount} दवा पास की केमिस्ट दुकान से`
                      : `${p1ChemistCount} from a nearby chemist`}
                  </li>
                )}
              </ul>

              <p className="mt-3 flex items-start gap-2 text-sm text-ink-600">
                <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  {p1GovtCount > 0
                    ? hi
                      ? "अस्पताल में दवा पहले से नहीं रखवाई जा सकती। सीधे जाकर पूछें।"
                      : "Hospitals can't keep medicine for you. Walk in and ask."
                    : p1ChemistCount > 0
                      ? hi
                        ? "सस्ता ब्रांड हर दुकान पर नहीं मिलता। दाम 2024 के अनुमान हैं।"
                        : "Cheaper brands vary by shop. Prices are 2024 estimates."
                      : hi
                        ? "यह सबसे कम खर्च वाला तरीका है।"
                        : "This is the lowest cost for your prescription."}
                </span>
              </p>
            </div>
          )}

          {/* Kept for you: store confirms, you get a token */}
          <div
            role="radio"
            aria-checked={isConfirmed}
            tabIndex={0}
            onClick={() => onSelectPlan?.("confirmed")}
            onKeyDown={selectOnKey("confirmed")}
            className={optionCls(isConfirmed, "brand")}
          >
            <div className="flex items-start gap-3">
              <Radio on={isConfirmed} tone="brand" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[17px] font-extrabold leading-tight text-ink-900">
                    {plansAreIdentical
                      ? hi
                        ? "सस्ता और पक्का"
                        : "Cheapest and sure"
                      : hi
                        ? "पक्का, दुकान दवा रखेगी"
                        : "Sure: the store keeps it"}
                  </span>
                  {!plansAreIdentical && !isConfirmed && (
                    <Badge tone="brand">{hi ? "सुझाव" : "Suggested"}</Badge>
                  )}
                </div>
                <p className="mt-0.5 text-[15px] text-ink-600">
                  {hi
                    ? "पास की जन औषधि दुकान से पूछेंगे। हाँ कहने पर आपको टोकन मिलेगा।"
                    : "We ask nearby Jan Aushadhi stores. When one says yes, you get a token."}
                </p>
              </div>
              <PriceBlock
                total={confirmedTotal}
                comparable={confirmedRetailComparable}
                savings={p2Savings}
                pct={p2SavingsPct}
                tone="brand"
              />
            </div>

            <ul className="mt-3 space-y-2 text-[15px] text-ink-700">
              {p2ReservedCount > 0 && (
                <li className="flex items-center gap-2">
                  <Ticket size={18} className="shrink-0 text-brand-700" aria-hidden="true" />
                  {hi
                    ? `${p2ReservedCount} दवा रखवाई जा सकती है`
                    : `${p2ReservedCount} can be kept for you`}
                </li>
              )}
              {p2OtherCount > 0 && (
                <li className="flex items-center gap-2">
                  <Footprints size={18} className="shrink-0 text-ink-600" aria-hidden="true" />
                  {hi
                    ? `${p2OtherCount} दवा सीधे जाकर लेनी होगी`
                    : `${p2OtherCount} walk-in only`}
                </li>
              )}
            </ul>
            {confirmedItems.length > 0 && (
              <p className="mt-2 text-sm text-ink-500">
                {confirmedItems
                  .slice(0, 4)
                  .map((it) => `${it.name}${it.cost != null ? ` ₹${roundMoney(it.cost)}` : ""}`)
                  .join(" · ")}
                {confirmedItems.length > 4 ? " …" : ""}
              </p>
            )}
          </div>
        </div>

        {p2ReservedCount > 0 && (
          <Button variant="secondary" full icon={Ticket} iconRight={ArrowDown} onClick={handleBookClick}>
            {hi
              ? `दवा रखवाएँ (${p2ReservedCount})`
              : `Keep medicine for me (${p2ReservedCount})`}
          </Button>
        )}
      </div>

      {/* Left out of the plan */}
      {(lockedLines.length > 0 || pendingLines.length > 0) && (
        <div className="space-y-2 px-4">
          {lockedLines.length > 0 && (
            <Notice tone="neutral" icon={Lock}>
              {hi
                ? `${lockedLines.length} दवा इसमें शामिल नहीं है। डॉक्टर का लिखा ब्रांड ही लें या डॉक्टर से पूछें।`
                : `${lockedLines.length} medicine${lockedLines.length > 1 ? "s are" : " is"} left out. Keep the brand your doctor wrote, or ask your doctor.`}
            </Notice>
          )}
          {pendingLines.length > 0 && (
            <Notice tone="warn" icon={Clock}>
              {hi
                ? `${pendingLines.length} दवा की पुष्टि बाकी है। चुनने पर यह अपने-आप बदल जाएगा।`
                : `${pendingLines.length} medicine${pendingLines.length > 1 ? "s need" : " needs"} confirming. This updates by itself.`}
            </Notice>
          )}
        </div>
      )}
    </section>
  );
}
