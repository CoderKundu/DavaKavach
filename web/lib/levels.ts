import { getSql } from "./db";
import { formatSaltKeyDisplay } from "./rules";
import { sealTicket } from "./ticket";
import {
  buildClinicalFingerprint,
  parseClinicalIdentity,
  verifyClinicalEquivalence,
  verifyTargetLabelMatchesSaltKey,
} from "./match/clinical-invariants";

export interface PrescribedBrandInfo {
  brand_id: number;
  name: string;
  manufacturer: string | null;
  mrp: number | null;
  pack: string | null;
  per_unit: number | null;
  price_source: "dataset_2024";
  price_as_of: string;
}

export interface LockReason {
  salt: string;
  category: string;
  note: string | null;
}

export interface LevelsObject {
  locked: {
    reason: "high_risk" | "banned_fdc" | "schedule_x";
    text_en: string;
    text_hi: string;
    esanjeevani: boolean;
  } | null;
  L1_free_govt: {
    kind: "exact" | "salt_only_hint";
    badge: "green" | "amber";
    price: 0 | null;
    at_levels: string[];
    counts_in_savings: boolean;
    text_en: string;
    text_hi: string;
    holds: false;
  } | null;
  L2_jan_aushadhi: {
    drug_code: number;
    generic_name: string;
    unit_size: string | null;
    mrp: number;
    per_unit: number | null;
    price_source: "ja_list_2026";
    save_per_unit: number | null;
    save_pct: number | null;
    hold_allowed: boolean;
    token_note_en: string | null;
    token_note_hi: string | null;
  } | null;
  L3_cheaper_brand: {
    brands: Array<{
      brand_id: number;
      name: string;
      manufacturer: string | null;
      mrp: number;
      pack: string | null;
      per_unit: number;
      price_source: "dataset_2024";
      price_as_of: string;
    }>;
    holds: false;
    note_en: string;
    note_hi: string;
  } | null;
  nppa: {
    ceiling_per_unit: number;
    unit: string;
    text_en: string;
    text_hi: string;
  } | null;
}

export interface SchemeCard {
  scheme: string;
  message_en: string;
  message_hi: string;
  carry_en: string;
  carry_hi: string;
}

export interface LineResult {
  line_no: number;
  status:
    | "matched"
    | "confirm_by_symptom"
    | "ambiguous"
    | "unsure"
    | "not_found";
  read_as: string | null;
  input_text?: string | null;
  requires_label_check?: boolean;
  medicine: {
    salt_key: string;
    display_en: string;
    display_hi: string;
    prescribed_brand: PrescribedBrandInfo | null;
  } | null;
  flags: {
    locked: boolean;
    lock_reasons: LockReason[];
    rx_schedule: string | null;
    banned_fdc: boolean;
  };
  switch_allowed: boolean;
  display: {
    badge: "green" | "amber" | "red" | "gray";
    text_en: string;
    text_hi: string;
  };
  levels: LevelsObject | null;
  ticket: string | null;
  symptom_check: {
    prompt_en: string;
    prompt_hi: string;
  } | null;
  choices: Array<{
    index: number;
    display_en: string;
    display_hi: string;
    example_brand: string | null;
  }> | null;
  voice_hi: string;
  hold_ticket?: string;
}

