import type { LineResult, SchemeCard } from "./levels";

export type VoiceLang = "hi" | "en";
export type VoicePlanKind = "confirmed" | "cheapest";

export interface VoiceHoldStop {
  token: string;
  storeName: string;
  medicines: string[];
  status: "active" | "collected" | "expired" | "unfulfilled";
}

export interface VoicePickupSummary {
  holds: VoiceHoldStop[];
  missedMedicines: string[];
  hasSearch: boolean;
}

export interface VoiceNearbyHints {
  jaKendraName?: string | null;
  govtHospitalName?: string | null;
}

export interface VoicePlanStep {
  id: string;
  icon: string;
  heading: string;
  body: string;
}

export interface StructuredVoicePlan {
  lang: VoiceLang;
  steps: VoicePlanStep[];
  script: string;
  signature: string;
}

function cleanMedicineLabel(line: LineResult, lang: VoiceLang): string {
  const raw =
    line.medicine?.prescribed_brand?.name ||
    (lang === "hi" ? line.medicine?.display_hi : line.medicine?.display_en) ||
    line.medicine?.display_en ||
    line.read_as ||
    line.input_text ||
    (lang === "hi" ? "दवा" : "medicine");
  // Trim redundant trailing words like "Tablet" when already long, keep strength intact.
  return raw.replace(/\s+/g, " ").trim();
}

function joinList(items: string[], lang: VoiceLang): string {
  const uniq = Array.from(new Set(items.map((x) => x.trim()).filter(Boolean)));
  if (uniq.length === 0) return "";
  if (uniq.length === 1) return uniq[0];
  const conj = lang === "hi" ? " और " : " and ";
  if (uniq.length === 2) return `${uniq[0]}${conj}${uniq[1]}`;
  return `${uniq.slice(0, -1).join(", ")}${conj}${uniq[uniq.length - 1]}`;
}

function formatTokenForSpeech(token: string): string {
  // "DK-4821" -> "D K 4 8 2 1" so TTS reads digits clearly instead of "four thousand eight hundred..."
  const clean = token.trim().toUpperCase();
  const match = clean.match(/^([A-Z]+)-?([A-Z0-9]+)$/);
  if (!match) return clean;
  const prefix = match[1].split("").join(" ");
  const code = match[2].split("").join(" ");
  return `${prefix}, ${code}`;
}

const ORDINAL_HI = ["पहली जगह", "दूसरी जगह", "तीसरी जगह", "चौथी जगह", "पाँचवीं जगह"];

