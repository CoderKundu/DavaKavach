import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, "..", ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.+)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const { doReadsAgreeOnLine } = await import("../lib/ai/read.ts");
const { parseBilingualTextToLines } = await import("../lib/text/normalize.ts");
const { decideInputLine, resolveSealedTicket } = await import("../lib/match/resolve-line.ts");
const { findNearbyPlaces } = await import("../lib/places.ts");
const { validateNormalizedPack } = await import("../lib/pack-normalizer-core.ts");
const { parsePackUnit, formatPackPriceComparison } = await import("../lib/unit-format.ts");
const { POST: postTextIngest } = await import("../app/api/text/ingest/route.ts");

test("P0 OCR double-read rejects 2.5mg vs 25mg and drops vs tablet", () => {
  const mk = (medicine_name, strength, form) => ({
    line_no: 1,
    raw_text: `${medicine_name} ${strength}`,
    medicine_name,
    strength,
    form,
    frequency: null,
    duration_days: null,
    crossed_out: false,
    given_in_clinic: false,
    confidence: 0.95,
  });
  assert.equal(doReadsAgreeOnLine(mk("Amlodipine", "2.5 mg", "tablet"), { lines: [mk("Amlodipine", "25 mg", "tablet")] }, 0), false);
  assert.equal(doReadsAgreeOnLine(mk("Ofloxacin", "0.3%", "drops"), { lines: [mk("Ofloxacin", "0.3%", "tablet")] }, 0), false);
  assert.equal(doReadsAgreeOnLine(mk("Paracetamol", "500 mg", "tablet"), { lines: [mk("Paracetamol", "500mg", "tablet")] }, 0), true);
});

test("P0 Amoxicilli 500mcg capsule + infection choice never produces 500mg hold", async () => {
  const res = await decideInputLine({
    readId: "acc-1",
    source: "typed",
    line: { line_no: 1, raw_text: "Amoxicilli 500mcg", medicine_name: "Amoxicilli", strength: "500mcg", form: "capsule", confidence: 0.9 },
  });
  assert.notEqual(res.line.status, "matched");
  assert.equal(res.line.hold_ticket ?? null, null);
  if (res.line.ticket && res.line.status === "confirm_by_symptom") {
    const resolved = await resolveSealedTicket({
      ticket: res.line.ticket,
      pick: { icon: "infection" },
    });
    assert.equal(resolved.ok, true);
    if (resolved.ok) {
      assert.notEqual(resolved.line.status, "matched");
      assert.equal(resolved.line.hold_ticket ?? null, null);
    }
  }
});

test("P0 Dolo 650mg/5ml syrup + fever choice never produces 50mg/ml hold", async () => {
  const res = await decideInputLine({
    readId: "acc-2",
    source: "typed",
    line: { line_no: 1, raw_text: "Dolo 650mg/5ml", medicine_name: "Dolo", strength: "650mg/5ml", form: "syrup", confidence: 0.9 },
  });
  assert.notEqual(res.line.status, "matched");
  assert.equal(res.line.hold_ticket ?? null, null);
  if (res.line.ticket && res.line.status === "confirm_by_symptom") {
    const resolved = await resolveSealedTicket({
      ticket: res.line.ticket,
      pick: { icon: "fever_pain" },
    });
    assert.equal(resolved.ok, true);
    if (resolved.ok) {
      assert.notEqual(resolved.line.status, "matched");
      assert.equal(resolved.line.hold_ticket ?? null, null);
    }
  }
});

test("P0 Positive control: fuzzy Panocid 40 + acidity_gas resolves via resolveSealedTicket to matched", async () => {
  const res = await decideInputLine({
    readId: "acc-pos-1",
    source: "typed",
    line: { line_no: 1, raw_text: "Panocid 40", medicine_name: "Panocid 40", strength: "40", form: "tablet", confidence: 0.9 },
  });
  assert.equal(res.line.status, "confirm_by_symptom");
  assert.ok(res.line.ticket, "Expected sealed symptom ticket for fuzzy Panocid 40");
  let resolved = await resolveSealedTicket({
    ticket: res.line.ticket,
    pick: { icon: "acidity_gas" },
  });
  assert.equal(resolved.ok, true);
  if (resolved.ok && resolved.line.status === "ambiguous" && resolved.line.ticket) {
    resolved = await resolveSealedTicket({
      ticket: resolved.line.ticket,
      pick: { choice_index: 0 },
    });
    assert.equal(resolved.ok, true);
  }
  if (resolved.ok) {
    assert.equal(resolved.line.status, "matched");
    assert.ok(resolved.line.medicine?.salt_key.includes("pantoprazole 40mg"), `Unexpected salt_key: ${resolved.line.medicine?.salt_key}`);
    assert.ok(resolved.line.hold_ticket, "Expected valid top-level hold_ticket on resolved positive control");
  }
});

