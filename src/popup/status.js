import { elements } from "./dom.js";
import { relativeTime } from "./format.js";

/**
 * The footer always says when the last sync ran. The banner under the search
 * box only appears when something needs attention (no sync yet, an error, or
 * signed out of GitHub).
 */
export async function loadStatus() {
  const data = await chrome.storage.local.get("lastSync");
  const sync = data.lastSync;

  const showBanner = (className, text) => {
    elements.status.className = `status ${className}`;
    elements.status.textContent = text;
  };
  const hideBanner = () => elements.status.classList.add("hidden");

  if (!sync) {
    elements.syncState.className = "sync-state";
    elements.syncState.textContent = "Not synced yet";
    showBanner("unknown", "No sync yet. Run “Sync now” to fetch your pull requests.");
    return;
  }

  elements.syncState.className = `sync-state ${sync.state}`;

  if (sync.state === "ok") {
    hideBanner();
    elements.syncState.textContent = sync.timestamp ? `Synced ${relativeTime(sync.timestamp)}` : "Synced";
    elements.syncState.title = sync.message || "";
  } else if (sync.state === "error") {
    showBanner("error", `Sync failed: ${sync.message}`);
    elements.syncState.textContent = "Sync failed";
  } else if (sync.state === "not_logged_in") {
    showBanner("not_logged_in", "Not signed in to GitHub. Sign in at github.com, then sync again.");
    elements.syncState.textContent = "Signed out";
  } else {
    showBanner("unknown", sync.message || "Unknown state.");
    elements.syncState.textContent = "";
  }
}
