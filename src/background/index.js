/**
 * Background service worker entrypoint.
 * Registers lifecycle events and routes messages to focused services.
 */

import { ALARM_NAME } from "../shared/constants.js";
import { setupAlarm } from "./alarm.js";
import { revertFileInPR } from "./revert-file.js";
import { syncPRs } from "./sync.js";
import { refreshThemeIcon, setOsScheme } from "./icon-theme.js";

async function initialize() {
  await refreshThemeIcon();
  await setupAlarm();
  await syncPRs();
}

chrome.runtime.onInstalled.addListener(initialize);
chrome.runtime.onStartup.addListener(initialize);

// Keep the toolbar icon in sync with the theme whenever settings are saved.
// storage.onChanged wakes the worker even if it was idle, so this is more
// reliable than depending on a runtime message from the popup.
// Settings that change what is fetched, bookmarked or badged. When one of
// them changes, reschedule the alarm and sync (debounced, so a burst of edits
// in the popup's settings panel syncs once).
const RESYNC_KEYS = [
  "query", "queries", "intervalMinutes", "badgeEnabled", "badgeMode", "bookmarksEnabled", "folderName",
  "groupByRepo", "autoGroupThreshold", "staleThresholdDays", "excludeRepos", "showDraftPRs", "groupStacks",
  "copilotTracking", "copilotWeekend",
];
let resyncTimer = null;

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes.settings) return;
  refreshThemeIcon();
  const before = changes.settings.oldValue || {};
  const after = changes.settings.newValue || {};
  if (RESYNC_KEYS.some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))) {
    clearTimeout(resyncTimer);
    resyncTimer = setTimeout(() => setupAlarm().then(syncPRs), 1500);
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) await syncPRs();
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "sync-now") await syncPRs();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action === "syncNow") {
    syncPRs().then(() => sendResponse({ done: true }));
    return true;
  }

  if (message.action === "osScheme") {
    setOsScheme(message.scheme).then(() => sendResponse({ done: true }));
    return true;
  }

  if (message.action === "revertFile") {
    revertFileInPR(message.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  return false;
});
