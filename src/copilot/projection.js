/**
 * Copilot usage forecast: where this cycle's credits will end up at reset.
 *
 * Model:
 *  - Time is measured in workdays on the real calendar, from the cycle start
 *    (one month before the reset date GitHub shows) to the reset, skipping the
 *    configured weekend. Today counts in part, by the hour (09:00–18:00).
 *  - The pace blends the last ~5 workdays (from the saved daily history) with
 *    the cycle average, so a heavy week or a quiet one moves the forecast
 *    faster than the cycle average alone would.
 *  - Early in a cycle the pace leans on last cycle's average (read from the
 *    history), so day one isn't a forecast from a single day.
 *  - Usage comes in bursts, so the result is a range (lowest to highest of the
 *    paces above) plus a budget: credits left per remaining workday. The first
 *    workdays of a cycle never raise "danger" (that alarm sends a notification).
 *
 * Pure module: no chrome APIs. `now` is a parameter so tests can fix it.
 */

const DAY = 86_400_000;
const WORK_START_HOUR = 9;
const WORK_HOURS = 9;
const RECENT_WORKDAYS = 5;
const RECENT_WEIGHT = 0.6;
// How many workdays of weight last cycle's pace gets against this cycle's.
const PRIOR_WEIGHT = 5;
// Before this many workdays, one heavy day can't raise a "danger" alarm.
const MIN_WORKDAYS_FOR_DANGER = 5;

/** Weekend presets for the `copilotWeekend` setting (JS getDay(): 0 = Sunday). */
export const WEEKENDS = {
  "sat-sun": [6, 0],
  "fri-sat": [5, 6],
  none: [],
};

/**
 * @typedef {Object} UsageProjection
 * @property {number} dailyRate - Forecast credits per workday (blended pace)
 * @property {number} averageRate - This cycle's average credits per workday
 * @property {number|null} recentRate - Credits per workday over the last ~5 workdays, if known
 * @property {number|null} priorRate - Last cycle's average credits per workday, if known
 * @property {number} budgetPerWorkday - Credits left per remaining workday
 * @property {number} projectedTotal - Forecast credits used at reset
 * @property {number} projectedPercentage - Forecast % of the limit at reset
 * @property {number} lowPercentage - Low end of the forecast range
 * @property {number} highPercentage - High end of the forecast range
 * @property {boolean} willExceed - Forecast goes over the limit
 * @property {number|null} runsOutAt - Timestamp the credits run out at this pace, if before reset
 * @property {number} resetAt - Timestamp of the reset (local midnight)
 * @property {number} workdaysElapsed - Workdays since the cycle started (fractional)
 * @property {number} workdaysRemaining - Workdays left until reset (fractional)
 * @property {boolean} confident - Enough data for a firm forecast
 * @property {string} status - "good" | "warning" | "danger"
 * @property {string} message - One-line summary for the popup and notifications
 * @property {number} remainingCredits - Credits left this cycle
 */

/**
 * @param {{used: number, limit: number, resetDate?: string, daysUntilReset?: number}} usage
 * @param {Object} [options]
 * @param {number[]} [options.weekend] - Days off as getDay() numbers
 * @param {Array<{date?: string, t?: number, used: number}>} [options.history] - Daily snapshots, oldest first
 * @param {number} [options.now]
 * @returns {UsageProjection}
 */
export function calculateProjection(usage, { weekend = WEEKENDS["sat-sun"], history = [], now = Date.now() } = {}) {
  const { used, limit } = usage;
  const remaining = limit - used;
  const resetAt = resolveResetAt(usage, now);
  const cycleStart = addMonths(resetAt, -1);

  const elapsed = workTime(cycleStart, now, weekend);
  const workdaysRemaining = workTime(now, resetAt, weekend);

  const snapshots = normalizeHistory(history);
  const averageRate = elapsed > 0 ? used / elapsed : 0;
  const recentRate = recentPace(snapshots, { used, now, cycleStart, weekend });
  const priorRate = previousCyclePace(snapshots, cycleStart, weekend);

  const observed = recentRate == null ? averageRate : RECENT_WEIGHT * recentRate + (1 - RECENT_WEIGHT) * averageRate;
  const dailyRate = priorRate == null
    ? observed
    : (PRIOR_WEIGHT * priorRate + elapsed * observed) / (PRIOR_WEIGHT + elapsed);

  const paces = [dailyRate, averageRate, recentRate].filter((r) => r != null);
  const toPercent = (rate) => Math.round(((used + rate * workdaysRemaining) / limit) * 100);

  const projectedTotal = Math.round(used + dailyRate * workdaysRemaining);
  const projectedPercentage = toPercent(dailyRate);
  const lowPercentage = toPercent(Math.min(...paces));
  const highPercentage = toPercent(Math.max(...paces));
  const budgetPerWorkday = workdaysRemaining > 0 ? Math.max(0, remaining) / workdaysRemaining : 0;
  const runsOutAt = remaining > 0 ? runOutTime(remaining, dailyRate, now, resetAt, weekend) : now;
  const confident = elapsed >= 3 || priorRate != null;

  let status = "good";
  if (remaining <= 0) status = "danger";
  else if (projectedPercentage > 100) status = elapsed >= MIN_WORKDAYS_FOR_DANGER ? "danger" : "warning";
  else if (projectedPercentage > 90) status = "warning";

  return {
    dailyRate: Math.round(dailyRate),
    averageRate: Math.round(averageRate),
    recentRate: recentRate == null ? null : Math.round(recentRate),
    priorRate: priorRate == null ? null : Math.round(priorRate),
    budgetPerWorkday: Math.round(budgetPerWorkday),
    projectedTotal,
    projectedPercentage,
    lowPercentage,
    highPercentage,
    willExceed: projectedTotal > limit,
    runsOutAt,
    resetAt,
    workdaysElapsed: round1(elapsed),
    workdaysRemaining: round1(workdaysRemaining),
    confident,
    status,
    message: buildMessage({ status, remaining, projectedPercentage, runsOutAt, resetAt, budgetPerWorkday, confident }),
    remainingCredits: remaining,
  };
}

