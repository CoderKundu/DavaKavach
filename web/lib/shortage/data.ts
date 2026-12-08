import { ShortageError } from "./http";
import { db } from "@/lib/store/db";
import {
  type AnswerAgg, type MedicineMeta, type RankedRow, districtCells, prettySaltKey, rank,
} from "./score";

// Days are counted in IST. age 0 = today.
const AGE = `((now() AT TIME ZONE 'Asia/Kolkata')::date - (l.answered_at AT TIME ZONE 'Asia/Kolkata')::date)`;

export interface Filters {
  days: number; // 7..90
  district?: string | null;
  saltKey?: string | null;
}

async function answerAggs(f: Filters): Promise<AnswerAgg[]> {
  const { rows } = await db().query(
    `WITH a AS (
       SELECT p.district, l.salt_key, l.in_stock, l.simulated, l.place_id, ${AGE} AS age
         FROM stock_answer_log l JOIN places p ON p.id = l.place_id
        WHERE p.district IS NOT NULL
          AND l.answered_at >= now() - make_interval(days => GREATEST($1::int, 35) + 1)
          AND ($2::text IS NULL OR p.district = $2)
          AND ($3::text IS NULL OR l.salt_key = $3))
     SELECT district, salt_key,
            count(*) FILTER (WHERE age < $1)                         ::int AS asked,
            count(*) FILTER (WHERE age < $1 AND NOT in_stock)        ::int AS short,
            count(*) FILTER (WHERE age < 7)                          ::int AS asked_7,
            count(*) FILTER (WHERE age < 7 AND NOT in_stock)         ::int AS short_7,
            count(*) FILTER (WHERE age BETWEEN 7 AND 34)             ::int AS asked_prev,
            count(*) FILTER (WHERE age BETWEEN 7 AND 34 AND NOT in_stock)::int AS short_prev,
            count(DISTINCT place_id) FILTER (WHERE age < $1 AND NOT in_stock)::int AS kendras_short,
            count(*) FILTER (WHERE age < $1 AND simulated)           ::int AS simulated
       FROM a GROUP BY district, salt_key`,
    [f.days, f.district ?? null, f.saltKey ?? null],
  );
  return rows as AnswerAgg[];
}

async function demandMap(f: Filters) {
  const { rows } = await db().query(
    `SELECT district, salt_key, sum(n)::int AS n FROM demand_counts
      WHERE day > (now() AT TIME ZONE 'Asia/Kolkata')::date - $1::int
        AND ($2::text IS NULL OR district = $2) AND ($3::text IS NULL OR salt_key = $3)
      GROUP BY district, salt_key`,
    [f.days, f.district ?? null, f.saltKey ?? null],
  );
  return new Map(rows.map((r) => [`${r.district}|${r.salt_key}`, r.n as number]));
}

async function metaMap(keys: string[]) {
  const map = new Map<string, MedicineMeta>();
  if (!keys.length) return map;
  const { rows } = await db().query(
    `SELECT salt_key, high_risk,
            (cardinality(free_at_levels) > 0 OR cardinality(free_at_levels_salt_only) > 0) AS essential
       FROM medicine_options WHERE salt_key = ANY($1::text[])`,
    [keys],
  );
  for (const r of rows) map.set(r.salt_key, { name: prettySaltKey(r.salt_key), essential: !!r.essential, high_risk: !!r.high_risk });
  return map;
}

async function daily(f: Filters) {
  const { rows } = await db().query(
    `SELECT ${AGE}::int AS age, count(*)::int AS asked, count(*) FILTER (WHERE NOT l.in_stock)::int AS not_in_stock
       FROM stock_answer_log l JOIN places p ON p.id = l.place_id
      WHERE l.answered_at >= now() - make_interval(days => $1::int + 1)
        AND ($2::text IS NULL OR p.district = $2) AND ($3::text IS NULL OR l.salt_key = $3)
      GROUP BY 1`,
    [f.days, f.district ?? null, f.saltKey ?? null],
  );
  const byAge = new Map(rows.map((r) => [r.age as number, r]));
  const today = new Date(Date.now() + 5.5 * 3600_000);
  return Array.from({ length: f.days }, (_, i) => {
    const age = f.days - 1 - i;
    const day = new Date(today.getTime() - age * 86400_000).toISOString().slice(0, 10);
    const r = byAge.get(age);
    return { day, asked: r?.asked ?? 0, not_in_stock: r?.not_in_stock ?? 0 };
  });
}

