"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { LineResult, SchemeCard } from "@/lib/levels";
import { loadPlanSession, type PlanSessionPayload } from "@/lib/plan-session";
import type {
  VoiceNearbyHints,
  VoicePickupSummary,
} from "@/lib/plan-voice";
import { useLang, type Lang } from "@/lib/useLang";
import NearbyPlacesPanel from "./NearbyPlacesPanel";
import PlanVoiceGuide from "./PlanVoiceGuide";
import PrescriptionPickup from "./PrescriptionPickup";
import PrescriptionPlansCard, {
  type SelectedPlanKind,
} from "./PrescriptionPlansCard";

type WizardStep = "choose" | "book" | "guide";

interface CarryChecklistItem {
  id: string;
  icon: string;
  title_en: string;
  title_hi: string;
  detail_en: string;
  detail_hi: string;
  scheme_en: string;
  scheme_hi: string;
  medicines: string[];
  mandatory?: boolean;
}

function lineLabel(l: LineResult): string {
  return (
    l.medicine?.prescribed_brand?.name ||
    l.medicine?.display_en ||
    l.read_as ||
    l.input_text ||
    "Medicine"
  );
}

function buildCarryChecklist(
  lines: LineResult[],
  schemes: SchemeCard[],
  selectedPlan: SelectedPlanKind
): CarryChecklistItem[] {
  const items: CarryChecklistItem[] = [];
  const matched = lines.filter((l) => l.status === "matched" && !l.flags.locked);
  const lockedOrUnsure = lines.filter(
    (l) =>
      l.flags.locked || l.status === "unsure" || l.status === "not_found"
  );

  const exactL1Lines = matched.filter(
    (l) => l.levels?.L1_free_govt?.kind === "exact"
  );
  const holdableL2Lines = matched.filter(
    (l) => l.levels?.L2_jan_aushadhi?.hold_allowed
  );
  const anyL2Lines = matched.filter((l) => Boolean(l.levels?.L2_jan_aushadhi));
  const scheduleHLines = matched.filter(
    (l) =>
      l.flags.rx_schedule === "H" ||
      l.flags.rx_schedule === "H1" ||
      Boolean(l.levels?.L2_jan_aushadhi?.token_note_en)
  );
  const l3CheaperLines = matched.filter(
    (l) => (l.levels?.L3_cheaper_brand?.brands?.length || 0) > 0
  );

  const hasExactL1 = exactL1Lines.length > 0;
  const hasHoldableL2 = holdableL2Lines.length > 0;
  const hasAnyL2 = anyL2Lines.length > 0;
  const hasScheduleH = scheduleHLines.length > 0;
  const hasL3Cheaper = l3CheaperLines.length > 0;

  if (selectedPlan === "confirmed") {
    // Plan 2: Confirmed Pickup Plan (PMBJP Jan Aushadhi Hold Token)
    if (hasHoldableL2) {
      items.push({
        id: "dk-token",
        icon: "🎟️",
        title_en: "Your DK-XXXX pickup tokens (screenshot or phone screen)",
        title_hi: "आपका DK-XXXX टोकन (स्क्रीनशॉट या फ़ोन स्क्रीन पर)",
        detail_en:
          "Show each token at the pharmacy listed with it. The pickup deadline appears with the token.",
        detail_hi:
          "हर टोकन पर लिखी दुकान में उसे दिखाएँ। दवा लेने का समय टोकन के साथ दिया गया है।",
        scheme_en: "PMBJP — Pradhan Mantri Bhartiya Janaushadhi Pariyojana",
        scheme_hi: "PMBJP — प्रधानमंत्री भारतीय जनऔषधि परियोजना",
        medicines: holdableL2Lines.map(lineLabel),
        mandatory: true,
      });
    }

    if (hasAnyL2) {
      items.push({
        id: "rx-original-ja",
        icon: "📋",
        title_en: hasScheduleH
          ? "Doctor's original prescription (Mandatory for Schedule H/H1)"
          : "Doctor's prescription / photo of prescription",
        title_hi: hasScheduleH
          ? "डॉक्टर की असली पर्ची (Schedule H/H1 दवा के लिए अनिवार्य)"
          : "डॉक्टर की पर्ची या पर्ची की फ़ोटो",
        detail_en: hasScheduleH
          ? "Your list includes prescription-only (Schedule H/H1) medicine. The pharmacist must verify the original prescription before dispensing."
          : "Carry your prescription to confirm exact dosage (mg/mcg) at the Jan Aushadhi counter.",
        detail_hi: hasScheduleH
          ? "आपकी सूची में Schedule H/H1 दवा शामिल है। दुकानदार असली पर्ची देखे बिना दवा नहीं दे सकते।"
          : "सही ताकत (mg/mcg) मिलाने के लिए डॉक्टर की पर्ची साथ रखें।",
        scheme_en: hasScheduleH
          ? "PMBJP — Jan Aushadhi · Schedule H Prescription Rule"
          : "PMBJP — Pradhan Mantri Bhartiya Janaushadhi Pariyojana",
        scheme_hi: hasScheduleH
          ? "PMBJP — जन औषधि · Schedule H पर्ची नियम"
          : "PMBJP — प्रधानमंत्री भारतीय जनऔषधि परियोजना",
        medicines: (hasScheduleH ? scheduleHLines : anyL2Lines).map(lineLabel),
        mandatory: hasScheduleH,
      });

      items.push({
        id: "payment-ja",
        icon: "💳",
        title_en: "Cash or UPI for discounted Jan Aushadhi payment",
        title_hi: "जन औषधि के कम दाम के लिए नकद या UPI",
        detail_en:
          "Pay directly at the Jan Aushadhi Kendra counter after checking expiry dates and generic salt names.",
        detail_hi:
          "दवा की एक्सपायरी और साल्ट जाँचकर सीधे जन औषधि काउंटर पर भुगतान करें।",
        scheme_en: "PMBJP — Jan Aushadhi Subsidised Pricing",
        scheme_hi: "PMBJP — जन औषधि सस्ती दर योजना",
        medicines: anyL2Lines.map(lineLabel),
      });
    }

    // If any matched item has NO L2 (must be collected via L1 or L3)
    const walkInL1OnlyLines = matched.filter(
      (l) => !l.levels?.L2_jan_aushadhi && l.levels?.L1_free_govt?.kind === "exact"
    );
    if (walkInL1OnlyLines.length > 0) {
      items.push({
        id: "govt-walkin",
        icon: "🏥",
        title_en: "Aadhaar card or mobile number + OPD slip for free govt medicines",
        title_hi: "मुफ़्त सरकारी दवा के लिए आधार कार्ड / मोबाइल नंबर और OPD पर्ची",
        detail_en:
          "Some medicines on your list are free at UP govt hospitals (DH/CHC/PHC) and not on Jan Aushadhi.",
        detail_hi:
          "आपकी सूची की कुछ दवाएँ यूपी सरकारी अस्पताल (DH/CHC/PHC) में मुफ़्त उपलब्ध हैं।",
        scheme_en: "NHM Free Drugs Initiative — UP Essential Drug List",
        scheme_hi: "NHM मुफ़्त दवा योजना — उत्तर प्रदेश आवश्यक दवा सूची",
        medicines: walkInL1OnlyLines.map(lineLabel),
      });
    }
  } else {
    // Plan 1: Cheapest Possible Plan (Govt Hospital Free L1 + Jan Aushadhi / Cheaper Brand)
    if (hasExactL1) {
      items.push({
        id: "govt-opd-aadhaar",
        icon: "🪪",
        title_en: "Aadhaar card (or mobile number) + Doctor's prescription / OPD slip",
        title_hi: "आधार कार्ड (या मोबाइल नंबर) + डॉक्टर की पर्ची / OPD स्लिप",
        detail_en:
          "Required at the UP government hospital (DH / CHC / PHC) counter to register OPD and collect free ₹0 medicines.",
        detail_hi:
          "यूपी सरकारी अस्पताल (DH / CHC / PHC) में OPD पर्ची बनवाने और ₹0 मुफ़्त दवा लेने के लिए ज़रूरी है।",
        scheme_en: "NHM Free Drugs Service Initiative — UP Govt EDL",
        scheme_hi: "NHM मुफ़्त दवा सेवा पहल — यूपी सरकारी अस्पताल",
        medicines: exactL1Lines.map(lineLabel),
        mandatory: true,
      });
    }

    if (hasAnyL2) {
      const nonFreeL2Lines = anyL2Lines.filter(
        (l) => l.levels?.L1_free_govt?.kind !== "exact"
      );
      items.push({
        id: "ja-carry-p1",
        icon: "📋",
        title_en: hasScheduleH
          ? "Original prescription (Mandatory for Schedule H/H1) + Jan Aushadhi Drug Code"
          : "Prescription + Jan Aushadhi Drug Code (on phone screen)",
        title_hi: hasScheduleH
          ? "असली पर्ची (Schedule H/H1 के लिए अनिवार्य) + जन औषधि कोड"
          : "पर्ची + जन औषधि दवा कोड (फ़ोन स्क्रीन पर)",
        detail_en:
          "For remaining medicines not free at the govt hospital, show the Jan Aushadhi drug code at the nearest Kendra.",
        detail_hi:
          "जो दवाएँ सरकारी अस्पताल में मुफ़्त नहीं हैं, उनके लिए पास के जन औषधि केंद्र पर दवा कोड दिखाएँ।",
        scheme_en: "PMBJP — Pradhan Mantri Bhartiya Janaushadhi Pariyojana",
        scheme_hi: "PMBJP — प्रधानमंत्री भारतीय जनऔषधि परियोजना",
        medicines: (nonFreeL2Lines.length > 0 ? nonFreeL2Lines : anyL2Lines).map(
          lineLabel
        ),
        mandatory: hasScheduleH,
      });
    }

    if (hasL3Cheaper) {
      items.push({
        id: "l3-chemist",
        icon: "💊",
        title_en: "Cheaper identical brand names on your phone + original prescription",
        title_hi: "सस्ते समान ब्रांड के नाम (फ़ोन पर) + असली पर्ची",
        detail_en:
          "Ask the local chemist for the listed cheaper same-salt brand and verify MRP stays within the NPPA ceiling.",
        detail_hi:
          "स्थानीय केमिस्ट से सूची में दिए सस्ते समान ब्रांड माँगें और दाम की जाँच करें।",
        scheme_en: "NPPA / DPCO Essential Medicine Price Ceiling",
        scheme_hi: "NPPA / DPCO सरकारी अधिकतम मूल्य सीमा",
        medicines: l3CheaperLines.map(lineLabel),
      });
    }
  }

  // Add any extra DB-triggered government schemes (e.g., NTEP, NACP, NPPA, PM-JAY)
  // Scope medicines strictly to the specific line(s) that triggered each scheme!
  const NTEP_SALTS = [
    "isoniazid", "rifampicin", "pyrazinamide", "ethambutol", "rifapentine",
    "bedaquiline", "delamanid", "pretomanid", "cycloserine", "ethionamide",
  ];
  const NACP_SALTS = [
    "tenofovir", "lamivudine", "dolutegravir", "efavirenz", "zidovudine",
    "nevirapine", "abacavir", "atazanavir", "lopinavir", "ritonavir",
    "darunavir", "raltegravir",
  ];
  for (const sc of schemes) {
    const key = sc.scheme.toLowerCase();
    if (key.includes("nhm") || key.includes("pmbjp") || key.includes("jan aushadhi")) {
      continue; // Already covered explicitly above with detailed steps
    }
    let triggeredMeds: string[] = [];
    if (key === "ntep") {
      triggeredMeds = matched
        .filter((l) => {
          const sk = (l.medicine?.salt_key || "").toLowerCase();
          return NTEP_SALTS.some((s) => sk.includes(s));
        })
        .map(lineLabel);
    } else if (key === "nacp") {
      triggeredMeds = matched
        .filter((l) => {
          const sk = (l.medicine?.salt_key || "").toLowerCase();
          return NACP_SALTS.some((s) => sk.includes(s));
        })
        .map(lineLabel);
    } else if (key === "nppa") {
      triggeredMeds = matched
        .filter((l) => Boolean(l.levels?.nppa))
        .map(lineLabel);
    } else {
      triggeredMeds = matched.map(lineLabel);
    }
    if (triggeredMeds.length === 0) continue;
    items.push({
      id: `scheme-${sc.scheme}`,
      icon: "🏛️",
      title_en: sc.carry_en || sc.message_en,
      title_hi: sc.carry_hi || sc.message_hi,
      detail_en: sc.message_en,
      detail_hi: sc.message_hi,
      scheme_en: sc.scheme.toUpperCase(),
      scheme_hi: sc.scheme.toUpperCase(),
      medicines: triggeredMeds,
    });
  }

  // If any locked / unsure / not_found medicines exist -> e-Sanjeevani consult reminder
  if (lockedOrUnsure.length > 0) {
    items.push({
      id: "esanjeevani-carry",
      icon: "🩺",
      title_en: "Keep prescribed brand for locked medicines & consult free govt doctor",
      title_hi: "खास/लॉक दवाओं का लिखा हुआ ब्रांड ही लें और मुफ़्त सरकारी डॉक्टर से पूछें",
      detail_en:
        "Show the e-Sanjeevani summary below during your free tele-consultation before changing any restricted medicine.",
      detail_hi:
        "किसी भी लॉक की गई दवा को बदलने से पहले नीचे दिया सारांश ई-संजीवनी के मुफ़्त सरकारी डॉक्टर को दिखाएँ।",
      scheme_en: "e-Sanjeevani — National Telemedicine Service, MoHFW",
      scheme_hi: "ई-संजीवनी — राष्ट्रीय टेलीमेडिसिन सेवा, भारत सरकार",
      medicines: lockedOrUnsure.map(lineLabel),
      mandatory: true,
    });
  }

  return items;
}

