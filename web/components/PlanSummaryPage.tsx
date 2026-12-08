"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { LineResult, SchemeCard } from "@/lib/levels";
import { loadPlanSession, type PlanSessionPayload } from "@/lib/plan-session";
import { useLang, type Lang } from "@/lib/useLang";
import NearbyPlacesPanel from "./NearbyPlacesPanel";
import PrescriptionPickup from "./PrescriptionPickup";
import PrescriptionPlansCard, {
  type SelectedPlanKind,
} from "./PrescriptionPlansCard";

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
  const [copiedSummary, setCopiedSummary] = useState(false);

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

  const carryChecklist = useMemo(() => {
    if (!payload) return [];
    return buildCarryChecklist(payload.lines, payload.schemes, selectedPlan);
  }, [payload, selectedPlan]);

  const esanjeevaniView = useMemo(() => {
    if (!payload) return { show: false, title: "", summary: "", url: "" };
    return resolveESanjeevaniDisplay(payload, lang);
  }, [payload, lang]);

  const speakSummary = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (!payload) return;
    const text = payload.lines
      .filter((l) => l.status === "matched")
      .map((l) => l.voice_hi)
      .join(" ");
    if (!text) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = hi ? "hi-IN" : "en-IN";
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  };

  return (
    <main className="min-h-dvh bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="mx-auto max-w-md px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href={backHref}
              className="rounded-full bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 shrink-0"
            >
              ← {hi ? "वापस" : "Back"}
            </Link>
            <div className="font-bold text-sm text-slate-900 truncate">
              {hi ? "आपका बचत प्लान" : "Your Savings Plan"}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {payload && (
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

        {payload && (
          <>
            {/* 1. Interactive Two-Plan Summary (tap either plan to update checklist) */}
            <PrescriptionPlansCard
              lines={payload.lines}
              lang={lang}
              selectedPlan={selectedPlan}
              onSelectPlan={setSelectedPlan}
            />

            {/* 2. Plan-Specific "What to Carry" Checklist with Covered Scheme in Brackets */}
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
                          ? "चुने गए प्लान के अनुसार: पक्का प्लान (DK टोकन)"
                          : "Tailored for your selected plan: Confirmed Pickup Plan (DK Token)"
                        : hi
                          ? "चुने गए प्लान के अनुसार: सबसे सस्ता प्लान"
                          : "Tailored for your selected plan: Cheapest Possible Plan"}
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

            <PrescriptionPickup key={payload.read_id} lines={payload.lines} lang={lang} />
            <NearbyPlacesPanel lines={payload.lines} lang={lang} />

            {/* 4. Verified Medicines Recap */}
            <section className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  ✓ {hi ? "पुष्ट की गई दवाएँ" : "Confirmed Medicines"} (
                  {payload.lines.length})
                </h2>
                <Link
                  href={backHref}
                  className="text-[11px] font-semibold text-teal-800 underline"
                >
                  {hi ? "दवा बदलें" : "Edit medicines"}
                </Link>
              </div>
              <ul className="divide-y divide-slate-100 text-xs">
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
            </section>

            {/* 5. Graceful e-Sanjeevani Free Doctor Consult (only shown with real summary) */}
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
          </>
        )}
      </div>
    </main>
  );
}