interface MedicineOptionRow {
  salt_key: string;
  cheapest_ja_price: string | null;
  cheapest_ja_code: number | null;
  cheapest_ja_unit_size: string | null;
  ja_price_per_unit: string | null;
  free_at_levels: string[] | null;
  free_at_levels_salt_only: string[] | null;
  ceiling_price: string | null;
  ceiling_unit: string | null;
  median_brand_per_unit: string | null;
  n_brands: string | null;
  high_risk: boolean;
  high_risk_category: string | null;
  high_risk_salts: string[] | null;
  rx_schedule: string | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export async function buildMatchedLine(params: {
  lineNo: number;
  readAs: string;
  saltKey: string;
  prescribedBrand?: PrescribedBrandInfo | null;
  bannedFdc?: boolean;
  clinicalVerified?: {
    readId: string;
    sourceLabel: string;
  };
}): Promise<{ line: LineResult; schemes: SchemeCard[]; esanjeevaniTriggers: string[]; lockReasonSummary: string[] }> {
  const sql = getSql();
  const { lineNo, readAs, saltKey, prescribedBrand = null, bannedFdc = false } = params;

  const optRows = (await sql`
    SELECT * FROM medicine_options WHERE salt_key = ${saltKey} LIMIT 1
  `) as MedicineOptionRow[];

  const opt = optRows[0];
  const { display_en, display_hi } = formatSaltKeyDisplay(saltKey);

  if (!opt) {
    return {
      line: {
        line_no: lineNo,
        status: "not_found",
        read_as: readAs,
        medicine: null,
        flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: bannedFdc },
        switch_allowed: false,
        display: {
          badge: "gray",
          text_en: "Medicine details not found in database",
          text_hi: "यह दवा डेटाबेस में नहीं मिली",
        },
        levels: null,
        ticket: null,
        symptom_check: null,
        choices: null,
        voice_hi: `${readAs} डेटाबेस में नहीं मिली। कृपया नाम जाँचें।`,
      },
      schemes: [],
      esanjeevaniTriggers: ["unsure"],
      lockReasonSummary: ["not found in database"],
    };
  }

  const rxSchedule = opt.rx_schedule || null;
  const isScheduleX = rxSchedule === "X";
  const isHighRisk = Boolean(opt.high_risk);
  const isLocked = bannedFdc || isHighRisk || isScheduleX;

  const lockReasons: LockReason[] = [];
  const esanjeevaniTriggers: string[] = [];
  const lockReasonSummary: string[] = [];

  if (bannedFdc) {
    esanjeevaniTriggers.push("banned_fdc");
    lockReasonSummary.push("banned FDC combination (Aug 2024)");
  }
  if (isHighRisk) {
    esanjeevaniTriggers.push("high_risk");
    const salts = opt.high_risk_salts || [];
    if (salts.length > 0) {
      const hrRows = (await sql`
        SELECT salt, category, note FROM high_risk_salts WHERE salt = ANY(${salts})
      `) as Array<{ salt: string; category: string; note: string | null }>;
      for (const r of hrRows) {
        lockReasons.push({ salt: r.salt, category: r.category, note: r.note });
        lockReasonSummary.push(r.note || `${r.category} high-risk salt`);
      }
    } else {
      lockReasons.push({
        salt: saltKey.split("|")[0].trim(),
        category: opt.high_risk_category || "high_risk",
        note: "Narrow therapeutic index / doctor-supervised medicine",
      });
      lockReasonSummary.push(opt.high_risk_category || "high-risk medicine");
    }
  }
  if (isScheduleX) {
    esanjeevaniTriggers.push("schedule_x");
    lockReasonSummary.push("Schedule X controlled medicine");
  }

  // NPPA ceiling shown EVEN for locked medicines (protects patient without switching)
  const ceilingNum = opt.ceiling_price ? Number(opt.ceiling_price) : null;
  const nppa =
    ceilingNum && ceilingNum > 0
      ? {
          ceiling_per_unit: round2(ceilingNum),
          unit: opt.ceiling_unit || "1 unit",
          text_en: `Legal maximum price (NPPA): ₹${round2(ceilingNum)} per ${opt.ceiling_unit || "unit"} (+ GST).`,
          text_hi: `सरकारी अधिकतम मूल्य (NPPA): ₹${round2(ceilingNum)} प्रति ${opt.ceiling_unit || "यूनिट"} (+ GST)।`,
        }
      : null;

