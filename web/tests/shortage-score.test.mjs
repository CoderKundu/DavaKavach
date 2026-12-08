// node --test tests/shortage-score.test.mjs   (Node 22.18+ runs the .ts import directly)
import assert from "node:assert/strict";
import test from "node:test";
import { districtCells, rank, smoothRate, stateRate, trendFor } from "../lib/shortage/score.ts";

const agg = (o) => ({ district: "Lucknow", salt_key: "x 1mg | tablet", asked: 0, short: 0, asked_7: 0, short_7: 0,
  asked_prev: 0, short_prev: 0, kendras_short: 1, simulated: 0, ...o });

test("smoothing pulls small samples toward the state average", () => {
  assert.equal(smoothRate(2, 3, 0.1), 3 / 13); // 2 of 3 is shown as 23%, not 67%
  assert.ok(Math.abs(smoothRate(60, 100, 0.1) - 61 / 110) < 1e-9); // big samples keep their own rate
  assert.equal(stateRate([agg({ asked: 10, short: 1 }), agg({ asked: 30, short: 3 })]), 0.1);
});

test("rows with fewer than 5 checks or no shortage are hidden", () => {
  const rows = rank([agg({ asked: 4, short: 4 }), agg({ salt_key: "y", asked: 10, short: 0 })], new Map(), new Map());
  assert.equal(rows.length, 0);
});

test("priority uses rate, demand and importance; ranks are 1..n and top = 100", () => {
  const a = agg({ salt_key: "a", asked: 10, short: 5 });
  const b = agg({ salt_key: "b", asked: 10, short: 5 });
  const c = agg({ salt_key: "c", asked: 10, short: 8 });
  const meta = new Map([["b", { name: "b", essential: true, high_risk: true }]]);
  const demand = new Map([["Lucknow|a", 20]]);
  const rows = rank([a, b, c], demand, meta);
  assert.deepEqual(rows.map((r) => r.rank), [1, 2, 3]);
  assert.equal(rows[0].priority, 100);
  assert.deepEqual(rows.map((r) => r.salt_key), ["a", "b", "c"]); // demand 20 > importance x2 > higher rate alone
});

test("trend: rising only on a clear jump (z >= 2) with 3+ shortages this week", () => {
  assert.equal(trendFor(agg({ asked_7: 10, short_7: 7, asked_prev: 40, short_prev: 6 })).trend, "rising");
  assert.equal(trendFor(agg({ asked_7: 5, short_7: 2, asked_prev: 20, short_prev: 1 })).trend, "steady");
  assert.equal(trendFor(agg({ asked_7: 12, short_7: 1, asked_prev: 40, short_prev: 20 })).trend, "falling");
});

test("district cells: the map colour comes from the worst medicine", () => {
  const answers = [agg({ salt_key: "a", asked: 20, short: 12 }), agg({ salt_key: "b", asked: 20, short: 0 })];
  const cells = districtCells(answers, rank(answers, new Map(), new Map()));
  assert.equal(cells.length, 1);
  assert.equal(cells[0].worst_medicine, "a");
  assert.equal(cells[0].level, "high");
  assert.ok(cells[0].worst_rate > cells[0].shortage_rate);
});
