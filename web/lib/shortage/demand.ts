import { db } from "@/lib/store/db";

// +1 demand per medicine per district when a patient looks for nearby places (no personal data).
export async function recordDemand(district: string | null | undefined, saltKeys: string[]) {
  const keys = [...new Set(saltKeys.filter((k) => k && k.length <= 300))].slice(0, 10);
  if (!district || !keys.length) return;
  await db().query(
    `INSERT INTO demand_counts (district, salt_key, day)
     SELECT $1, k, (now() AT TIME ZONE 'Asia/Kolkata')::date FROM unnest($2::text[]) AS k
     ON CONFLICT (district, salt_key, day, simulated) DO UPDATE SET n = demand_counts.n + 1`,
    [district, keys],
  );
}