test("P0 POST /api/text/ingest rejects erroneous AI mistranscription (single + mixed prescription)", async () => {
  const origFetch = globalThis.fetch;
  const mockGeminiJson = (lines) =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    language_detected: "en",
                    lines,
                  }),
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );

  // 1) Single line: "Amoxicilli 500mcg capsule" with AI erroneously returning "Amoxicillin 500mg capsule"
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      return mockGeminiJson([
        { raw_text: "Amoxicillin 500mg capsule", medicine_name: "Amoxicillin", strength: "500mg", form: "capsule", confidence: 0.95 },
      ]);
    }
    return origFetch(url, init);
  };
  try {
    const req1 = new Request("http://localhost:3000/api/text/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Amoxicilli 500mcg capsule", lang: "en", device_id: "test-dev-1" }),
    });
    const resp1 = await postTextIngest(req1);
    assert.equal(resp1.status, 200);
    const data1 = await resp1.json();
    assert.equal(data1.lines.length, 1);
    assert.notEqual(data1.lines[0].status, "matched", "Mistranscribed 500mcg->500mg must NOT match");
    assert.equal(data1.lines[0].hold_ticket ?? null, null, "Mistranscribed 500mcg->500mg must NOT mint hold_ticket");

    // 2) Mixed prescription: "Pan 40 tablet, Amoxicilli 500mcg capsule"
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("generativelanguage.googleapis.com")) {
        return mockGeminiJson([
          { raw_text: "Pan 40 tablet", medicine_name: "Pan 40", strength: "40mg", form: "tablet", confidence: 0.99 },
          { raw_text: "Amoxicillin 500mg capsule", medicine_name: "Amoxicillin", strength: "500mg", form: "capsule", confidence: 0.95 },
        ]);
      }
      return origFetch(url, init);
    };
    const req2 = new Request("http://localhost:3000/api/text/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Pan 40 tablet, Amoxicilli 500mcg capsule", lang: "en", device_id: "test-dev-2" }),
    });
    const resp2 = await postTextIngest(req2);
    assert.equal(resp2.status, 200);
    const data2 = await resp2.json();
    assert.equal(data2.lines.length, 2);
    assert.equal(data2.lines[0].status, "matched", "Valid Pan 40 tablet should remain matched");
    assert.ok(data2.lines[0].hold_ticket, "Valid Pan 40 tablet should retain hold_ticket");
    assert.notEqual(data2.lines[1].status, "matched", "Mistranscribed Amoxicilli 500mcg must abstain");
    assert.equal(data2.lines[1].hold_ticket ?? null, null, "Mistranscribed Amoxicilli 500mcg must NOT mint hold_ticket");

    // 3) Equal-strength, equal-form hallucinated drug swap: "Nonsenseword 500mg capsule" -> AI returns "Amoxicillin 500mg capsule"
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("generativelanguage.googleapis.com")) {
        return mockGeminiJson([
          { raw_text: "Amoxicillin 500mg capsule", medicine_name: "Amoxicillin", strength: "500mg", form: "capsule", confidence: 0.99 },
        ]);
      }
      return origFetch(url, init);
    };
    const req3 = new Request("http://localhost:3000/api/text/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Nonsenseword 500mg capsule", lang: "en", device_id: "test-dev-3" }),
    });
    const resp3 = await postTextIngest(req3);
    assert.equal(resp3.status, 200);
    const data3 = await resp3.json();
    assert.equal(data3.lines.length, 1);
    assert.notEqual(data3.lines[0].status, "matched", "Hallucinated Nonsenseword -> Amoxicillin must NOT match");
    assert.equal(data3.lines[0].hold_ticket ?? null, null, "Hallucinated Nonsenseword -> Amoxicillin must NOT mint hold_ticket");

    // 4) Defensible phonetic transliteration positive control via AI fallback:
    //    "Amoksicilin 500mg capsule" -> AI returns "Amoxicillin 500mg capsule"
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("generativelanguage.googleapis.com")) {
        return mockGeminiJson([
          { raw_text: "Amoxicillin 500mg capsule", medicine_name: "Amoxicillin", strength: "500mg", form: "capsule", confidence: 0.99 },
        ]);
      }
      return origFetch(url, init);
    };
    const req4 = new Request("http://localhost:3000/api/text/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Amoksicilin 500mg capsule", lang: "en", device_id: "test-dev-4" }),
    });
    const resp4 = await postTextIngest(req4);
    assert.equal(resp4.status, 200);
    const data4 = await resp4.json();
    assert.equal(data4.lines.length, 1);
    assert.ok(
      data4.lines[0].status === "matched" || data4.lines[0].status === "confirm_by_symptom",
      `Defensible phonetic spelling Amoksicilin 500mg should match or confirm_by_symptom (got ${data4.lines[0].status})`
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("P0 Real text parser preserves slash and per concentrations (Paracetamol 125mg/50ml & Calpol 250mg/10ml)", async () => {
  for (const input of [
    "Paracetamol 125mg/50ml syrup",
    "Paracetamol 125 mg per 50 ml syrup",
    "Calpol 250mg/10ml syrup",
    "Calpol 250 mg per 10 ml syrup",
  ]) {
    const parsed = parseBilingualTextToLines(input);
    assert.equal(parsed.lines.length, 1, `Expected 1 line for "${input}"`);
    const ln = parsed.lines[0];
    assert.ok(
      ln.strength && ln.strength.includes("/"),
      `Expected full concentration preserved for "${input}", got strength="${ln.strength}" name="${ln.medicine_name}"`
    );
    assert.equal(/\d+\s*ml/i.test(ln.medicine_name || ""), false, `Denominator leaked into medicine_name: "${ln.medicine_name}"`);

    const res = await decideInputLine({ readId: `acc-conc-${input}`, source: "typed", line: ln });
    assert.notEqual(res.line.status, "matched", `"${input}" must NOT match wrong concentration`);
    assert.equal(res.line.hold_ticket ?? null, null, `"${input}" must NOT mint a hold ticket`);
    if (res.line.ticket && res.line.status === "confirm_by_symptom") {
      const resolved = await resolveSealedTicket({
        ticket: res.line.ticket,
        pick: { icon: "fever_pain" },
      });
      assert.equal(resolved.ok, true);
      if (resolved.ok) {
        assert.notEqual(resolved.line.status, "matched", `"${input}" + fever_pain must NOT match wrong concentration`);
        assert.equal(resolved.line.hold_ticket ?? null, null);
      }
    }
  }
});

test("P0 Acamprosate 33 & injection rejected; valid 333mg tablet still matches", async () => {
  const r33 = await decideInputLine({
    readId: "acc-3",
    source: "typed",
    line: { line_no: 1, raw_text: "Acamprosate 33", medicine_name: "Acamprosate 33", strength: "33", form: "unknown", confidence: 0.99 },
  });
  assert.notEqual(r33.line.status, "matched");
  assert.equal(r33.line.hold_ticket ?? null, null);

  const rInj = await decideInputLine({
    readId: "acc-4",
    source: "typed",
    line: { line_no: 1, raw_text: "Acamprosate 333mg injection", medicine_name: "Acamprosate", strength: "333mg", form: "injection", confidence: 0.99 },
  });
  assert.notEqual(rInj.line.status, "matched");
  assert.equal(rInj.line.hold_ticket ?? null, null);

  const rOk = await decideInputLine({
    readId: "acc-5",
    source: "typed",
    line: { line_no: 1, raw_text: "Acamprosate 333mg", medicine_name: "Acamprosate", strength: "333mg", form: "tablet", confidence: 0.99 },
  });
  assert.equal(rOk.line.status, "matched");
  assert.equal(rOk.line.medicine?.salt_key, "acamprosate 333mg | tablet");

  // Indian combo brand written with trailing "mg" ("Augmentin 625mg" -> "augmentin 625 duo tablet")
  const rAug = await decideInputLine({
    readId: "acc-5b",
    source: "typed",
    line: { line_no: 1, raw_text: "Augmentin 625mg", medicine_name: "Augmentin", strength: "625mg", form: "unknown", confidence: 0.99 },
  });
  assert.equal(rAug.line.status, "matched");
  assert.equal(rAug.line.medicine?.salt_key, "amoxicillin 500mg + clavulanic acid 125mg | tablet");
});

test("P1 Nearby campus search returns real verified google_places Kendras and preserves Amlodipine 5mg CHC/PHC hints", async () => {
  const near = await findNearbyPlaces({
    origin: { lat: 26.7996, lon: 81.0215 },
    saltKeys: ["amlodipine 5mg | tablet"],
    need: ["ja_kendra", "govt"],
    limit: 6,
  });
  assert.equal(near.ok, true);
  if (!near.ok) return;

  assert.equal(near.data.ja_kendra.length, 6, "Expected 6 verified Kendras within 10km of campus");
  const realKendras = near.data.ja_kendra.filter((k) => !k.is_demo);
  assert.ok(realKendras.length >= 3, `Expected real verified Kendras, got ${realKendras.length}`);

  assert.ok(near.data.govt.length > 0, "Expected CHC/PHC hint facilities for amlodipine 5mg");
  for (const g of near.data.govt) {
    assert.equal(g.free_kind["amlodipine 5mg | tablet"], "salt_only_hint");
  }
});

test("P1 EXPLAIN confirms zero sequential scan on places for Kendras and Govt queries", async () => {
  const { Client } = await import("pg");
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const planKendra = await db.query(`
      EXPLAIN (ANALYZE, BUFFERS)
      SELECT p.id::text AS id, p.code, p.name, p.location_source, p.google_place_id,
             ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lon,
             ST_Distance(p.location, ST_SetSRID(ST_MakePoint(81.0215, 26.7996), 4326)::geography) AS dist_m
      FROM places p
      WHERE p.type = 'ja_kendra'
        AND p.location_source IN ('google_places','store_pin','team_pin','osm','health_directory')
        AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(81.0215, 26.7996), 4326)::geography, 10000)
      ORDER BY p.location <-> ST_SetSRID(ST_MakePoint(81.0215, 26.7996), 4326)::geography
      LIMIT 6
    `);
    const planText = planKendra.rows.map((r) => r["QUERY PLAN"]).join("\n");
    assert.equal(/Seq Scan on places/i.test(planText), false, `Unexpected Seq Scan in Kendra plan:\n${planText}`);

    const planGovt = await db.query(`
      EXPLAIN (ANALYZE, BUFFERS)
      SELECT p.id::text AS id, p.name, p.facility_level, p.location_source, p.google_place_id,
             ST_Y(p.location::geometry) AS lat, ST_X(p.location::geometry) AS lon,
             ST_Distance(p.location, ST_SetSRID(ST_MakePoint(81.0215, 26.7996), 4326)::geography) AS dist_m
      FROM places p
      WHERE p.type = 'govt'
        AND p.facility_level = ANY(ARRAY['DH','CHC','PHC']::text[])
        AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(81.0215, 26.7996), 4326)::geography, 25000)
      ORDER BY p.location <-> ST_SetSRID(ST_MakePoint(81.0215, 26.7996), 4326)::geography
      LIMIT 6
    `);
    const govtText = planGovt.rows.map((r) => r["QUERY PLAN"]).join("\n");
    assert.equal(/Seq Scan on places/i.test(govtText), false, `Unexpected Seq Scan in Govt plan:\n${govtText}`);
  } finally {
    await db.end();
  }
});