function resolveESanjeevaniDisplay(
  payload: PlanSessionPayload,
  lang: Lang
): { show: boolean; title: string; summary: string; url: string } {
  const lockedLines = payload.lines.filter((l) => l.flags.locked);
  const unresolvedLines = payload.lines.filter(
    (l) => l.status === "unsure" || l.status === "not_found"
  );
  const needsConsult = lockedLines.length > 0 || unresolvedLines.length > 0;

  const existingEn = (payload.esanjeevani?.summary_en || "").trim();
  const existingHi = (payload.esanjeevani?.summary_hi || "").trim();

  if (!needsConsult && !existingEn && !existingHi) {
    return { show: false, title: "", summary: "", url: "" };
  }

  const lockedDetailsEn = lockedLines.map((l) => {
    const name = l.medicine?.prescribed_brand?.name || l.medicine?.display_en || l.read_as || "Restricted medicine";
    const reason =
      l.flags.banned_fdc
        ? "CDSCO banned combination"
        : l.flags.rx_schedule === "X"
          ? "Schedule X controlled medicine"
          : "high-risk narrow therapeutic index medicine (brand change needs doctor approval)";
    return `${name} (${reason})`;
  });
  const lockedDetailsHi = lockedLines.map((l) => {
    const name = l.medicine?.prescribed_brand?.name || l.medicine?.display_hi || l.read_as || "लॉक दवा";
    const reason =
      l.flags.banned_fdc
        ? "भारत सरकार द्वारा प्रतिबंधित मिश्रण"
        : l.flags.rx_schedule === "X"
          ? "शेड्यूल X नियंत्रित दवा"
          : "संवेदनशील दवा (डॉक्टर की सलाह बिना ब्रांड न बदलें)";
    return `${name} (${reason})`;
  });

  const unresolvedNames = unresolvedLines.map(
    (l) => l.read_as || l.input_text || (lang === "hi" ? "अस्पष्ट दवा" : "Unclear medicine")
  );
  const allMatchedNames = payload.lines
    .filter((l) => l.status === "matched" && !l.flags.locked)
    .map((l) => l.medicine?.prescribed_brand?.name || l.medicine?.display_en || l.read_as)
    .filter(Boolean);

  const builtEn = [
    "Doctor consultation note (DavaKavach):",
    lockedDetailsEn.length > 0 ? `• Needs doctor approval before any switch: ${lockedDetailsEn.join("; ")}.` : "",
    unresolvedNames.length > 0 ? `• Needs prescription verification: ${unresolvedNames.join(", ")}.` : "",
    allMatchedNames.length > 0 ? `• Other medicines on this prescription: ${allMatchedNames.join(", ")}.` : "",
    "Question: Can I safely use a government / Jan Aushadhi same-salt generic for the above, or should I continue the exact prescribed brand?",
  ]
    .filter(Boolean)
    .join(" ");

  const builtHi = [
    "डॉक्टर के लिए संक्षिप्त नोट (दवा-कवच):",
    lockedDetailsHi.length > 0 ? `• बिना डॉक्टर की सलाह ब्रांड न बदलें: ${lockedDetailsHi.join("; ")}।` : "",
    unresolvedNames.length > 0 ? `• पर्ची से साफ़ पहचान नहीं हो सकी: ${unresolvedNames.join(", ")}।` : "",
    allMatchedNames.length > 0 ? `• पर्ची की अन्य दवाएँ: ${allMatchedNames.join(", ")}।` : "",
    "सवाल: क्या मैं इनके लिए सरकारी / जन औषधि जेनेरिक दवा सुरक्षित रूप से ले सकता/सकती हूँ, या लिखा हुआ ब्रांड ही जारी रखूँ?",
  ]
    .filter(Boolean)
    .join(" ");

  const hi = lang === "hi";
  const hasLines = payload.lines.length > 0;
  const summary = hasLines ? (hi ? builtHi : builtEn) : hi ? existingHi || builtHi : existingEn || builtEn;
  if (!summary) return { show: false, title: "", summary: "", url: "" };

  return {
    show: true,
    title: hi
      ? payload.esanjeevani?.title_hi || "मुफ़्त सरकारी डॉक्टर सलाह (ई-संजीवनी)"
      : payload.esanjeevani?.title_en || "Free Govt Doctor Consult (e-Sanjeevani)",
    summary,
    url: payload.esanjeevani?.url || "https://esanjeevani.mohfw.gov.in/",
  };
}

