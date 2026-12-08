import assert from "node:assert/strict";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";
import { sealTicket } from "../lib/ticket.ts";

const url = new URL(process.env.STORE_TEST_DATABASE_URL);
const origin = new URL(process.env.STORE_TEST_ORIGIN ?? "http://127.0.0.1:3218");
const local = ["localhost", "127.0.0.1", "[::1]"];
if (!local.includes(url.hostname) || !local.includes(origin.hostname) || url.pathname !== "/davakavach_store_test") {
  throw new Error("Run against a local app and local davakavach_store_test database");
}

test("expanding prescription search and pickup", async (t) => {
  const db = new Pool({ connectionString: url.href });
  const location = { lat: 26.8, lon: 80.9 };
  const tag = `wavetest-${randomUUID()}`;
  const medicine = [];
  const stores = [];
  const searches = [];
  const newPatient = () => randomBytes(32).toString("hex");

  async function call(path, { input, cookie, patient, admin } = {}) {
    const res = await fetch(new URL(`/api/${path}`, origin), {
      method: input === undefined ? "GET" : "POST",
      headers: { ...(cookie && { cookie }), ...(patient && { "x-hold-key": patient }),
        ...(admin && { authorization: `Bearer ${process.env.ADMIN_SECRET}` }),
        ...(input !== undefined && { "content-type": "application/json" }) },
      body: input === undefined ? undefined : JSON.stringify(input), signal: AbortSignal.timeout(20000),
    });
    return { status: res.status, data: await res.json(), cookie: res.headers.get("set-cookie") };
  }
  function checked(response, status = 200) {
    assert.equal(response.status, status, JSON.stringify(response.data));
    return response.data;
  }
  async function start(indexes, patient = newPatient(), pickup_limit = 2) {
    const id = randomUUID();
    searches.push(id);
    const input = { request_id: id, location, pickup_limit, items: indexes.map((index) => ({
      ticket: medicine[index].ticket, qty_packs: 1,
    })) };
    checked(await call("holds/requests", { patient, input }), 201);
    return { id, patient, input };
  }
  async function state(search) {
    return checked(await call(`holds/requests/${search.id}`, { patient: search.patient }));
  }
  async function action(search, action) {
    return checked(await call(`holds/requests/${search.id}`, { patient: search.patient, input: { action } }));
  }
  async function pending(store, search) {
    const alerts = checked(await call("store/alerts", { cookie: store.cookie }));
    return alerts.pending.find((request) => request.request_id === search.id);
  }
  async function offer(store, search, inStock, existing) {
    const request = existing ?? await pending(store, search);
    assert.ok(request?.offer_id);
    const input = { request_id: search.id, offer_id: request.offer_id,
      items: request.items.map(({ drug_code }) => ({ drug_code, on_hand_packs: inStock.includes(drug_code) ? 1 : 0 })) };
    return call("store/availability", { cookie: store.cookie, input });
  }

  try {
    for (let index = 0; index < 4; index++) {
      const code = randomInt(1_000_000_000, 2_000_000_000);
      const key = `${tag}-${index} 10mg | tablet`;
      await db.query(`INSERT INTO ja_products (drug_code, generic_name, mrp, unit_size, parse_status, salt_key, salts)
        VALUES ($1, $2, 10, '10 tablets', 'ok', $3, ARRAY[$2])`, [code, `${tag}-${index}`, key]);
      medicine.push({ code, ticket: sealTicket({ kind: "hold", line_no: index + 1, read_id: tag, salt_key: key, drug_code: code }) });
    }
    await db.query("REFRESH MATERIALIZED VIEW medicine_options");
    for (const [rank, lon] of [80.909, 80.916, 80.937, 80.97].entries()) {
      const uid = `${tag.slice(0, 24)}-${rank}`;
      const operatorToken = randomBytes(32).toString("hex");
      const { rows: [{ id }] } = await db.query(`INSERT INTO places (type, name, district, store_uid, operator_token, is_demo, location)
        VALUES ('ja_kendra', $1, $2, $1, $3, true, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography) RETURNING id`,
        [uid, tag, operatorToken, lon, location.lat]);
      const store = { id, cookie: undefined };
      stores.push(store);
      const credentials = { store_uid: uid, operator_token: operatorToken };
      checked(await call("store/pin", { input: { ...credentials, new_pin: "4307" } }), 201);
      const signedIn = await call("store/login", { input: { ...credentials, pin: "4307" } });
      checked(signedIn);
      store.cookie = signedIn.cookie.split(";")[0];
      checked(await call("store/shift", { input: { accepting: true }, cookie: store.cookie }));
    }
    const [near, backup, middle, far] = stores;
    const [a, b, c, d] = medicine.map(({ code }) => code);

    await t.test("parallel nearest wave, one full winner and device-scoped request", async () => {
      const search = await start([0, 1]);
      const [first, second] = await Promise.all([pending(near, search), pending(backup, search)]);
      assert.ok(first && second);
      assert.equal(await pending(middle, search), undefined);
      assert.equal((await call(`holds/requests/${search.id}`, { patient: newPatient() })).status, 404);
      checked(await call("holds/requests", { patient: search.patient, input: search.input }), 201);
      assert.equal((await call("store/reply", { cookie: near.cookie, input: { request_id: search.id, answer: "yes" } })).status, 404);
      const replies = await Promise.all([offer(near, search, [a, b], first), offer(backup, search, [a, b], second)]);
      assert.deepEqual(replies.map((res) => res.status).sort(), [200, 409]);
      const settled = await state(search);
      assert.equal(settled.status, "held");
      assert.equal(settled.holds.length, 1);
      assert.deepEqual(new Set(settled.holds[0].codes), new Set([a, b]));
      assert.equal((await db.query("SELECT count(*)::int AS n FROM prescription_hold_lines WHERE request_id=$1", [search.id])).rows[0].n, 2);
      const winner = stores.find((store) => store.id === settled.holds[0].place_id);
      checked(await call(`store/holds/${settled.holds[0].token}/collect`, { cookie: winner.cookie, input: {} }));
    });

    await t.test("split minimizes pickup stops, then retries only the released line", async () => {
      const search = await start([0, 1, 2]);
      checked(await offer(near, search, [a]));
      checked(await offer(backup, search, [b]));
      assert.equal((await state(search)).radius_km, 5);
      assert.equal(await pending(near, search), undefined);
      checked(await offer(middle, search, [b, c]));
      const settled = await state(search);
      assert.equal(settled.status, "held");
      assert.equal(settled.holds.length, 2);
      const pickup = settled.holds.find((hold) => hold.place_id === middle.id);
      assert.deepEqual(new Set(pickup.codes), new Set([b, c]));
      const release = checked(await call(`store/holds/${pickup.token}/unfulfilled`, { cookie: middle.cookie, input: { drug_codes: [c] } }));
      assert.equal(release.status, "active");
      const released = (await state(search)).holds.find((hold) => hold.token === pickup.token);
      assert.deepEqual(released.codes, [b]);
      assert.deepEqual(released.released_codes, [c]);
      await action(search, "retry");
      assert.deepEqual((await pending(near, search)).items.map((item) => item.drug_code), [c]);
      assert.equal(await pending(middle, search), undefined);
      const cancelled = await action(search, "stop");
      assert.equal(cancelled.status, "cancelled");
      assert.equal(cancelled.holds.filter((hold) => hold.status === "active").length, 2);
      for (const hold of cancelled.holds) checked(await call(`store/holds/${hold.token}/collect`, {
        cookie: stores.find((store) => store.id === hold.place_id).cookie, input: {},
      }));
    });

    await t.test("worker expires silent offers, and a third pickup requires approval", async () => {
      const search = await start([1, 2, 3]);
      checked(await offer(near, search, [b]));
      const stale = await pending(backup, search);
      await db.query("UPDATE hold_request_targets SET offer_expires_at=now()-interval '1 second' WHERE offer_id=$1", [stale.offer_id]);
      await db.query("UPDATE prescription_searches SET advance_at=now()-interval '1 second' WHERE request_id=$1", [search.id]);
      checked(await call("internal/prescription-search", { admin: true, input: {} }));
      assert.equal((await offer(backup, search, [b, c, d], stale)).status, 409);
      checked(await offer(middle, search, [c]));
      checked(await offer(far, search, [d]));
      const decision = await state(search);
      assert.equal(decision.radius_km, 10);
      assert.equal(decision.extra_option.base_items, 2);
      assert.equal(decision.extra_option.extra_items, 3);
      assert.deepEqual(decision.holds, []);
      const approved = await action(search, "approve_extra_stop");
      assert.equal(approved.holds.length, 3);
    });

    await t.test("concurrent patients cannot reserve the same last pack", async () => {
      const first = await start([0]);
      const second = await start([0]);
      const [reply1, reply2] = await Promise.all([offer(near, first, [a]), offer(near, second, [a])]);
      assert.deepEqual([checked(reply1).status, checked(reply2).status].sort(), ["held", "recorded"]);
      const losing = reply1.data.status === "held" ? second : first;
      assert.deepEqual((await state(losing)).holds, []);
      await action(losing, "stop");
    });
  } finally {
    try {
      await db.query("DELETE FROM holds WHERE request_id = ANY($1::uuid[])", [searches]);
      await db.query("DELETE FROM hold_requests WHERE id = ANY($1::uuid[])", [searches]);
      const places = stores.map((store) => store.id);
      await db.query("DELETE FROM stock_answers WHERE place_id = ANY($1::bigint[])", [places]);
      await db.query("DELETE FROM stock_answer_log WHERE place_id = ANY($1::bigint[])", [places]);
      await db.query("DELETE FROM shortage_counts WHERE district = $1", [tag]);
      await db.query("DELETE FROM places WHERE id = ANY($1::bigint[])", [places]);
      await db.query("DELETE FROM ja_products WHERE drug_code = ANY($1::int[])", [medicine.map(({ code }) => code)]);
      await db.query("REFRESH MATERIALIZED VIEW medicine_options");
    } finally { await db.end(); }
  }
});
