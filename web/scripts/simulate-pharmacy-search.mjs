import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { fuzzystrmatch } from "@electric-sql/pglite/contrib/fuzzystrmatch";
import { postgis } from "@electric-sql/pglite-postgis";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { sealTicket } from "../lib/ticket.ts";
import { loadPreviewReferenceData } from "./preview-reference-data.mjs";
import { seedShortageDemo } from "./seed-shortage-demo.mjs";

const host = "127.0.0.1";
const website = process.argv.includes("--website");
const port = Number(process.env.PHARMACY_SIM_PORT ?? (website ? 3240 : 3230));
const dir = fileURLToPath(new URL("../", import.meta.url));
const samplePin = "226001";
const sampleMedicine = ["A", "B", "C", "D"].map((name, index) => ({
  name: `Demo medicine ${name}`, code: 91001 + index, salt: `simulated medicine ${name.toLowerCase()}`,
}));
const stores = [
  { name: "Pine Pharmacy", distance: "0.9 km", longitude: 80.909 },
  { name: "Market Pharmacy", distance: "1.6 km", longitude: 80.916 },
  { name: "Lake Pharmacy", distance: "3.7 km", longitude: 80.937 },
  { name: "Hill Pharmacy", distance: "7 km", longitude: 80.97 },
];
const control = new AbortController();
const servers = [];
let db;
let socket;
let app;
let worker;
let dashboardUrl;

function send(res, status, payload, contentType = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": contentType, "Cache-Control": "no-store" });
  res.end(contentType.startsWith("application/json") ? JSON.stringify(payload) : payload);
}

async function listen(handler, listenPort = 0) {
  const server = createServer(async (req, res) => {
    if (req.headers.host !== `${host}:${server.address()?.port}`) return send(res, 403, { error: "Use the local simulator URL." });
    try {
      await handler(req, res);
    } catch (error) {
      console.error("Simulation request failed", error.message);
      if (res.headersSent) res.end();
      else send(res, 500, { error: "The simulation request failed. See the simulator terminal." });
    }
  });
  servers.push(server);
  server.listen(listenPort, host);
  await once(server, "listening");
  return `http://${host}:${server.address().port}`;
}

async function seed() {
  await db.exec(await readFile(new URL("../../davakavach-db/sql/001_schema.sql", import.meta.url), "utf8"));
  if (website) await loadPreviewReferenceData(db);
  else await db.exec(await readFile(new URL("../../davakavach-db/sql/003_views.sql", import.meta.url), "utf8"));
  for (const migration of ["004_learning", "009_store_auth", "010_store_followup",
    "011_store_offer_queue", "012_prescription_search", "013_gap_only_prescription_search",
    "013_shortage", "014_prescription_release_recovery"]) {
    const file = new URL(`../../davakavach-db/sql/${migration}.sql`, import.meta.url);
    await db.exec(await readFile(file, "utf8"));
  }
  if (!website) {
    for (const medicine of sampleMedicine) {
      await db.query(`INSERT INTO ja_products (drug_code, generic_name, mrp, unit_size, parse_status, salt_key, salts)
        VALUES ($1, $2, 10, '10 tablets', 'ok', $3, ARRAY[$4])`,
        [medicine.code, `${medicine.name} 10 mg tablet`, `${medicine.salt} 10mg | tablet`, medicine.salt]);
    }
    await db.query("REFRESH MATERIALIZED VIEW medicine_options");
  }
  await db.query(`INSERT INTO pincodes (pincode, district, location)
    VALUES ($1, 'Lucknow', ST_SetSRID(ST_MakePoint(80.9, 26.8), 4326)::geography)
    ON CONFLICT (pincode) DO UPDATE SET location = EXCLUDED.location`, [samplePin]);
  for (const [index, store] of stores.entries()) {
    store.credentials = { store_uid: `SIM-${index + 1}`, operator_token: randomBytes(32).toString("hex") };
    await db.query(`INSERT INTO places (type, name, address, district, store_uid, operator_token, is_demo, location_source, location)
      VALUES ('ja_kendra', $1, 'Local test counter', 'Lucknow', $2, $3, true, 'store_pin',
        ST_SetSRID(ST_MakePoint($4, 26.8), 4326)::geography)`,
      [store.name, store.credentials.store_uid, store.credentials.operator_token, store.longitude]);
  }
}

