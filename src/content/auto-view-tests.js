/**
 * Auto-view tests — on a PR's Files changed tab, marks files that match the
 * test patterns (Options → Auto-view test files) as viewed, so review starts
 * on the real code.
 *
 * - Handles the new React "changes" UI and the classic "files" UI.
 * - GitHub renders diffs progressively, so the page is re-scanned on DOM
 *   changes (throttled, never starved by a busy page) plus a periodic check.
 * - If you un-mark a test file yourself it is left alone until the page is
 *   reloaded. Files GitHub resets after new commits are marked viewed again.
 *
 * Uses window.oferTools (shared.js) and globalThis.oferTestPatterns
 * (test-patterns.js).
 */

(() => {
  "use strict";

  const patterns = globalThis.oferTestPatterns;
  if (!patterns || !window.oferTools) return;

  const LOG = "[Ofer's GitHub Tools] auto-view tests:";
  // Don't click the same file again while GitHub is still applying the last click.
  const RETRY_MS = 5000;
  const SCAN_DELAY_MS = 300;
  const POLL_MS = 2000;
  const NEW_UI_BUTTON = 'button[data-telemetry-action="pull_requests.diff.toggle_viewed"]';

  let enabled = false;
  let matches = () => false;
  const skipped = new Set(); // `${pr}|${path}` the user un-marked during this page load
  const recentlyClicked = new Map(); // `${pr}|${path}` -> timestamp
  let scanTimer = null;
  let clicking = false;

  // ─── Settings ──────────────────────────────────────────────────────────────

  async function loadSettings() {
    try {
      const { settings = {} } = await chrome.storage.sync.get("settings");
      enabled = settings.autoViewTests ?? true;
      matches = patterns.compileMatcher(settings.autoViewPatterns ?? patterns.DEFAULT_PATTERNS);
    } catch (err) {
      enabled = false;
      console.warn(LOG, "could not read settings", err);
    }
  }

  function prKey() {
    const m = location.pathname.match(/^\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
    return m ? `${m[1]}/${m[2]}#${m[3]}`.toLowerCase() : "";
  }

  // ─── DOM ───────────────────────────────────────────────────────────────────

  function cleanPath(text) {
    return String(text || "").replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim();
  }

  /** New UI: the file path lives in the header's <h3><a><code>. */
  function newUiPath(button) {
    const header = button.closest('[class*="diff-file-header"]');
    const code = header?.querySelector('h3 code, [class*="file-name"] code');
    return cleanPath(code?.textContent);
  }

  /** @returns {{ path: string, viewed: boolean, control: HTMLElement }[]} */
  function fileEntries() {
    const out = [];
    for (const button of document.querySelectorAll(NEW_UI_BUTTON)) {
      const path = newUiPath(button);
      if (path) out.push({ path, viewed: button.getAttribute("aria-pressed") === "true", control: button });
    }
    if (out.length) return out;

    // Classic UI
    for (const header of document.querySelectorAll(".file-header[data-path]")) {
      const checkbox = header.querySelector(".js-reviewed-checkbox");
      if (checkbox) out.push({ path: cleanPath(header.dataset.path), viewed: checkbox.checked, control: checkbox });
    }
    return out;
  }

  // ─── Scan ──────────────────────────────────────────────────────────────────

  async function scan() {
    if (!enabled || !window.oferTools.isPRFilesPage()) return;
    if (clicking) return scheduleScan();
    const pr = prKey();
    const now = Date.now();
    const todo = fileEntries().filter(({ path, viewed }) =>
      !viewed
      && matches(path)
      && !skipped.has(`${pr}|${path}`)
      && now - (recentlyClicked.get(`${pr}|${path}`) || 0) >= RETRY_MS);
    if (!todo.length) return;

    clicking = true;
    try {
      for (const { path, control } of todo) {
        if (!control.isConnected) continue;
        recentlyClicked.set(`${pr}|${path}`, Date.now());
        control.click();
        await new Promise((r) => setTimeout(r, 120));
      }
      console.info(LOG, "marked as viewed:", todo.map((t) => t.path));
    } finally {
      clicking = false;
    }
  }

  // Throttle rather than debounce: a constantly-mutating page must not keep
  // postponing the scan forever.
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, SCAN_DELAY_MS);
  }

  // ─── Respect manual un-marks ─────────────────────────────────────────────────
  // Our own clicks are synthetic (isTrusted = false), so only real user
  // interactions count.

  function setSkipped(path, value) {
    const key = `${prKey()}|${path}`;
    if (value) skipped.add(key);
    else skipped.delete(key);
  }

  document.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    const button = event.target.closest?.(NEW_UI_BUTTON);
    if (!button) return;
    const path = newUiPath(button);
    // State before the click: pressed → the user is un-marking it.
    if (path && matches(path)) setSkipped(path, button.getAttribute("aria-pressed") === "true");
  }, true);

  document.addEventListener("change", (event) => {
    if (!event.isTrusted || !event.target.matches?.(".js-reviewed-checkbox")) return;
    const path = cleanPath(event.target.closest(".file-header[data-path]")?.dataset.path);
    if (path && matches(path)) setSkipped(path, !event.target.checked);
  }, true);

  // ─── Init ──────────────────────────────────────────────────────────────────

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.settings) loadSettings().then(scheduleScan);
  });
  // Earlier versions persisted un-marks per PR; drop that state.
  chrome.storage.local.remove("autoViewSkip").catch(() => {});

  loadSettings().then(() => {
    scheduleScan();
    new MutationObserver(() => {
      if (enabled && window.oferTools.isPRFilesPage()) scheduleScan();
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
    setInterval(() => {
      if (!chrome.runtime?.id) return; // extension reloaded; this copy is orphaned
      scheduleScan();
    }, POLL_MS);
  });

  document.addEventListener("turbo:load", scheduleScan);
  document.addEventListener("turbo:render", scheduleScan);
})();
