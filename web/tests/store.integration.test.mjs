import assert from "node:assert/strict";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";

const connectionString = process.env.STORE_TEST_DATABASE_URL;
const origin = new URL(process.env.STORE_TEST_ORIGIN ?? "http://127.0.0.1:3218");
const loopback = ["127.0.0.1", "localhost", "[::1]"];
if (!connectionString) throw new Error("Set STORE_TEST_DATABASE_URL to the disposable test database");
const database = new URL(connectionString);
if (!loopback.includes(origin.hostname) || !loopback.includes(database.hostname)
    || database.pathname !== "/davakavach_store_test") {
  throw new Error("Use the local davakavach_store_test database and a local app instance");
}

test("store counter HTTP integration", async (t) => {
  const db = new Pool({ connectionString });
  const tag = randomUUID();
  const district = "Test " + tag;
  const key = tag + " 10mg | tablet";
  const secondKey = tag + " 20mg | tablet";
  const requestIds = [];
  const stores = [];
  const drugCodes = [];

  async function call(path, body, cookie, options = {}) {
    const headers = { ...(cookie && { cookie }), ...(body !== undefined && { "content-type": "application/json" }), ...options.headers };
    const response = await fetch(new URL("/api/" + path, origin), {
      method: options.method ?? (body === undefined ? "GET" : "POST"), headers,
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    return { status: response.status, data: await response.json(), cookie: response.headers.get("set-cookie") };
  }

  function assertStatus(result, status) {
    assert.equal(result.status, status, JSON.stringify(result.data));
    return result.data;
  }

  function decision(store, id, answer, fields = {}) {
    return call("store/reply", { request_id: id, answer, ...fields }, store.cookie);
  }

  async function request(targets, { expired = false, multi = false } = {}) {
    const items = [
      { salt_key: key, drug_code: drugCodes[0], qty_packs: 2, private_fixture: "never return this" },
    ];
    if (multi) items.push({ salt_key: secondKey, drug_code: drugCodes[1], qty_packs: 1 });
    const { rows: [row] } = await db.query(
      "INSERT INTO hold_requests (items, deadline_at) VALUES ($1, now() + $2::interval) RETURNING id",
      [JSON.stringify(items), expired ? "-1 minute" : "5 minutes"],
    );
    requestIds.push(row.id);
    await db.query(
      "INSERT INTO hold_request_targets (request_id, place_id) SELECT $1, unnest($2::bigint[])",
      [row.id, targets.map((store) => store.id)],
    );
    return row.id;
  }

  async function login(store) {
    const result = await call("store/login", store.credentials);
    assertStatus(result, 200);
    assert.match(result.cookie, /HttpOnly/i);
    assert.match(result.cookie, /SameSite=Strict/i);
    store.cookie = result.cookie.split(";")[0];
  }

  try {
    for (const strength of [key, secondKey]) {
      const code = randomInt(10000000, 2000000000);
      await db.query(
        "INSERT INTO ja_products (drug_code, salt_key, generic_name, parse_status, salts) VALUES ($1,$2,'Test medicine','ok',ARRAY[$3])",
        [code, strength, tag],
      );
      drugCodes.push(code);
    }
    await db.query("INSERT INTO rx_schedule (salt, schedule) VALUES ($1, 'H')", [tag]);
    for (const suffix of ["a", "b", "c"]) {
      const credentials = { store_uid: tag.slice(0, 23) + suffix, operator_token: randomBytes(32).toString("hex"), pin: "2486" };
      const { rows: [row] } = await db.query(
        `INSERT INTO places (type, name, district, store_uid, operator_token, is_demo)
         VALUES ('ja_kendra','Test Kendra',$1,$2,$3,true) RETURNING id`,
        [district, credentials.store_uid, credentials.operator_token],
      );
      stores.push({ id: row.id, credentials });
    }
    const [a, b, c] = stores;

    await t.test("health, validation, one-time PIN, lockout and signed store sessions", async () => {
      assertStatus(await call("health"), 200);
      assertStatus(await call("store/alerts"), 401);
      assertStatus(await call("store/login", { pin: "0000" }), 400);
      for (const store of stores) {
        const setup = { ...store.credentials, new_pin: store.credentials.pin };
        const results = await Promise.all([call("store/pin", setup), call("store/pin", setup)]);
        assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
      }
      for (let attempt = 1; attempt <= 5; attempt++) {
        assertStatus(await call("store/login", { ...c.credentials, pin: "0000" }), attempt === 5 ? 423 : 401);
      }
      assertStatus(await call("store/login", c.credentials), 423);
      await db.query("UPDATE places SET operator_locked_until=now()-interval '1 second' WHERE id=$1", [c.id]);
      await login(c);
      await login(a);
      await login(b);
      const altered = a.cookie.replace(/\.([\w-])/, (_, char) => "." + (char === "A" ? "B" : "A"));
      assertStatus(await call("store/alerts", undefined, altered), 401);
      const logout = await call("store/logout", {}, c.cookie);
      assertStatus(logout, 200);
      assert.match(logout.cookie, /Max-Age=0/i);
    });

    await t.test("scoped alerts, one winner and safe collection retries", async () => {
      const id = await request([a, b]);
      const alerts = assertStatus(await call("store/alerts", undefined, a.cookie), 200);
      const pending = alerts.pending.find((entry) => entry.request_id === id);
      assert.ok(pending);
      assert.equal(pending.prescription_required, true);
      assert.deepEqual(pending.items, [{ salt_key: key, drug_code: drugCodes[0], qty_packs: 2, generic_name: "Test medicine" }]);
      assertStatus(await decision(c, id, "yes"), 404);
      const results = await Promise.all([decision(a, id, "yes"), decision(b, id, "yes")]);
      assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
      const index = results.findIndex(({ status }) => status === 200);
      const winner = stores[index];
      const loser = stores[1 - index];
      const { token } = results[index].data;
      assert.equal((await db.query("SELECT count(*)::int AS n FROM holds WHERE request_id=$1", [id])).rows[0].n, 1);
      assert.equal(assertStatus(await decision(winner, id, "yes"), 200).token, token);
      assertStatus(await call("store/holds/" + token, undefined, loser.cookie), 404);
      assertStatus(await call("store/holds/" + token + "/collect", {}, loser.cookie), 404);
      const collect = await Promise.all(Array.from({ length: 2 }, () =>
        call("store/holds/" + token + "/collect", {}, winner.cookie)));
      for (const result of collect) assert.equal(assertStatus(result, 200).status, "collected");
    });

    await t.test("partial shortage, concurrent duplicate replies and restock", async () => {
      const id = await request([a, b], { multi: true });
      assertStatus(await decision(a, id, "not_in_stock"), 400);
      assertStatus(await decision(a, id, "not_in_stock", { missing_salt_keys: ["unknown"] }), 400);
      const replies = await Promise.all(Array.from({ length: 3 }, () =>
        decision(a, id, "not_in_stock", { missing_salt_keys: [key, key] })));
      for (const result of replies) assertStatus(result, 200);
      assertStatus(await decision(b, id, "not_in_stock", { missing_salt_keys: [secondKey] }), 200);
      const counts = await db.query("SELECT salt_key, n FROM shortage_counts WHERE district=$1 ORDER BY salt_key", [district]);
      assert.deepEqual(counts.rows, [{ salt_key: key, n: 1 }, { salt_key: secondKey, n: 1 }]);
      assert.equal((await db.query("SELECT status FROM hold_requests WHERE id=$1", [id])).rows[0].status, "not_in_stock");
      assertStatus(await call("store/stock", { salt_key: key, in_stock: true }, a.cookie), 200);
      const { rows: [stock] } = await db.query(
        "SELECT in_stock, extract(epoch FROM expires_at-answered_at)::int AS ttl FROM stock_answers WHERE place_id=$1 AND salt_key=$2",
        [a.id, key],
      );
      assert.deepEqual(stock, { in_stock: true, ttl: 21600 });
    });

    await t.test("expired requests and pickup tokens cannot be acted on", async () => {
      const stale = await request([a], { expired: true });
      assertStatus(await decision(a, stale, "yes"), 409);
      const id = await request([a]);
      const { token } = assertStatus(await decision(a, id, "yes"), 200);
      await db.query("UPDATE holds SET expires_at=now()-interval '1 second' WHERE token=$1", [token]);
      assertStatus(await decision(a, id, "yes"), 409);
      assert.equal(assertStatus(await call("store/holds/" + token, undefined, a.cookie), 200).status, "expired");
      assertStatus(await call("store/holds/" + token + "/collect", {}, a.cookie), 409);
      const alerts = assertStatus(await call("store/alerts", undefined, a.cookie), 200);
      assert.ok(!alerts.active_holds.some((hold) => hold.token === token));
      assert.ok(!alerts.pending.some((item) => item.request_id === stale));
    });

    await t.test("a store can invalidate its own active hold exactly once", async () => {
      const id = await request([a]);
      const { token } = assertStatus(await decision(a, id, "yes"), 200);
      const path = "store/holds/" + token + "/unfulfilled";
      assertStatus(await call(path, {}, b.cookie), 404);
      const releases = await Promise.all([call(path, {}, a.cookie), call(path, {}, a.cookie)]);
      for (const result of releases) assert.equal(assertStatus(result, 200).status, "unfulfilled");
      assert.equal((await db.query("SELECT status FROM hold_requests WHERE id=$1", [id])).rows[0].status, "unfulfilled");
      assertStatus(await call("store/holds/" + token + "/collect", {}, a.cookie), 409);
      assertStatus(await decision(a, id, "yes"), 409);

      const race = await request([a]);
      const other = assertStatus(await decision(a, race, "yes"), 200).token;
      const actions = await Promise.all([
        call("store/holds/" + other + "/unfulfilled", {}, a.cookie),
        call("store/holds/" + other + "/collect", {}, a.cookie),
      ]);
      assert.deepEqual(actions.map(({ status }) => status).sort(), [200, 409]);
    });

    await t.test("push subscriptions are authenticated, scoped and reject arbitrary endpoints", async () => {
      assertStatus(await call("store/push"), 401);
      const { public_key } = assertStatus(await call("store/push", undefined, a.cookie), 200);
      if (!public_key) {
        t.diagnostic("Set VAPID_PUBLIC_KEY on the test app to exercise subscription writes");
        return;
      }
      const config = {
        endpoint: "https://client.wns.windows.com/w/?id=" + tag,
        keys: { p256dh: randomBytes(65).toString("base64url") + "=", auth: randomBytes(16).toString("base64url") + "==" },
      };
      assertStatus(await call("store/push", { ...config, endpoint: "https://127.0.0.1/admin" }, a.cookie), 400);
      assertStatus(await call("store/push", config, a.cookie), 200);
      assertStatus(await call("store/push", config, b.cookie), 409);
      const saved = await db.query("SELECT place_id FROM store_push_subscriptions WHERE endpoint=$1", [config.endpoint]);
      assert.equal(saved.rows[0].place_id, a.id);
      const args = { endpoint: config.endpoint };
      assertStatus(await call("store/push", args, b.cookie, { method: "DELETE" }), 200);
      assert.equal((await db.query("SELECT 1 FROM store_push_subscriptions WHERE endpoint=$1", [config.endpoint])).rowCount, 1);
      assertStatus(await call("store/push", args, a.cookie, { method: "DELETE" }), 200);
      assert.equal((await db.query("SELECT 1 FROM store_push_subscriptions WHERE endpoint=$1", [config.endpoint])).rowCount, 0);
    });

    await t.test("Vercel-compatible dispatch authenticates and creates a demo request", async (check) => {
      const key = process.env.ADMIN_SECRET;
      if (!key) return check.skip("Set ADMIN_SECRET on the test app and test process");
      const path = "internal/store-push";
      const options = { headers: { Authorization: `Bearer ${key}` } };
      assertStatus(await call(path, { request_id: randomUUID() }), 401);
      assertStatus(await call(path, { request_id: randomUUID() }, undefined, options), 404);
      assertStatus(await call(path, { demo_store_uid: "missing" }, undefined, options), 404);
      const demo = assertStatus(await call(path, { demo_store_uid: a.credentials.store_uid }, undefined, options), 201);
      requestIds.push(demo.request_id);
      const alerts = assertStatus(await call("store/alerts", undefined, a.cookie), 200);
      assert.ok(alerts.pending.some((item) => item.request_id === demo.request_id));
      const existing = assertStatus(await call(path, { request_id: demo.request_id }, undefined, options), 200);
      assert.equal(existing.request_id, demo.request_id);
      if (existing.push_configured) {
        assert.deepEqual(existing.delivery, { attempted: 0, sent: 0, failed: 0, expired: 0 });
        // This syntactically valid but invalid curve point fails encryption before outbound HTTP.
        await db.query(
          "INSERT INTO store_push_subscriptions (place_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4)",
          [a.id, "https://fcm.googleapis.com/fcm/send/" + tag, Buffer.alloc(65).toString("base64url"),
            Buffer.alloc(16).toString("base64url")],
        );
        const results = await Promise.all(Array.from({ length: 2 }, () =>
          call(path, { request_id: demo.request_id }, undefined, options)));
        const dispatches = results.map((result) => assertStatus(result, 200).delivery);
        assert.deepEqual(dispatches.map((delivery) => delivery.attempted).sort(), [0, 1]);
        assert.equal(dispatches.reduce((total, delivery) => total + delivery.failed, 0), 1);
        const delivery = await db.query("SELECT attempts, sent_at FROM store_push_deliveries WHERE request_id=$1",
          [demo.request_id]);
        assert.deepEqual(delivery.rows, [{ attempts: 1, sent_at: null }]);
      }
    });

    await t.test("a 20-second offer moves to the next store and rejects a late acceptance", { timeout: 35000 }, async (check) => {
      if (!process.env.ADMIN_SECRET) return check.skip("Set ADMIN_SECRET on the app and test process");
      const options = { headers: { Authorization: `Bearer ${process.env.ADMIN_SECRET}` } };
      const created = assertStatus(await call("internal/store-push", {
        demo_store_uid: a.credentials.store_uid, backup_store_uids: [b.credentials.store_uid, c.credentials.store_uid],
      }, undefined, options), 201);
      const id = created.request_id;
      requestIds.push(id);
      const offer = (store) => call("store/alerts", undefined, store.cookie)
        .then((response) => assertStatus(response, 200).pending.find((entry) => entry.request_id === id));
      const first = await offer(a);
      assert.ok(first && first.seconds_left > 0 && first.seconds_left <= 20);
      assert.equal(await offer(b), undefined);
      assertStatus(await decision(b, id, "yes"), 409);
      const stop = Date.parse(first.deadline_at) + 4000;
      let second;
      while (Date.now() < stop && !(second = await offer(b))) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      assert.ok(second && second.seconds_left > 0 && second.seconds_left <= 20);
      assert.equal(await offer(a), undefined);
      assertStatus(await decision(a, id, "yes"), 409);
      assertStatus(await decision(b, id, "not_in_stock"), 200);
      assert.ok(await offer(c));
      const accepted = assertStatus(await decision(c, id, "yes"), 200);
      assert.equal(accepted.status, "held");
      const targets = await db.query("SELECT status FROM hold_request_targets WHERE request_id=$1 ORDER BY offer_rank", [id]);
      assert.deepEqual(targets.rows.map(({ status }) => status), ["timeout", "not_in_stock", "yes"]);
    });
  } finally {
    const ids = stores.map(({ id }) => id);
    try {
      await db.query("DELETE FROM holds WHERE request_id=ANY($1::uuid[])", [requestIds]);
      await db.query("DELETE FROM hold_requests WHERE id=ANY($1::uuid[])", [requestIds]);
      await db.query("DELETE FROM stock_answers WHERE place_id=ANY($1::bigint[])", [ids]);
      await db.query("DELETE FROM stock_answer_log WHERE place_id=ANY($1::bigint[])", [ids]);
      await db.query("DELETE FROM shortage_counts WHERE district=$1", [district]);
      await db.query("DELETE FROM places WHERE id=ANY($1::bigint[])", [ids]);
      await db.query("DELETE FROM rx_schedule WHERE salt=$1", [tag]);
      await db.query("DELETE FROM ja_products WHERE drug_code=ANY($1::int[])", [drugCodes]);
    } finally {
      await db.end();
    }
  }
});
