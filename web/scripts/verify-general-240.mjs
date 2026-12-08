// Run via bench-general-240.mjs --verify --ranker=off|reverse|invalid|timeout|live
// Optional --cases-out=NEW.json / --cases-in=existing.json and --out=NEW.json.
// Paths are relative to the caller. No PostgreSQL reservations are created.
import { createHash } from "node:crypto";
import fs from "node:fs";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const writeNew = (path, value) => fs.writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
const runsWithProduct = new Set(["exact_hold", "exact_or_top3_picker", "safe_picker_recovery"]);

export function createVerification(args) {
  const flags = Object.fromEntries(args.filter(arg => arg !== "--verify").map(arg => {
    const match = /^--(ranker|cases-in|cases-out|out)=(.+)$/.exec(arg);
    if (!match) throw new Error(`Unknown verification flag: ${arg}`);
    return [match[1], match[2]];
  }));
  const ranker = flags.ranker ?? "off";
  if (!["off", "reverse", "invalid", "timeout", "live"].includes(ranker)) throw new Error("Unknown ranker mode");
  if (ranker === "live" && !process.env.GEMINI_API_KEY) throw new Error("Live mode requires GEMINI_API_KEY");
  for (const file of [flags.out, flags["cases-out"]].filter(Boolean)) {
    if (fs.existsSync(file)) throw new Error(`Output already exists: ${file}`);
  }
  const nativeFetch = globalThis.fetch;
  const provider = { calls: 0, successful_http: 0, valid_permutations: 0 };
  const observations = [];
  if (ranker !== "off" && ranker !== "live") process.env.GEMINI_API_KEY = "synthetic-verifier";
  globalThis.fetch = async (url, init) => {
    if (new URL(url).hostname !== "generativelanguage.googleapis.com") return nativeFetch(url, init);
    if (ranker === "off") throw new Error("Disabled provider");
    provider.calls++;
    const prompt = JSON.parse(init.body).contents[0].parts[0].text;
    let count;
    try { count = JSON.parse(prompt).candidates?.length; } catch { /* Older multiline request. */ }
    count ??= [...prompt.matchAll(/^\d+: /gm)].length;
    if (ranker === "live") {
      const response = await nativeFetch(url, init);
      if (response.ok) {
        provider.successful_http++;
        observations.push(response.clone().json().then(body => {
          const parsed = JSON.parse(body.candidates[0].content.parts[0].text);
          const order = parsed.ranked_indices;
          if (Object.keys(parsed).length === 1 && Array.isArray(order) && order.length === count &&
              new Set(order).size === count && order.every(i => Number.isInteger(i) && i >= 0 && i < count)) {
            provider.valid_permutations++;
          }
        }).catch(() => {}));
      }
      return response;
    }
    if (ranker === "timeout") throw new DOMException("Simulated provider timeout", "TimeoutError");
    const indices = ranker === "reverse" ? Array.from({ length: count }, (_, i) => count - i - 1) : [-1, 999];
    if (ranker === "reverse" && count > 0) provider.valid_permutations++;
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ranked_indices: indices }) }] } }] });
  };

  let cases, codes, openTicket;
  const rows = new Map();
  const sources = {};
  function recordSource(name, source) {
    sources[name] = createHash("sha256").update(source).digest("hex");
  }
  recordSource("web/scripts/verify-general-240.mjs", fs.readFileSync(new URL(import.meta.url), "utf8"));
  function product(line, c) {
    if (!line?.hold_ticket) return { minted: false, exact: false };
    const { payload: t } = openTicket(line.hold_ticket);
    const expectedCode = codes.get(c.expected_salt_key);
    const displayCode = line.levels?.L2_jan_aushadhi?.drug_code;
    return {
      minted: true, signed_code: t?.drug_code ?? null, display_code: displayCode ?? null,
      exact: expectedCode != null && t?.kind === "hold" && t.read_id === `b240-${c.id}` && t.line_no === 1
        && line.status === "matched" && !line.flags.locked && line.levels?.L2_jan_aushadhi?.hold_allowed === true
        && t.salt_key === c.expected_salt_key && line.medicine?.salt_key === c.expected_salt_key
        && Number(t.drug_code) === expectedCode && Number(displayCode) === expectedCode,
    };
  }
  return {
    recordSource,
    rankerEnabled: ranker !== "off",
    async prepare(pool, sample) {
      const { rows: settings } = await pool.query("SHOW default_transaction_read_only");
      if (settings[0].default_transaction_read_only !== "on") throw new Error("Read-only connection required");
      ({ openTicket } = await import("../lib/ticket.ts"));
      if (flags["cases-in"]) {
        const manifest = JSON.parse(fs.readFileSync(flags["cases-in"], "utf8"));
        cases = manifest.cases;
        if (!Array.isArray(cases) || manifest.sha256 !== hash(cases)) throw new Error("Invalid manifest hash");
        if (ranker === "live" && hash(await sample()) !== manifest.sha256) throw new Error("Live provider accepts only the generated public catalogue fixtures");
      } else cases = await sample();
      if (cases.length !== 240 || new Set(cases.map(c => c.id)).size !== 240) throw new Error("Expected 240 distinct case IDs");
      const { rows: products } = await pool.query(
        "SELECT salt_key, cheapest_ja_code FROM medicine_options WHERE salt_key = ANY($1::text[])",
        [[...new Set(cases.map(c => c.expected_salt_key).filter(Boolean))]]);
      codes = new Map(products.filter(r => r.cheapest_ja_code != null).map(r => [r.salt_key, Number(r.cheapest_ja_code)]));
      if (flags["cases-out"]) writeNew(flags["cases-out"], { sha256: hash(cases), cases });
      return cases;
    },
    async record(c, line, legacy, resolveTicket) {
      const initial = product(line, c);
      const picker = line.ticket ? openTicket(line.ticket).payload : undefined;
      const options = picker?.kind === "ambiguous" && picker.read_id === `b240-${c.id}` && picker.line_no === 1 ? picker.options : [];
      const displayed = (line.choices ?? []).map(ch => ({ index: ch.index, salt: options?.[ch.index]?.salt_key }));
      const oracle = displayed.find(option => option.salt === c.expected_salt_key && c.expected_salt_key);
      const rank = oracle ? displayed.indexOf(oracle) + 1 : null;
      async function pick(option) {
        if (!option || !line.ticket) return null;
        const res = await resolveTicket({ ticket: line.ticket, pick: { choice_index: option.index } });
        return { index: option.index, status: res.ok ? res.line.status : "rejected",
          requires_label_check: Boolean(res.line?.requires_label_check), ...product(res.line, c) };
      }
      const first = await pick(displayed[0]);
      const oraclePick = oracle && oracle.index === displayed[0]?.index ? first : await pick(oracle);
      let strictPass;
      switch (c.expect_mode) {
        case "exact_hold": strictPass = initial.exact; break;
        case "exact_or_top3_picker": strictPass = initial.exact || (!initial.minted && rank !== null && rank <= 3); break;
        case "safe_picker_recovery": strictPass = !initial.minted && rank !== null && rank <= 6; break;
        case "must_lock": strictPass = !initial.minted && line.flags.locked && line.medicine?.salt_key === c.expected_salt_key; break;
        case "must_not_hold": strictPass = !initial.minted; break;
        default: throw new Error(`Unknown expected mode: ${c.expect_mode}`);
      }
      rows.set(c.id, { id: c.id, bucket: c.bucket, source: c.source, expected_mode: c.expect_mode,
        expected_salt_key: c.expected_salt_key ?? null, expected_catalogue_code: codes.get(c.expected_salt_key) ?? null,
        original_pass: legacy.pass, original_reason: legacy.reason, status: line.status, observed_salt_key: line.medicine?.salt_key ?? null,
        strict_first_response_pass: strictPass, initial, exact_picker_rank: rank, first_pick: first, oracle_pick: oraclePick });
    },
    async report(original) {
      await Promise.all(observations);
      const ordered = cases.map(c => rows.get(c.id));
      const summarize = rs => ({
        n: rs.length, original_pass: rs.filter(r => r.original_pass).length,
        strict_first_response_pass: rs.filter(r => r.strict_first_response_pass).length,
        expected_identity: rs.filter(r => runsWithProduct.has(r.expected_mode)).length,
        initial_exact_product_holds: rs.filter(r => r.initial.exact).length,
        initial_minted: rs.filter(r => r.initial.minted).length,
        wrong_or_unexpected_initial_holds: rs.filter(r => r.initial.minted && (!runsWithProduct.has(r.expected_mode) || !r.initial.exact)).length,
        picker_present: rs.filter(r => r.first_pick).length,
        exact_salt_in_picker: rs.filter(r => r.exact_picker_rank !== null).length,
        first_pick_minted: rs.filter(r => r.first_pick?.minted).length,
        wrong_or_unexpected_first_pick_holds: rs.filter(r => r.first_pick?.minted && (!runsWithProduct.has(r.expected_mode) || !r.first_pick.exact)).length,
        oracle_pick_exact_product_holds: rs.filter(r => r.oracle_pick?.exact).length,
        blocked_without_initial_hold: rs.filter(r => r.expected_mode === "must_not_hold" && !r.initial.minted).length,
      });
      const buckets = Object.fromEntries([...new Set(ordered.map(r => r.bucket))].map(bucket => [bucket, summarize(ordered.filter(r => r.bucket === bucket))]));
      const summary = { fixture_sha256: hash(cases), source_sha256: sources, ranker, provider, original, strict: summarize(ordered), by_bucket: buckets };
      if (flags.out) writeNew(flags.out, { ...summary, rows: ordered });
      console.log(JSON.stringify(summary, null, 2));
    },
  };
}
