// Shortage ranking for the /shortage dashboard. Pure functions, no database, so they are easy to test
// and to explain to judges. Code decides, AI is not involved.
//
// For each district + medicine over the chosen window:
//   shortage rate  = (not in stock + 10 x p0) / (asked + 10)   p0 = state-wide "not in stock" share; small
//                    samples are pulled toward the state average, so 2 answers out of 3 never look like 67%
//   demand weight  = 1 + ln(1 + patients who looked for it)
//   importance     = 1 + 0.5 if on the NHM free-medicine list + 0.5 if high-risk (patient cannot switch)
//   priority       = shortage rate x demand weight x importance
// Trend: shortage rate of the last 7 days vs the 28 days before, two-proportion z-test. "Rising" only when
// the jump is statistically clear (z >= 2) and there were at least 3 "not in stock" answers this week.

export const MIN_ASKED = 5; // fewer stock checks than this are hidden (noise and privacy)
export const PRIOR_WEIGHT = 10;
export const TREND_Z = 2;

export interface AnswerAgg {
  district: string;
  salt_key: string;
  asked: number; // stock checks in the window
  short: number; // "not in stock" answers in the window
  asked_7: number;
  short_7: number;
  asked_prev: number; // days 8-35 before today
  short_prev: number;
  kendras_short: number; // distinct Kendras that said "not in stock"
  simulated: number; // how many of the answers are seeded demo rows
}

export interface MedicineMeta {
  name: string;
  essential: boolean; // on an NHM free-medicine list
  high_risk: boolean;
}

export type Trend = "rising" | "falling" | "steady";
export type Level = "high" | "medium" | "low";

export interface RankedRow {
  rank: number;
  district: string;
  salt_key: string;
  name: string;
  asked: number;
  not_in_stock: number;
  shortage_rate: number; // 0..1, smoothed
  demand: number;
  essential: boolean;
  high_risk: boolean;
  priority: number; // 0..100, relative to the top row
  priority_raw: number;
  level: Level;
  trend: Trend;
  rate_7d: number;
  rate_prev: number;
  kendras_short: number;
}

export interface DistrictCell {
  district: string;
  asked: number;
  not_in_stock: number;
  shortage_rate: number; // smoothed share of all checks in the district that said "not in stock"
  worst_rate: number; // highest smoothed rate of any one medicine (this colours the map)
  worst_medicine: string | null;
  level: Level;
  top: { salt_key: string; name: string; priority: number; trend: Trend }[];
  rising: number;
}

export const stateRate = (answers: AnswerAgg[]) => {
  const asked = answers.reduce((s, a) => s + a.asked, 0);
  const short = answers.reduce((s, a) => s + a.short, 0);
  return asked ? short / asked : 0.1;
};

export const smoothRate = (short: number, asked: number, p0: number) =>
  (short + PRIOR_WEIGHT * p0) / (asked + PRIOR_WEIGHT);

export function levelFor(rate: number): Level {
  if (rate >= 0.35) return "high";
  if (rate >= 0.2) return "medium";
  return "low";
}

export function trendFor(a: AnswerAgg): { trend: Trend; rate_7d: number; rate_prev: number; z: number } {
  const rate_7d = a.asked_7 ? a.short_7 / a.asked_7 : 0;
  const rate_prev = a.asked_prev ? a.short_prev / a.asked_prev : 0;
  let z = 0;
  if (a.asked_7 && a.asked_prev) {
    const p = (a.short_7 + a.short_prev) / (a.asked_7 + a.asked_prev);
    const se = Math.sqrt(p * (1 - p) * (1 / a.asked_7 + 1 / a.asked_prev));
    z = se > 0 ? (rate_7d - rate_prev) / se : 0;
  }
  let trend: Trend = "steady";
  if (z >= TREND_Z && a.short_7 >= 3) trend = "rising";
  else if (z <= -TREND_Z && a.asked_7 >= MIN_ASKED) trend = "falling";
  return { trend, rate_7d, rate_prev, z: Math.round(z * 100) / 100 };
}

export function prettySaltKey(saltKey: string): string {
  const [salts, form] = saltKey.split(" | ");
  return form ? `${salts} ${form}` : salts;
}

export function rank(
  answers: AnswerAgg[],
  demand: Map<string, number>, // key `${district}|${salt_key}`
  meta: Map<string, MedicineMeta>,
): RankedRow[] {
  const rows: RankedRow[] = [];
  const p0 = stateRate(answers);
  for (const a of answers) {
    if (a.asked < MIN_ASKED || a.short < 1) continue;
    const m = meta.get(a.salt_key) ?? { name: prettySaltKey(a.salt_key), essential: false, high_risk: false };
    const d = demand.get(`${a.district}|${a.salt_key}`) ?? 0;
    const rate = smoothRate(a.short, a.asked, p0);
    const importance = 1 + (m.essential ? 0.5 : 0) + (m.high_risk ? 0.5 : 0);
    const raw = rate * (1 + Math.log(1 + d)) * importance;
    const t = trendFor(a);
    rows.push({
      rank: 0, district: a.district, salt_key: a.salt_key, name: m.name,
      asked: a.asked, not_in_stock: a.short, shortage_rate: round(rate), demand: d,
      essential: m.essential, high_risk: m.high_risk, priority: 0, priority_raw: round(raw),
      level: levelFor(rate), trend: t.trend, rate_7d: round(t.rate_7d), rate_prev: round(t.rate_prev),
      kendras_short: a.kendras_short,
    });
  }
  rows.sort((x, y) => y.priority_raw - x.priority_raw || y.not_in_stock - x.not_in_stock
    || x.district.localeCompare(y.district) || x.salt_key.localeCompare(y.salt_key));
  const top = rows[0]?.priority_raw || 1;
  rows.forEach((r, i) => { r.rank = i + 1; r.priority = Math.round((r.priority_raw / top) * 100); });
  return rows;
}

export function districtCells(answers: AnswerAgg[], ranked: RankedRow[]): DistrictCell[] {
  const by = new Map<string, DistrictCell>();
  const p0 = stateRate(answers);
  for (const a of answers) {
    const c = by.get(a.district) ?? { district: a.district, asked: 0, not_in_stock: 0, shortage_rate: 0, worst_rate: 0, worst_medicine: null, level: "low", top: [], rising: 0 };
    c.asked += a.asked; c.not_in_stock += a.short;
    if (a.asked >= MIN_ASKED) {
      const r = smoothRate(a.short, a.asked, p0);
      if (r > c.worst_rate) { c.worst_rate = round(r); c.worst_medicine = prettySaltKey(a.salt_key); }
    }
    by.set(a.district, c);
  }
  for (const r of ranked) {
    const c = by.get(r.district);
    if (!c) continue;
    if (c.top.length < 3) c.top.push({ salt_key: r.salt_key, name: r.name, priority: r.priority, trend: r.trend });
    if (r.trend === "rising") c.rising += 1;
  }
  const out = [...by.values()].filter((c) => c.asked >= MIN_ASKED);
  for (const c of out) { c.shortage_rate = round(smoothRate(c.not_in_stock, c.asked, p0)); c.level = levelFor(c.worst_rate); }
  return out.sort((x, y) => y.worst_rate - x.worst_rate || x.district.localeCompare(y.district));
}

const round = (n: number) => Math.round(n * 1000) / 1000;