  const schemes: SchemeCard[] = [];
  const saltLower = saltKey.toLowerCase();
  const NTEP_SALTS = [
    "isoniazid", "rifampicin", "pyrazinamide", "ethambutol", "rifapentine",
    "bedaquiline", "delamanid", "pretomanid", "cycloserine", "ethionamide",
  ];
  const NACP_SALTS = [
    "tenofovir", "lamivudine", "dolutegravir", "efavirenz", "zidovudine",
    "nevirapine", "abacavir", "atazanavir", "lopinavir", "ritonavir",
    "darunavir", "raltegravir",
  ];
  if (NTEP_SALTS.some((s) => saltLower.includes(s))) {
    schemes.push({
      scheme: "NTEP",
      message_en:
        "TB medicines are free under the National TB Elimination Programme at government TB / DOTS centres. Ni-kshay Poshan Yojana gives nutrition support by bank transfer.",
      message_hi:
        "टीबी की दवाएँ सरकारी टीबी/DOTS केंद्र पर मुफ़्त (राष्ट्रीय टीबी उन्मूलन कार्यक्रम)। निक्षय पोषण योजना से पोषण के पैसे बैंक खाते में।",
      carry_en: "Ni-kshay ID (from the TB centre), Aadhaar, bank account details.",
      carry_hi: "निक्षय ID, आधार, बैंक खाता।",
    });
  }
  if (NACP_SALTS.some((s) => saltLower.includes(s))) {
    schemes.push({
      scheme: "NACP",
      message_en:
        "HIV (ART) medicines are free at government ART centres under the National AIDS Control Programme.",
      message_hi:
        "HIV (ART) की दवाएँ सरकारी ART केंद्र पर मुफ़्त (राष्ट्रीय एड्स नियंत्रण कार्यक्रम)।",
      carry_en: "ART card / PID number.",
      carry_hi: "ART कार्ड / PID नंबर।",
    });
  }
  if (nppa) {
    schemes.push({
      scheme: "NPPA",
      message_en: nppa.text_en,
      message_hi: nppa.text_hi,
      carry_en: "Ask for a printed bill if charged above the ceiling price.",
      carry_hi: "यदि ज़्यादा दाम माँगे जाएँ तो पक्का बिल माँगें।",
    });
  }

  if (isLocked) {
    const lockedObj: NonNullable<LevelsObject["locked"]> = bannedFdc
      ? {
          reason: "banned_fdc",
          text_en:
            "This combination was banned by the Government of India (Aug 2024). Please show this to your doctor.",
          text_hi:
            "भारत सरकार ने इस दवा-मिश्रण पर अगस्त 2024 में प्रतिबंध लगाया है। कृपया डॉक्टर को दिखाएँ।",
          esanjeevani: true,
        }
      : isScheduleX
        ? {
            reason: "schedule_x",
            text_en:
              "This medicine can only be bought in person with the original prescription.",
            text_hi:
              "यह दवा सिर्फ़ असली पर्ची के साथ ख़ुद जाकर मिलेगी।",
            esanjeevani: true,
          }
        : {
            reason: "high_risk",
            text_en:
              "Do not change this medicine's brand without your doctor. Buy the prescribed brand.",
            text_hi:
              "यह दवा डॉक्टर से पूछे बिना न बदलें। लिखा हुआ ब्रांड ही लें।",
            esanjeevani: true,
          };

    return {
      line: {
        line_no: lineNo,
        status: "matched",
        read_as: readAs,
        medicine: {
          salt_key: saltKey,
          display_en,
          display_hi,
          prescribed_brand: prescribedBrand,
        },
        flags: {
          locked: true,
          lock_reasons: lockReasons,
          rx_schedule: rxSchedule,
          banned_fdc: bannedFdc,
        },
        switch_allowed: false,
        display: {
          badge: "red",
          text_en: bannedFdc
            ? "Banned combination — consult doctor"
            : "Locked — do not switch brand without doctor",
          text_hi: bannedFdc
            ? "प्रतिबंधित दवा — डॉक्टर से मिलें"
            : "सुरक्षा लॉक — डॉक्टर से पूछे बिना ब्रांड न बदलें",
        },
        levels: {
          locked: lockedObj,
          L1_free_govt: null,
          L2_jan_aushadhi: null,
          L3_cheaper_brand: null,
          nppa,
        },
        ticket: null,
        symptom_check: null,
        choices: null,
        voice_hi: `${readAs}: ${lockedObj.text_hi}`,
      },
      schemes,
      esanjeevaniTriggers,
      lockReasonSummary,
    };
  }

