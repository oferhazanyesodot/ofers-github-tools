import { getSettings, resolveQueries } from "../shared/settings.js";

const BRAND = "#ea580c";

/**
 * PR badge: every open PR ("prCount") or only those waiting on your review
 * ("review"). Copilot mode owns the badge otherwise.
 * @param {object[]} prs - the synced PR list
 */
export async function updatePRBadge(prs) {
  const settings = await getSettings();
  const { badgeEnabled, badgeMode } = settings;
  if (!badgeEnabled) return await clearBadge();
  if (badgeMode !== "prCount" && badgeMode !== "review") return;
  let count = prs.length;
  if (badgeMode === "review") {
    // Labels of the queries that ask for your review (e.g. "Review requested").
    const reviewLabels = new Set(resolveQueries(settings).filter((q) => /\breview-requested:/i.test(q.query)).map((q) => q.label));
    count = prs.filter((pr) => (pr.sources || []).some((label) => reviewLabels.has(label))).length;
  }
  await chrome.action.setBadgeText({ text: count > 0 ? String(count) : "" });
  await chrome.action.setBadgeBackgroundColor({ color: BRAND });
}

async function clearBadge() {
  await chrome.action.setBadgeText({ text: "" });
}

export async function updateCopilotBadge(status, usage) {
  const { badgeEnabled, badgeMode } = await getSettings();
  if (!badgeEnabled) return await clearBadge();
  if (badgeMode !== "copilot") return; // PR count mode owns the badge
  const colors = { good: BRAND, warning: "#a16207", danger: "#b91c1c", error: "#71717a" };
  await chrome.action.setBadgeBackgroundColor({ color: colors[status] || colors.good });
  // Show the usage percentage when we have it, otherwise a status dot.
  const text = usage && typeof usage.percentage === "number" ? `${usage.percentage}%` : "•";
  await chrome.action.setBadgeText({ text });
}
