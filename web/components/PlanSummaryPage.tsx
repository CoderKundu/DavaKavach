"use client";

import { useEffect, useMemo, useState } from "react";
import {
  WifiOff,
  Camera,
  Check,
  Copy,
  ExternalLink,
  FileText,
  IdCard,
  Landmark,
  Lock,
  MapPin,
  Mic,
  Pill,
  Stethoscope,
  Tablets,
  Ticket,
  Wallet,
} from "lucide-react";
import {
  AppBar,
  Badge,
  BottomBar,
  Button,
  ButtonLink,
  Card,
  Content,
  IconTile,
  Notice,
  Screen,
  SectionTitle,
  cx,
  type Icon,
} from "@/components/ui";
import type { LineResult, SchemeCard } from "@/lib/levels";
import { loadPlanSession, registerPlanOffline, type PlanSessionPayload } from "@/lib/plan-session";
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
        title_en: "Your medicine token (on your phone or a screenshot)",
        title_hi: "आपका दवा टोकन (फ़ोन पर या स्क्रीनशॉट)",
        detail_en:
          "Show each token at the store written on it, before the time shown.",
        detail_hi:
          "हर टोकन उस पर लिखी दुकान में दिखाएँ, दिए गए समय से पहले।",
        scheme_en: "Pradhan Mantri Bhartiya Janaushadhi Pariyojana",
        scheme_hi: "प्रधानमंत्री भारतीय जनऔषधि परियोजना",
        medicines: holdableL2Lines.map(lineLabel),
        mandatory: true,
      });
    }

    if (hasAnyL2) {
      items.push({
        id: "rx-original-ja",
        icon: "📋",
        title_en: hasScheduleH
          ? "Doctor's original prescription (required)"
          : "Doctor's prescription or a photo of it",
        title_hi: hasScheduleH
          ? "डॉक्टर की असली पर्ची (ज़रूरी)"
          : "डॉक्टर की पर्ची या उसकी फ़ोटो",
        detail_en: hasScheduleH
          ? "Some of these medicines are sold only with a prescription. The pharmacist must see the original."
          : "Carry it so the store can match the exact strength (mg).",
        detail_hi: hasScheduleH
          ? "इनमें से कुछ दवाएँ बिना पर्ची नहीं मिलतीं। दुकानदार असली पर्ची देखेंगे।"
          : "सही ताक़त (mg) मिलाने के लिए पर्ची साथ रखें।",
        scheme_en: hasScheduleH
          ? "Jan Aushadhi · prescription rule"
          : "Pradhan Mantri Bhartiya Janaushadhi Pariyojana",
        scheme_hi: hasScheduleH
          ? "जन औषधि · पर्ची का नियम"
          : "प्रधानमंत्री भारतीय जनऔषधि परियोजना",
        medicines: (hasScheduleH ? scheduleHLines : anyL2Lines).map(lineLabel),
        mandatory: hasScheduleH,
      });

      items.push({
        id: "payment-ja",
        icon: "💳",
        title_en: "Cash or UPI to pay",
        title_hi: "पैसे देने के लिए नकद या UPI",
        detail_en:
          "Pay at the Jan Aushadhi counter after checking the expiry date on the pack.",
        detail_hi:
          "पत्ते पर एक्सपायरी तारीख देखकर जन औषधि काउंटर पर पैसे दें।",
        scheme_en: "Jan Aushadhi · low prices",
        scheme_hi: "जन औषधि · कम दाम",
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
        title_en: "Aadhaar card or mobile number, and the hospital OPD slip",
        title_hi: "आधार कार्ड या मोबाइल नंबर, और अस्पताल की OPD पर्ची",
        detail_en:
          "Some medicines on your list are free at UP government hospitals.",
        detail_hi:
          "आपकी सूची की कुछ दवाएँ यूपी के सरकारी अस्पताल में मुफ़्त मिलती हैं।",
        scheme_en: "National Health Mission · free medicines",
        scheme_hi: "राष्ट्रीय स्वास्थ्य मिशन · मुफ़्त दवा",
        medicines: walkInL1OnlyLines.map(lineLabel),
      });
    }
  } else {
    // Plan 1: Cheapest Possible Plan (Govt Hospital Free L1 + Jan Aushadhi / Cheaper Brand)
    if (hasExactL1) {
      items.push({
        id: "govt-opd-aadhaar",
        icon: "🪪",
        title_en: "Aadhaar card (or mobile number) and the doctor's prescription",
        title_hi: "आधार कार्ड (या मोबाइल नंबर) और डॉक्टर की पर्ची",
        detail_en:
          "The government hospital counter needs these to make your OPD slip and give free (₹0) medicine.",
        detail_hi:
          "सरकारी अस्पताल में OPD पर्ची बनवाने और मुफ़्त (₹0) दवा लेने के लिए ज़रूरी है।",
        scheme_en: "National Health Mission · free medicines",
        scheme_hi: "राष्ट्रीय स्वास्थ्य मिशन · मुफ़्त दवा",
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
          ? "Original prescription (required) and the Jan Aushadhi medicine code"
          : "Prescription and the Jan Aushadhi medicine code (on your phone)",
        title_hi: hasScheduleH
          ? "असली पर्ची (ज़रूरी) और जन औषधि दवा कोड"
          : "पर्ची और जन औषधि दवा कोड (फ़ोन पर)",
        detail_en:
          "For medicines that are not free at the hospital, show the code at the nearest Jan Aushadhi Kendra.",
        detail_hi:
          "जो दवाएँ अस्पताल में मुफ़्त नहीं हैं, उनके लिए पास के जन औषधि केंद्र पर दवा कोड दिखाएँ।",
        scheme_en: "Pradhan Mantri Bhartiya Janaushadhi Pariyojana",
        scheme_hi: "प्रधानमंत्री भारतीय जनऔषधि परियोजना",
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
        title_en: "The cheaper brand's name (on your phone) and the original prescription",
        title_hi: "सस्ते ब्रांड का नाम (फ़ोन पर) और असली पर्ची",
        detail_en:
          "Ask the chemist for this cheaper brand of the same medicine. Its price must not be above the government limit.",
        detail_hi:
          "केमिस्ट से उसी दवा का यह सस्ता ब्रांड माँगें। दाम सरकार की तय सीमा से ज़्यादा न हो।",
        scheme_en: "Government price limit",
        scheme_hi: "सरकार की तय दाम सीमा",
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
      scheme_en: schemeName(sc.scheme, "en"),
      scheme_hi: schemeName(sc.scheme, "hi"),
      medicines: triggeredMeds,
    });
  }

  // If any locked / unsure / not_found medicines exist -> e-Sanjeevani consult reminder
  if (lockedOrUnsure.length > 0) {
    items.push({
      id: "esanjeevani-carry",
      icon: "🩺",
      title_en: "Keep the brand your doctor wrote, and ask a free government doctor",
      title_hi: "डॉक्टर का लिखा ब्रांड ही लें, और मुफ़्त सरकारी डॉक्टर से पूछें",
      detail_en:
        "Before changing any of these medicines, show the doctor note below in a free e-Sanjeevani call.",
      detail_hi:
        "इनमें से कोई दवा बदलने से पहले नीचे दिया नोट ई-संजीवनी के मुफ़्त डॉक्टर को दिखाएँ।",
      scheme_en: "e-Sanjeevani · free online doctor",
      scheme_hi: "ई-संजीवनी · मुफ़्त ऑनलाइन डॉक्टर",
      medicines: lockedOrUnsure.map(lineLabel),
      mandatory: true,
    });
  }

  return items;
}

