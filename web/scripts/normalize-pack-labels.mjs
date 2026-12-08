#!/usr/bin/env node
/**
 * Bounded offline AI pack-label normalizer for public catalogue labels ONLY.
 * - Reads distinct unfamiliar pack labels from Neon (`ja_products.unit_size` / `brands.pack_size`)
 *   and/or `--labels` fixture arguments.
 * - Calls Gemini with a strict JSON schema asking for:
 *     { container_count, quantity_per_container, unit, dimension, verbatim_evidence, uncertain }
 * - Validates every response deterministically (verbatim evidence, numeric match, multiplier,
 *   anti-strength-confusion) and persists accepted + abstained entries in `web/lib/pack-cache.json`.
 * - NEVER processes patient text; NEVER runs on patient requests.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePackKey, validateNormalizedPack } from "../lib/pack-normalizer-core.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, "..");
const CACHE_PATH = path.join(WEB_DIR, "lib", "pack-cache.json");

// Load web/.env.local if GEMINI_API_KEY not already set
const envPath = path.join(WEB_DIR, ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.+)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite"];
const TIMEOUT_MS = Number(process.env.PACK_NORM_TIMEOUT_MS || 15_000);

const SYSTEM_PROMPT = `You normalize public Indian medicine catalogue pack-size labels into structured JSON.
Return ONLY a valid JSON object matching:
{
  "container_count": integer >= 1 or null,
  "quantity_per_container": number > 0 or null,
  "unit": one of ["tab","cap","sachet","spray","dose","ml","g","vial","amp","inj"] or null,
  "dimension": one of ["count","dose","volume_ml","weight_g","vial_pack"] or null,
  "verbatim_evidence": exact substring copied verbatim from the input label that proves the pack quantity, or null,
  "uncertain": boolean
}

STRICT RULES:
1. Distinguish PACK QUANTITY from DRUG STRENGTH / CONCENTRATION:
   - "120 mcg per actuation" is a strength, NOT total sprays -> uncertain: true.
   - "20 mg per ml, bottle of 30 ml" -> container_count: 1, quantity_per_container: 30, unit: "ml", dimension: "volume_ml", verbatim_evidence: "bottle of 30 ml", uncertain: false.
   - "2 bottles of 30 ml each" -> container_count: 2, quantity_per_container: 30, unit: "ml", dimension: "volume_ml", verbatim_evidence: "2 bottles of 30 ml each", uncertain: false.
2. Metered-dose sprays & inhalers:
   - "bottle of 100 MDI Nasal Spray" or "100 MDI" -> container_count: 1, quantity_per_container: 100, unit: "spray", dimension: "dose", verbatim_evidence: "100 MDI", uncertain: false.
   - "120 metered doses" or "120 MDI" -> container_count: 1, quantity_per_container: 120, unit: "spray", dimension: "dose", uncertain: false.
   - "box of 1 inhaler" (NO dose count stated) -> uncertain: true! Do NOT guess 1.
3. Never invent numbers. verbatim_evidence MUST be an exact substring of the input label.`;

async function callGeminiPackLabel(label) {
  if (!GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY not configured");
  }
  let lastErr;
  for (const model of MODELS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: "user", parts: [{ text: `Pack label: ${label}` }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
          },
        }),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        lastErr = new Error(`Gemini ${model} (${resp.status}): ${text.slice(0, 160)}`);
        if ([429, 503, 504, 404].includes(resp.status)) continue;
        throw lastErr;
      }
      const data = await resp.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const parsed = JSON.parse(rawText);
      return { model, parsed };
    } catch (err) {
      lastErr = err;
      if (String(err).includes("AbortError")) continue;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error("All pack-normalizer models failed");
}

function loadCache() {
  if (!fs.existsSync(CACHE_PATH)) return {};
  const raw = fs.readFileSync(CACHE_PATH, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    // Preserve valid/corrupt cache file rather than silently wiping it with {}
    throw new Error(`Refusing to overwrite unreadable cache at ${CACHE_PATH}: ${String(err)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid pack cache root object at ${CACHE_PATH}`);
  }
  return parsed;
}

function saveCacheAtomic(cache) {
  // Revalidate all "ok" entries before persisting
  const validatedOut = {};
  for (const [k, v] of Object.entries(cache)) {
    if (v && v.status === "ok") {
      const rechecked = validateNormalizedPack(k, {
        container_count: v.container_count,
        quantity_per_container: v.quantity_per_container,
        unit: v.unit,
        dimension: v.dimension,
        verbatim_evidence: v.verbatim_evidence,
        uncertain: false,
      });
      validatedOut[k] = {
        ...rechecked,
        source_model: v.source_model,
        normalized_at: v.normalized_at,
      };
    } else {
      validatedOut[k] = v;
    }
  }
  const tmpPath = `${CACHE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(validatedOut, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, CACHE_PATH);
}

async function main() {
  const args = process.argv.slice(2);
  const limitArg = args.find((a) => a.startsWith("--limit="));
  const limit = Math.min(50, Math.max(1, Number(limitArg?.split("=")[1] || 20)));
  const force = args.includes("--force");
  const fromDb = args.includes("--from-db");

  const defaultFixtures = [
    "bottle of 100 MDI Nasal Spray",
    "120 MDI",
    "120 Metered Doses",
    "120 mcg per actuation",
    "box of 1 inhaler",
    "20 mg per ml, bottle of 30 ml",
    "2 bottles of 30 ml each",
    "bottle of 60 ml Syrup",
    "tube of 15 gm Cream",
    "100 ml Bottle",
    "10's",
    "strip of 15 tablets",
  ];

  const customLabels = args
    .filter((a) => !a.startsWith("--"))
    .map((s) => s.trim())
    .filter(Boolean);

  const cache = loadCache();
  let labels = [];

  if (customLabels.length > 0) {
    labels = [...customLabels];
  } else if (fromDb && process.env.DATABASE_URL) {
    const { Client } = await import("pg");
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      const excludedKeys = force ? [] : Object.keys(cache);
      const jaRes = await db.query(
        `SELECT label FROM (
           SELECT DISTINCT unit_size AS label,
                  lower(trim(regexp_replace(unit_size, '\\s+', ' ', 'g'))) AS norm_key
           FROM ja_products
           WHERE unit_size IS NOT NULL AND units_per_pack IS NULL AND mrp > 0
         ) q
         WHERE NOT (q.norm_key = ANY($1::text[]))
         ORDER BY q.norm_key
         LIMIT $2`,
        [excludedKeys, limit]
      );
      labels.push(...jaRes.rows.map((r) => r.label));

      const remaining = limit - labels.length;
      if (remaining > 0) {
        const alreadyPicked = [...excludedKeys, ...labels.map((l) => normalizePackKey(l))];
        const brandRes = await db.query(
          `SELECT label FROM (
             SELECT DISTINCT pack_size AS label,
                    lower(trim(regexp_replace(pack_size, '\\s+', ' ', 'g'))) AS norm_key
             FROM brands
             WHERE pack_size IS NOT NULL AND units_per_pack IS NULL AND mrp > 0
           ) q
           WHERE NOT (q.norm_key = ANY($1::text[]))
           ORDER BY q.norm_key
           LIMIT $2`,
          [alreadyPicked, remaining]
        );
        labels.push(...brandRes.rows.map((r) => r.label));
      }
    } finally {
      await db.end();
    }
  } else {
    labels = [...defaultFixtures];
  }

  // Deduplicate AND filter out already-cached labels BEFORE applying --limit
  // so repeated --from-db --limit=5 runs always advance through new uncached labels!
  const uniqueLabels = [];
  const seen = new Set();
  let skipped = 0;
  for (const l of labels) {
    const k = normalizePackKey(l);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    if (cache[k] && !force) {
      skipped++;
      continue;
    }
    uniqueLabels.push(l);
    if (uniqueLabels.length >= limit) break;
  }

  let updated = 0;

  for (const label of uniqueLabels) {
    const key = normalizePackKey(label);
    try {
      const { model, parsed } = await callGeminiPackLabel(label);
      const validated = validateNormalizedPack(label, parsed);
      cache[key] = {
        ...validated,
        source_model: model,
        normalized_at: new Date().toISOString().slice(0, 10),
      };
      saveCacheAtomic(cache);
      updated++;
      console.log(`[${validated.status.toUpperCase()}] "${label}" -> total=${validated.total_quantity} ${validated.unit || ""} (ev=${validated.verbatim_evidence || validated.reason})`);
    } catch (err) {
      console.warn(`[ERROR] "${label}" -> ${String(err)}`);
    }
  }

  if (updated > 0) {
    saveCacheAtomic(cache);
  }
  console.log(`Done. updated=${updated}, skipped=${skipped}, cache_total=${Object.keys(cache).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