async function ranked(f: Filters) {
  const [answers, demand] = await Promise.all([answerAggs(f), demandMap(f)]);
  const meta = await metaMap([...new Set(answers.map((a) => a.salt_key))]);
  return { answers, rows: rank(answers, demand, meta) };
}

function totals(answers: AnswerAgg[]) {
  const asked = answers.reduce((s, a) => s + a.asked, 0);
  const simulated = answers.reduce((s, a) => s + a.simulated, 0);
  return {
    asked,
    not_in_stock: answers.reduce((s, a) => s + a.short, 0),
    includes_simulated: simulated > 0,
    simulated_share: asked ? Math.round((simulated / asked) * 1000) / 1000 : 0,
  };
}

const medicineList = (rows: RankedRow[]) => {
  const seen = new Map<string, string>();
  for (const r of rows) if (!seen.has(r.salt_key)) seen.set(r.salt_key, r.name);
  return [...seen].map(([salt_key, name]) => ({ salt_key, name }));
};

export async function summary(f: Filters) {
  if (f.district && !(await districtNames()).includes(f.district)) throw new ShortageError(404, "district_not_found");
  const [{ answers, rows }, series, all] = await Promise.all([
    ranked(f), daily(f), f.saltKey ? ranked({ days: f.days }) : null,
  ]);
  return {
    generated_at: new Date().toISOString(),
    window_days: f.days,
    filter: { district: f.district ?? null, salt_key: f.saltKey ?? null },
    totals: totals(answers),
    districts: districtCells(answers, rows),
    top: rows.slice(0, 20),
    rising: rows.filter((r) => r.trend === "rising").slice(0, 10),
    daily: series,
    medicines: medicineList(all?.rows ?? rows),
    method: "priority = smoothed shortage rate × demand weight × importance; trend = last 7 days vs 28 days before",
  };
}

export async function districtDetail(district: string, days: number) {
  const f = { days, district };
  // Rank against the whole state, so a district's numbers and ranks match the state view.
  const [state, series, kendras] = await Promise.all([
    ranked({ days }), daily(f),
    db().query(
      `SELECT p.name, coalesce(p.store_uid, p.code) AS code, p.is_demo,
              count(*)::int AS asked, count(*) FILTER (WHERE NOT l.in_stock)::int AS not_in_stock,
              max(l.answered_at) AS last_answer
         FROM stock_answer_log l JOIN places p ON p.id = l.place_id
        WHERE p.district = $1 AND l.answered_at >= now() - make_interval(days => $2::int)
        GROUP BY p.id HAVING count(*) FILTER (WHERE NOT l.in_stock) > 0
        ORDER BY 5 DESC, 4 DESC LIMIT 10`,
      [district, days],
    ),
  ]);
  return {
    generated_at: new Date().toISOString(),
    window_days: days,
    district,
    totals: totals(state.answers.filter((x) => x.district === district)),
    medicines: state.rows.filter((r) => r.district === district),
    kendras: kendras.rows,
    daily: series,
  };
}

// For a Kendra: what patients asked for that this store did not have (an order list).
export async function storeShortages(placeId: string, days = 7) {
  const { rows } = await db().query(
    `SELECT l.salt_key, count(*)::int AS times_not_in_stock, max(l.answered_at) AS last_time
       FROM stock_answer_log l
      WHERE l.place_id = $1 AND NOT l.in_stock AND l.answered_at >= now() - make_interval(days => $2::int)
      GROUP BY l.salt_key ORDER BY 2 DESC, 3 DESC LIMIT 20`,
    [placeId, days],
  );
  return {
    window_days: days,
    items: rows.map((r) => ({ ...r, name: prettySaltKey(r.salt_key) })),
  };
}

export async function districtNames(): Promise<string[]> {
  const { rows } = await db().query("SELECT district FROM districts ORDER BY district");
  return rows.map((r) => r.district);
}