/** Plain names for scheme codes that come from the rules data. */
function schemeName(code: string, lang: Lang): string {
  const key = code.toLowerCase();
  const names: Record<string, [string, string]> = {
    ntep: ["राष्ट्रीय टीबी कार्यक्रम (निक्षय)", "National TB programme (Ni-kshay)"],
    nacp: ["राष्ट्रीय एड्स कार्यक्रम", "National AIDS programme"],
    nppa: ["सरकार की तय दाम सीमा", "Government price limit"],
    pmjay: ["आयुष्मान भारत", "Ayushman Bharat"],
    "pm-jay": ["आयुष्मान भारत", "Ayushman Bharat"],
  };
  const hit = names[key];
  if (hit) return lang === "hi" ? hit[0] : hit[1];
  return code.toUpperCase();
}

const CARRY_ICON: Record<string, Icon> = {
  "dk-token": Ticket,
  "rx-original-ja": FileText,
  "payment-ja": Wallet,
  "govt-walkin": IdCard,
  "govt-opd-aadhaar": IdCard,
  "ja-carry-p1": FileText,
  "l3-chemist": Tablets,
  "esanjeevani-carry": Stethoscope,
};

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
  const [lang] = useLang("hi");
  const [payload, setPayload] = useState<PlanSessionPayload | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<SelectedPlanKind>("confirmed");
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [ticked, setTicked] = useState<string[]>([]);
  const [targetInView, setTargetInView] = useState(false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    registerPlanOffline();
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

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

  // What Listen reads on this screen (Hindi lines come from the rules data).
  const listenText = useMemo(() => {
    if (!payload) return undefined;
    const matched = payload.lines.filter((l) => l.status === "matched");
    const hiText = matched.map((l) => l.voice_hi).filter(Boolean).join(" ");
    const names = matched.map(lineLabel).join(", ");
    const enText = matched.length
      ? `Your savings plan is ready for ${matched.length} medicine${matched.length > 1 ? "s" : ""}: ${names}.`
      : "Your savings plan.";
    return { hi: hiText || "आपका बचत प्लान।", en: enText };
  }, [payload]);

  // The one main action: keep medicine at a Jan Aushadhi store if we can,
  // otherwise show the nearest free hospital / Kendra.
  const canHold = Boolean(
    payload?.lines.some(
      (l) =>
        l.status === "matched" &&
        !l.flags.locked &&
        !l.levels?.locked &&
        l.levels?.L2_jan_aushadhi?.hold_allowed &&
        l.hold_ticket
    )
  );
  const canBrowse = Boolean(
    payload?.lines.some(
      (l) =>
        l.status === "matched" &&
        !l.flags.locked &&
        l.medicine &&
        (l.levels?.L1_free_govt || l.levels?.L2_jan_aushadhi)
    )
  );
  const bottomTarget = canHold ? "pharmacy-pickup" : canBrowse ? "nearby-stores-section" : null;

  // Hide the pinned button once its section is on screen (no double buttons).
  useEffect(() => {
    if (!bottomTarget || typeof IntersectionObserver === "undefined") return;
    const el = document.getElementById(bottomTarget);
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => setTargetInView(entry.isIntersecting),
      { threshold: 0.12 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [bottomTarget, payload]);

  const goTo = (target: string) => {
    if (target === "pharmacy-pickup") setSelectedPlan("confirmed");
    const el = document.getElementById(target);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      if (el.tabIndex >= 0) el.focus({ preventScroll: true });
    }
  };

  return (
    <Screen>
      <AppBar
        back={backHref}
        title={{ hi: "बचत प्लान", en: "Savings plan" }}
        listen={listenText}
      />

      <Content bottomBar={Boolean(payload && bottomTarget)}>
        {offline && payload && (
          <Notice tone="warn" icon={WifiOff} title={hi ? "इंटरनेट नहीं है" : "No internet"}>
            {hi
              ? `यह आपका पिछला प्लान है (${new Date(payload.savedAt).toLocaleString("hi-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })})। दुकान से पूछने के लिए इंटरनेट चाहिए।`
              : `This is your last saved plan (${new Date(payload.savedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}). Asking stores needs internet.`}
          </Notice>
        )}
        {loaded && !payload && (
          <Card className="space-y-4 px-5 py-8 text-center">
            <IconTile icon={Pill} tone="brand" size="lg" className="mx-auto" />
            <h1 className="text-xl font-extrabold text-ink-900">
              {hi ? "अभी कोई पर्ची नहीं चुनी गई" : "No prescription yet"}
            </h1>
            <p className="text-ink-600">
              {hi
                ? "बचत प्लान के लिए पहले पर्ची की फ़ोटो लें या दवा का नाम बताएँ।"
                : "Take a prescription photo or tell us the medicine name to see your savings plan."}
            </p>
            <div className="grid gap-2.5 pt-1">
              <ButtonLink href="/scan" size="lg" full icon={Camera}>
                {hi ? "पर्ची की फ़ोटो लें" : "Take a photo"}
              </ButtonLink>
              <ButtonLink href="/voice" variant="secondary" full icon={Mic}>
                {hi ? "बोलकर या लिखकर बताएँ" : "Speak or type the name"}
              </ButtonLink>
            </div>
          </Card>
        )}

        {payload && (
          <>
            {/* 1. Savings + choose how to get the medicine */}
            <PrescriptionPlansCard
              lines={payload.lines}
              lang={lang}
              selectedPlan={selectedPlan}
              onSelectPlan={setSelectedPlan}
            />

            {/* 2. What to carry, for the chosen way */}
            {carryChecklist.length > 0 && (
              <section aria-labelledby="carry-h" className="space-y-2.5">
                <SectionTitle
                  action={
                    <span className="tabular text-[15px] font-semibold text-ink-500">
                      {ticked.filter((t) => carryChecklist.some((c) => c.id === t)).length}/{carryChecklist.length}
                    </span>
                  }
                >
                  <span id="carry-h">{hi ? "साथ क्या ले जाएँ" : "What to carry"}</span>
                </SectionTitle>
                <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-white shadow-card">
                  {carryChecklist.map((item) => {
                    const done = ticked.includes(item.id);
                    const ItemIcon = CARRY_ICON[item.id] ?? Landmark;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={done}
                          onClick={() =>
                            setTicked((prev) =>
                              prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id]
                            )
                          }
                          className={cx(
                            "flex w-full items-start gap-3 px-4 py-3.5 text-left transition hover:bg-surface",
                            done && "bg-free-50/60"
                          )}
                        >
                          <IconTile icon={ItemIcon} tone={done ? "free" : "brand"} size="sm" />
                          <span className="min-w-0 flex-1 space-y-1">
                            <span className={cx("block font-bold leading-snug", done ? "text-ink-600" : "text-ink-900")}>
                              {hi ? item.title_hi : item.title_en}
                            </span>
                            <span className="block text-[15px] leading-snug text-ink-600">
                              {hi ? item.detail_hi : item.detail_en}
                            </span>
                            <span className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {item.mandatory && <Badge tone="warn">{hi ? "ज़रूरी" : "Must carry"}</Badge>}
                              {item.medicines.map((m, idx) => (
                                <span
                                  key={`${item.id}-${idx}-${m}`}
                                  className="rounded-full border border-line bg-white px-2.5 py-0.5 text-sm font-semibold text-ink-700"
                                >
                                  {m}
                                </span>
                              ))}
                            </span>
                            <span className="block text-sm text-ink-500">
                              {hi ? item.scheme_hi : item.scheme_en}
                            </span>
                          </span>
                          <span
                            aria-hidden="true"
                            className={cx(
                              "mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2",
                              done ? "border-free-700 bg-free-700 text-white" : "border-line-strong bg-white"
                            )}
                          >
                            {done && <Check size={16} strokeWidth={3} />}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {/* 3. Keep medicine at a store, and nearby places */}
            <PrescriptionPickup key={payload.read_id} lines={payload.lines} lang={lang} />
            <NearbyPlacesPanel lines={payload.lines} lang={lang} />

            {/* 4. The medicines on this plan */}
            <section aria-labelledby="meds-h" className="space-y-2.5">
              <SectionTitle
                action={
                  <ButtonLink href={backHref} variant="ghost" size="sm" className="-mr-2">
                    {hi ? "दवा बदलें" : "Edit"}
                  </ButtonLink>
                }
              >
                <span id="meds-h">
                  {hi ? "आपकी दवाएँ" : "Your medicines"}{" "}
                  <span className="tabular text-ink-500">({payload.lines.length})</span>
                </span>
              </SectionTitle>
              <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-white shadow-card">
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
                    <li key={l.line_no} className="flex items-start justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="truncate font-bold text-ink-900">{name}</div>
                        {l.medicine && (
                          <div className="truncate text-sm text-ink-500">
                            {hi ? l.medicine.display_hi : l.medicine.display_en}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {l.flags.locked ? (
                          <Badge tone="danger" icon={Lock}>
                            {hi ? "बदलें नहीं" : "Don't switch"}
                          </Badge>
                        ) : l1Exact ? (
                          <>
                            <Badge tone="free">{hi ? "मुफ़्त" : "Free"}</Badge>
                            {l2 && (
                              <span className="tabular text-sm text-ink-500">
                                {hi ? "जन औषधि" : "Jan Aushadhi"} ₹{l2.mrp}
                              </span>
                            )}
                          </>
                        ) : l2 ? (
                          <Badge tone="brand">
                            {hi ? "जन औषधि" : "Jan Aushadhi"} ₹{l2.mrp}
                          </Badge>
                        ) : (
                          <Badge tone="neutral">{hi ? l.display.text_hi : l.display.text_en}</Badge>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* 5. Free government doctor (only with a real summary) */}
            {esanjeevaniView.show && (
              <Card tone="brand" className="space-y-3">
                <div className="flex items-start gap-3">
                  <IconTile icon={Stethoscope} tone="brand" />
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold leading-tight text-ink-900">{esanjeevaniView.title}</h2>
                    <p className="text-sm text-ink-600">
                      {hi ? "ई-संजीवनी · भारत सरकार की मुफ़्त ऑनलाइन डॉक्टर सेवा" : "e-Sanjeevani · free online doctor by the Government of India"}
                    </p>
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-sm font-semibold text-ink-600">
                    {hi ? "डॉक्टर के लिए नोट" : "Note for the doctor"}
                  </div>
                  <p className="rounded-2xl border border-brand-100 bg-white p-3.5 text-[15px] leading-relaxed text-ink-900">
                    {esanjeevaniView.summary}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    icon={copiedSummary ? Check : Copy}
                    aria-live="polite"
                    onClick={() => {
                      navigator.clipboard?.writeText(esanjeevaniView.summary);
                      setCopiedSummary(true);
                      window.setTimeout(() => setCopiedSummary(false), 2000);
                    }}
                  >
                    {copiedSummary ? (hi ? "कॉपी हो गया" : "Copied") : hi ? "नोट कॉपी करें" : "Copy note"}
                  </Button>
                  <ButtonLink href={esanjeevaniView.url} external variant="secondary" iconRight={ExternalLink}>
                    {hi ? "ई-संजीवनी" : "e-Sanjeevani"}
                  </ButtonLink>
                </div>
              </Card>
            )}
          </>
        )}
      </Content>

      {payload && bottomTarget && !targetInView && (
        <BottomBar>
          {bottomTarget === "pharmacy-pickup" ? (
            <Button size="lg" full icon={Ticket} onClick={() => goTo("pharmacy-pickup")}>
              {hi ? "दवा रखवाएँ" : "Keep medicine for me"}
            </Button>
          ) : (
            <Button size="lg" full icon={MapPin} onClick={() => goTo("nearby-stores-section")}>
              {hi ? "पास की दुकान देखें" : "See nearby places"}
            </Button>
          )}
        </BottomBar>
      )}
    </Screen>
  );
}
