export interface SymptomIcon {
  id: string;
  emoji: string;
  label_en: string;
  label_hi: string;
}

/**
 * Fixed 12-icon symptom check grid from davakavach-db/rules/display_rules.json.
 * Order is ALWAYS fixed and NEVER reordered from AI likely_use.
 */
export const SYMPTOM_GRID: readonly SymptomIcon[] = [
  { id: "fever_pain", emoji: "🤒", label_en: "Fever / Pain", label_hi: "बुख़ार / दर्द" },
  { id: "acidity_gas", emoji: "🔥", label_en: "Acidity / Gas", label_hi: "एसिडिटी / गैस" },
  { id: "cough_cold_allergy", emoji: "🤧", label_en: "Cough / Cold", label_hi: "खांसी / जुकाम / एलर्जी" },
  { id: "infection", emoji: "🦠", label_en: "Infection", label_hi: "संक्रमण (इंफेक्शन)" },
  { id: "diabetes", emoji: "🩸", label_en: "Sugar / Diabetes", label_hi: "शुगर / मधुमेह" },
  { id: "bp_heart", emoji: "❤️", label_en: "BP / Heart", label_hi: "बीपी / दिल" },
  { id: "thyroid", emoji: "🦋", label_en: "Thyroid", label_hi: "थायरॉइड" },
  { id: "mind_sleep", emoji: "🧠", label_en: "Mind / Sleep", label_hi: "नींद / तनाव / नसें" },
  { id: "skin", emoji: "🩹", label_en: "Skin", label_hi: "त्वचा / खुजली" },
  { id: "vitamins_supplements", emoji: "💊", label_en: "Vitamins", label_hi: "विटामिन / ताकत" },
  { id: "women_health", emoji: "🩺", label_en: "Women's Health", label_hi: "महिला स्वास्थ्य" },
  { id: "dont_know", emoji: "❓", label_en: "Not sure", label_hi: "पता नहीं" },
] as const;

export const SYMPTOM_PROMPT = {
  en: "We could not confirm this medicine clearly. What is it for?",
  hi: "यह दवा ठीक से पक्की नहीं हो पाई। यह दवा किस लिए है? नीचे से चुनें।",
};

/**
 * Maps Jan Aushadhi group_name (therapeutic class) or salt keywords to valid symptom icon IDs.
 * Mirrors davakavach-ai/harness/matcher.py therapeutic class mapping.
 */
export function mapGroupToIcons(
  groupName: string | null | undefined,
  saltKey: string
): string[] {
  const g = (groupName || "").toLowerCase();
  const s = (saltKey || "").toLowerCase();
  const icons = new Set<string>();

  if (
    g.includes("analgesic") ||
    g.includes("antipyretic") ||
    g.includes("nsaid") ||
    s.includes("paracetamol") ||
    s.includes("ibuprofen") ||
    s.includes("diclofenac") ||
    s.includes("aceclofenac")
  ) {
    icons.add("fever_pain");
  }
  if (
    g.includes("gastro") ||
    g.includes("antacid") ||
    g.includes("antiulcer") ||
    s.includes("pantoprazole") ||
    s.includes("omeprazole") ||
    s.includes("esomeprazole") ||
    s.includes("rabeprazole") ||
    s.includes("domperidone") ||
    s.includes("ranitidine") ||
    s.includes("famotidine")
  ) {
    icons.add("acidity_gas");
  }
  if (
    g.includes("respiratory") ||
    g.includes("antiallergic") ||
    g.includes("antihistamine") ||
    g.includes("cough") ||
    s.includes("cetirizine") ||
    s.includes("levocetirizine") ||
    s.includes("montelukast") ||
    s.includes("fexofenadine") ||
    s.includes("ambroxol") ||
    s.includes("salbutamol")
  ) {
    icons.add("cough_cold_allergy");
  }
  if (
    g.includes("antibiotic") ||
    g.includes("anti-infective") ||
    g.includes("antifungal") ||
    g.includes("antiviral") ||
    g.includes("antimalarial") ||
    s.includes("amoxicillin") ||
    s.includes("azithromycin") ||
    s.includes("cefixime") ||
    s.includes("ciprofloxacin") ||
    s.includes("ofloxacin") ||
    s.includes("metronidazole") ||
    s.includes("doxycycline")
  ) {
    icons.add("infection");
  }
  if (
    g.includes("diabetic") ||
    g.includes("antidiabetic") ||
    s.includes("metformin") ||
    s.includes("glimepiride") ||
    s.includes("gliclazide") ||
    s.includes("sitagliptin") ||
    s.includes("vildagliptin") ||
    s.includes("dapagliflozin") ||
    s.includes("insulin")
  ) {
    icons.add("diabetes");
  }
  if (
    g.includes("cardio") ||
    g.includes("antihypertensive") ||
    g.includes("lipid") ||
    s.includes("amlodipine") ||
    s.includes("telmisartan") ||
    s.includes("losartan") ||
    s.includes("atenolol") ||
    s.includes("metoprolol") ||
    s.includes("atorvastatin") ||
    s.includes("rosuvastatin") ||
    s.includes("aspirin") ||
    s.includes("clopidogrel")
  ) {
    icons.add("bp_heart");
  }
  if (
    g.includes("thyroid") ||
    s.includes("levothyroxine") ||
    s.includes("carbimazole")
  ) {
    icons.add("thyroid");
  }
  if (
    g.includes("cns") ||
    g.includes("psych") ||
    g.includes("neuro") ||
    g.includes("antiepileptic") ||
    g.includes("sedative") ||
    s.includes("escitalopram") ||
    s.includes("sertraline") ||
    s.includes("clonazepam") ||
    s.includes("alprazolam") ||
    s.includes("flupenthixol") ||
    s.includes("pregabalin") ||
    s.includes("gabapentin") ||
    s.includes("levetiracetam")
  ) {
    icons.add("mind_sleep");
  }
  if (
    g.includes("derma") ||
    g.includes("topical") ||
    s.includes("cream") ||
    s.includes("ointment") ||
    s.includes("clotrimazole") ||
    s.includes("ketoconazole") ||
    s.includes("mometasone") ||
    s.includes("betamethasone")
  ) {
    icons.add("skin");
  }
  if (
    g.includes("vitamin") ||
    g.includes("mineral") ||
    g.includes("nutritional") ||
    s.includes("cholecalciferol") ||
    s.includes("methylcobalamin") ||
    s.includes("folic acid") ||
    s.includes("calcium") ||
    s.includes("iron")
  ) {
    icons.add("vitamins_supplements");
  }
  if (
    g.includes("gynaec") ||
    g.includes("obstetric") ||
    s.includes("progesterone") ||
    s.includes("ethinyl") ||
    s.includes("norethisterone")
  ) {
    icons.add("women_health");
  }

  return Array.from(icons);
}