  // --- Level 1: Govt Free (Read-only guidance, holds: false always) ---
  const exactLevels = opt.free_at_levels || [];
  const saltOnlyLevels = opt.free_at_levels_salt_only || [];
  let L1: LevelsObject["L1_free_govt"] = null;

  if (exactLevels.length > 0) {
    const lv = exactLevels.join(", ");
    L1 = {
      kind: "exact",
      badge: "green",
      price: 0,
      at_levels: exactLevels,
      counts_in_savings: true,
      text_en: `₹0 at govt hospital (${lv})`,
      text_hi: `सरकारी अस्पताल में ₹0 (${lv})`,
      holds: false,
    };
    schemes.push({
      scheme: "NHM Free Drugs",
      message_en: `Available free (₹0) at UP govt hospitals (${lv}).`,
      message_hi: `यूपी सरकारी अस्पताल (${lv}) में यह दवा मुफ़्त (₹0) उपलब्ध है।`,
      carry_en: "OPD slip / prescription and Aadhaar or phone number.",
      carry_hi: "ओपीडी पर्ची और आधार/मोबाइल नंबर साथ रखें।",
    });
  } else if (saltOnlyLevels.length > 0) {
    const lv = saltOnlyLevels.join(", ");
    L1 = {
      kind: "salt_only_hint",
      badge: "amber",
      price: null,
      at_levels: saltOnlyLevels,
      counts_in_savings: false,
      text_en: `On UP govt list (${lv}) — confirm exact mg at counter`,
      text_hi: `यूपी सरकारी सूची (${lv}) में शामिल — काउंटर पर सही mg पक्का करें`,
      holds: false,
    };
  }

  // --- Level 2 (Jan Aushadhi) + Level 3 (Cheaper Brands) fetched in parallel ---
  const median = opt.median_brand_per_unit ? Number(opt.median_brand_per_unit) : null;
  const minBand = median ? median * 0.2 : 0.01;
  const maxBand = prescribedBrand?.per_unit
    ? prescribedBrand.per_unit
    : median
      ? median * 1.1
      : 999999;

  const hasJaCandidate = Boolean(
    opt.cheapest_ja_code && opt.cheapest_ja_price && Number(opt.cheapest_ja_price) > 0
  );

  const [jaRows, l3Rows] = await Promise.all([
    hasJaCandidate
      ? (sql`
          SELECT drug_code, generic_name, unit_size, mrp, mrp_per_unit
          FROM ja_products
          WHERE salt_key = ${saltKey} AND NOT banned_fdc AND mrp > 0
          ORDER BY (CASE WHEN drug_code = ${opt.cheapest_ja_code} THEN 0 ELSE 1 END),
                   mrp_per_unit ASC NULLS LAST,
                   mrp ASC
          LIMIT 6
        ` as unknown as Promise<
          Array<{
            drug_code: number;
            generic_name: string;
            unit_size: string | null;
            mrp: string;
            mrp_per_unit: string | null;
          }>
        >)
      : Promise.resolve([]),
    sql`
      SELECT id, name, manufacturer, mrp, pack_size, mrp_per_unit
      FROM brands
      WHERE salt_key = ${saltKey}
        AND NOT banned_fdc
        AND mrp_per_unit IS NOT NULL
        AND mrp_per_unit >= ${minBand}
        AND mrp_per_unit < ${maxBand}
        AND (${prescribedBrand?.brand_id ?? -1} = -1 OR id != ${prescribedBrand?.brand_id ?? -1})
      ORDER BY mrp_per_unit ASC
      LIMIT 3
    ` as unknown as Promise<
      Array<{
        id: number;
        name: string;
        manufacturer: string | null;
        mrp: string;
        pack_size: string | null;
        mrp_per_unit: string;
      }>
    >,
  ]);

