// Seeds 35 days of SIMULATED stock answers + demand for the /shortage dashboard demo.
// Every row is marked simulated = true and the dashboard shows a "simulated data" banner.
//
//   node --env-file=.env.local scripts/seed-shortage-demo.mjs          # replace demo rows
//   node --env-file=.env.local scripts/seed-shortage-demo.mjs --clear  # only delete demo rows
//
// Needs migration davakavach-db/sql/013_shortage.sql. Never touches real (simulated = false) rows.
import { Pool } from "pg";
import { pathToFileURL } from "node:url";

const MEDICINES = [ // [salt_key, how often it is asked for, normal "not in stock" chance]
  ["metformin 500mg | tablet", 1.6, 0.08],
  ["amlodipine 5mg | tablet", 1.3, 0.07],
  ["paracetamol 500mg | tablet", 1.5, 0.05],
  ["pantoprazole 40mg | tablet", 1.1, 0.06],
  ["telmisartan 40mg | tablet", 1.0, 0.07],
  ["atorvastatin 10mg | tablet", 0.8, 0.08],
  ["azithromycin 500mg | tablet", 0.7, 0.09],
  ["cetirizine hydrochloride 10mg | tablet", 0.7, 0.05],
  ["amoxicillin 500mg | capsule", 0.7, 0.08],
  ["levothyroxine 50mcg | tablet", 0.6, 0.08],
  ["glimepiride 1mg | tablet", 0.6, 0.09],
];

// Planted stories (district, salt_key, chance before, chance in the last 7 days, demand boost).
const STORIES = [
  ["Bahraich", "metformin 500mg | tablet", 0.15, 0.72, 2.2],     // rising fast: the #1 alert
  ["Gorakhpur", "levothyroxine 50mcg | tablet", 0.55, 0.6, 1.6],  // high and steady, high-risk medicine
  ["Lucknow", "amlodipine 5mg | tablet", 0.33, 0.38, 1.5],        // moderate, big district
  ["Shravasti", "azithromycin 500mg | tablet", 0.1, 0.55, 1.8],   // rising
  ["Balrampur", "azithromycin 500mg | tablet", 0.12, 0.5, 1.6],   // rising, next door
  ["Prayagraj", "paracetamol 500mg | tablet", 0.5, 0.08, 1.3],    // falling: restocked
  ["Sonbhadra", "glimepiride 1mg | tablet", 0.4, 0.45, 1.2],
];
const DAYS = 35;

export async function seedShortageDemo(connectionString, { clearOnly = false } = {}) {
  if (!connectionString) throw new Error("Set DATABASE_URL");
  const db = new Pool({ connectionString, max: 2 });
  // Restart the sequence on every run so the sample consistently tells the same story.
  let seed = 20261208;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const poisson = (l) => { let k = 0, p = 1; const L = Math.exp(-l); do { k++; p *= rand(); } while (p > L); return k - 1; };
  let client;
  try {
    client = await db.connect();
    await client.query("BEGIN");
    const del1 = await client.query("DELETE FROM stock_answer_log WHERE simulated");
    const del2 = await client.query("DELETE FROM demand_counts WHERE simulated");
    console.log(`Deleted ${del1.rowCount} simulated stock answers, ${del2.rowCount} simulated demand rows`);
    if (clearOnly) { await client.query("COMMIT"); return; }

    // Only medicines a Kendra can report through /api/store/stock (it checks ja_products).
    const { rows: known } = await client.query(
      "SELECT DISTINCT m.salt_key FROM medicine_options m JOIN ja_products j USING (salt_key) WHERE m.salt_key = ANY($1::text[])",
      [MEDICINES.map((m) => m[0])]);
    const ok = new Set(known.map((r) => r.salt_key));
    const meds = MEDICINES.filter((m) => ok.has(m[0]));
    const missing = MEDICINES.filter((m) => !ok.has(m[0])).map((m) => m[0]);
    if (missing.length) console.log("Skipped (not in medicine_options + ja_products):", missing.join(", "));

    const { rows: kendras } = await client.query(
      `SELECT id, district FROM places WHERE type = 'ja_kendra' AND district IS NOT NULL AND NOT is_demo ORDER BY district, id`);
    const byDistrict = new Map();
    for (const k of kendras) {
      const list = byDistrict.get(k.district) ?? [];
      if (list.length < 8) list.push(k.id);
      byDistrict.set(k.district, list);
    }
    const counts = new Map(); // district -> Kendra count, for district size
    for (const k of kendras) counts.set(k.district, (counts.get(k.district) ?? 0) + 1);

    const place = [], salt = [], inStock = [], at = [];
    const dDistrict = [], dSalt = [], dDay = [], dN = [];
    const now = Date.now();
    const istMidnight = Math.floor((now + 5.5 * 3600e3) / 86400e3) * 86400e3 - 5.5 * 3600e3;

    for (const [district, ids] of byDistrict) {
      const size = Math.min(2.2, 0.35 + Math.sqrt(counts.get(district)) / 6);
      for (const [key, pop, baseP] of meds) {
        const story = STORIES.find((s) => s[0] === district && s[1] === key);
        for (let age = DAYS - 1; age >= 0; age--) {
          const p = story ? (age < 7 ? story[3] : story[2]) : baseP * (0.85 + rand() * 0.3);
          const boost = story ? story[4] : 1;
          const checks = poisson(0.45 * size * pop * (story ? boost * 1.6 : 1));
          for (let i = 0; i < checks; i++) {
            const hour = 9 + rand() * 10;
            const t = istMidnight - age * 86400e3 + hour * 3600e3;
            if (t > now) continue;
            place.push(ids[Math.floor(rand() * ids.length)]);
            salt.push(key);
            inStock.push(rand() >= p);
            at.push(new Date(t).toISOString());
          }
          const demand = poisson(1.2 * size * pop * boost);
          if (demand > 0) {
            dDistrict.push(district); dSalt.push(key);
            dDay.push(new Date(istMidnight - age * 86400e3 + 6 * 3600e3).toISOString().slice(0, 10));
            dN.push(demand);
          }
        }
      }
    }

    await client.query(
      `INSERT INTO stock_answer_log (place_id, salt_key, in_stock, answered_at, simulated)
       SELECT * , true FROM unnest($1::bigint[], $2::text[], $3::boolean[], $4::timestamptz[])`,
      [place, salt, inStock, at]);
    await client.query(
      `INSERT INTO demand_counts (district, salt_key, day, n, simulated)
       SELECT *, true FROM unnest($1::text[], $2::text[], $3::date[], $4::int[])`,
      [dDistrict, dSalt, dDay, dN]);
    await client.query("COMMIT");
    console.log(`Seeded ${place.length} simulated stock answers and ${dN.length} demand rows across ${byDistrict.size} districts, ${meds.length} medicines, ${DAYS} days`);
  } catch (e) {
    await client?.query("ROLLBACK");
    throw e;
  } finally {
    client?.release();
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seedShortageDemo(process.env.DATABASE_URL, { clearOnly: process.argv.includes("--clear") });
}
