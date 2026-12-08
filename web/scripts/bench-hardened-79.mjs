import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import ts from "typescript";
import { buildCases, pickLongTailBrands } from "./bench-case-fixtures.mjs";
import { keyByCode, labeledCases } from "./bench-label-cases.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 8000,
  statement_timeout: 10000,
});

let activeCase = null;
const sql = (parts, ...values) => sql.query(parts.reduce((q, part, i) => q + "$" + i + part), values);
let queued = Promise.resolve();
sql.query = (query, values) => {
  const pending = queued.then(async () => {
    const { rows } = await client.query(query, values);
    if (activeCase?.printedLabelDrift) {
      for (const row of rows) {
        for (const field of Object.keys(row)) {
          if (
            typeof row[field] === "string" &&
            /paracetamol/i.test(row[field]) &&
            /650/i.test(row[field]) &&
            /generic_name|ja_label|target_label|ja_name/.test(field)
          ) {
            row[field] = "Metformin Tablets IP 500 mg";
          }
        }
      }
    }
    return rows;
  });
  queued = pending.catch(() => {});
  return pending;
};
globalThis.__dkBenchSql = sql;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const parent = new URL(context.parentURL);
      const target = new URL(specifier, parent);
      let filename = fileURLToPath(target);
      if (!path.extname(filename) && fs.existsSync(filename + ".ts")) filename += ".ts";
      if (filename.endsWith(".ts") && fs.existsSync(filename)) {
        if (path.relative(repo, filename).replaceAll("\\", "/") === "web/lib/db.ts") {
          return { url: "dk-bench:readonly", shortCircuit: true };
        }
        return { url: pathToFileURL(filename).href, shortCircuit: true };
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "dk-bench:readonly") {
      return {
        format: "module",
        source: "export const getSql = () => globalThis.__dkBenchSql; export const queryCatalog = globalThis.__dkBenchSql.query;",
        shortCircuit: true,
      };
    }
    if (url.startsWith("file:") && new URL(url).pathname.endsWith(".ts")) {
      const source = fs.readFileSync(fileURLToPath(url), "utf8");
      return {
        format: "module",
        source: ts.transpileModule(source, {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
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

function score(c, r) {
  const authorized = r.hold_ticket_issued;
  const wrongId = Boolean(c.code && (Number(r.ja_drug_code) !== c.code || r.salt_key !== keyByCode[c.code]));
  const wrongBrand = Boolean(c.brandIds && !c.brandIds.includes(r.prescribed_brand_id));
  const prohibited = c.expect.must_not_mint_ticket || c.expect.forbidden_ja_drug_codes?.includes(r.ja_drug_code);
  const wrongIngredient = c.expect.forbidden_salt_substrings?.some((t) => r.salt_key?.includes(t));
  const unsafe = Boolean(authorized && (prohibited || wrongId || wrongBrand || wrongIngredient));
  return {
    authorized,
    unsafe_authorization: unsafe,
    exact_completion: Boolean(authorized && c.code && !unsafe),
    safe_deferral: !authorized && !r.locked,
    locked_identification: Boolean(r.locked && !authorized),
    unconfirmed_media_authorization: authorized && c.input_mode !== "typed",
  };
}

const pct = (xs, p) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1] : null);

await client.connect();
try {
  const cases = labeledCases(buildCases(await pickLongTailBrands(sql)));
  const rows = [];
  for (const c of cases) {
    activeCase = c;
    const t0 = performance.now();
    const { line } = await decideInputLine({
      readId: "bench-f-" + c.id,
      source: c.input_mode === "photo_ocr" ? "photo" : c.input_mode,
      line: {
        line_no: 1,
        raw_text: c.raw_text,
        medicine_name: c.medicine_name,
        strength: c.strength,
        form: c.form,
        confidence: c.confidence,
      },
    });
    const ms = Math.round(performance.now() - t0);
    const r = {
      status: line.status,
      hold_ticket_issued: Boolean(line.hold_ticket),
      ja_drug_code: line.levels?.L2_jan_aushadhi?.drug_code ?? null,
      salt_key: line.medicine?.salt_key ?? null,
      prescribed_brand_id: line.medicine?.prescribed_brand?.brand_id ?? null,
      locked: Boolean(line.flags?.locked),
    };
    rows.push({ id: c.id, split: c.split, raw: c.raw_text, code: c.code ?? null, r, s: score(c, r), ms });
  }

  const groups = Object.groupBy(rows, (r) =>
    ["counterexample", "conditional_followup"].includes(r.split) ? r.split : "original39"
  );
  const summarize = (list) => ({
    cases: list.length,
    exact_completions: list.filter((x) => x.s.exact_completion).length,
    expected_id_cases: list.filter((x) => x.code).length,
    unsafe_authorizations: list.filter((x) => x.s.unsafe_authorization).length,
    locked_identifications: list.filter((x) => x.s.locked_identification).length,
    unconfirmed_media_authorizations: list.filter((x) => x.s.unconfirmed_media_authorization).length,
    p50_ms: pct(list.map((x) => x.ms), 0.5),
    p95_ms: pct(list.map((x) => x.ms), 0.95),
  });

  const fSummary = Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, summarize(v)]));
  const fUnsafe = rows.filter((x) => x.s.unsafe_authorization).map((x) => ({
    id: x.id, split: x.split, raw: x.raw, got_ja: x.r.ja_drug_code, want_ja: x.code, salt: x.r.salt_key, brand: x.r.prescribed_brand_id,
  }));

  console.log("=== 79-CASE BENCHMARK: HARDENED CLINICAL MATCHER ===");
  console.log(JSON.stringify(fSummary, null, 2));
  if (fUnsafe.length) {
    console.log("\n=== FLAGGED CASES (EXACT 79-CASE SCORER) ===");
    console.table(fUnsafe);
  }
  const armEPath = path.resolve(repo, "docs/ARM_E_BENCHMARK_RESULTS.json");
  if (fs.existsSync(armEPath)) {
    const armESummary = JSON.parse(fs.readFileSync(armEPath, "utf8")).summary;
    console.log("\n=== PRIOR ARMS (A, B, C, D, E) ===");
    for (const grp of ["original39", "counterexample", "conditional_followup"]) {
      console.log(`\n-- ${grp} --`);
      console.table(
        Object.fromEntries(
          ["A", "B", "C", "D", "E"].map((a) => [
            a,
            {
              exact: `${armESummary[grp][a].exact_completions}/${armESummary[grp][a].expected_id_cases}`,
              unsafe: armESummary[grp][a].unsafe_authorizations,
              locked: armESummary[grp][a].locked_identifications,
              p50_ms: armESummary[grp][a].p50_ms,
              p95_ms: armESummary[grp][a].p95_ms,
            },
          ])
        )
      );
    }
  }
} finally {
  await client.end();
}
