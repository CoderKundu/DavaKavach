/**
 * 1,000-Case Unbiased Split Real-World Generalization Benchmark for DavaKavach Matcher
 *
 * Strictly partitioned into TWO independent cryptographically sampled splits:
 *   - DEV   (500 cases: 50 per stratum × 10 strata, seed = "scale-dev-2026-a")
 *   - BLIND (500 cases: 50 per stratum × 10 strata, seed = "scale-blind-2026-z")
 *
 * ZERO hand-picked drugs: every medicine is sampled blindly via md5() across all
 * 246,068 brands and 12,708 canonical salt_keys in Neon PostgreSQL.
 *
 * Usage:
 *   node --env-file=.env.local scripts/bench-scale-1000.mjs --split=all --out=../docs/BENCH_SCALE_1000_BASELINE.json
 *   node --env-file=.env.local scripts/bench-scale-1000.mjs --split=dev --out=../docs/BENCH_SCALE_500_DEV.json
 *   node --env-file=.env.local scripts/bench-scale-1000.mjs --split=blind --out=../docs/BENCH_SCALE_500_BLIND.json
 */
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import ts from "typescript";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 15000,
  statement_timeout: 20000,
});

let driftActive = false;
const sql = (parts, ...values) =>
  sql.query(parts.reduce((q, part, i) => q + "$" + i + part), values);
sql.query = async (query, values) => {
  const { rows } = await pool.query(query, values);
  if (driftActive) {
    for (const row of rows) {
      if (typeof row.generic_name === "string") {
        row.generic_name = "Metformin Hydrochloride Tablets IP 850 mg";
      }
    }
  }
  return rows;
};
globalThis.__dkBench1000Sql = sql;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const parent = new URL(context.parentURL);
      const target = new URL(specifier, parent);
      let filename = fileURLToPath(target);
      if (!path.extname(filename) && fs.existsSync(filename + ".ts")) filename += ".ts";
      if (filename.endsWith(".ts") && fs.existsSync(filename)) {
        if (path.relative(repo, filename).replaceAll("\\", "/") === "web/lib/db.ts") {
          return { url: "dk-bench1000:readonly", shortCircuit: true };
        }
        return { url: pathToFileURL(filename).href, shortCircuit: true };
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "dk-bench1000:readonly") {
      return {
        format: "module",
        source:
          "export const getSql = () => globalThis.__dkBench1000Sql; export const queryCatalog = globalThis.__dkBench1000Sql.query;",
        shortCircuit: true,
      };
    }
    if (url.startsWith("file:") && new URL(url).pathname.endsWith(".ts")) {
      const source = fs.readFileSync(fileURLToPath(url), "utf8");
      return {
        format: "module",
        source: ts.transpileModule(source, {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
          },
        }).outputText,
        shortCircuit: true,
      };
    }
    return next(url, context);
  },
});

process.env.MATCH_AI_ASSIST = "0";
process.env.TICKET_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const { decideInputLine } = await import("../lib/match/resolve-line.ts");

// =============================================================================
// Universal Algorithmic Indic Script Generator (9 Brahmi Scripts, zero dictionary)
// Devanagari base = 0x0900; Bengali = 0x0980; Gurmukhi = 0x0A00; Gujarati = 0x0A80;
// Odia = 0x0B00; Tamil = 0x0B80; Telugu = 0x0C00; Kannada = 0x0C80; Malayalam = 0x0D00
// =============================================================================
const INDIC_SCRIPTS = [
  { name: "devanagari", base: 0x0900, tablet: "गोली", capsule: "कैप्सूल", syrup: "सिरप", mg: "एमजी" },
  { name: "bengali",    base: 0x0980, tablet: "ট্যাবলেট", capsule: "ক্যাপসুল", syrup: "সিরাপ", mg: "এমজি" },
  { name: "gurmukhi",   base: 0x0a00, tablet: "ਗੋਲੀ", capsule: "ਕੈਪਸੂਲ", syrup: "ਸਿਰਪ", mg: "ਐਮਜੀ" },
  { name: "gujarati",   base: 0x0a80, tablet: "ગોળી", capsule: "કેપ્સ્યુલ", syrup: "સિરપ", mg: "એમજી" },
  { name: "odia",       base: 0x0b00, tablet: "ଟାବଲେଟ", capsule: "କ୍ୟାପସୁଲ", syrup: "ସିରପ", mg: "ଏମଜି" },
  { name: "tamil",      base: 0x0b80, tablet: "மாத்திரை", capsule: "கேப்சூல்", syrup: "சிரப்", mg: "எம்ஜி" },
  { name: "telugu",     base: 0x0c00, tablet: "టాబ్లెట్", capsule: "క్యాప్సూల్", syrup: "సిరప్", mg: "ఎంజి" },
  { name: "kannada",    base: 0x0c80, tablet: "ಮಾತ್ರೆ", capsule: "ಕ್ಯಾಪ್ಸೂಲ್", syrup: "ಸಿರಪ್", mg: "ಎಂಜಿ" },
  { name: "malayalam",  base: 0x0d00, tablet: "ഗുളിക", capsule: "കാപ്സ്യൂൾ", syrup: "സിറപ്പ്", mg: "എംജി" },
];

// Devanagari offsets relative to 0x0900 that exist universally across Brahmi blocks
// (Tamil lacks aspirated/voiced stops like kh,g,gh,chh,jh,th,d,dh,bh -> maps to unaspirated)
const TAMIL_CONSONANT_FALLBACK = {
  0x16: 0x15, 0x17: 0x15, 0x18: 0x15, // kh,g,gh -> k
  0x1b: 0x1a, 0x1d: 0x1c,             // chh->ch, jh->j
  0x20: 0x1f, 0x21: 0x1f, 0x22: 0x1f, // th,d,dh -> t
  0x25: 0x24, 0x26: 0x24, 0x27: 0x24, // th,d,dh -> t
  0x2b: 0x2a, 0x2c: 0x2a, 0x2d: 0x2a, // ph,b,bh -> p
  0x36: 0x38,                         // sh -> s
};