function samplePrescription() {
  const readId = randomBytes(16).toString("hex");
  const lines = [...sampleMedicine, null].map((medicine, index) => ({
    line_no: index + 1, status: medicine ? "matched" : "unsure", read_as: medicine?.name ?? null,
    medicine: medicine ? { salt_key: `${medicine.salt} 10mg | tablet`, display_en: medicine.name,
      display_hi: medicine.name, prescribed_brand: null } : null,
    flags: { locked: false, lock_reasons: [], rx_schedule: null, banned_fdc: false },
    display: { badge: medicine ? "green" : "amber", text_en: medicine ? "Demo match" : "Needs review",
      text_hi: medicine ? "डेमो दवा" : "जाँचें" },
    levels: medicine ? { locked: null, L2_jan_aushadhi: { drug_code: medicine.code,
      generic_name: `${medicine.name} 10 mg tablet`, unit_size: "10 tablets", mrp: 10, hold_allowed: true } } : null,
    hold_ticket: medicine ? sealTicket({ kind: "hold", read_id: readId, line_no: index + 1,
      drug_code: medicine.code, salt_key: `${medicine.salt} 10mg | tablet` }) : undefined,
  }));
  return { read_id: readId, transcript: "Demo medicines A, B, C and D, plus one line awaiting review", language_detected: "en",
    needs_repeat: false, lines, schemes: [], esanjeevani: { show: false }, voice_hi: "",
    meta: { provider: "local", model: "sample prescription", latency_ms: 0, tokens_in: 0, tokens_out: 0 } };
}

function sampleDirectory() {
  return { origin_kind: "pincode", origin_label: `Sample PIN code ${samplePin}`, radius_used_km: 10, db_ms: 0, govt: [],
    ja_kendra: stores.map((store, index) => ({ place_id: index + 1, name: store.name, distance_km: parseFloat(store.distance),
      distance_approx: true, address: "Simulated location", accepts_holds: true, is_demo: true, stock: {},
      directions_url: `https://www.google.com/maps/search/?api=1&query=26.8%2C${store.longitude}` })) };
}

async function latestSearch() {
  const { rows: [search] } = await db.query(`
    SELECT r.status, s.wave, cardinality(s.active_recovery_codes) > 0 AS replacing,
           jsonb_array_length(r.items) AS requested, pickup.reserved, pickup.collected,
           ARRAY(SELECT p.name FROM hold_request_targets t JOIN places p ON p.id = t.place_id
             WHERE t.request_id = r.id AND t.status = 'pinged' AND t.offer_expires_at > now()
               AND r.status = 'waiting' ORDER BY p.id) AS waiting_on
    FROM hold_requests r JOIN prescription_searches s ON s.request_id = r.id
    CROSS JOIN LATERAL (SELECT
      count(*) FILTER (WHERE h.status = 'active' AND h.expires_at > now())::int AS reserved,
      count(*) FILTER (WHERE h.status = 'collected')::int AS collected
      FROM prescription_hold_lines l JOIN holds h ON h.token = l.token
      WHERE l.request_id = r.id AND l.released_at IS NULL) pickup
    ORDER BY r.created_at DESC, r.id LIMIT 1`);
  return search ?? null;
}

async function post(origin, path, data, headers = {}) {
  const response = await fetch(new URL(path, origin), { method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data), signal: AbortSignal.timeout(10_000) });
  const result = await response.json();
  if (!response.ok) throw new Error(`${path} returned ${response.status} (${result.error?.code ?? "failed"})`);
  return response;
}

function tick() {
  return post(dashboardUrl, "/api/internal/prescription-search", {}, { Authorization: `Bearer ${process.env.ADMIN_SECRET}` });
}

