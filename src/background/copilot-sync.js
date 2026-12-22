import { fetchCopilotUsage } from "../copilot/fetcher.js";
import { calculateProjection, WEEKENDS } from "../copilot/projection.js";
import { getSettings } from "../shared/settings.js";
import { checkCopilotThreshold } from "./notifications.js";
import { updateCopilotBadge } from "./badge.js";

export async function syncCopilotUsage() {
  const settings = await getSettings();
  if (!settings.copilotTracking) return;

  const { usage, error } = await fetchCopilotUsage();
  if (!usage) {
    // Preserve the last known usage so we can still show it, but attach the
    // error so the popup can explain what went wrong (and which URL failed).
    const previous = await chrome.storage.local.get("copilotUsage");
    await chrome.storage.local.set({
      copilotUsage: { ...(previous.copilotUsage || {}), error },
    });
    await updateCopilotBadge("error");
    return;
  }

  const history = await recordDailyUsage(usage);
  const projection = calculateProjection(usage, { weekend: WEEKENDS[settings.copilotWeekend], history });
  await chrome.storage.local.set({ copilotUsage: { ...usage, projection, error: null } });
  await updateCopilotBadge(projection.status, usage);
  await checkCopilotThreshold(usage, projection, settings);
}

/**
 * Keep one snapshot per local day (the latest sync wins). Two months are kept
 * so the forecast can read last cycle's pace early in a new cycle.
 */
async function recordDailyUsage(usage) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const data = await chrome.storage.local.get("copilotHistory");
  const history = data.copilotHistory || [];
  const entry = { date: today, t: now.getTime(), used: usage.used, limit: usage.limit, percentage: usage.percentage };
  const existingIndex = history.findIndex((item) => item.date === today);

  if (existingIndex >= 0) history[existingIndex] = entry;
  else history.push(entry);

  const kept = history.slice(-62);
  await chrome.storage.local.set({ copilotHistory: kept });
  return kept;
}