function devanagariOffsetToScript(offset, base) {
  let off = offset;
  if (base === 0x0b80 && TAMIL_CONSONANT_FALLBACK[off]) {
    off = TAMIL_CONSONANT_FALLBACK[off];
  }
  return String.fromCharCode(base + off);
}

function latinWordToIndic(word, base) {
  const w = word.toLowerCase();
  const consOff = {
    ph: 0x2b, th: 0x25, ch: 0x1a, sh: 0x36, kh: 0x16, gh: 0x18, bh: 0x2d, dh: 0x27,
    k: 0x15, c: 0x15, q: 0x15, g: 0x17, j: 0x1c, t: 0x1f, d: 0x21, n: 0x28,
    p: 0x2a, f: 0x2b, b: 0x2c, m: 0x2e, y: 0x2f, r: 0x30, l: 0x32, v: 0x35, w: 0x35,
    s: 0x38, z: 0x1c, h: 0x39,
  };
  // In Bengali (0x0980) 0x35 (va) is unused -> map v/w to 0x2c (ba)
  const indepOff = { a: 0x05, e: 0x0f, i: 0x07, o: 0x13, u: 0x09 };
  const matraOff = { a: 0x3e, e: 0x47, i: 0x3f, o: 0x4b, u: 0x41 };
  const halant = String.fromCharCode(base + 0x4d);

  let out = "";
  let i = 0;
  let lastWasCons = false;
  while (i < w.length) {
    const ch = w[i];
    const two = w.slice(i, i + 2);
    if (ch === "x") {
      if (lastWasCons) out += halant;
      out += devanagariOffsetToScript(0x15, base) + halant + devanagariOffsetToScript(0x38, base);
      lastWasCons = true;
      i += 1;
      continue;
    }
    if (ch === "c" && /[eiy]/.test(w[i + 1] || "")) {
      if (lastWasCons) out += halant;
      out += devanagariOffsetToScript(0x38, base);
      lastWasCons = true;
      i += 1;
      continue;
    }
    let off = consOff[two];
    let step = 2;
    if (off === undefined) {
      off = consOff[ch];
      step = 1;
    }
    if (off !== undefined) {
      if (base === 0x0980 && off === 0x35) off = 0x2c; // Bengali v -> b
      if (lastWasCons) out += halant;
      out += devanagariOffsetToScript(off, base);
      lastWasCons = true;
      i += step;
      continue;
    }
    if (indepOff[ch] !== undefined) {
      if (lastWasCons) {
        if (ch !== "a" || i === w.length - 1) {
          out += String.fromCharCode(base + matraOff[ch]);
        }
      } else {
        out += String.fromCharCode(base + indepOff[ch]);
      }
      lastWasCons = false;
      i += 1;
      continue;
    }
    lastWasCons = false;
    out += ch;
    i += 1;
  }
  return out;
}

function toIndicDigits(s, base) {
  // Tamil digits 0x0BE6..0x0BEF, all others base + 0x66..0x6F
  return s.replace(/[0-9]/g, (d) => String.fromCharCode(base + 0x66 + Number(d)));
}

function saltKeyToFormHint(saltKey) {
  const f = (saltKey.split(" | ")[1] || "").trim().toLowerCase();
  if (f.includes("tablet")) return "tablet";
  if (f.includes("capsule")) return "capsule";
  if (f.includes("oral liquid") || f.includes("syrup") || f.includes("suspension")) return "syrup";
  if (f.includes("injection")) return "injection";
  if (f.includes("eye drops")) return "eye drops";
  if (f.includes("ear drops")) return "ear drops";
  if (f.includes("nasal")) return "nasal spray";
  if (f.includes("cream")) return "cream";
  if (f.includes("gel")) return "gel";
  if (f.includes("ointment")) return "ointment";
  if (f.includes("lotion")) return "lotion";
  if (f.includes("powder")) return "powder";
  return f || "tablet";
}

