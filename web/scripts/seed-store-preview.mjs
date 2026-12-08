import { randomBytes } from "node:crypto";
import { Pool } from "pg";

const connectionString = process.env.STORE_TEST_DATABASE_URL;
if (!connectionString) throw new Error("Set STORE_TEST_DATABASE_URL to the local test database");
const url = new URL(connectionString);
if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    || url.pathname !== "/davakavach_store_test") {
  throw new Error("This preview only seeds the local davakavach_store_test database");
}
const db = new Pool({ connectionString });
const client = await db.connect();
const adminSecret = process.env.ADMIN_SECRET;
if (!adminSecret) {
  client.release();
  await db.end();
  throw new Error("Set ADMIN_SECRET in the local app and preview command to run the store simulation");
}
let stores;
try {
  await client.query("BEGIN");
  const { rows } = await client.query(
    `INSERT INTO places (type, code, name, district, is_demo, store_uid, operator_token)
      VALUES ('ja_kendra', 'LOCAL-STORE-PREVIEW', 'Demo Jan Aushadhi Kendra', 'Lucknow', true, 'DK-LOCAL', $1),
             ('ja_kendra', 'LOCAL-STORE-BACKUP', 'Backup Demo Jan Aushadhi Kendra', 'Lucknow', true, 'DK-BACKUP', $2)
      ON CONFLICT (code) DO UPDATE SET name=excluded.name
      RETURNING store_uid, operator_token`, [randomBytes(32).toString("hex"), randomBytes(32).toString("hex")],
  );
  stores = rows;
  await client.query(
    `INSERT INTO ja_products (drug_code, generic_name, salt_key, parse_status)
     VALUES (2147483646, 'Simulated item 10mg', 'simulated item 10mg | tablet', 'ok')
     ON CONFLICT (drug_code) DO NOTHING`,
  );
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await db.end();
}

const origin = process.env.STORE_TEST_ORIGIN ?? "http://localhost:3218";
for (const store of stores) {
  console.log(store.store_uid + " link:", new URL("/store/t/" + store.operator_token, origin).href);
}
if (!process.argv.includes("--links-only")) {
  const response = await fetch(new URL("/api/internal/store-push", origin), {
    method: "POST",
    headers: { Authorization: `Bearer ${adminSecret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ demo_store_uid: "DK-LOCAL", backup_store_uids: ["DK-BACKUP"] }),
    signal: AbortSignal.timeout(30000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`Preview request failed: ${response.status} ${result.error?.code ?? ""}`);
  console.log("Request ID:", result.request_id);
  console.log("Push result:", result.delivery ?? (result.push_error ? "Dispatch failed" : "Push unconfigured"));
}