export interface ESanjeevaniCard {
  show: boolean;
  show_as: "card" | "link";
  triggers: string[];
  url: string;
  title_en: string;
  title_hi: string;
  summary_en: string;
  summary_hi: string;
}

export function buildESanjeevani(
  triggers: string[],
  allNames: string[],
  lockedNames: string[],
  reasons: string[]
): ESanjeevaniCard {
  const uniqueTriggers = Array.from(new Set(triggers));
  const show = uniqueTriggers.length > 0;
  const lineStr = allNames.filter(Boolean).join(", ") || "my medicines";
  const lockedStr = lockedNames.filter(Boolean).join(", ") || "some items";
  const reasonStr = Array.from(new Set(reasons)).join("; ") || "needs doctor verification";

  return {
    show,
    show_as: "card",
    triggers: uniqueTriggers,
    url: "https://esanjeevani.mohfw.gov.in",
    title_en: "Talk to a government doctor for free (e-Sanjeevani)",
    title_hi: "सरकारी डॉक्टर से मुफ़्त बात करें (ई-संजीवनी)",
    summary_en: `Medicines on my list: ${lineStr}. DavaKavach did not switch ${lockedStr} because: ${reasonStr}. My question: can I take a cheaper same-salt version, or should I keep this brand?`,
    summary_hi: `मेरी दवाएँ: ${lineStr}। दवा-कवच ने ${lockedStr} नहीं बदली क्योंकि: ${reasonStr}। मेरा सवाल: क्या मैं सस्ता इसी साल्ट वाला विकल्प ले सकता/सकती हूँ, या यही ब्रांड लूँ?`,
  };
}

export function formatSaltKeyDisplay(saltKey: string): {
  display_en: string;
  display_hi: string;
} {
  const [saltsPart = "", formPart = ""] = saltKey.split("|").map((s) => s.trim());
  const prettySalts = saltsPart
    .split("+")
    .map((part) => {
      const t = part.trim();
      if (!t) return "";
      return t.charAt(0).toUpperCase() + t.slice(1);
    })
    .filter(Boolean)
    .join(" + ");

  const formHiMap: Record<string, string> = {
    tablet: "गोली",
    "tablet sr": "गोली (SR)",
    "tablet dt": "घुलने वाली गोली",
    capsule: "कैप्सूल",
    "capsule sr": "कैप्सूल (SR)",
    "oral liquid": "सिरप",
    injection: "इंजेक्शन",
    cream: "क्रीम",
    gel: "जेल",
    ointment: "मलहम",
    "eye drops": "आई ड्रॉप्स",
  };

  const display_en = formPart ? `${prettySalts} (${formPart})` : prettySalts;
  const hiForm = formHiMap[formPart] || formPart;
  const display_hi = hiForm ? `${prettySalts} — ${hiForm}` : prettySalts;
  return { display_en, display_hi };
}