  let L2: LevelsObject["L2_jan_aushadhi"] = null;
  let clinicalHoldBlockedReason: string | null = null;
  if (jaRows.length > 0) {
    const sourceLabel = [prescribedBrand?.name, params.clinicalVerified?.sourceLabel || readAs]
      .filter(Boolean)
      .join(" ");
    const srcIdentity = parseClinicalIdentity(sourceLabel, saltKey);

    let verifiedJa: (typeof jaRows)[number] | null = null;
    let firstRejectReason: string | null = null;
    let firstRejectCode: number | null = null;
    for (const candidateJa of jaRows) {
      const tgtIdentity = parseClinicalIdentity(candidateJa.generic_name, saltKey);
      const eqCheck = verifyClinicalEquivalence(srcIdentity, tgtIdentity);
      const labelCheck = eqCheck.ok
        ? verifyTargetLabelMatchesSaltKey(candidateJa.generic_name, saltKey)
        : eqCheck;
      if (labelCheck.ok) {
        verifiedJa = candidateJa;
        break;
      }
      if (!firstRejectReason) {
        firstRejectReason = labelCheck.reason;
        firstRejectCode = candidateJa.drug_code;
      }
    }

    if (!verifiedJa) {
      clinicalHoldBlockedReason = firstRejectReason || "clinical_parity_failed";
      esanjeevaniTriggers.push("clinical_review");
      lockReasonSummary.push(`Clinical parity check blocked JA #${firstRejectCode}: ${clinicalHoldBlockedReason}`);
    } else {
      const ja = verifiedJa;
      const jaMrp = round2(Number(ja.mrp));
      const jaPerUnit = ja.mrp_per_unit ? round4(Number(ja.mrp_per_unit)) : null;
      const refPerUnit =
        prescribedBrand?.per_unit ||
        (opt.median_brand_per_unit ? Number(opt.median_brand_per_unit) : null);

      let savePerUnit: number | null = null;
      let savePct: number | null = null;
      if (jaPerUnit && refPerUnit && refPerUnit > jaPerUnit) {
        savePerUnit = round2(refPerUnit - jaPerUnit);
        savePct = Math.round(((refPerUnit - jaPerUnit) / refPerUnit) * 100);
      }

      const tokenNoteEn =
        rxSchedule === "H1"
          ? "Bring your original prescription (the shop keeps a record)"
          : rxSchedule === "H"
            ? "Bring your original prescription"
            : null;
      const tokenNoteHi =
        rxSchedule === "H1"
          ? "अपनी असली पर्ची साथ लाएँ (दुकान रिकॉर्ड रखेगी)"
          : rxSchedule === "H"
            ? "अपनी असली पर्ची साथ लाएँ"
            : null;

      L2 = {
        drug_code: ja.drug_code,
        generic_name: ja.generic_name,
        unit_size: ja.unit_size,
        mrp: jaMrp,
        per_unit: jaPerUnit,
        price_source: "ja_list_2026",
        save_per_unit: savePerUnit,
        save_pct: savePct,
        hold_allowed: Boolean(params.clinicalVerified) && !isScheduleX,
        token_note_en: tokenNoteEn,
        token_note_hi: tokenNoteHi,
      };

      schemes.push({
        scheme: "PMBJP (Jan Aushadhi)",
        message_en: `Same salt at Jan Aushadhi Kendra (Code #${ja.drug_code}) for ₹${jaMrp}.`,
        message_hi: `यही दवा जन औषधि केंद्र (कोड #${ja.drug_code}) पर ₹${jaMrp} में उपलब्ध है।`,
        carry_en: tokenNoteEn || "Show the generic name or drug code at any Jan Aushadhi Kendra.",
        carry_hi: tokenNoteHi || "किसी भी जन औषधि केंद्र पर दवा का नाम या कोड दिखाएँ।",
      });
    }
  }

