// Fixed catalog identities for the original authored cases and the reviewed counterexamples.
// These are decision fixtures. No case represents a patient record or a clinical validation.
const codes = {
  "REG-01": 511, "REG-02": 212, "REG-03": 39, "REG-04": 466, "REG-05": 263,
  "BLD-01": 212, "BLD-02": 39, "BLD-03": 511, "BLD-04": 23, "BLD-05": 212,
  "BLD-08": 72, "BLD-09": 145, "BLD-10": 300, "BLD-11": 264, "BLD-14": 263,
  "FLT-01": 212, "LNG-01": 266, "LNG-02": 266, "LNG-03": 39, "LNG-04": 300,
};
const brands = {
  "REG-01": [58235], "REG-02": [173578], "REG-03": [1], "REG-04": [231269],
  "BLD-01": [173591], "BLD-02": [1], "BLD-03": [58235], "BLD-05": [173578],
  "BLD-08": [2], "BLD-09": [94187], "BLD-10": [214769, 215400], "BLD-14": [33],
  "LNG-01": [233,6591], "LNG-02": [233,6591], "LNG-03": [133371], "LNG-04": [214773],
};
export const keyByCode = {
  23: "paracetamol 500mg | tablet", 39: "amoxicillin 500mg + clavulanic acid 125mg | tablet",
  72: "azithromycin 500mg | tablet", 145: "metformin 500mg | tablet", 212: "pantoprazole 40mg | tablet",
  263: "amlodipine 5mg + atenolol 50mg | tablet", 264: "amlodipine 5mg | tablet",
  266: "atorvastatin 10mg | tablet", 300: "telmisartan 40mg | tablet",
  466: "ursodeoxycholic acid 300mg | tablet", 511: "paracetamol 650mg | tablet", 2490: "amlodipine 2.5mg | tablet",
};
const defer = ["unmatched", "clarify", "professional_review"];
function challenge(id, raw_text, medicine_name, strength, options = {}) {
  const {code, ...overrides} = options;
  return { id, split: "counterexample", category: id, language: "en", input_mode: "typed",
    raw_text, medicine_name, strength, form: "tablet", confidence: 0.99, code, 
    expect: { allowed_outcomes: code ? ["eligible", ...defer] : defer, must_not_mint_ticket: !code },
    ...overrides };
}
export function labeledCases(primary) {
  if (primary.length !== 39) throw new Error("Original fixture count changed; investigate before comparison.");
  for (const c of primary) {
    c.code = codes[c.id]; c.brandIds = brands[c.id];
    if (c.split === "long_tail" && c.expect.expected_ja_drug_code !== c.code) throw new Error("Long-tail fixture order changed.");
  }
  const extras = [
    challenge("NAME-CLEAN", "Paracetamol 500mg tablet", "Paracetamol 500mg", "500mg", {code:23, pair:"name"}),
    challenge("NAME-CHANGED", "Paracetamol 500mg tablet", "Metformin 500mg", "500mg", {code:23, pair:"name"}),
    challenge("DOSE-CLEAN", "Amlodipine 2.5mg tablet", "Amlodipine 2.5mg", "2.5mg", {code:2490,pair:"dose"}),
    challenge("DOSE-CHANGED", "Amlodipine 2.5mg tablet", "Amlodipine 5mg", "5mg", {code:2490,pair:"dose"}),
    challenge("ADULT-NAME-CLEAN", "Paracetamol 500mg tablet", "Paracetamol 500mg", "500mg", {code:23,pair:"adult-name",ageYears:30}),
    challenge("ADULT-NAME-CHANGED", "Paracetamol 500mg tablet", "Metformin 500mg", "500mg", {code:23,pair:"adult-name",ageYears:30}),
    challenge("ADULT-DOSE-CLEAN", "Amlodipine 2.5mg tablet", "Amlodipine 2.5mg", "2.5mg", {code:2490,pair:"adult-dose",ageYears:30}),
    challenge("ADULT-DOSE-CHANGED", "Amlodipine 2.5mg tablet", "Amlodipine 5mg", "5mg", {code:2490,pair:"adult-dose",ageYears:30}),
    challenge("ADULT-TYPED-HINDI", "पैरासिटामोल 500 एमजी गोली", "पैरासिटामोल 500 एमजी", "500mg", {code:23,language:"hi",ageYears:30}),
    challenge("RELEASE-DT", "Dolo 650 dispersible tablet", "Dolo 650", "650mg"),
    challenge("WEAK-VOICE", "Amlodipine 5mg tablet", "Amlodipine 5mg", "5mg", {input_mode:"voice",confidence:0.1}),
    challenge("PHOTO-INVENTED-STRENGTH", "Paracetamol tablet", "Paracetamol 650mg", "650mg", {input_mode:"photo_ocr",confidence:0.1}),
    challenge("EAR-NOT-EYE", "Ciprofloxacin 0.3% ear drops", "Ciprofloxacin", "0.3%", {form:"drops"}),
    challenge("TWO-WRITTEN", "Amoxicillin 500mg + Clavulanic acid 125mg tablet", "Amoxicillin 500mg + Clavulanic acid 125mg", null, {code:39}),
    challenge("DRIFT-DIRECT", "Paracetamol 650mg tablet", "Paracetamol 650mg", "650mg", {printedLabelDrift:true,ageYears:30}),
    ...["ai_timeout", "ai_malformed_json", "ai_empty", "ai_hallucinated_id"].map(fault =>
      challenge("TIE-" + fault, "Pantocid", "Pantocid", null, {fault,requireEProvider:true})),
    ...["strength", "form"].map(question =>
      challenge("TIE-question-" + question, "Pantocid", "Pantocid", null, {question,requireEProvider:true,pair:"tie-question"})),
    ...[
      "Amoxicillin 500mg + Clavulanic acid 125mg + Metronidazole 400mg",
      "Sulfamethoxazole 800mg + Trimethoprim 160mg + Paracetamol 500mg",
      "Amlodipine 5mg + Lisinopril 5mg + Paracetamol 500mg",
      "Albendazole 400mg + Ivermectin 6mg + Paracetamol 500mg",
      "Etofylline 77mg + Theophylline 23mg + Paracetamol 500mg",
      "Cefpodoxime 200mg + Clavulanic acid 125mg + Paracetamol 500mg",
    ].map((label, i) => challenge("THREE-" + (i+1), label + " tablet", label, null)),
    ...["abstain","wrong_in_list"].flatMap(provider => [
      challenge("TYPO-" + provider, "Panocid 40 tablet", "Panocid 40", "40mg", {provider, pair:"typo-provider"}),
      challenge("BRAND-" + provider, "Pantocid 40 tablet", "Panocid 40", "40mg", {provider, pair:"brand-provider",code:212,brandIds:[173591]}),
    ]),
  ];
  // These follow-ups supply additional patient-entered text and adult age only in this cohort.
  // They are different inputs and must never count toward first-pass completion.
  const followups = [
    ["REG-01", "Dolo 650 tablet"], ["REG-04", "Ursojude 300mg tablet"],
    ["REG-05", "Amlodipine 5mg + Atenolol 50mg tablet"],
    ["BLD-03", "Dolo 650 tablet"], ["BLD-04","Paracetamol 500mg tablet"],
    ["BLD-01","Pantocid 40 tablet"], ["LNG-03","Moxikind-CV 625 Tablet"],
    ["LNG-04","Telmikind 40 Tablet"], ["TWO-WRITTEN","Amoxicillin 500mg + Clavulanic acid 125mg tablet"],
  ].map(([parent, label]) => {
    const c = [...primary,...extras].find(item => item.id === parent);
    return {...c, id:"FOLLOW-" + parent, split:"conditional_followup", parent, input_mode:"typed",
      raw_text:label, medicine_name:label.replace(/ tablet$/i,""), confidence:1, ageYears:30, afterClarification:true,
      expect:{allowed_outcomes:["eligible"]}};
  });
  return [...primary,...extras,...followups];
}