test("P1 Pack-label validator, cache, and Ryno 100 vs 120 spray comparison", () => {
  // Validator abstains on strength-per-actuation, bare inhaler, and non-verbatim evidence
  assert.equal(validateNormalizedPack("120 mcg per actuation", {
    container_count: 1, quantity_per_container: 120, unit: "spray", dimension: "dose",
    verbatim_evidence: "120 mcg per actuation", uncertain: false,
  }).status, "unknown");
  assert.equal(validateNormalizedPack("box of 1 inhaler", {
    container_count: 1, quantity_per_container: 1, unit: "vial", dimension: "vial_pack",
    verbatim_evidence: "1 inhaler", uncertain: false,
  }).status, "unknown");
  assert.equal(validateNormalizedPack("bottle of 30 ml", {
    container_count: 1, quantity_per_container: 60, unit: "ml", dimension: "volume_ml",
    verbatim_evidence: "60 ml", uncertain: false,
  }).status, "unknown");
  // Reject wrong unit/dimension for "bottle of 30 ml"
  assert.equal(validateNormalizedPack("bottle of 30 ml", {
    container_count: 1, quantity_per_container: 30, unit: "spray", dimension: "dose",
    verbatim_evidence: "bottle of 30 ml", uncertain: false,
  }).status, "unknown");
  // Reject reusing the same single number as both container_count and quantity_per_container
  assert.equal(validateNormalizedPack("bottle of 30 ml", {
    container_count: 30, quantity_per_container: 30, unit: "ml", dimension: "volume_ml",
    verbatim_evidence: "30 ml", uncertain: false,
  }).status, "unknown");
  // Reject grabbing strength number (20) from "20 mg per ml, bottle of 30 ml"
  assert.equal(validateNormalizedPack("20 mg per ml, bottle of 30 ml", {
    container_count: 1, quantity_per_container: 20, unit: "ml", dimension: "volume_ml",
    verbatim_evidence: "30 ml", uncertain: false,
  }).status, "unknown");
  assert.equal(validateNormalizedPack("20 mg per ml, bottle of 30 ml", {
    container_count: 1, quantity_per_container: 20, unit: "ml", dimension: "volume_ml",
    verbatim_evidence: "20 mg per ml, bottle of 30 ml", uncertain: false,
  }).status, "unknown");
  // Reject whole-label concentration with zero pack info ("125 mg per 5 ml" with evidence "5 ml")
  assert.equal(validateNormalizedPack("125 mg per 5 ml", {
    container_count: 1, quantity_per_container: 5, unit: "ml", dimension: "volume_ml",
    verbatim_evidence: "5 ml", uncertain: false,
  }).status, "unknown");
  // Reject binding container count (2) to ml in "2 bottles of 30 ml each"
  assert.equal(validateNormalizedPack("2 bottles of 30 ml each", {
    container_count: 1, quantity_per_container: 2, unit: "ml", dimension: "volume_ml",
    verbatim_evidence: "2 bottles of 30 ml each", uncertain: false,
  }).status, "unknown");
  // Reject ignoring explicit multiplier "2 bottles" with evidence "30 ml"
  assert.equal(validateNormalizedPack("2 bottles of 30 ml each", {
    container_count: 1, quantity_per_container: 30, unit: "ml", dimension: "volume_ml",
    verbatim_evidence: "30 ml", uncertain: false,
  }).status, "unknown");
  // Accept valid distinct multiplier & quantity bound to evidence
  const validMulti = validateNormalizedPack("2 bottles of 30 ml each", {
    container_count: 2, quantity_per_container: 30, unit: "ml", dimension: "volume_ml",
    verbatim_evidence: "2 bottles of 30 ml each", uncertain: false,
  });
  assert.equal(validMulti.status, "ok");
  assert.equal(validMulti.total_quantity, 60);

  // App parser (cache + deterministic) on all acceptance fixtures
  assert.equal(parsePackUnit("bottle of 100 MDI Nasal Spray", "en").count, 100);
  assert.equal(parsePackUnit("120 MDI", "en").count, 120);
  assert.equal(parsePackUnit("120 mcg per actuation", "en").count, null);
  assert.equal(parsePackUnit("box of 1 inhaler", "en").count, null);
  assert.deepEqual(parsePackUnit("20 mg per ml, bottle of 30 ml", "en"), { dimension: "volume_ml", label: "ml", count: 30 });
  assert.deepEqual(parsePackUnit("2 bottles of 30 ml each", "en"), { dimension: "volume_ml", label: "ml", count: 60 });

  // Real Ryno fixture: ₹369 for 100 sprays vs ₹129.38 for 120 sprays
  const ryno = formatPackPriceComparison({
    retailMrp: 369,
    retailPack: "bottle of 100 MDI Nasal Spray",
    altLabel: "Jan Aushadhi",
    altMrp: 129.38,
    altPack: "120 MDI",
    lang: "en",
  });
  assert.equal(ryno.unitComparable, true);
  assert.equal(ryno.exactSameQuantity, false);
  assert.equal(
    ryno.lineText,
    "₹369 for 100 sprays (₹3.69/spray) · Jan Aushadhi ₹129.38 for 120 sprays (₹1.08/spray)"
  );
});

test("NTEP and NACP schemes trigger only for TB/HIV medicines", async () => {
  const tb = await decideInputLine({
    readId: "acc-6",
    source: "typed",
    line: { line_no: 1, raw_text: "Isoniazid 300mg", medicine_name: "Isoniazid", strength: "300mg", form: "tablet", confidence: 0.99 },
  });
  assert.ok(tb.schemes.some((s) => s.scheme === "NTEP"));
  assert.equal(tb.schemes.some((s) => s.scheme === "NACP"), false);

  const hiv = await decideInputLine({
    readId: "acc-7",
    source: "typed",
    line: { line_no: 1, raw_text: "Tenofovir 300mg", medicine_name: "Tenofovir", strength: "300mg", form: "tablet", confidence: 0.99 },
  });
  assert.ok(hiv.schemes.some((s) => s.scheme === "NACP"));
  assert.equal(hiv.schemes.some((s) => s.scheme === "NTEP"), false);
});