  const L3: LevelsObject["L3_cheaper_brand"] =
    l3Rows.length > 0
      ? {
          brands: l3Rows.map((b) => ({
            brand_id: b.id,
            name: b.name,
            manufacturer: b.manufacturer,
            mrp: round2(Number(b.mrp)),
            pack: b.pack_size,
            per_unit: round4(Number(b.mrp_per_unit)),
            price_source: "dataset_2024",
            price_as_of: "2024",
          })),
          holds: false,
          note_en: "Same exact composition. Ask your chemist; dataset prices are approximate.",
          note_hi: "बिल्कुल वही साल्ट। केमिस्ट से ये ब्रांड माँगें; दाम अनुमानित हैं।",
        }
      : null;

  // Voice & badge summary
  let voiceHi = `${readAs} मिल गई है। `;
  let badge: "green" | "amber" = "green";
  let textEn = "Cheaper same-salt options available";
  let textHi = "यही दवा सस्ते में उपलब्ध";

  if (L1?.kind === "exact") {
    voiceHi += `यह दवा सरकारी अस्पताल में मुफ़्त उपलब्ध है। `;
    textEn = `Free (₹0) at govt hospital (${L1.at_levels.join(", ")})`;
    textHi = `सरकारी अस्पताल में मुफ़्त (₹0)`;
  }
  if (L2) {
    voiceHi += `जन औषधि केंद्र पर यह ${L2.mrp} रुपये में मिलती है।`;
    if (!L1 && L2.save_pct && L2.save_pct >= 15) {
      textEn = `Save ${L2.save_pct}% at Jan Aushadhi (₹${L2.mrp})`;
      textHi = `जन औषधि पर ${L2.save_pct}% बचत (₹${L2.mrp})`;
    }
  } else if (clinicalHoldBlockedReason) {
    badge = "amber";
    textEn = "Pharmacist verification needed — release, route, or concentration differs";
    textHi = "फ़ार्मासिस्ट से पुष्टि ज़रूरी — दवा का रूप, रिलीज़ या मात्रा अलग हो सकती है";
    voiceHi = `${readAs} के लिए सही रिलीज़ या मात्रा की पुष्टि फ़ार्मासिस्ट से करें।`;
  } else if (!L1 && !L3) {
    badge = "amber";
    textEn = "Matched — no cheaper Jan Aushadhi listing found";
    textHi = "दवा मिल गई — जन औषधि विकल्प उपलब्ध नहीं";
  } else if (L1?.kind === "salt_only_hint" && !L3) {
    badge = "amber";
    textEn = "On UP govt list — confirm exact strength/form at counter";
    textHi = "यूपी सरकारी सूची में शामिल — काउंटर पर सही ताकत और रूप पक्का करें";
  }

  const sealedHoldTicket =
    L2?.hold_allowed && params.clinicalVerified
      ? sealTicket({
          kind: "hold",
          read_id: params.clinicalVerified.readId,
          line_no: lineNo,
          salt_key: saltKey,
          drug_code: L2.drug_code,
          query_label: `${params.clinicalVerified.sourceLabel} [${buildClinicalFingerprint({
            sourceLabel: params.clinicalVerified.sourceLabel,
            saltKey,
            drugCode: L2.drug_code,
            jaGenericName: L2.generic_name,
          })}]`,
        })
      : undefined;

  return {
    line: {
      line_no: lineNo,
      status: clinicalHoldBlockedReason ? "unsure" : "matched",
      read_as: readAs,
      medicine: {
        salt_key: saltKey,
        display_en,
        display_hi,
        prescribed_brand: prescribedBrand,
      },
      flags: {
        locked: false,
        lock_reasons: [],
        rx_schedule: rxSchedule,
        banned_fdc: false,
      },
      switch_allowed: !clinicalHoldBlockedReason,
      display: { badge, text_en: textEn, text_hi: textHi },
      levels: {
        locked: null,
        L1_free_govt: L1,
        L2_jan_aushadhi: L2,
        L3_cheaper_brand: clinicalHoldBlockedReason ? null : L3,
        nppa,
      },
      ticket: null,
      symptom_check: null,
      choices: null,
      voice_hi: voiceHi.trim(),
      hold_ticket: sealedHoldTicket,
    },
    schemes,
    esanjeevaniTriggers,
    lockReasonSummary,
  };
}
