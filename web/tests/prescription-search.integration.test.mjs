import assert from "node:assert/strict";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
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
  const formFixtureCode = randomInt(2_000_000_000, 2_100_000_000);
  const formFixtureName = `formfixture${randomBytes(8).toString("hex")}`;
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
  async function start(indexes, patient = newPatient()) {
    const id = randomUUID();
    searches.push(id);
    const input = { request_id: id, location, items: indexes.map((index) => ({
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

  async function register(lon) {
    const uid = `${tag.slice(0, 24)}-${stores.length}`;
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
    return store;
  }

  try {
    for (let index = 0; index < 4; index++) {
      const code = randomInt(1_000_000_000, 2_000_000_000);
      const key = `${tag}-${index} 10mg | tablet`;
      await db.query(`INSERT INTO ja_products (drug_code, generic_name, mrp, unit_size, parse_status, salt_key, salts)
        VALUES ($1, $2, 10, '10 tablets', 'ok', $3, ARRAY[$2])`, [code, `${tag}-${index}`, key]);
      medicine.push({ code, key, ticket: sealTicket({ kind: "hold", line_no: index + 1, read_id: tag, salt_key: key, drug_code: code }) });
    }
    await db.query(`INSERT INTO ja_products (drug_code, generic_name, mrp, unit_size, parse_status, salt_key, salts, form)
      VALUES ($1, $2, 10, '10 capsules', 'ok', $3, ARRAY[$2], 'capsule'),
             ($4, $5, 10, '10 tablets', 'ok', $6, ARRAY[$5], 'tablet')`,
      [formFixtureCode, formFixtureName, `${formFixtureName} 10mg | capsule`,
        formFixtureCode + 1, `${formFixtureName}x`, `${formFixtureName}x 10mg | tablet`]);
    await db.query("REFRESH MATERIALIZED VIEW medicine_options");
    for (const lon of [80.909, 80.916, 80.937, 80.97]) await register(lon);
    const [near, backup, middle, far] = stores;
    const [a, b, c, d] = medicine.map(({ code }) => code);

    t.beforeEach(async () => {
      await db.query("DELETE FROM stock_answers WHERE place_id = ANY($1::bigint[])", [stores.map((store) => store.id)]);
    });

    await t.test("medicine search respects the explicitly requested dosage form", async () => {
      const q = `${formFixtureName} 10 mg`;
      const correct = checked(await call("search", { input: { q, form: "capsule" } })).line;
      assert.equal(correct.status, "matched");
      assert.equal(correct.medicine.salt_key, `${formFixtureName} 10mg | capsule`);
      const wrong = checked(await call("search", { input: { q, form: "tablet" } })).line;
      assert.equal(wrong.status, "not_found");
      assert.match(wrong.display.text_en, /written form/);
      assert.equal(wrong.switch_allowed, false);
      assert.equal(wrong.hold_ticket, undefined);
    });

    await t.test("a pharmacy is skipped only when every requested medicine is cached out of stock", async () => {
      for (const { key } of medicine) {
        checked(await call("store/stock", { cookie: near.cookie, input: { salt_key: key, in_stock: false } }));
      }
      const skipped = await start([0, 1, 2, 3]);
      assert.equal(await pending(near, skipped), undefined);
      assert.equal((await pending(backup, skipped)).items.length, 4);
      assert.equal((await db.query("SELECT 1 FROM hold_request_targets WHERE request_id = $1 AND place_id = $2",
        [skipped.id, near.id])).rowCount, 0);
      await action(skipped, "stop");

      await db.query("UPDATE stock_answers SET expires_at = now() - interval '1 second' WHERE place_id = $1 AND salt_key = $2", [near.id, medicine[3].key]);
      const reopened = await start([0, 1, 2, 3]);
      const request = await pending(near, reopened);
      assert.deepEqual(request.items.map((item) => item.drug_code), [a, b, c, d]);
      assert.deepEqual(request.cached_out_of_stock_keys, medicine.slice(0, 3).map(({ key }) => key));
      await action(reopened, "stop");
    });

    await t.test("availability shows the store's fresh negative hints and a restock clears them", async () => {
      const [keyA, keyB, keyC, keyD] = medicine.map(({ key }) => key);
      for (const salt_key of [keyA, keyB, keyC]) {
        checked(await call("store/stock", { cookie: near.cookie, input: { salt_key, in_stock: false } }));
      }
      checked(await call("store/stock", { cookie: near.cookie, input: { salt_key: keyD, in_stock: true } }));
      checked(await call("store/stock", { cookie: backup.cookie, input: { salt_key: keyD, in_stock: false } }));
      await db.query("UPDATE stock_answers SET expires_at = now() - interval '1 second' WHERE place_id = $1 AND salt_key = $2", [near.id, keyC]);

      const search = await start([0, 1, 2, 3]);
      const request = await pending(near, search);
      assert.deepEqual(request.items.map(({ drug_code }) => drug_code), [a, b, c, d]);
      assert.deepEqual(request.cached_out_of_stock_keys, [keyA, keyB]);
      assert.deepEqual((await pending(backup, search)).cached_out_of_stock_keys, [keyD]);
      checked(await offer(near, search, [a, c, d], request));
      const { rows: [restocked] } = await db.query(`SELECT in_stock,
        extract(epoch FROM expires_at - answered_at)::int AS ttl FROM stock_answers
        WHERE place_id = $1 AND salt_key = $2`, [near.id, keyA]);
      assert.deepEqual(restocked, { in_stock: true, ttl: 21600 });
      await action(search, "stop");

      const later = await start([0, 1, 2, 3]);
      assert.deepEqual((await pending(near, later)).cached_out_of_stock_keys, [keyB]);
      assert.deepEqual((await pending(backup, later)).cached_out_of_stock_keys, [keyD]);
      await action(later, "stop");
    });

    await t.test("parallel nearest wave, one full winner and device-scoped request", async () => {
      const search = await start([0, 1]);
      const [first, second] = await Promise.all([pending(near, search), pending(backup, search)]);
      assert.ok(first && second);
      assert.equal(await pending(middle, search), undefined);
      assert.equal((await call(`holds/requests/${search.id}`, { patient: newPatient() })).status, 404);
      checked(await call("holds/requests", { patient: search.patient, input: search.input }), 201);
      assert.equal((await call("store/reply", { cookie: near.cookie, input: { request_id: search.id, answer: "yes" } })).status, 404);
      const replies = await Promise.all([offer(near, search, [a, b], first), offer(backup, search, [a, b], second)]);
      assert.deepEqual(replies.map((res) => res.status), [200, 200]);
      const settled = await state(search);
      assert.equal(settled.status, "held");
      assert.equal(settled.holds.length, 1);
      assert.deepEqual(new Set(settled.holds[0].codes), new Set([a, b]));
      assert.equal((await db.query("SELECT count(*)::int AS n FROM prescription_hold_lines WHERE request_id=$1", [search.id])).rows[0].n, 2);
      assert.equal(settled.holds[0].place_id, near.id);
      checked(await call(`store/holds/${settled.holds[0].token}/collect`, { cookie: near.cookie, input: {} }));
    });

    await t.test("the nearer full offer wins after a farther store replies first", async () => {
      const search = await start([0, 1]);
      assert.equal(checked(await offer(backup, search, [a, b])).status, "recorded");
      assert.deepEqual((await state(search)).holds, []);
      assert.equal(checked(await offer(near, search, [a, b])).status, "held");
      const { holds } = await state(search);
      assert.equal(holds.length, 1);
      const [hold] = holds;
      assert.equal(hold.place_id, near.id);
      checked(await call(`store/holds/${hold.token}/collect`, { cookie: near.cookie, input: {} }));
    });

    await t.test("the worker settles the first complete offer when the three-second window expires", async () => {
      const search = await start([0, 1]);
      const lateOffer = await pending(near, search);
      checked(await offer(backup, search, [a, b]));
      const { rows: [{ window_seconds }] } = await db.query(`SELECT
        extract(epoch FROM s.advance_at - t.answered_at)::numeric(6,2)::float8 AS window_seconds
        FROM prescription_searches s JOIN hold_request_targets t ON t.request_id = s.request_id
        WHERE s.request_id = $1 AND t.place_id = $2`, [search.id, backup.id]);
      assert.equal(window_seconds, 3);
      await delay(3100);
      assert.equal((await offer(near, search, [a, b], lateOffer)).status, 409);
      checked(await call("internal/prescription-search", { admin: true, input: {} }));
      const { rows } = await db.query("SELECT token, place_id FROM holds WHERE request_id = $1", [search.id]);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].place_id, backup.id);
      checked(await call(`store/holds/${rows[0].token}/collect`, { cookie: backup.cookie, input: {} }));
    });

    await t.test("the 2 km broadcast includes every eligible store, including a sixth store", async () => {
      const extraStores = [];
      for (const lon of [80.912, 80.913, 80.914, 80.915]) extraStores.push(await register(lon));
      const search = await start([0]);
      const { rows } = await db.query("SELECT place_id FROM hold_request_targets WHERE request_id=$1 AND status='pinged'", [search.id]);
      assert.deepEqual(new Set(rows.map((row) => row.place_id)), new Set([near, backup, ...extraStores].map((store) => store.id)));
      const extra = extraStores.at(-1);
      checked(await offer(extra, search, [a]));
      for (const store of [near, backup, ...extraStores.slice(0, -1)]) checked(await offer(store, search, []));
      const { holds: [hold] } = await state(search);
      assert.equal(hold.place_id, extra.id);
      checked(await call(`store/holds/${hold.token}/collect`, { cookie: extra.cookie, input: {} }));
      for (const store of extraStores) checked(await call("store/shift", { input: { accepting: false }, cookie: store.cookie }));
    });

    await t.test("split coverage within 2 km completes without a wider search", async () => {
      const search = await start([0, 1]);
      checked(await offer(near, search, [a]));
      checked(await offer(backup, search, [b]));
      const settled = await state(search);
      assert.equal(settled.radius_km, 2);
      assert.equal(settled.status, "held");
      assert.equal(settled.holds.length, 2);
      assert.equal(await pending(middle, search), undefined);
      for (const hold of settled.holds) checked(await call(`store/holds/${hold.token}/collect`, {
        cookie: stores.find((store) => store.id === hold.place_id).cookie, input: {},
      }));
    });

    await t.test("the store with the most lines keeps its hold while 5 km and 10 km receive only gaps", async () => {
      const search = await start([0, 1, 2, 3]);
      checked(await offer(near, search, [a]));
      checked(await offer(backup, search, [a, b]));
      const firstWave = await state(search);
      assert.equal(firstWave.radius_km, 5);
      assert.equal(firstWave.status, "waiting");
      assert.equal(firstWave.holds.length, 1);
      const [pickup] = firstWave.holds;
      assert.equal(pickup.place_id, backup.id);
      assert.deepEqual(new Set(pickup.codes), new Set([a, b]));
      assert.equal(await pending(near, search), undefined);
      const middleRequest = await pending(middle, search);
      assert.deepEqual(new Set(middleRequest.items.map((item) => item.drug_code)), new Set([c, d]));
      checked(await offer(middle, search, [a, b, c], middleRequest));
      const secondWave = await state(search);
      assert.equal(secondWave.radius_km, 10);
      assert.equal(secondWave.holds.length, 2);
      assert.deepEqual(secondWave.holds.find((hold) => hold.place_id === middle.id).codes, [c]);
      const farRequest = await pending(far, search);
      assert.deepEqual(farRequest.items.map((item) => item.drug_code), [d]);
      checked(await offer(far, search, [a, b, c, d], farRequest));
      const settled = await state(search);
      assert.equal(settled.status, "held");
      assert.equal(settled.holds.length, 3);
      assert.deepEqual(settled.holds.find((hold) => hold.token === pickup.token).codes, pickup.codes);
      assert.equal("pickup_limit" in settled, false);
      const release = checked(await call(`store/holds/${pickup.token}/unfulfilled`, { cookie: backup.cookie, input: { drug_codes: [b] } }));
      assert.equal(release.status, "active");
      const released = (await state(search)).holds.find((hold) => hold.token === pickup.token);
      assert.deepEqual(released.codes, [a]);
      assert.deepEqual(released.released_codes, [b]);
      assert.deepEqual((await pending(middle, search)).items.map((item) => item.drug_code), [b]);
      assert.equal(await pending(near, search), undefined);
      assert.equal(await pending(backup, search), undefined);
      const cancelled = await action(search, "stop");
      assert.equal(cancelled.status, "cancelled");
      assert.equal(cancelled.holds.filter((hold) => hold.status === "active").length, 3);
      for (const hold of cancelled.holds) checked(await call(`store/holds/${hold.token}/collect`, {
        cookie: stores.find((store) => store.id === hold.place_id).cookie, input: {},
      }));
    });

    await t.test("the worker automatically replaces a 5 km release at 10 km and keeps the other hold", async () => {
      const search = await start([0, 1, 2]);
      checked(await offer(near, search, [a, b]));
      checked(await offer(backup, search, []));
      checked(await offer(middle, search, [c]));
      const original = await state(search);
      const retained = original.holds.find((hold) => hold.place_id === near.id);
      const released = original.holds.find((hold) => hold.place_id === middle.id);
      const release = () => call(`store/holds/${released.token}/unfulfilled`, { cookie: middle.cookie, input: { drug_codes: [c] } });
      checked(await release());
      checked(await call("internal/prescription-search", { admin: true, input: {} }));
      const request = await pending(far, search);
      assert.deepEqual(request.items.map((item) => item.drug_code), [c]);
      const recovering = await state(search);
      assert.equal(recovering.radius_km, 10);
      assert.deepEqual(recovering.active_recovery_codes, [c]);
      assert.deepEqual(recovering.holds.find((hold) => hold.token === retained.token), retained);
      for (const store of [near, backup, middle]) assert.equal(await pending(store, search), undefined);
      checked(await release());
      assert.equal((await pending(far, search)).offer_id, request.offer_id);

      checked(await offer(far, search, [c], request));
      const recovered = await state(search);
      assert.equal(recovered.status, "held");
      assert.deepEqual(recovered.active_recovery_codes, []);
      assert.deepEqual(recovered.holds.find((hold) => hold.token === retained.token), retained);
      const replacement = recovered.holds.find((hold) => hold.place_id === far.id);
      assert.deepEqual(replacement.codes, [c]);
      checked(await call(`store/holds/${retained.token}/collect`, { cookie: near.cookie, input: {} }));
      checked(await call(`store/holds/${replacement.token}/collect`, { cookie: far.cookie, input: {} }));
    });

    await t.test("recovery leaves an ongoing offer usable, then asks that pharmacy only for the newly released line", async () => {
      const search = await start([0, 1, 2]);
      checked(await offer(near, search, [a]));
      checked(await offer(backup, search, []));
      const [hold] = (await state(search)).holds;
      const original = await pending(middle, search);
      assert.deepEqual(new Set(original.items.map((item) => item.drug_code)), new Set([b, c]));
      checked(await call(`store/holds/${hold.token}/unfulfilled`, { cookie: near.cookie, input: { drug_codes: [a] } }));
      assert.deepEqual((await state(search)).queued_recovery_codes, [a]);
      assert.equal((await pending(middle, search)).offer_id, original.offer_id);
      checked(await offer(middle, search, [b, c], original));

      const recovering = await state(search);
      assert.deepEqual(recovering.active_recovery_codes, [a]);
      assert.equal(recovering.radius_km, 5);
      const replacement = await pending(middle, search);
      assert.notEqual(replacement.offer_id, original.offer_id);
      assert.deepEqual(replacement.items.map((item) => item.drug_code), [a]);
      checked(await offer(middle, search, [a], replacement));
      const settled = await state(search);
      const pickup = settled.holds.find((entry) => entry.place_id === middle.id);
      assert.equal(pickup.token, recovering.holds.find((entry) => entry.place_id === middle.id).token);
      assert.deepEqual(new Set(pickup.codes), new Set([a, b, c]));
      checked(await call(`store/holds/${pickup.token}/collect`, { cookie: middle.cookie, input: {} }));
    });

    await t.test("recovery uses an unchecked nearby store and leaves a fresh manual retry after exhaustion", async () => {
      const search = await start([0]);
      const cancelledOffer = await pending(backup, search);
      checked(await offer(near, search, [a]));
      await delay(3100);
      const [hold] = (await state(search)).holds;
      const release = () => call(`store/holds/${hold.token}/unfulfilled`, { cookie: near.cookie, input: {} });
      checked(await release());
      assert.equal((await state(search)).radius_km, 2);
      const newOffer = await pending(backup, search);
      assert.notEqual(newOffer.offer_id, cancelledOffer.offer_id);
      checked(await offer(backup, search, [], newOffer));
      checked(await offer(middle, search, []));
      checked(await offer(far, search, []));
      const exhausted = await state(search);
      assert.notEqual(exhausted.status, "waiting");
      assert.deepEqual(exhausted.active_recovery_codes, []);
      checked(await release());
      assert.equal((await state(search)).status, exhausted.status);
      await db.query("UPDATE stock_answers SET expires_at = now() - interval '1 second' WHERE place_id = $1 AND salt_key = $2", [backup.id, medicine[0].key]);
      const manual = await action(search, "retry");
      assert.equal(manual.radius_km, 2);
      assert.ok(await pending(backup, search));
      assert.equal(await pending(near, search), undefined);
      await action(search, "stop");
    });

    await t.test("worker expires silence and combines wider offers without waiting for one store", async () => {
      const otherMiddle = await register(80.942);
      const silentMiddle = await register(80.947);
      const search = await start([1, 2, 3]);
      checked(await offer(near, search, [b]));
      const stale = await pending(backup, search);
      await db.query("UPDATE hold_request_targets SET offer_expires_at=now()-interval '1 second' WHERE offer_id=$1", [stale.offer_id]);
      await db.query("UPDATE prescription_searches SET advance_at=now()-interval '1 second' WHERE request_id=$1", [search.id]);
      checked(await call("internal/prescription-search", { admin: true, input: {} }));
      assert.equal((await offer(backup, search, [b, c, d], stale)).status, 409);
      assert.ok(await pending(silentMiddle, search));
      checked(await offer(middle, search, [c]));
      checked(await offer(otherMiddle, search, [d]));
      const settled = await state(search);
      assert.equal(settled.radius_km, 5);
      assert.equal(settled.status, "held");
      assert.equal(settled.holds.length, 3);
      assert.equal(await pending(far, search), undefined);
      assert.equal(await pending(silentMiddle, search), undefined);
      assert.equal("extra_option" in settled, false);
    });

    await t.test("concurrent patients cannot reserve the same last pack", async () => {
      const first = await start([0]);
      const second = await start([0]);
      const [reply1, reply2] = await Promise.all([offer(near, first, [a]), offer(near, second, [a])]);
      assert.deepEqual([checked(reply1).offered_codes.length, checked(reply2).offered_codes.length].sort(), [0, 1]);
      const backupReplies = await Promise.all([offer(backup, first, []), offer(backup, second, [])]);
      backupReplies.forEach((reply) => checked(reply));
      const [winning, losing] = reply1.data.offered_codes.length ? [first, second] : [second, first];
      assert.equal((await state(winning)).holds.length, 1);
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
      await db.query("DELETE FROM ja_products WHERE drug_code = ANY($1::int[])",
        [[...medicine.map(({ code }) => code), formFixtureCode, formFixtureCode + 1]]);
      await db.query("REFRESH MATERIALIZED VIEW medicine_options");
    } finally { await db.end(); }
  }
});