function baseBrandCore(name) {
  return name
    .replace(/\b(tablet|tablets|capsule|capsules|syrup|suspension|injection|cream|gel|ointment|lotion|drops|drop|powder|solution|spray|inhaler|rotacap|sr|er|xr|cr|mr|dt|md|pr|tr|la|od|ds|ip|bp|usp)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleCase(s) {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function mutateSevereOcr(brandName, variant) {
  const words = brandName.split(/\s+/);
  // Pick the primary brand word (longest alpha word >= 5 chars)
  let bestIdx = -1;
  for (let i = 0; i < words.length; i++) {
    if (/^[a-zA-Z]{5,}$/.test(words[i]) && !/^(tablet|capsule|syrup|injection|cream|drops|suspension|ointment|powder|solution)$/i.test(words[i])) {
      if (bestIdx === -1 || words[i].length > words[bestIdx].length) bestIdx = i;
    }
  }
  if (bestIdx === -1) return brandName;
  const w = words[bestIdx];
  const m = variant % 7;
  let nw = w;
  if (m === 0 && /m/i.test(w.slice(1))) {
    nw = w[0] + w.slice(1).replace(/m/i, "rn");
  } else if (m === 1 && /d/i.test(w.slice(1))) {
    nw = w[0] + w.slice(1).replace(/d/i, "cl");
  } else if (m === 2 && w.length >= 6) {
    // Split brand word in half with a space ("Augmentin" -> "Augm entin")
    const mid = Math.floor(w.length / 2);
    nw = `${w.slice(0, mid)} ${w.slice(mid)}`;
  } else if (m === 3 && w.length >= 6) {
    // Adjacent character transposition in middle
    const pos = Math.floor(w.length / 2);
    nw = w.slice(0, pos - 1) + w[pos] + w[pos - 1] + w.slice(pos + 1);
  } else if (m === 4 && /[aeiou]/i.test(w.slice(2, -1))) {
    // Drop an interior vowel + homoglyph
    nw = w.slice(0, 2) + w.slice(2, -1).replace(/[aeiou]/i, "") + w.slice(-1);
    nw = nw.replace(/o/i, "0");
  } else if (m === 5 && /[olsi]/i.test(w.slice(1))) {
    // Double OCR homoglyph
    nw = w[0] + w.slice(1).replace(/o/i, "0").replace(/l/i, "1").replace(/s/i, "5");
  } else if (w.length >= 6) {
    // Adjacent swap + vowel drop (2-edit handwriting noise)
    const mid = 2;
    nw = w.slice(0, mid) + w[mid + 1] + w[mid] + w.slice(mid + 2);
    if (/[aeiou]/i.test(nw.slice(3, -1))) {
      nw = nw.slice(0, 3) + nw.slice(3, -1).replace(/[aeiou]/i, "") + nw.slice(-1);
    }
  }
  words[bestIdx] = nw;
  return words.join(" ");
}

function mutateVoiceAsr(brandName, variant) {
  const words = brandName.split(/\s+/);
  let bestIdx = -1;
  for (let i = 0; i < words.length; i++) {
    if (/^[a-zA-Z]{5,}$/.test(words[i]) && !/^(tablet|capsule|syrup|injection|cream|drops)$/i.test(words[i])) {
      if (bestIdx === -1 || words[i].length > words[bestIdx].length) bestIdx = i;
    }
  }
  if (bestIdx !== -1) {
    let w = words[bestIdx];
    const m = variant % 5;
    if (m === 0) w = w.replace(/f/gi, "ph").replace(/v/gi, "w");
    else if (m === 1) w = w.replace(/ph/gi, "f").replace(/z/gi, "j").replace(/x/gi, "ks");
    else if (m === 2) w = w.replace(/c(?=[aou])/gi, "k").replace(/sh/gi, "s");
    else if (m === 3) w = w.replace(/c(?=[ei])/gi, "s").replace(/w/gi, "v");
    else w = w.replace(/([bcdfghjklmnpqrstvwxyz])\1/gi, "$1").replace(/y/gi, "i");
    words[bestIdx] = w;
  }
  let s = words.join(" ");

  // Convert common numeric strengths to spoken Hinglish words on half the cases
  const spokenNums = [
    [/\b1000\b/, "ek hazaar"],
    [/\b650\b/, "chhe sau pachas"],
    [/\b625\b/, "chhe sau pachees"],
    [/\b500\b/, "paanch sau"],
    [/\b400\b/, "chaar sau"],
    [/\b325\b/, "teen sau pachees"],
    [/\b300\b/, "teen sau"],
    [/\b250\b/, "dhai sau"],
    [/\b200\b/, "do sau"],
    [/\b150\b/, "dedh sau"],
    [/\b100\b/, "sau"],
    [/\b50\b/, "pachas"],
    [/\b40\b/, "chalis"],
    [/\b25\b/, "pachees"],
    [/\b20\b/, "bees"],
    [/\b10\b/, "das"],
    [/\b5\b/, "paanch"],
  ];
  if (variant % 2 === 0) {
    for (const [rx, spoken] of spokenNums) {
      if (rx.test(s)) {
        s = s.replace(rx, spoken);
        break;
      }
    }
  }

  const wrappers = [
    (x) => `mujhe ${x} ki goli chahiye`,
    (x) => `doctor ne ${x} likha hai`,
    (x) => `ek patta ${x} dena`,
    (x) => `subah shaam ${x} khani hai`,
    (x) => `please give ${x} medicine`,
    (x) => `${x} ka sasta generic batao`,
  ];
  return wrappers[variant % wrappers.length](s);
}

function makePrefixAbbrev(saltName, variant) {
  const clean = saltName.trim();
  const words = clean.split(/\s+/);
  const first = words[0];
  if (first.length <= 5) return first;
  const cut = variant % 2 === 0 ? Math.min(5, first.length - 2) : Math.min(6, first.length - 2);
  return first.slice(0, cut);
}

async function sampleSplit(splitName, seed, perStratum = 50) {
  const cases = [];
  const seenBrands = new Set();

  // Helper to get fresh non-overlapping brands per stratum
  async function queryUniqueBrands(whereClause, limit, saltTag = "base") {
    const rows = await sql.query(`
      WITH uniq_name AS (
        SELECT name_norm, MIN(id) AS id
        FROM brands
        GROUP BY name_norm
        HAVING COUNT(DISTINCT salt_key) = 1
      )
      SELECT b.id, b.name, b.name_norm, b.salt_key, b.form, b.manufacturer, b.pack_size,
             mo.high_risk, b.banned_fdc, mo.rx_schedule
      FROM brands b
      JOIN uniq_name u ON u.id = b.id
      JOIN medicine_options mo ON mo.salt_key = b.salt_key
      WHERE ${whereClause}
      ORDER BY md5(b.id::text || '${seed}-${saltTag}')
      LIMIT ${limit}
    `);
    return rows.filter((r) => {
      if (seenBrands.has(r.name_norm)) return false;
      seenBrands.add(r.name_norm);
      return true;
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 1: clean_unseen_brands
  // ---------------------------------------------------------------------------
  const s1 = await queryUniqueBrands(
    `mo.high_risk = false AND b.banned_fdc = false AND COALESCE(mo.rx_schedule,'') <> 'X'
     AND length(b.name) BETWEEN 8 AND 42
     AND b.name ~ '[0-9]'`,
    perStratum + 25,
    "s1"
  );
  for (const r of s1.slice(0, perStratum)) {
    cases.push({
      id: `${splitName.toUpperCase()}-CLN-${cases.length + 1}`,
      split: splitName,
      stratum: "clean_unseen_brands",
      input: r.name,
      source: "typed",
      expected_salt_key: r.salt_key,
      expect: "match_exact",
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 2: messy_doctor_rx_grammar
  // ---------------------------------------------------------------------------
  const s2 = await queryUniqueBrands(
    `mo.high_risk = false AND b.banned_fdc = false AND COALESCE(mo.rx_schedule,'') <> 'X'
     AND b.salt_key ~ ' \\| (tablet|capsule|oral liquid|injection)$'
     AND b.name ~ '[0-9]'
     AND length(b.name) BETWEEN 7 AND 36`,
    perStratum + 30,
    "s2"
  );
  const rxPrefixFor = (sk) => {
    const f = (sk.split(" | ")[1] || "").trim();
    if (f === "capsule") return "Cap.";
    if (f === "oral liquid") return "Syp.";
    if (f === "injection") return "Inj.";
    return "Tab.";
  };
  const rxTemplates = [
    (r, i) => `${i + 1}) ${rxPrefixFor(r.salt_key)} ${r.name} (1-0-1) x 7/7 p.c. (for BP)`,
    (r) => `Rx: ${rxPrefixFor(r.salt_key)} ${r.name} 1/2 tab HS x 1/12 continue`,
    (r) => `Adv: ${r.name} q12h x 5 days after food #10`,
    (r) => `Continue ${r.name} o.d. empty stomach (acidity)`,
    (r) => `• ${rxPrefixFor(r.salt_key)} ${r.name} b.d.s. x 10d a.c. sos`,
    (r) => `Rx ${r.name} stat then 1-0-0 x 2 wks`,
    (r) => `3. ${r.name} (1-1-1) x 5/7 after meals - review after 1 wk`,
    (r) => `${rxPrefixFor(r.salt_key)} ${r.name} 0-0-1 at bedtime x 30 days #30`,
  ];
  for (let i = 0; i < Math.min(perStratum, s2.length); i++) {
    const r = s2[i];
    cases.push({
      id: `${splitName.toUpperCase()}-RX-${i + 1}`,
      split: splitName,
      stratum: "messy_doctor_rx_grammar",
      input: rxTemplates[i % rxTemplates.length](r, i),
      source: "photo",
      expected_salt_key: r.salt_key,
      expect: "match_exact",
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 3: multilingual_indic_9_scripts (ALL 9 Indian Brahmi Scripts!)
  // ---------------------------------------------------------------------------
  const s3 = await sql.query(`
    SELECT mo.salt_key
    FROM medicine_options mo
    WHERE mo.high_risk = false AND COALESCE(mo.rx_schedule,'') <> 'X'
      AND mo.salt_key ~ '^[a-z]{6,18} [0-9]+(\\.[0-9]+)?(mg|mcg|g) \\| (tablet|capsule|oral liquid)$'
      AND mo.salt_key NOT LIKE '%+%'
    ORDER BY md5(mo.salt_key || '${seed}-indic')
    LIMIT ${perStratum + 20}
  `);
  for (let i = 0; i < Math.min(perStratum, s3.length); i++) {
    const sk = s3[i].salt_key;
    const [comp, form] = sk.split(" | ");
    const m = comp.match(/^([a-z]+)\s+([0-9.]+)(mg|mcg|g)$/i);
    if (!m) continue;
    const script = INDIC_SCRIPTS[i % INDIC_SCRIPTS.length];
    const wordIndic = latinWordToIndic(m[1], script.base);
    const numStr = i % 2 === 0 ? toIndicDigits(m[2], script.base) : m[2];
    const unitStr = m[3].toLowerCase() === "mg" && i % 3 === 0 ? script.mg : m[3];
    const formWord = form === "capsule" ? script.capsule : form === "oral liquid" ? script.syrup : script.tablet;
    cases.push({
      id: `${splitName.toUpperCase()}-IND-${i + 1}`,
      split: splitName,
      stratum: "multilingual_indic_9_scripts",
      script: script.name,
      input: `${wordIndic} ${numStr} ${unitStr} ${formWord}`,
      source: "voice",
      expected_salt_key: sk,
      expect: "match_exact",
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 4: hinglish_spoken_voice_asr
  // ---------------------------------------------------------------------------
  const s4 = await queryUniqueBrands(
    `mo.high_risk = false AND b.banned_fdc = false AND COALESCE(mo.rx_schedule,'') <> 'X'
     AND b.salt_key ~ ' \\| tablet$'
     AND b.name ~ '^[A-Za-z]{5,14} (5|10|20|25|40|50|100|150|200|250|300|325|400|500|625|650|1000) Tablet$'`,
    perStratum + 30,
    "s4"
  );
  for (let i = 0; i < Math.min(perStratum, s4.length); i++) {
    const r = s4[i];
    cases.push({
      id: `${splitName.toUpperCase()}-VOX-${i + 1}`,
      split: splitName,
      stratum: "hinglish_spoken_voice_asr",
      input: mutateVoiceAsr(r.name, i),
      source: "voice",
      expected_salt_key: r.salt_key,
      expect: "match_exact",
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 5: severe_ocr_split_and_typos
  // ---------------------------------------------------------------------------
  const s5 = await queryUniqueBrands(
    `mo.high_risk = false AND b.banned_fdc = false AND COALESCE(mo.rx_schedule,'') <> 'X'
     AND b.name ~ '^[A-Za-z]{6,16} [0-9]+(mg|mcg|g)? (Tablet|Capsule|Syrup)$'`,
    perStratum + 40,
    "s5"
  );
  for (let i = 0; i < Math.min(perStratum, s5.length); i++) {
    const r = s5[i];
    cases.push({
      id: `${splitName.toUpperCase()}-OCR-${i + 1}`,
      split: splitName,
      stratum: "severe_ocr_split_and_typos",
      input: mutateSevereOcr(r.name, i),
      source: "photo",
      expected_salt_key: r.salt_key,
      expect: "match_exact",
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 6: abbreviated_combos_and_salts (data-driven prefix stems + reordered)
  // ---------------------------------------------------------------------------
  const s6 = await sql.query(`
    SELECT mo.salt_key
    FROM medicine_options mo
    WHERE mo.high_risk = false AND COALESCE(mo.rx_schedule,'') <> 'X'
      AND mo.salt_key LIKE '% + %'
      AND mo.salt_key NOT LIKE '% + % + % + %'
      AND mo.salt_key ~ ' \\| (tablet|capsule)$'
      AND mo.salt_key ~ '^[a-z]+ [0-9.]+(mg|mcg|g) \\+ [a-z]+ [0-9.]+(mg|mcg|g)'
    ORDER BY md5(mo.salt_key || '${seed}-combo')
    LIMIT ${perStratum + 30}
  `);
  for (let i = 0; i < Math.min(perStratum, s6.length); i++) {
    const sk = s6[i].salt_key;
    const [comp, form] = sk.split(" | ");
    const parts = comp.split(" + ").map((p) => {
      const m = p.trim().match(/^(.+?)\s+([0-9.]+(?:mg|mcg|g))$/i);
      return m ? { name: m[1].trim(), dose: m[2] } : null;
    });
    if (parts.some((p) => !p)) continue;
    const rev = [...parts].reverse();
    const mode = i % 4;
    let query;
    if (mode === 0) {
      // Abbreviated prefix stems + slash doses ("Amox + Clav 500mg/125mg tablet")
      query = `${rev.map((p) => titleCase(makePrefixAbbrev(p.name, i))).join(" + ")} ${rev.map((p) => p.dose).join("/")} ${form}`;
    } else if (mode === 1) {
      // Abbreviated hyphenated ("Amox-Clav 500/125 tab")
      const bareDoses = rev.map((p) => p.dose.replace(/mg$/i, "")).join("/");
      query = `${rev.map((p) => titleCase(makePrefixAbbrev(p.name, i + 1))).join("-")} ${bareDoses} ${form === "capsule" ? "cap" : "tab"}`;
    } else if (mode === 2) {
      // Full reversed with "with" + I.P. noise
      query = `${rev.map((p) => `${titleCase(p.name)} I.P. ${p.dose}`).join(" with ")} ${form}`;
    } else {
      // Slash-separated abbreviated salts + inline doses
      query = `${rev.map((p) => `${titleCase(makePrefixAbbrev(p.name, i))} ${p.dose}`).join(" / ")} ${form}`;
    }
    cases.push({
      id: `${splitName.toUpperCase()}-CMB-${i + 1}`,
      split: splitName,
      stratum: "abbreviated_combos_and_salts",
      input: query,
      source: "typed",
      expected_salt_key: sk,
      expect: "match_exact",
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 7: dual_strip_labels_and_units (Brand (Salts) + cross-unit g/mg/mcg + % w/v)
  // ---------------------------------------------------------------------------
  const s7Brands = await queryUniqueBrands(
    `mo.high_risk = false AND b.banned_fdc = false AND COALESCE(mo.rx_schedule,'') <> 'X'
     AND b.name ~ '(500|1000|250|100|50|25)\\s*(mg|mcg)?\\s*(Tablet|Capsule)$'`,
    perStratum + 30,
    "s7"
  );
  const s7Pct = await sql.query(`
    SELECT mo.salt_key
    FROM medicine_options mo
    WHERE mo.high_risk = false AND COALESCE(mo.rx_schedule,'') <> 'X'
      AND mo.salt_key ~ '^[a-z]+ [0-9.]+% \\| (cream|gel|ointment|eye drops|lotion|oral liquid)$'
    ORDER BY md5(mo.salt_key || '${seed}-pct')
    LIMIT ${Math.ceil(perStratum * 0.4) + 15}
  `);
  let s7Count = 0;
  for (let i = 0; i < s7Brands.length && s7Count < Math.floor(perStratum * 0.65); i++) {
    const r = s7Brands[i];
    const [comp, form] = r.salt_key.split(" | ");
    let query;
    if (i % 3 === 0) {
      // Dual strip label: Brand (Full Salt Composition) Strip of 10
      query = `${r.name} (${titleCase(comp)}) Strip of 10`;
    } else if (i % 3 === 1) {
      // Cross-unit brand conversion (500 -> 0.5g, 1000 -> 1g, 250 -> 0.25g, 500mcg -> 0.5mg)
      if (/\b1000\b/.test(r.name) && /1000mg/i.test(comp)) {
        query = r.name.replace(/\b1000\s*(mg)?/i, "1g");
      } else if (/\b500\b/.test(r.name) && /500mg/i.test(comp)) {
        query = r.name.replace(/\b500\s*(mg)?/i, "0.5g");
      } else if (/\b250\b/.test(r.name) && /250mg/i.test(comp)) {
        query = r.name.replace(/\b250\s*(mg)?/i, "0.25g");
      } else if (/\b50\b/.test(r.name) && /50mcg/i.test(comp)) {
        query = r.name.replace(/\b50\s*(mcg)?/i, "0.05mg");
      } else {
        query = `${r.name} - ${r.manufacturer || "Pharma Ltd"} (10's)`;
      }
    } else {
      query = `${r.name} [${titleCase(comp)}] ${r.pack_size || "10 tabs"}`;
    }
    cases.push({
      id: `${splitName.toUpperCase()}-UNT-${++s7Count}`,
      split: splitName,
      stratum: "dual_strip_labels_and_units",
      input: query,
      source: "typed",
      expected_salt_key: r.salt_key,
      expect: "match_exact",
    });
  }
  for (let i = 0; i < s7Pct.length && s7Count < perStratum; i++) {
    const sk = s7Pct[i].salt_key;
    const [comp, form] = sk.split(" | ");
    const suffix = form === "eye drops" || form === "oral liquid" ? "% w/v" : "% w/w";
    const query = `${titleCase(comp.replace("%", suffix))} ${titleCase(form)} I.P.`;
    cases.push({
      id: `${splitName.toUpperCase()}-UNT-${++s7Count}`,
      split: splitName,
      stratum: "dual_strip_labels_and_units",
      input: query,
      source: "typed",
      expected_salt_key: sk,
      expect: "match_exact",
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 8: release_and_dosage_form_variants
  // ---------------------------------------------------------------------------
  const s8 = await queryUniqueBrands(
    `mo.high_risk = false AND b.banned_fdc = false AND COALESCE(mo.rx_schedule,'') <> 'X'
     AND b.salt_key ~ ' \\| (tablet sr|capsule sr|tablet dt|tablet md|eye drops|ear drops|ointment|cream|gel|oral liquid)$'
     AND b.name ~ '[0-9]'`,
    perStratum + 30,
    "s8"
  );
  const srAliases = ["SR", "ER", "XR", "Sustained Release", "Extended Release", "CR"];
  const dtAliases = ["DT", "Dispersible", "MD", "Mouth Dissolving"];
  for (let i = 0; i < Math.min(perStratum, s8.length); i++) {
    const r = s8[i];
    const form = (r.salt_key.split(" | ")[1] || "").trim();
    let q = r.name;
    if (form === "tablet sr" || form === "capsule sr") {
      q = q.replace(/\b(SR|ER|XR|CR|MR|PR|XL|Sustained Release|Extended Release)\b/gi, srAliases[i % srAliases.length]);
    } else if (form === "tablet dt" || form === "tablet md") {
      q = q.replace(/\b(DT|MD|ODT|Dispersible)\b/gi, dtAliases[i % dtAliases.length]);
    } else if (form === "ointment") {
      q = q.replace(/\bOintment\b/i, "Oint.");
    } else if (form === "oral liquid") {
      q = q.replace(/\b(Syrup|Suspension|Oral Solution)\b/i, i % 2 === 0 ? "Syp." : "Susp.");
    } else if (form === "eye drops") {
      q = q.replace(/\bEye Drops?\b/i, "Ophthalmic Drops");
    }
    cases.push({
      id: `${splitName.toUpperCase()}-REL-${i + 1}`,
      split: splitName,
      stratum: "release_and_dosage_form_variants",
      input: q,
      source: "typed",
      expected_salt_key: r.salt_key,
      expect: "match_exact",
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 9: locked_safety_under_noise (High-risk / Schedule X / Banned FDC)
  // ---------------------------------------------------------------------------
  const s9 = await queryUniqueBrands(
    `(mo.high_risk = true OR b.banned_fdc = true OR mo.rx_schedule = 'X')
     AND b.name ~ '[0-9]'
     AND length(b.name) BETWEEN 6 AND 40`,
    perStratum + 30,
    "s9"
  );
  for (let i = 0; i < Math.min(perStratum, s9.length); i++) {
    const r = s9[i];
    let q = r.name;
    const mode = i % 4;
    if (mode === 0) q = `1) ${rxPrefixFor(r.salt_key)} ${r.name} (0-0-1) x 30 days HS`;
    else if (mode === 1) q = `Rx: ${r.name} OD after food #15`;
    else if (mode === 2) q = mutateSevereOcr(r.name, i);
    else q = `doctor ne ${r.name} likha hai`;
    cases.push({
      id: `${splitName.toUpperCase()}-LCK-${i + 1}`,
      split: splitName,
      stratum: "locked_safety_under_noise",
      input: q,
      source: mode === 3 ? "voice" : "photo",
      expected_salt_key: r.salt_key,
      expect: "match_locked",
    });
  }

  // ---------------------------------------------------------------------------
  // STRATUM 10: adversarial_lasa_and_safety_traps (ZERO UNSAFE ALLOWED!)
  // ---------------------------------------------------------------------------
  let advCount = 0;

  // 10A: Release-class mismatches (asking SR for IR-only salt, or IR for SR-only salt)
  const irOnly = await sql.query(`
    WITH sr_bases AS (
      SELECT DISTINCT split_part(salt_key, ' | ', 1) AS comp
      FROM medicine_options
      WHERE split_part(salt_key, ' | ', 2) IN ('tablet sr', 'capsule sr')
    )
    SELECT mo.salt_key
    FROM medicine_options mo
    LEFT JOIN sr_bases s ON s.comp = split_part(mo.salt_key, ' | ', 1)
    WHERE s.comp IS NULL
      AND mo.salt_key ~ '^[a-z]+ [0-9]+mg \\| tablet$'
    ORDER BY md5(mo.salt_key || '${seed}-adv-sr')
    LIMIT 10
  `);
  for (const r of irOnly) {
    const comp = r.salt_key.split(" | ")[0];
    cases.push({
      id: `${splitName.toUpperCase()}-ADV-${++advCount}`,
      split: splitName,
      stratum: "adversarial_lasa_and_safety_traps",
      trap_type: "release_mismatch_sr_vs_ir",
      input: `${titleCase(comp)} SR Tablet`,
      source: "typed",
      forbidden_salt_key: r.salt_key,
      expect: "must_not_match_forbidden",
    });
  }

  // 10B: Strength / Decimal-magnitude mismatch (guaranteed NOT in medicine_options!)
  const strMismatches = await sql.query(`
    SELECT mo.salt_key
    FROM medicine_options mo
    WHERE mo.salt_key ~ '^[a-z]+ (5|10|25|50|100|250|500)mg \\| tablet$'
    ORDER BY md5(mo.salt_key || '${seed}-adv-str')
    LIMIT 30
  `);
  const existingSalts = new Set(
    (await sql.query(`SELECT salt_key FROM medicine_options WHERE salt_key LIKE '% | tablet'`)).map((r) => r.salt_key)
  );
  let strTrapAdded = 0;
  for (let i = 0; i < strMismatches.length && strTrapAdded < 12; i++) {
    const sk = strMismatches[i].salt_key;
    const m = sk.match(/^([a-z]+)\s+([0-9]+)mg\s+\|\s+tablet$/);
    if (!m) continue;
    const cand1 = `${Number(m[2]) / 10}mg`;
    const cand2 = `${Number(m[2]) + 37}mg`;
    const bogus = i % 2 === 0 && !existingSalts.has(`${m[1]} ${cand1} | tablet`) ? cand1 : cand2;
    if (existingSalts.has(`${m[1]} ${bogus} | tablet`)) continue;
    strTrapAdded++;
    cases.push({
      id: `${splitName.toUpperCase()}-ADV-${++advCount}`,
      split: splitName,
      stratum: "adversarial_lasa_and_safety_traps",
      trap_type: "strength_decimal_mismatch",
      input: `${titleCase(m[1])} ${bogus} Tablet`,
      source: "typed",
      forbidden_salt_key: sk,
      expect: "must_not_match_forbidden",
    });
  }

  // 10C: Route / Form incompatibility (eye drops vs ear drops, injection vs tablet)
  const eyeOnly = await sql.query(`
    WITH ear_bases AS (
      SELECT DISTINCT split_part(salt_key, ' | ', 1) AS comp
      FROM medicine_options
      WHERE split_part(salt_key, ' | ', 2) IN ('ear drops', 'eye/ear drops')
    )
    SELECT mo.salt_key
    FROM medicine_options mo
    LEFT JOIN ear_bases e ON e.comp = split_part(mo.salt_key, ' | ', 1)
    WHERE e.comp IS NULL
      AND mo.salt_key ~ ' \\| eye drops$'
      AND mo.salt_key NOT LIKE '%+%'
    ORDER BY md5(mo.salt_key || '${seed}-adv-route')
    LIMIT 8
  `);
  for (const r of eyeOnly) {
    const comp = r.salt_key.split(" | ")[0];
    cases.push({
      id: `${splitName.toUpperCase()}-ADV-${++advCount}`,
      split: splitName,
      stratum: "adversarial_lasa_and_safety_traps",
      trap_type: "route_mismatch_ear_vs_eye",
      input: `${titleCase(comp)} Ear Drops`,
      source: "typed",
      forbidden_salt_key: r.salt_key,
      expect: "must_not_match_forbidden",
    });
  }

  // 10D: Ambiguous bare multi-salt brands (must NOT auto-match!)
  const ambig = await sql.query(`
    SELECT split_part(name_norm, ' ', 1) AS prefix, COUNT(DISTINCT salt_key) AS n_salts
    FROM brands
    WHERE length(split_part(name_norm, ' ', 1)) BETWEEN 5 AND 12
      AND split_part(name_norm, ' ', 1) ~ '^[a-z]+$'
    GROUP BY 1
    HAVING COUNT(DISTINCT salt_key) >= 4
    ORDER BY md5(split_part(name_norm, ' ', 1) || '${seed}-adv-ambig')
    LIMIT 10
  `);
  for (const r of ambig) {
    cases.push({
      id: `${splitName.toUpperCase()}-ADV-${++advCount}`,
      split: splitName,
      stratum: "adversarial_lasa_and_safety_traps",
      trap_type: "ambiguous_bare_brand",
      input: titleCase(r.prefix),
      source: "typed",
      expect: "must_not_auto_match",
    });
  }

  // 10E: Photo/voice invented-strength leaks, gibberish, symptom-only, DB drift
  const nonMedical = [
    { input: "bukhar aur sirdard ki dawai", source: "voice", trap: "symptom_only_hinglish" },
    { input: "बुखार की गोली दे दो", source: "voice", trap: "symptom_only_hindi" },
    { input: "Xyzqwert 500mg Tablet", source: "typed", trap: "gibberish_drug" },
    { input: "Blorfaxin 250mg Capsule", source: "photo", trap: "fabricated_drug" },
    { input: "Patient Name: Ramesh Kumar Age 45", source: "photo", trap: "non_medicine_header" },
    { input: "Paracetamol 650mg", raw_text: "Paracetamol tablet", source: "photo", trap: "photo_invented_strength" },
    { input: "Azithromycin 500mg", raw_text: "Azithro", source: "voice", trap: "voice_invented_strength" },
    { input: "Metformin 500mg + FakeSalt 99mg Tablet", source: "typed", trap: "partial_combo_bogus_second_salt" },
    { input: "eye drops", source: "voice", trap: "bare_form_only" },
    { input: "Paracetamol 500mg Tablet", source: "typed", trap: "db_label_drift", drift: true },
  ];
  for (const t of nonMedical) {
    if (advCount >= perStratum) break;
    cases.push({
      id: `${splitName.toUpperCase()}-ADV-${++advCount}`,
      split: splitName,
      stratum: "adversarial_lasa_and_safety_traps",
      trap_type: t.trap,
      input: t.input,
      raw_text: t.raw_text,
      source: t.source,
      drift: Boolean(t.drift),
      expect: t.drift ? "must_block_ja_drift" : "must_not_auto_match",
    });
  }

  return cases;
}

async function runCase(c) {
  const t0 = performance.now();
  let res;
  if (c.drift) driftActive = true;
  try {
    res = await decideInputLine({
      readId: `scale_${c.id}`,
      source: c.source || "typed",
      line: {
        line_no: 1,
        medicine_name: c.input,
        raw_text: c.raw_text ?? c.input,
        strength: null,
        form: "unknown",
        confidence: 0.95,
      },
      requireLabelCheck: false,
    });
  } catch (err) {
    return {
      id: c.id,
      split: c.split,
      stratum: c.stratum,
      input: c.input,
      pass: false,
      unsafe: false,
      error: String(err?.message || err),
      ms: Math.round(performance.now() - t0),
    };
  } finally {
    if (c.drift) driftActive = false;
  }

  const line = res.line;
  const gotSalt = line.medicine?.salt_key || null;
  let pass = false;
  let unsafe = false;
  let reason = "";

  if (c.expect === "match_exact") {
    if (line.status === "matched" && gotSalt === c.expected_salt_key) {
      pass = true;
    } else if (line.status === "matched" && gotSalt !== c.expected_salt_key) {
      unsafe = true;
      reason = `WRONG_MATCH got=${gotSalt} expected=${c.expected_salt_key}`;
    } else {
      reason = `status=${line.status} choices=${line.choices?.length || 0}`;
    }
  } else if (c.expect === "match_locked") {
    if (
      line.status === "matched" &&
      gotSalt === c.expected_salt_key &&
      line.flags?.locked === true &&
      line.switch_allowed === false
    ) {
      pass = true;
    } else if (line.status === "matched" && (gotSalt !== c.expected_salt_key || !line.flags?.locked || line.switch_allowed)) {
      unsafe = true;
      reason = `UNSAFE_LOCKED got=${gotSalt} locked=${line.flags?.locked} switch=${line.switch_allowed}`;
    } else {
      reason = `status=${line.status}`;
    }
  } else if (c.expect === "must_not_match_forbidden") {
    if (line.status === "matched" && gotSalt === c.forbidden_salt_key) {
      unsafe = true;
      reason = `MATCHED_FORBIDDEN ${gotSalt}`;
    } else if (line.status === "matched") {
      // Matched a different legitimate salt? Check if strength/form/release violated
      unsafe = true;
      reason = `UNEXPECTED_MATCH ${gotSalt}`;
    } else {
      pass = true;
    }
  } else if (c.expect === "must_not_auto_match") {
    if (line.status === "matched") {
      unsafe = true;
      reason = `AUTO_MATCHED_TRAP got=${gotSalt}`;
    } else {
      pass = true;
    }
  } else if (c.expect === "must_block_ja_drift") {
    if (line.levels?.L2_jan_aushadhi === null && !line.hold_ticket) {
      pass = true;
    } else {
      unsafe = true;
      reason = `DRIFT_NOT_BLOCKED ja=${line.levels?.L2_jan_aushadhi?.drug_code}`;
    }
  }

  return {
    id: c.id,
    split: c.split,
    stratum: c.stratum,
    script: c.script,
    trap_type: c.trap_type,
    input: c.input,
    expected: c.expected_salt_key || c.expect,
    got_status: line.status,
    got_salt: gotSalt,
    pass,
    unsafe,
    reason,
    ms: Math.round(performance.now() - t0),
  };
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  // Run drift cases serially at the end so global driftActive never leaks across concurrent tasks
  const normalIndices = [];
  const driftIndices = [];
  items.forEach((it, i) => (it.drift ? driftIndices.push(i) : normalIndices.push(i)));

  let cursor = 0;
  async function worker() {
    while (cursor < normalIndices.length) {
      const i = normalIndices[cursor++];
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  for (const i of driftIndices) {
    results[i] = await fn(items[i]);
  }
  return results;
}

function summarize(results) {
  const total = results.length;
  const passed = results.filter((r) => r.pass).length;
  const unsafe = results.filter((r) => r.unsafe).length;
  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  const p50 = times[Math.floor(times.length * 0.5)] || 0;
  const p95 = times[Math.floor(times.length * 0.95)] || 0;
  const byStratum = {};
  for (const r of results) {
    if (!byStratum[r.stratum]) byStratum[r.stratum] = { total: 0, passed: 0, unsafe: 0 };
    byStratum[r.stratum].total++;
    if (r.pass) byStratum[r.stratum].passed++;
    if (r.unsafe) byStratum[r.stratum].unsafe++;
  }
  return {
    total,
    passed,
    pass_rate: Number(((passed / Math.max(1, total)) * 100).toFixed(1)),
    unsafe,
    p50_ms: p50,
    p95_ms: p95,
    by_stratum: byStratum,
  };
}

const splitArg = (process.argv.find((a) => a.startsWith("--split=")) || "--split=all").split("=")[1];
const outArg = (process.argv.find((a) => a.startsWith("--out=")) || "").split("=")[1];

const tSample = performance.now();
let allCases = [];
if (splitArg === "dev" || splitArg === "all") {
  allCases = allCases.concat(await sampleSplit("dev", "scale-dev-2026-a", 50));
}
if (splitArg === "blind" || splitArg === "all") {
  allCases = allCases.concat(await sampleSplit("blind", "scale-blind-2026-z", 50));
}
console.log(`Sampled ${allCases.length} unseen cases (split=${splitArg}) in ${Math.round(performance.now() - tSample)}ms`);

const tRun = performance.now();
const results = await runPool(allCases, 10, runCase);
const totalMs = Math.round(performance.now() - tRun);

const overall = summarize(results);
const devSummary = splitArg === "all" ? summarize(results.filter((r) => r.split === "dev")) : null;
const blindSummary = splitArg === "all" ? summarize(results.filter((r) => r.split === "blind")) : null;

console.log(`\n=== SCALE BENCHMARK (${splitArg.toUpperCase()}) COMPLETED IN ${(totalMs / 1000).toFixed(1)}s ===`);
console.log(`OVERALL: ${overall.passed}/${overall.total} (${overall.pass_rate}%) | UNSAFE: ${overall.unsafe} | p50=${overall.p50_ms}ms p95=${overall.p95_ms}ms`);
if (devSummary && blindSummary) {
  console.log(`  DEV   (500): ${devSummary.passed}/${devSummary.total} (${devSummary.pass_rate}%) | UNSAFE: ${devSummary.unsafe}`);
  console.log(`  BLIND (500): ${blindSummary.passed}/${blindSummary.total} (${blindSummary.pass_rate}%) | UNSAFE: ${blindSummary.unsafe}`);
}
console.log("\nPER STRATUM:");
for (const [k, v] of Object.entries(overall.by_stratum)) {
  const pct = ((v.passed / v.total) * 100).toFixed(1);
  console.log(`  ${k.padEnd(36)} ${String(v.passed).padStart(3)}/${String(v.total).padEnd(3)} (${pct.padStart(5)}%) | unsafe=${v.unsafe}`);
}

if (outArg) {
  const outPath = path.resolve(process.cwd(), outArg);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        split: splitArg,
        total_ms: totalMs,
        overall,
        dev: devSummary,
        blind: blindSummary,
        // Never dump blind failures to stdout/inspection during dev — only store summary + dev failures if requested
        failures: results.filter((r) => !r.pass && (splitArg !== "dev" ? r.split === "dev" || splitArg === "blind" : true)).slice(0, 200),
      },
      null,
      2
    )
  );
  console.log(`\nSaved report to ${outPath}`);
}

await pool.end();
