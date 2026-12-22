import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateProjection, workTime, WEEKENDS } from "../src/copilot/projection.js";

const DAY = 86_400_000;
const LIMIT = 30_000;

/**
 * Replay a cycle day by day, syncing at 18:00, and return each day's forecast
 * next to the real end-of-cycle percentage.
 */
function replay({ start, reset, weekend, perWorkday, priorUsed = null }) {
  const days = [];
  for (let d = new Date(start); d < reset; d.setDate(d.getDate() + 1)) days.push(new Date(d));
  const daily = days.map((d, i) => (weekend.includes(d.getDay()) ? 0 : perWorkday(i)));
  const actual = Math.round((daily.reduce((a, b) => a + b, 0) / LIMIT) * 100);

  const history = [];
  if (priorUsed != null) {
    // Last cycle's final snapshot, the evening before this cycle started.
    history.push({ t: start.getTime() - 4 * 3_600_000, used: priorUsed });
  }
  const resetDate = reset.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  let used = 0;
  const forecasts = days.map((d, i) => {
    used += daily[i];
    const now = d.getTime() + 18 * 3_600_000;
    const p = calculateProjection({ used, limit: LIMIT, resetDate }, { weekend, history, now });
    history.push({ t: now, used });
    return p;
  });
  return { actual, forecasts };
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

test("workTime counts only the configured workdays", () => {
  // Sun Dec 6 → Sun Dec 13 2026, a full week.
  const from = new Date(2026, 11, 6).getTime();
  const to = new Date(2026, 11, 13).getTime();
  assert.equal(workTime(from, to, WEEKENDS["fri-sat"]), 5);
  assert.equal(workTime(from, to, WEEKENDS["sat-sun"]), 5);
  assert.equal(workTime(from, to, WEEKENDS.none), 7);
  // Fri + Sat only: nothing for a Sun–Thu week.
  const fri = new Date(2026, 11, 11).getTime();
  assert.equal(workTime(fri, fri + 2 * DAY, WEEKENDS["fri-sat"]), 0);
});

test("today counts in part, by working hours", () => {
  const monday = new Date(2026, 11, 7);
  const noonThirty = new Date(2026, 11, 7, 13, 30).getTime();
  assert.equal(workTime(monday.getTime(), noonThirty, WEEKENDS["sat-sun"]), 0.5);
});

test("steady usage gives a steady forecast from day one (no early false alarm)", () => {
  for (const weekend of [WEEKENDS["sat-sun"], WEEKENDS["fri-sat"]]) {
    const { actual, forecasts } = replay({
      start: new Date(2026, 11, 1),
      reset: new Date(2027, 0, 1),
      weekend,
      perWorkday: () => 800,
    });
    for (const p of forecasts.slice(0, -1)) {
      assert.ok(Math.abs(p.projectedPercentage - actual) <= 2, `forecast ${p.projectedPercentage}% vs actual ${actual}%`);
      assert.notEqual(p.status, "danger");
    }
  }
});

test("a short month (February) is measured on the real calendar", () => {
  const { actual, forecasts } = replay({
    start: new Date(2027, 1, 1),
    reset: new Date(2027, 2, 1),
    weekend: WEEKENDS["sat-sun"],
    perWorkday: () => 1000,
    priorUsed: 21_000,
  });
  const errors = forecasts.slice(0, -1).map((p) => Math.abs(p.projectedPercentage - actual));
  assert.ok(mean(errors) < 2, `mean error ${mean(errors).toFixed(1)}`);
});

test("a heavy first week stops alarming once the pace drops", () => {
  const { actual, forecasts } = replay({
    start: new Date(2026, 11, 1),
    reset: new Date(2027, 0, 1),
    weekend: WEEKENDS["fri-sat"],
    perWorkday: (i) => (i < 7 ? 2500 : 600),
    priorUsed: 15_000,
  });
  assert.ok(actual < 90);
  // By the last week the forecast should be close and not "danger".
  const lastWeek = forecasts.slice(-8, -1);
  for (const p of lastWeek) assert.notEqual(p.status, "danger");
  assert.ok(Math.abs(lastWeek.at(-1).projectedPercentage - actual) <= 3);
});

test("the forecast range contains the real outcome late in a bursty month", () => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const bursts = Array.from({ length: 31 }, () => (rnd() < 0.45 ? 0 : Math.round(rnd() * 2400)));
  const { actual, forecasts } = replay({
    start: new Date(2026, 11, 1),
    reset: new Date(2027, 0, 1),
    weekend: WEEKENDS["fri-sat"],
    perWorkday: (i) => bursts[i],
    priorUsed: 20_000,
  });
  const late = forecasts.at(-3);
  assert.ok(late.lowPercentage - 3 <= actual && actual <= late.highPercentage + 3, `${late.lowPercentage}–${late.highPercentage} vs ${actual}`);
});

test("over pace: a run-out date before reset and a per-workday budget", () => {
  const now = new Date(2026, 11, 22, 18).getTime();
  const p = calculateProjection(
    { used: 24_000, limit: LIMIT, resetDate: "Jan 1, 2027" },
    { weekend: WEEKENDS["fri-sat"], now },
  );
  assert.equal(p.status, "danger");
  assert.ok(p.runsOutAt > now && p.runsOutAt < p.resetAt);
  assert.match(p.message, /^Runs out around /);
  // 6,000 left over the Sun–Thu workdays Dec 23 → Dec 31 (7 days).
  assert.equal(p.workdaysRemaining, 7);
  assert.equal(p.budgetPerWorkday, Math.round(6000 / 7));
});

test("out of credits says so", () => {
  const p = calculateProjection(
    { used: LIMIT, limit: LIMIT, resetDate: "Jan 1, 2027" },
    { now: new Date(2026, 11, 20, 12).getTime() },
  );
  assert.equal(p.status, "danger");
  assert.equal(p.message, "Out of credits until Fri, Jan 1");
});

test("old history entries (date only) are still read", () => {
  const now = new Date(2026, 11, 22, 18).getTime();
  const history = [
    { date: "2026-11-30", used: 22_000 },
    { date: "2026-12-14", used: 10_000 },
    { date: "2026-12-21", used: 14_000 },
  ];
  const p = calculateProjection({ used: 14_500, limit: LIMIT, resetDate: "Jan 1, 2027" }, { weekend: WEEKENDS["fri-sat"], history, now });
  assert.ok(p.priorRate > 0);
  assert.ok(p.recentRate > 0);
});