/**
 * Workday-time between two instants: each whole workday counts 1, a partial
 * workday counts the share of working hours inside the window.
 */
export function workTime(fromMs, toMs, weekend) {
  let total = 0;
  for (let day = startOfDay(fromMs); day < toMs; day = nextDay(day)) {
    if (weekend.includes(new Date(day).getDay())) continue;
    const end = nextDay(day);
    const from = fromMs > day ? workFraction(fromMs) : 0;
    const to = toMs < end ? workFraction(toMs) : 1;
    total += Math.max(0, to - from);
  }
  return total;
}

/** Share of the working day that has passed at `ms`. */
function workFraction(ms) {
  const d = new Date(ms);
  const hours = d.getHours() + d.getMinutes() / 60;
  return clamp((hours - WORK_START_HOUR) / WORK_HOURS, 0, 1);
}

/**
 * Pace over the last ~5 workdays: from the newest snapshot this cycle that is
 * at least that far back (or the oldest one there is, if a workday or more).
 */
function recentPace(snapshots, { used, now, cycleStart, weekend }) {
  const inCycle = snapshots.filter((s) => s.t >= cycleStart && s.t < now && s.used <= used);
  for (let i = inCycle.length - 1; i >= 0; i--) {
    const span = workTime(inCycle[i].t, now, weekend);
    if (span >= RECENT_WORKDAYS || i === 0) {
      return span >= 1 ? (used - inCycle[i].used) / span : null;
    }
  }
  return null;
}

/** Last cycle's average pace, from its newest snapshot in the history. */
function previousCyclePace(snapshots, cycleStart, weekend) {
  const previousStart = addMonths(cycleStart, -1);
  const last = snapshots.filter((s) => s.t >= previousStart && s.t < cycleStart).at(-1);
  if (!last) return null;
  const span = workTime(previousStart, last.t, weekend);
  return span >= 3 ? last.used / span : null;
}

/** When `remaining` credits run out at `rate` per workday, if before reset. */
function runOutTime(remaining, rate, now, resetAt, weekend) {
  if (rate <= 0) return null;
  let left = remaining;
  for (let day = startOfDay(now); day < resetAt; day = nextDay(day)) {
    const share = workTime(Math.max(day, now), nextDay(day), weekend);
    if (share <= 0) continue;
    if (rate * share >= left) return day;
    left -= rate * share;
  }
  return null;
}

/**
 * Accept both snapshot shapes: new ({t, used}) and old ({date: "YYYY-MM-DD", used}),
 * placing an old one at 20:00 local on its date.
 */
function normalizeHistory(history) {
  return history
    .map((s) => ({ used: s.used, t: s.t ?? (s.date ? new Date(`${s.date}T20:00:00`).getTime() : NaN) }))
    .filter((s) => Number.isFinite(s.t) && typeof s.used === "number")
    .sort((a, b) => a.t - b.t);
}

/** Reset instant: GitHub's reset date at local midnight, else today + daysUntilReset. */
function resolveResetAt({ resetDate, daysUntilReset = 0 }, now) {
  const parsed = resetDate ? new Date(resetDate).getTime() : NaN;
  if (Number.isFinite(parsed) && parsed > now - DAY) return startOfDay(parsed);
  const d = new Date(startOfDay(now));
  d.setDate(d.getDate() + daysUntilReset);
  return d.getTime();
}

function buildMessage({ status, remaining, projectedPercentage, runsOutAt, resetAt, budgetPerWorkday, confident }) {
  if (remaining <= 0) return `Out of credits until ${shortDate(resetAt)}`;
  if (!confident) return `Early days · ~${projectedPercentage}% by reset so far`;
  const budget = `keep to ~${formatCredits(budgetPerWorkday)} a workday`;
  if (status === "danger") {
    return runsOutAt
      ? `Runs out around ${shortDate(runsOutAt)} at this pace · ${budget}`
      : `~${projectedPercentage}% by reset at this pace · ${budget}`;
  }
  if (status === "warning") {
    const word = projectedPercentage > 100 ? "Running hot" : "Tight";
    return `${word} · ~${projectedPercentage}% by reset · ${budget}`;
  }
  return `On track · ~${projectedPercentage}% by reset`;
}

export function formatCredits(n) {
  return Math.round(n).toLocaleString("en-US");
}

export function shortDate(ms) {
  return new Date(ms).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// Calendar-day step that stays at midnight across DST changes.
function nextDay(dayMs) {
  const d = new Date(dayMs);
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

function addMonths(ms, months) {
  const d = new Date(ms);
  d.setMonth(d.getMonth() + months);
  return d.getTime();
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function round1(v) {
  return Math.round(v * 10) / 10;
}