export function buildStructuredVoicePlan(input: {
  lines: LineResult[];
  schemes: SchemeCard[];
  selectedPlan: VoicePlanKind;
  lang: VoiceLang;
  holds?: VoiceHoldStop[];
  missedMedicines?: string[];
  hasSearch?: boolean;
  nearby?: VoiceNearbyHints;
}): StructuredVoicePlan {
  const {
    lines,
    schemes,
    selectedPlan,
    lang,
    holds = [],
    missedMedicines = [],
    hasSearch = false,
    nearby,
  } = input;
  const hi = lang === "hi";

  const matched = lines.filter((l) => l.status === "matched" && !l.flags.locked);
  const locked = lines.filter((l) => l.flags.locked);
  const unresolved = lines.filter(
    (l) => !l.flags.locked && (l.status === "unsure" || l.status === "not_found")
  );

  const l1Exact = matched.filter((l) => l.levels?.L1_free_govt?.kind === "exact");
  const l2All = matched.filter((l) => Boolean(l.levels?.L2_jan_aushadhi));
  const l3Only = matched.filter(
    (l) =>
      !l.levels?.L2_jan_aushadhi &&
      l.levels?.L1_free_govt?.kind !== "exact" &&
      (l.levels?.L3_cheaper_brand?.brands?.length || 0) > 0
  );

  const activeHolds = holds.filter((h) => h.status === "active" && h.medicines.length > 0);
  const heldMedLower = new Set(
    activeHolds.flatMap((h) => h.medicines.map((m) => m.toLowerCase()))
  );

  const hasScheduleH = matched.some(
    (l) =>
      l.flags.rx_schedule === "H" ||
      l.flags.rx_schedule === "H1" ||
      Boolean(l.levels?.L2_jan_aushadhi?.token_note_en)
  );

  const steps: VoicePlanStep[] = [];
  const spokenParts: string[] = [];

  spokenParts.push(
    hi
      ? "नमस्ते। आपका सरल दवा प्लान तैयार है।"
      : "Hello. Here is your simple step-by-step medicine plan."
  );

  let stopIndex = 0;
  let needsGovtVisit = false;
  let needsPayment = false;
  let needsToken = false;

  const stopLabel = (idx: number) =>
    hi ? ORDINAL_HI[idx] || `स्थान ${idx + 1}` : `Step ${idx + 1}`;

  // 1. Live confirmed DK-XXXX pickup tokens take top priority when present
  if (activeHolds.length > 0) {
    needsToken = true;
    needsPayment = true;
    for (const hold of activeHolds) {
      const label = stopLabel(stopIndex);
      const medList = joinList(hold.medicines, lang);
      const heading = hi
        ? `${label}: ${hold.storeName} (टोकन ${hold.token})`
        : `${label}: ${hold.storeName} (Token ${hold.token})`;
      const body = hi
        ? `टोकन ${hold.token} दिखाएँ और ${medList} लें।`
        : `Show token ${hold.token} and collect ${medList}.`;
      steps.push({ id: `hold-${hold.token}`, icon: "🏪", heading, body });

      spokenParts.push(
        hi
          ? `${label}: ${hold.storeName} जाएँ। टोकन ${formatTokenForSpeech(hold.token)} दिखाएँ और ${medList} लें।`
          : `${label}: Go to ${hold.storeName}. Show token ${formatTokenForSpeech(hold.token)} and collect ${medList}.`
      );
      stopIndex++;
    }

    // Any medicines from the pharmacy search that were NOT confirmed / missed
    if (missedMedicines.length > 0) {
      needsPayment = true;
      const label = stopLabel(stopIndex);
      const medList = joinList(missedMedicines, lang);
      const place =
        nearby?.jaKendraName ||
        (hi ? "किसी अन्य जन औषधि केंद्र या केमिस्ट" : "another Jan Aushadhi Kendra or local chemist");
      steps.push({
        id: "stop-missed-holds",
        icon: "🔄",
        heading: hi
          ? `${label}: बिना टोकन वाली दवाएँ (${place})`
          : `${label}: Unconfirmed Medicines (${place})`,
        body: hi
          ? `${medList} के लिए अभी टोकन पक्का नहीं हुआ। पास के जन औषधि केंद्र पर दवा कोड दिखाएँ या केमिस्ट से सस्ता समान ब्रांड लें।`
          : `No store confirmed stock yet for ${medList}. Show the Jan Aushadhi drug code at another Kendra, or ask a local chemist for the cheaper same-salt brand.`,
      });
      spokenParts.push(
        hi
          ? `${label}: ${medList} के लिए अभी टोकन पक्का नहीं हो सका। इसके लिए किसी दूसरे जन औषधि केंद्र पर दवा कोड दिखाएँ या केमिस्ट से सस्ता समान ब्रांड लें।`
          : `${label}: Stock was not confirmed yet for ${medList}. Show its Jan Aushadhi drug code at another counter, or ask a local chemist for the cheaper same-salt brand.`
      );
      stopIndex++;
    }

    // Any remaining free govt-only medicines not covered by Jan Aushadhi holds
    const remainingGovt = l1Exact.filter(
      (l) =>
        !l.levels?.L2_jan_aushadhi &&
        !heldMedLower.has(cleanMedicineLabel(l, lang).toLowerCase())
    );
    if (remainingGovt.length > 0) {
      needsGovtVisit = true;
      const label = stopLabel(stopIndex);
      const place =
        nearby?.govtHospitalName ||
        (hi ? "पास के सरकारी अस्पताल (DH/CHC/PHC)" : "your nearest government hospital");
      const medList = joinList(
        remainingGovt.map((l) => cleanMedicineLabel(l, lang)),
        lang
      );
      steps.push({
        id: "stop-govt-extra",
        icon: "🏥",
        heading: `${label}: ${place}`,
        body: hi ? `यहाँ से ${medList} मुफ़्त (₹0) लें।` : `Collect ${medList} for free (₹0).`,
      });
      spokenParts.push(
        hi
          ? `${label}: ${place} जाएँ। वहाँ से ${medList} मुफ़्त लें।`
          : `${label}: Visit ${place} to collect ${medList} for free.`
      );
      stopIndex++;
    }
  } else if (selectedPlan === "confirmed") {
    // Plan 2: Confirmed Jan Aushadhi Pickup Plan (no active tokens booked or search missed)
    if (l2All.length > 0) {
      needsPayment = true;
      const label = stopLabel(stopIndex);
      const place =
        nearby?.jaKendraName ||
        (hi ? "पास के जन औषधि केंद्र" : "your nearest Jan Aushadhi Kendra");
      const medList = joinList(
        l2All.map((l) => cleanMedicineLabel(l, lang)),
        lang
      );
      if (hasSearch) {
        steps.push({
          id: "stop-ja-unconfirmed",
          icon: "🏪",
          heading: hi ? `${label}: ${place} (सीधे जाएँ)` : `${label}: ${place} (Walk-in)`,
          body: hi
            ? `${medList} के लिए अभी कोई टोकन पक्का नहीं हुआ। सीधे जन औषधि केंद्र पर दवा कोड दिखाएँ, या केमिस्ट से सस्ता समान ब्रांड लें।`
            : `No pickup token was confirmed yet for ${medList}. Walk into a Jan Aushadhi Kendra with the drug code, or ask a local chemist for the cheaper same-salt brand.`,
        });
        spokenParts.push(
          hi
            ? `${label}: अभी किसी दुकान से टोकन पक्का नहीं हुआ है। आप सीधे ${place} जाकर ${medList} का दवा कोड दिखाएँ, या पास के केमिस्ट से सस्ता समान ब्रांड लें।`
            : `${label}: No pharmacy confirmed a token yet. Walk into ${place} with the drug code for ${medList}, or ask a local chemist for the cheaper same-salt brand.`
        );
      } else {
        steps.push({
          id: "stop-ja-confirmed",
          icon: "🏪",
          heading: `${label}: ${place}`,
          body: hi
            ? `${medList} कम दाम में लें। काउंटर पर जन औषधि दवा कोड दिखाएँ।`
            : `Collect ${medList} at subsidised prices. Show the Jan Aushadhi drug code at the counter.`,
        });
        spokenParts.push(
          hi
            ? `${label}: ${place} जाएँ और दवा कोड दिखाकर ${medList} कम दाम में लें।`
            : `${label}: Go to ${place} and show the drug code to collect ${medList} at low cost.`
        );
      }
      stopIndex++;
    }

    const govtOnly = l1Exact.filter((l) => !l.levels?.L2_jan_aushadhi);
    if (govtOnly.length > 0) {
      needsGovtVisit = true;
      const label = stopLabel(stopIndex);
      const place =
        nearby?.govtHospitalName ||
        (hi ? "पास के सरकारी अस्पताल" : "your nearest government hospital");
      const medList = joinList(
        govtOnly.map((l) => cleanMedicineLabel(l, lang)),
        lang
      );
      steps.push({
        id: "stop-govt-confirmed",
        icon: "🏥",
        heading: `${label}: ${place}`,
        body: hi ? `${medList} यहाँ मुफ़्त (₹0) मिलेंगी।` : `Get ${medList} here for free (₹0).`,
      });
      spokenParts.push(
        hi
          ? `${label}: ${place} जाएँ। वहाँ ${medList} मुफ़्त मिलेंगी।`
          : `${label}: Visit ${place} to get ${medList} for free.`
      );
      stopIndex++;
    }
  } else {
    // Plan 1: Cheapest Possible Plan (Govt Hospital Free -> Jan Aushadhi -> Chemist)
    if (l1Exact.length > 0) {
      needsGovtVisit = true;
      const label = stopLabel(stopIndex);
      const place =
        nearby?.govtHospitalName ||
        (hi ? "पास के सरकारी अस्पताल" : "your nearest government hospital");
      const medList = joinList(
        l1Exact.map((l) => cleanMedicineLabel(l, lang)),
        lang
      );
      steps.push({
        id: "stop-govt-cheapest",
        icon: "🏥",
        heading: `${label}: ${place}`,
        body: hi
          ? `OPD पर्ची बनवाएँ और ${medList} बिल्कुल मुफ़्त (₹0) लें।`
          : `Register at OPD and collect ${medList} completely free (₹0).`,
      });
      spokenParts.push(
        hi
          ? `${label}: ${place} जाएँ। वहाँ से ${medList} बिल्कुल मुफ़्त लें।`
          : `${label}: Go to ${place} to collect ${medList} completely free.`
      );
      stopIndex++;
    }

    const remainingL2 = l2All.filter((l) => l.levels?.L1_free_govt?.kind !== "exact");
    if (remainingL2.length > 0) {
      needsPayment = true;
      const label = stopLabel(stopIndex);
      const place =
        nearby?.jaKendraName ||
        (hi ? "पास के जन औषधि केंद्र" : "your nearest Jan Aushadhi Kendra");
      const medList = joinList(
        remainingL2.map((l) => cleanMedicineLabel(l, lang)),
        lang
      );
      steps.push({
        id: "stop-ja-cheapest",
        icon: "🏪",
        heading: `${label}: ${place}`,
        body: hi
          ? `बाकी दवा ${medList} कम दाम में लें।`
          : `Collect the remaining ${medList} at low Jan Aushadhi prices.`,
      });
      spokenParts.push(
        hi
          ? `${label}: ${place} जाएँ और ${medList} कम दाम में लें।`
          : `${label}: Go to ${place} to get ${medList} at low cost.`
      );
      stopIndex++;
    }
  }

  // Remaining local chemist (L3 cheaper brand) medicines
  if (l3Only.length > 0) {
    needsPayment = true;
    const label = stopLabel(stopIndex);
    const medList = joinList(
      l3Only.map((l) => cleanMedicineLabel(l, lang)),
      lang
    );
    steps.push({
      id: "stop-chemist-l3",
      icon: "💊",
      heading: hi ? `${label}: स्थानीय केमिस्ट` : `${label}: Local Chemist`,
      body: hi
        ? `${medList} के लिए स्क्रीन पर दिया सस्ता समान ब्रांड माँगें।`
        : `Ask for the cheaper same-salt brand shown on screen for ${medList}.`,
    });
    spokenParts.push(
      hi
        ? `${label}: पास के केमिस्ट से ${medList} का सस्ता समान ब्रांड लें।`
        : `${label}: At a local chemist, ask for the cheaper same-salt brand for ${medList}.`
    );
    stopIndex++;
  }

  // Special national free schemes (NTEP TB / NACP HIV)
  for (const sc of schemes) {
    const k = sc.scheme.toLowerCase();
    if (k === "ntep" || k === "nacp") {
      needsGovtVisit = true;
      const schemeName = k === "ntep" ? (hi ? "सरकारी टीबी (NTEP) केंद्र" : "government TB (NTEP) centre") : (hi ? "सरकारी ART (NACP) केंद्र" : "government ART (NACP) centre");
      steps.push({
        id: `scheme-${k}`,
        icon: "🏛️",
        heading: hi ? `सरकारी योजना: ${sc.scheme.toUpperCase()}` : `Free Govt Scheme: ${sc.scheme.toUpperCase()}`,
        body: hi ? sc.message_hi : sc.message_en,
      });
      spokenParts.push(
        hi
          ? `ध्यान दें: आपकी दवा ${schemeName} पर मुफ़्त मिलती है।`
          : `Note: Your medicine is provided free at a ${schemeName}.`
      );
    }
  }

  // Safety warning for locked / unverified medicines
  if (locked.length > 0 || unresolved.length > 0) {
    const names = joinList(
      [...locked, ...unresolved].map((l) => cleanMedicineLabel(l, lang)),
      lang
    );
    steps.push({
      id: "safety-locked",
      icon: "🩺",
      heading: hi ? "ध्यान दें: डॉक्टर से पूछें" : "Important: Check with a Doctor",
      body: hi
        ? `${names} को खुद न बदलें। लिखा हुआ ब्रांड ही रखें या मुफ़्त ई-संजीवनी डॉक्टर से सलाह लें।`
        : `Do not switch ${names} on your own. Keep the prescribed brand or consult a free e-Sanjeevani doctor.`,
    });
    spokenParts.push(
      hi
        ? `ज़रूरी बात: ${names} का ब्रांड खुद न बदलें। पहले मुफ़्त ई-संजीवनी सरकारी डॉक्टर से पूछें।`
        : `Important: Do not switch ${names} on your own. Please check with a free e-Sanjeevani doctor first.`
    );
  }

  // Final Step: What to Carry (short, crisp, everyday language)
  const carryItems: string[] = [];
  if (hasScheduleH || matched.length > 0 || locked.length > 0) {
    carryItems.push(
      hasScheduleH
        ? hi
          ? "डॉक्टर की असली पर्ची"
          : "your doctor's original prescription"
        : hi
          ? "डॉक्टर की पर्ची या उसकी फ़ोटो"
          : "your doctor's prescription or photo"
    );
  }
  if (needsToken) {
    carryItems.push(
      activeHolds.length > 0
        ? hi
          ? "फ़ोन पर आपका DK टोकन"
          : "your DK pickup token on your phone"
        : hi
          ? "बुक किया हुआ DK टोकन"
          : "your booked DK pickup token"
    );
  }
  if (needsGovtVisit) {
    carryItems.push(
      hi ? "आधार कार्ड या मोबाइल नंबर" : "your Aadhaar card or mobile number"
    );
  }
  if (needsPayment) {
    carryItems.push(hi ? "नकद या UPI" : "cash or UPI for payment");
  }

  if (carryItems.length > 0) {
    const carryList = joinList(carryItems, lang);
    steps.push({
      id: "carry-summary",
      icon: "🎒",
      heading: hi ? "साथ क्या ले जाएँ" : "What to Carry",
      body: hi ? `${carryList} साथ रखें।` : `Please carry ${carryList}.`,
    });
    spokenParts.push(
      hi
        ? `घर से निकलते समय साथ ले जाएँ: ${carryList}। धन्यवाद।`
        : `Before you leave, carry ${carryList}. Thank you.`
    );
  }

  const script = spokenParts.join(" ").replace(/\s+/g, " ").trim();
  const signature = `${lang}|${selectedPlan}|${script}`;

  return { lang, steps, script, signature };
}
