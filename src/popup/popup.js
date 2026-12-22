const demoReady = new URLSearchParams(location.search).has("demo") && !globalThis.chrome?.storage
  ? import("../../demo/popup-demo.js")
  : Promise.resolve();

const { getSettings } = await import("../shared/settings.js");
const { applyTheme } = await import("../shared/theme.js");

async function refreshTheme() {
  try {
    applyTheme(await getSettings());
  } catch {
    // storage may not be ready yet (e.g. demo mode before its stub loads)
  }
}

// Apply the saved theme as early as possible to avoid a flash of the wrong
// palette. Safe no-op if storage isn't available yet.
if (globalThis.chrome?.storage) await refreshTheme();

demoReady.then(async () => {
  await refreshTheme();

  // Report the OS scheme so the toolbar icon can follow the system theme.
  if (globalThis.chrome?.runtime) {
    const { reportOsScheme } = await import("../shared/os-scheme.js");
    reportOsScheme();
  }

  const { elements } = await import("./dom.js");
  const { bindCopilotActions, loadCopilotUsage } = await import("./copilot.js");
  const { loadPRList, setQuery, setOnRender, getVisiblePRs, getCopyTargets, openItem, copyWithFeedback } = await import("./pr-list.js");
  const { loadStatus } = await import("./status.js");
  const { initSettingsPanel, openSettings, goBack, isSettingsOpen, renderSettingsResults } = await import("./settings-panel.js");

  initSettingsPanel({ onClosed: () => elements.search.focus() });

  // ─── Commands ───────────────────────────────────────────────────────────

  elements.optionsButton.addEventListener("click", () => openSettings());
  elements.settingsCommand.addEventListener("click", () => openSettings());

  // Sync runs from the command or from the footer's "Synced …" line.
  const syncLabel = elements.syncButton.querySelector(".cmd-label");
  const syncTriggers = [elements.syncButton, elements.footerSync];
  async function syncNow() {
    for (const button of syncTriggers) {
      button.disabled = true;
      button.classList.add("syncing");
    }
    syncLabel.textContent = "Syncing…";
    try {
      await chrome.runtime.sendMessage({ action: "syncNow" });
    } catch (error) {
      console.error("Sync trigger failed:", error);
    }
    await loadAll();
    for (const button of syncTriggers) {
      button.disabled = false;
      button.classList.remove("syncing");
    }
    syncLabel.textContent = "Sync now";
  }
  for (const button of syncTriggers) button.addEventListener("click", syncNow);

  // Copy all: the command, or the icon next to the settings gear.
  const copyLabel = elements.copyAllButton.querySelector(".cmd-label");
  const copyIcon = elements.copyAllIcon;
  async function copyAll() {
    const urls = getCopyTargets().map((pr) => pr.url);
    if (urls.length === 0) return;
    await navigator.clipboard.writeText(urls.join("\n"));
    const done = `Copied ${urls.length} URL${urls.length === 1 ? "" : "s"}`;
    copyLabel.textContent = done;
    copyIcon.classList.add("copied");
    copyIcon.title = done;
    setTimeout(() => {
      copyLabel.textContent = "Copy all PR URLs";
      copyIcon.classList.remove("copied");
      const count = getCopyTargets().length;
      copyIcon.title = `Copy ${count} PR URL${count === 1 ? "" : "s"}`;
    }, 1500);
  }
  elements.copyAllButton.addEventListener("click", copyAll);
  copyIcon.addEventListener("click", copyAll);

  // Commands answer the search, like the PRs. With no search they stay out of
  // the way, unless there are no PRs to show.
  const commandButtons = [...elements.commands.querySelectorAll(".cmd")];
  let searchText = "";
  function filterCommands() {
    const words = searchText.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0 && getVisiblePRs().length > 0) {
      elements.commands.classList.add("hidden");
      return;
    }
    let anyShown = false;
    for (const button of commandButtons) {
      const haystack = `${button.querySelector(".cmd-label").textContent} ${button.dataset.keywords || ""}`.toLowerCase();
      const match = words.every((w) => haystack.includes(w));
      button.hidden = !match;
      // .hidden (class) = turned off by settings or nothing to act on.
      if (match && !button.classList.contains("hidden")) anyShown = true;
    }
    elements.commands.classList.toggle("hidden", !anyShown);
  }

  // ─── Keyboard navigation ────────────────────────────────────────────────
  // The search box keeps focus. Arrow keys move a highlight over the visible
  // PR rows and commands; Enter runs it; Ctrl/Cmd+Enter opens a PR in a
  // background tab and keeps the popup open; Ctrl/Cmd+C copies the PR's URL.

  let activeIndex = 0;
  let activeKey = null;

  const navigable = () =>
    [...document.querySelectorAll(".pr-item, .cmd")].filter((el) => el.offsetParent !== null && !el.hidden);

  const keyOf = (el) => el.dataset.url || el.id;

  function highlight(index, { scroll = true } = {}) {
    const items = navigable();
    for (const el of document.querySelectorAll(".pr-item.active, .cmd.active")) {
      el.classList.remove("active");
      el.setAttribute("aria-selected", "false");
    }
    if (items.length === 0) {
      activeKey = null;
      elements.search.removeAttribute("aria-activedescendant");
      return;
    }
    activeIndex = Math.max(0, Math.min(index, items.length - 1));
    const el = items[activeIndex];
    el.classList.add("active");
    el.setAttribute("aria-selected", "true");
    activeKey = keyOf(el);
    if (!el.id) el.id = `opt-${activeIndex}`;
    elements.search.setAttribute("aria-activedescendant", el.id);
    if (scroll) el.scrollIntoView({ block: "nearest" });
  }

  // After each re-render, keep the same row highlighted if it's still there.
  function restoreHighlight() {
    filterCommands();
    const items = navigable();
    const index = activeKey ? items.findIndex((el) => keyOf(el) === activeKey) : -1;
    highlight(index >= 0 ? index : 0, { scroll: false });
  }
  setOnRender(restoreHighlight);

  // Settings also answer the search ("dark", "badge", "weekend"…).
  async function filterSettings() {
    const count = await renderSettingsResults(elements.settingsResults, searchText);
    elements.settingsResultsSection.classList.toggle("hidden", count === 0);
  }

  elements.search.addEventListener("input", () => {
    searchText = elements.search.value;
    document.body.classList.toggle("kbd-nav", searchText.trim() !== "");
    activeKey = null; // new search: start from the top
    setQuery(searchText);
    filterSettings();
  });

  document.addEventListener("keydown", (event) => {
    if (isSettingsOpen()) {
      if (event.key === "Escape") {
        event.preventDefault();
        goBack();
      }
      return;
    }
    const items = navigable();
    const active = items[activeIndex];

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      document.body.classList.add("kbd-nav");
      const step = event.key === "ArrowDown" ? 1 : -1;
      highlight((activeIndex + step + items.length) % Math.max(items.length, 1));
    } else if (event.key === "Enter" && active && document.activeElement === elements.search) {
      event.preventDefault();
      if (active.classList.contains("pr-item")) openItem(active, { background: event.ctrlKey || event.metaKey });
      else active.click();
    } else if (event.key === "Escape" && elements.search.value) {
      event.preventDefault(); // first Esc clears the search; the next closes the popup
      elements.search.value = "";
      elements.search.dispatchEvent(new Event("input"));
    } else if (
      (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c" &&
      document.activeElement === elements.search &&
      elements.search.selectionStart === elements.search.selectionEnd &&
      active?.classList.contains("pr-item")
    ) {
      event.preventDefault();
      copyWithFeedback(active.querySelector(".pr-copy"), active.dataset.url);
    }
  });

  // Hovering moves the highlight, so mouse and keyboard never disagree. Only a
  // real move counts: Chrome also fires mousemove when rows re-render under a
  // still cursor, which would hide the selection while typing.
  let lastPointer = "";
  document.addEventListener("mousemove", (event) => {
    const pointer = `${event.screenX},${event.screenY}`;
    if (pointer === lastPointer) return;
    lastPointer = pointer;
    document.body.classList.remove("kbd-nav");
    const el = event.target.closest?.(".pr-item, .cmd");
    if (!el || el.classList.contains("active")) return;
    const index = navigable().indexOf(el);
    if (index >= 0) highlight(index, { scroll: false });
  });

  // ─── Shortcuts shown in the UI ──────────────────────────────────────────

  try {
    const commands = await chrome.commands.getAll();
    const shortcut = (name) => formatShortcut(commands.find((c) => c.name === name)?.shortcut);
    elements.syncShortcut.textContent = shortcut("sync-now");
  } catch {
    // chrome.commands is missing in the demo stub; shortcuts just stay hidden.
  }

  // ─── Data ───────────────────────────────────────────────────────────────

  async function loadAll() {
    await loadStatus();
    await loadPRList();
    await loadCopilotUsage();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.lastSync || changes.prList || changes.copilotUsage || changes.copilotHistory)) {
      loadAll();
    }
    if (area === "sync" && changes.settings) {
      refreshTheme();
      loadPRList();
      loadCopilotUsage();
    }
  });

  bindCopilotActions();
  await loadAll();
  elements.search.focus();
});

/** "Alt+Shift+Q" → "Alt⇧Q"; Mac shortcuts already come as symbols. */
function formatShortcut(shortcut) {
  if (!shortcut) return "";
  return shortcut.replace(/Shift\+?/, "⇧").replace(/\+/g, "");
}