async function run() {
  db = await PGlite.create({ extensions: { postgis, pg_trgm, fuzzystrmatch } });
  await seed();
  socket = new PGLiteSocketServer({ db, host, port: 0, maxConnections: 64 });
  await socket.start();
  Object.assign(process.env, {
    DATABASE_URL: `postgresql://postgres@${socket.getServerConn()}/postgres`, DEMO_MODE: "1",
    TICKET_KEY: randomBytes(32).toString("base64"), USER_HASH_SALT: randomBytes(32).toString("hex"),
    STORE_SESSION_KEY: randomBytes(32).toString("hex"), ADMIN_SECRET: randomBytes(32).toString("hex"),
    VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "",
  });
  if (!website) Object.assign(process.env, { GEMINI_API_KEY: "", OPENAI_API_KEY: "" });
  if (website) await seedShortageDemo(process.env.DATABASE_URL);

  const { default: next } = await import("next");
  app = next({ dev: false, dir, hostname: host, port });
  await app.prepare();
  const handle = app.getRequestHandler();
  const page = website ? null : await readFile(new URL("./pharmacy-simulator.html", import.meta.url), "utf8");
  const samplePhoto = website ? null : await readFile(new URL("../../davakavach-ai/images/rx01.jpg", import.meta.url));
  dashboardUrl = await listen(website ? handle : async (req, res) => {
    const { pathname } = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === "GET" && pathname === "/simulation") {
      const actors = [{ name: "Patient", url: "/" }, ...stores.map(({ name, distance, url }) => ({ name, distance, url }))];
      return send(res, 200, page.replace("__SIMULATION_ACTORS__", JSON.stringify(actors)), "text/html; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/simulation/status") return send(res, 200, await latestSearch());
    if (req.method === "GET" && pathname === "/simulation/sample-prescription.jpg") return send(res, 200, samplePhoto, "image/jpeg");
    if (req.method === "POST" && pathname === "/api/read") {
      req.resume();
      const sample = samplePrescription();
      return send(res, 200, { ...sample, strip: null,
        image_check: { verdict: "ok", image_kind: "prescription", reason: "Simulation fixture",
          message_en: "Sample prescription loaded.", message_hi: "नमूना पर्चा तैयार है।" },
        meta: { ...sample.meta, double_read: "agreed" }, timing_ms: { ai_ms: 0, db_ms: 0, total_ms: 0 } });
    }
    if (req.method === "POST" && pathname === "/api/text/ingest") {
      req.resume();
      return send(res, 200, samplePrescription());
    }
    if (req.method === "POST" && pathname === "/api/nearby") {
      req.resume();
      return send(res, 200, sampleDirectory());
    }
    if (req.method === "POST" && (pathname === "/simulation/advance" || pathname === "/simulation/reset")) {
      if (req.headers.origin !== dashboardUrl) return send(res, 403, { error: "Use the controls on the simulation page." });
      if (pathname.endsWith("/advance")) {
        await db.exec(`BEGIN;
          UPDATE hold_request_targets SET offer_expires_at = clock_timestamp() WHERE offer_id IS NOT NULL AND status = 'pinged';
          UPDATE prescription_searches SET advance_at = clock_timestamp()
            WHERE request_id IN (SELECT id FROM hold_requests WHERE status = 'waiting');
          COMMIT;`);
        await tick();
      } else {
        await db.exec(`BEGIN;
          DELETE FROM holds; DELETE FROM hold_requests; DELETE FROM stock_answers;
          DELETE FROM stock_answer_log; DELETE FROM shortage_counts;
          UPDATE places SET accepting_searches_until = now() + interval '8 hours'; COMMIT;`);
      }
      return send(res, 200, { ok: true });
    }
    if (pathname.startsWith("/api/voice/")) return send(res, 503, { error: { message_en: "Use the text field for this simulation." } });
    return handle(req, res);
  }, port);

  for (const store of stores) {
    const pin = "4307";
    await post(dashboardUrl, "/api/store/pin", { ...store.credentials, new_pin: pin });
    const response = await post(dashboardUrl, "/api/store/login", { ...store.credentials, pin });
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    if (!cookie) throw new Error("Could not open the simulated store session");
    await post(dashboardUrl, "/api/store/shift", { accepting: true }, { Cookie: cookie });
    store.url = `${await listen((req, res) => {
      req.headers.cookie = cookie;
      return handle(req, res);
    })}/store`;
  }

  worker = (async () => {
    while (!control.signal.aborted) {
      await tick().catch((error) => { if (!control.signal.aborted) console.error(error.message); });
      await sleep(3000, undefined, { signal: control.signal }).catch(() => undefined);
    }
  })();
  if (website) {
    console.log(`DavaKavach website is ready at ${dashboardUrl}/`);
    for (const { name, url } of stores) console.log(`${name} ${url}`);
  } else console.log(`Pharmacy simulation is ready at ${dashboardUrl}/simulation`);
  console.log(`Local test PIN code ${samplePin} · press Ctrl+C to stop and discard the local database`);
}

async function stop() {
  control.abort();
  await worker;
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  await app?.close();
  await socket?.stop();
  await db?.close();
}

try {
  await run();
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void stop().catch(console.error));
} catch (error) {
  console.error(error);
  await stop();
  process.exitCode = 1;
}