export default function PlanSummaryPage() {
  const [lang, setLang] = useLang("hi");
  const [payload, setPayload] = useState<PlanSessionPayload | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<SelectedPlanKind>("confirmed");
  const [step, setStep] = useState<WizardStep>("choose");
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [showMedRecap, setShowMedRecap] = useState(false);
  const [pickupSummary, setPickupSummary] = useState<VoicePickupSummary>({
    holds: [],
    missedMedicines: [],
    hasSearch: false,
  });
  const [nearbyHints, setNearbyHints] = useState<VoiceNearbyHints>({});
  const [voicePlaySignal, setVoicePlaySignal] = useState(0);

  useEffect(() => {
    const data = loadPlanSession();
    setPayload(data);
    if (data) {
      const hasHoldable = data.lines.some(
        (l) =>
          l.status === "matched" &&
          !l.flags.locked &&
          l.levels?.L2_jan_aushadhi?.hold_allowed
      );
      setSelectedPlan(hasHoldable ? "confirmed" : "cheapest");
    }
    setLoaded(true);
  }, []);

  const hi = lang === "hi";
  const backHref = payload?.source === "scan" ? "/scan" : "/voice";

  const hasHoldableL2 = useMemo(
    () =>
      Boolean(
        payload?.lines.some(
          (l) =>
            l.status === "matched" &&
            !l.flags.locked &&
            l.levels?.L2_jan_aushadhi?.hold_allowed
        )
      ),
    [payload]
  );

  const activeHolds = useMemo(
    () => pickupSummary.holds.filter((h) => h.status === "active" && h.medicines.length > 0),
    [pickupSummary.holds]
  );

  const carryChecklist = useMemo(() => {
    if (!payload) return [];
    return buildCarryChecklist(payload.lines, payload.schemes, selectedPlan);
  }, [payload, selectedPlan]);

  const esanjeevaniView = useMemo(() => {
    if (!payload) return { show: false, title: "", summary: "", url: "" };
    return resolveESanjeevaniDisplay(payload, lang);
  }, [payload, lang]);

  const goStep = (next: WizardStep) => {
    setStep(next);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleContinueFromPlan = () => {
    if (selectedPlan === "confirmed" && hasHoldableL2) {
      goStep("book");
    } else {
      goStep("guide");
    }
  };

  const handleHeaderBack = () => {
    if (step === "guide") {
      goStep(selectedPlan === "confirmed" && hasHoldableL2 ? "book" : "choose");
    } else if (step === "book") {
      goStep("choose");
    }
  };

  const speakSummary = () => {
    if (step !== "guide") {
      setStep("guide");
      window.setTimeout(() => setVoicePlaySignal((n) => n + 1), 80);
      return;
    }
    setVoicePlaySignal((n) => n + 1);
    if (typeof document !== "undefined") {
      document.getElementById("ai-voice-guide")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  };

  const headerTitle =
    step === "choose"
      ? hi
        ? "1. बचत प्लान चुनें"
        : "1. Choose Savings Plan"
      : step === "book"
        ? hi
          ? "2. दुकान व टोकन बुक करें"
          : "2. Book Pickup Token"
        : hi
          ? "आपकी वॉइस गाइड"
          : "Your Voice Guide";

  const showBookTab = selectedPlan === "confirmed" && hasHoldableL2;

  return (
    <main className="min-h-dvh bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="mx-auto max-w-md px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {step === "choose" ? (
              <Link
                href={backHref}
                className="rounded-full bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 shrink-0"
              >
                ← {hi ? "वापस" : "Back"}
              </Link>
            ) : (
              <button
                type="button"
                onClick={handleHeaderBack}
                className="rounded-full bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 shrink-0"
              >
                ← {hi ? "वापस" : "Back"}
              </button>
            )}
            <div className="font-bold text-sm text-slate-900 truncate">
              {headerTitle}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {payload && step === "guide" && (
              <button
                type="button"
                onClick={speakSummary}
                className="rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800"
              >
                🔊 {hi ? "सुनें" : "Listen"}
              </button>
            )}
            <div className="inline-flex rounded-full border border-slate-300 bg-slate-100 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setLang("hi")}
                className={`rounded-full px-2 py-0.5 ${
                  hi ? "bg-teal-700 text-white" : "text-slate-700"
                }`}
              >
                हिंदी
              </button>
              <button
                type="button"
                onClick={() => setLang("en")}
                className={`rounded-full px-2 py-0.5 ${
                  !hi ? "bg-teal-700 text-white" : "text-slate-700"
                }`}
              >
                EN
              </button>
            </div>
          </div>
        </div>

        {/* Clean Step Indicator Bar */}
        {payload && (
          <nav
            aria-label={hi ? "योजना के चरण" : "Plan steps"}
            className="mx-auto max-w-md px-4 pb-2.5 flex items-center gap-1.5 text-[11px] font-bold"
          >
            <button
              type="button"
              onClick={() => goStep("choose")}
              className={`flex-1 rounded-full py-1 px-2 text-center transition ${
                step === "choose"
                  ? "bg-teal-700 text-white"
                  : "bg-teal-50 text-teal-800 hover:bg-teal-100"
              }`}
            >
              1. {hi ? "प्लान" : "Plan"}
            </button>
            {showBookTab && (
              <button
                type="button"
                onClick={() => goStep("book")}
                className={`flex-1 rounded-full py-1 px-2 text-center transition ${
                  step === "book"
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                2. {hi ? "टोकन" : "Tokens"}
                {activeHolds.length > 0 ? ` (${activeHolds.length})` : ""}
              </button>
            )}
            <button
              type="button"
              onClick={() => goStep("guide")}
              className={`flex-1 rounded-full py-1 px-2 text-center transition ${
                step === "guide"
                  ? "bg-teal-700 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {showBookTab ? "3." : "2."} {hi ? "वॉइस गाइड" : "Voice Guide"}
            </button>
          </nav>
        )}
      </header>

      <div className="mx-auto w-full max-w-md flex-1 px-4 py-5 space-y-4">
        {loaded && !payload && (
          <div className="rounded-3xl bg-white border border-slate-200 p-6 text-center space-y-4">
            <div className="text-3xl">💊</div>
            <h1 className="text-lg font-extrabold text-slate-900">
              {hi
                ? "अभी कोई पर्ची चुनी नहीं गई है"
                : "No prescription selected yet"}
            </h1>
            <p className="text-xs text-slate-600">
              {hi
                ? "बचत प्लान और टोकन पाने के लिए पहले पर्ची स्कैन करें या दवाओं के नाम बताएँ।"
                : "Scan a prescription or enter your medicines first to generate your savings plan and reserve a hold token."}
            </p>
            <div className="grid gap-2.5 pt-1">
              <Link
                href="/scan"
                className="rounded-2xl bg-teal-700 text-white py-3 px-4 text-sm font-bold"
              >
                📷 {hi ? "पर्ची स्कैन करें" : "Scan Prescription"}
              </Link>
              <Link
                href="/voice"
                className="rounded-2xl bg-white border border-slate-300 text-slate-900 py-3 px-4 text-sm font-bold"
              >
                🎤 {hi ? "बोलकर या लिखकर बताएँ" : "Speak or Type Medicines"}
              </Link>
            </div>
          </div>
        )}

        {/* STEP 1: SAVINGS PLAN COMPARISON + E-SANJEEVANI DROPOFF */}
        {payload && step === "choose" && (
          <>
            <PrescriptionPlansCard
              lines={payload.lines}
              lang={lang}
              selectedPlan={selectedPlan}
              onSelectPlan={setSelectedPlan}
            />

            {/* Primary CTA for the selected plan */}
            <button
              type="button"
              onClick={handleContinueFromPlan}
              className="w-full rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white font-extrabold text-sm py-3.5 px-4 shadow-sm transition"
            >
              {selectedPlan === "confirmed" && hasHoldableL2
                ? hi
                  ? "आगे बढ़ें: पास की दुकान खोजें व टोकन बुक करें →"
                  : "Continue: Find Pharmacy & Book Token →"
                : hi
                  ? "आगे बढ़ें: AI वॉइस गाइड व चेकलिस्ट देखें →"
                  : "Continue: View AI Voice Guide & Checklist →"}
            </button>

            {/* e-Sanjeevani Free Doctor Consult dropoff (shown when locked/unsure medicines exist) */}
            {esanjeevaniView.show && (
              <section className="rounded-2xl bg-sky-50 border border-sky-200 p-4 space-y-2.5 text-xs text-sky-950">
                <div className="space-y-0.5">
                  <div className="font-bold text-sm">
                    🩺 {esanjeevaniView.title}
                  </div>
                  <div className="text-[11px] font-semibold text-sky-800">
                    ({hi
                      ? "ई-संजीवनी — राष्ट्रीय टेलीमेडिसिन सेवा, भारत सरकार"
                      : "e-Sanjeevani — National Telemedicine Service, MoHFW"})
                  </div>
                </div>
                <p className="bg-white rounded-xl p-3 border border-sky-200/80 text-xs text-slate-800 leading-relaxed">
                  {esanjeevaniView.summary}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={esanjeevaniView.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-xl bg-sky-700 hover:bg-sky-800 text-white px-3.5 py-2 font-semibold text-xs"
                  >
                    {hi ? "ई-संजीवनी खोलें ↗" : "Open e-Sanjeevani ↗"}
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(esanjeevaniView.summary);
                      setCopiedSummary(true);
                      window.setTimeout(() => setCopiedSummary(false), 2000);
                    }}
                    className="rounded-xl bg-white border border-sky-300 px-3 py-2 font-semibold text-xs text-sky-900"
                  >
                    {copiedSummary
                      ? hi
                        ? "✓ कॉपी हो गया"
                        : "✓ Copied"
                      : hi
                        ? "सारांश कॉपी करें"
                        : "Copy summary"}
                  </button>
                </div>
              </section>
            )}

            {/* Collapsible Confirmed Medicines Recap */}
            <section className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowMedRecap((v) => !v)}
                  className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700"
                >
                  <span>
                    ✓ {hi ? "पुष्ट की गई दवाएँ" : "Confirmed Medicines"} ({payload.lines.length})
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {showMedRecap ? "▲" : "▼"}
                  </span>
                </button>
                <Link
                  href={backHref}
                  className="text-[11px] font-semibold text-teal-800 underline"
                >
                  {hi ? "दवा बदलें" : "Edit medicines"}
                </Link>
              </div>

              {showMedRecap && (
                <ul className="divide-y divide-slate-100 text-xs pt-1">
                  {payload.lines.map((l) => {
                    const name =
                      l.medicine?.prescribed_brand?.name ||
                      l.medicine?.display_en ||
                      l.read_as ||
                      l.input_text ||
                      (hi ? "दवा" : "Medicine");
                    const l1Exact = l.levels?.L1_free_govt?.kind === "exact";
                    const l2 = l.levels?.L2_jan_aushadhi;
                    return (
                      <li
                        key={l.line_no}
                        className="py-2 flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {name}
                          </div>
                          {l.medicine && (
                            <div className="text-[11px] text-slate-500 truncate">
                              {hi ? l.medicine.display_hi : l.medicine.display_en}
                            </div>
                          )}
                        </div>
                        <div className="shrink-0 text-right">
                          {l.flags.locked ? (
                            <span className="inline-block rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px] font-bold">
                              🔒 {hi ? "बदलें नहीं" : "Locked"}
                            </span>
                          ) : l1Exact ? (
                            <span className="inline-block rounded-full bg-emerald-100 text-emerald-900 px-2 py-0.5 text-[10px] font-bold">
                              ₹0 {hi ? "सरकारी" : "Govt"}
                              {l2 ? ` · JA ₹${l2.mrp}` : ""}
                            </span>
                          ) : l2 ? (
                            <span className="inline-block rounded-full bg-teal-100 text-teal-900 px-2 py-0.5 text-[10px] font-bold">
                              JA ₹{l2.mrp}
                            </span>
                          ) : (
                            <span className="inline-block rounded-full bg-slate-100 text-slate-700 px-2 py-0.5 text-[10px] font-semibold">
                              {hi ? l.display.text_hi : l.display.text_en}
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}

        {/* STEP 2: LOCATION & TOKEN BOOKING (JAN AUSHADHI PLAN ONLY) */}
        {payload && step === "book" && (
          <>
            <PrescriptionPickup
              key={payload.read_id}
              lines={payload.lines}
              lang={lang}
              onPickupSummaryChange={setPickupSummary}
            />

            {/* Proceed to Step 3: Voice Summary & Action Guide */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
              {activeHolds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => goStep("guide")}
                  className="w-full rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold text-sm py-3 px-4 shadow-xs transition"
                >
                  ✓{" "}
                  {hi
                    ? `${activeHolds.length} टोकन पक्के हो गए — AI वॉइस गाइड देखें →`
                    : `${activeHolds.length} Token${activeHolds.length > 1 ? "s" : ""} Confirmed — Open AI Voice Guide →`}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => goStep("guide")}
                  className="w-full rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm py-3 px-4 transition"
                >
                  {pickupSummary.hasSearch
                    ? hi
                      ? "आगे बढ़ें: AI वॉइस गाइड व विकल्प देखें →"
                      : "Continue: View AI Voice Guide & Next Steps →"
                    : hi
                      ? "बिना टोकन आगे बढ़ें — AI वॉइस गाइड देखें →"
                      : "Skip Booking — Open AI Voice Guide →"}
                </button>
              )}

              <button
                type="button"
                onClick={() => goStep("choose")}
                className="w-full rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs py-2 px-3"
              >
                ← {hi ? "बचत प्लान बदलें" : "Change Savings Plan"}
              </button>
            </div>
          </>
        )}

        {/* STEP 3: AI VOICE SUMMARY, TOKEN CONFIRMATION / FALLBACK, CHECKLIST & DIRECTIONS */}
        {payload && step === "guide" && (
          <>
            {/* Confirmed Token Summary Banner OR Unconfirmed/Missed Banner */}
            {selectedPlan === "confirmed" && activeHolds.length > 0 && (
              <section className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-emerald-950">
                    🎟️ {hi ? "आपके पक्के टोकन" : "Your Confirmed Tokens"}
                  </h2>
                  <button
                    type="button"
                    onClick={() => goStep("book")}
                    className="text-[11px] font-semibold text-emerald-800 underline"
                  >
                    {hi ? "टोकन विवरण देखें" : "View token details"}
                  </button>
                </div>
                <ul className="space-y-2">
                  {activeHolds.map((h) => (
                    <li
                      key={h.token}
                      className="rounded-xl bg-white border border-emerald-200/80 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{h.storeName}</span>
                        <span className="rounded-full bg-emerald-700 text-white px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide">
                          {h.token}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">
                        {h.medicines.join(", ")}
                      </p>
                    </li>
                  ))}
                </ul>
                {pickupSummary.missedMedicines.length > 0 && (
                  <p className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-950">
                    ⚠️{" "}
                    {hi
                      ? `अभी टोकन नहीं मिला: ${pickupSummary.missedMedicines.join(", ")}। नीचे दिए विकल्प या पास के जन औषधि केंद्र से लें।`
                      : `Not confirmed yet: ${pickupSummary.missedMedicines.join(", ")}. Check another Kendra below or ask a local chemist for the cheaper same-salt brand.`}
                  </p>
                )}
              </section>
            )}

            {selectedPlan === "confirmed" &&
              hasHoldableL2 &&
              activeHolds.length === 0 && (
                <section className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-950 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold">
                      {pickupSummary.hasSearch
                        ? hi
                          ? "अभी कोई टोकन पक्का नहीं हुआ"
                          : "No pickup token confirmed yet"
                        : hi
                          ? "टोकन बुक नहीं किया गया (सीधे जा सकते हैं)"
                          : "No token booked (walk-in mode)"}
                    </div>
                    <p className="text-[11px] text-amber-900 mt-0.5">
                      {hi
                        ? "आप सीधे पास के जन औषधि केंद्र पर दवा कोड दिखा सकते हैं, या वापस जाकर टोकन बुक करें।"
                        : "You can walk into any nearby Jan Aushadhi Kendra with the drug code, or go back to book a token."}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => goStep("book")}
                    className="shrink-0 rounded-xl bg-amber-700 text-white px-3 py-1.5 text-[11px] font-bold"
                  >
                    {hi ? "टोकन बुक करें" : "Book Token"}
                  </button>
                </section>
              )}

            {/* AI Voice Guide (Hindi / English) */}
            <PlanVoiceGuide
              lines={payload.lines}
              schemes={payload.schemes}
              selectedPlan={selectedPlan}
              lang={lang}
              onChangeLang={setLang}
              holds={pickupSummary.holds}
              missedMedicines={pickupSummary.missedMedicines}
              hasSearch={pickupSummary.hasSearch}
              nearby={nearbyHints}
              externalPlaySignal={voicePlaySignal}
            />

            {/* What to Carry Checklist */}
            {carryChecklist.length > 0 && (
              <section
                aria-label={hi ? "साथ क्या ले जाएँ" : "What to carry checklist"}
                className="rounded-2xl bg-white border border-slate-200 shadow-2xs p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-extrabold text-slate-900">
                      🎒{" "}
                      {hi
                        ? "साथ क्या ले जाएँ (चेकलिस्ट)"
                        : "What to Carry Checklist"}
                    </h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {selectedPlan === "confirmed"
                        ? hi
                          ? "पक्का प्लान (जन औषधि टोकन)"
                          : "For your Jan Aushadhi Pickup Plan"
                        : hi
                          ? "सबसे सस्ता प्लान (मुफ़्त सरकारी अस्पताल)"
                          : "For your Cheapest / Free Govt Plan"}
                    </p>
                  </div>
                </div>

                <ul className="space-y-2.5">
                  {carryChecklist.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-start gap-2">
                        <span className="text-base leading-none shrink-0 mt-0.5">
                          {item.icon}
                        </span>
                        <div className="min-w-0 space-y-1">
                          <div className="font-bold text-slate-900 leading-snug">
                            {hi ? item.title_hi : item.title_en}{" "}
                            <span className="font-semibold text-teal-800">
                              ({hi ? item.scheme_hi : item.scheme_en})
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">
                            {hi ? item.detail_hi : item.detail_en}
                          </p>
                          {item.medicines.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 pt-1">
                              <span className="text-[10px] font-semibold text-slate-500">
                                {hi ? "लागू दवा:" : "For:"}
                              </span>
                              {item.medicines.map((m, idx) => (
                                <span
                                  key={`${item.id}-${idx}-${m}`}
                                  className="inline-block rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-800"
                                >
                                  {m}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Nearby Places & Directions */}
            <NearbyPlacesPanel
              lines={payload.lines}
              lang={lang}
              onNearbyChange={setNearbyHints}
            />

            {/* Footer navigation */}
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleHeaderBack}
                className="flex-1 rounded-xl bg-white border border-slate-300 text-slate-800 font-semibold text-xs py-2.5 px-3"
              >
                ←{" "}
                {showBookTab
                  ? hi
                    ? "टोकन पर वापस"
                    : "Back to Tokens"
                  : hi
                    ? "प्लान बदलें"
                    : "Change Plan"}
              </button>
              {showBookTab && (
                <button
                  type="button"
                  onClick={() => goStep("choose")}
                  className="rounded-xl bg-slate-100 text-slate-700 font-semibold text-xs py-2.5 px-3"
                >
                  {hi ? "प्लान बदलें" : "Switch Plan"}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
