import { getSettings, togglePinnedPR, togglePinnedGroup } from "../shared/settings.js";
import { elements } from "./dom.js";
import { copySvg, escapeHtml, relativeTime } from "./format.js";
import { buildLayout, nodePRs } from "../shared/grouping.js";
import { rankNodes, recordOpen } from "./frecency.js";

// Kept in module scope so the search box, chips and event handlers can
// re-render without reloading storage.
let currentSettings = null;
let basePRs = []; // after exclude/draft filtering, before search and chips
let hadAnyPRs = false;
let newUrls = new Set();
// URLs the user opened from the popup, treated as read locally so the unread
// dot clears at once, without waiting for GitHub to report it read.
let readUrls = new Set();
// Branch keys whose group the user has collapsed. Persisted in
// chrome.storage.local so the collapsed/expanded state survives reopening.
let collapsedGroups = new Set();
// How often and when each PR was opened from the popup; ranks search results.
let prOpens = {};

let query = "";
let activeFilter = "all";
let visiblePRs = [];
let chipPRs = []; // the active chip's PRs, before the search narrows them
let onRender = () => {};

/** Called after every render, so the keyboard navigation can refresh. */
export function setOnRender(callback) {
  onRender = callback;
}

/** The PRs currently listed (after search and chip), in display order. */
export function getVisiblePRs() {
  return visiblePRs;
}

/**
 * What "Copy all PR URLs" copies: the PRs on screen, or, when the search shows
 * none (typing "copy" to find the command, say), the active chip's PRs.
 */
export function getCopyTargets() {
  return visiblePRs.length > 0 ? visiblePRs : chipPRs;
}

export function setQuery(value) {
  query = value.trim().toLowerCase();
  render();
}

export async function loadPRList() {
  const [data, settings] = await Promise.all([
    chrome.storage.local.get(["prList", "newPrUrls", "readPRs", "collapsedGroups", "popupFilter", "prOpens"]),
    getSettings(),
  ]);
  currentSettings = settings;
  newUrls = new Set(data.newPrUrls || []);
  readUrls = new Set(data.readPRs || []);
  collapsedGroups = new Set(data.collapsedGroups || []);
  prOpens = data.prOpens || {};
  if (typeof data.popupFilter === "string") activeFilter = data.popupFilter;

  let prs = data.prList || [];
  hadAnyPRs = prs.length > 0;

  const excluded = parseExcluded(settings.excludeRepos);
  if (excluded.size > 0) {
    prs = prs.filter((pr) => !isExcluded(pr, excluded));
  }
  if (!settings.showDraftPRs) {
    prs = prs.filter((pr) => !pr.isDraft);
  }

  const pinned = new Set(settings.pinnedPRs || []);
  basePRs = sortPRs(prs, settings.sortOrder, pinned);
  render();
}

function render() {
  const settings = currentSettings;
  if (!settings) return;

  const pinned = new Set(settings.pinnedPRs || []);
  const layout = buildLayout(basePRs, { stacks: settings.groupStacks, linked: settings.groupBySharedBranch });
  const chips = buildChips(layout, settings, pinned);
  if (!chips.some((chip) => chip.id === activeFilter)) activeFilter = "all";
  renderChips(chips);

  elements.prList.classList.toggle("compact", settings.density === "compact");

  if (basePRs.length === 0) {
    chipPRs = [];
    const message = hadAnyPRs && !settings.showDraftPRs ? "No open PRs (drafts hidden)" : "No open PRs found";
    elements.prList.innerHTML = `<div class="pr-empty">${message}</div>`;
    finish([]);
    return;
  }

  chipPRs = filterNodes(layout, activeFilter, "", pinned).flatMap(nodePRs);
  let nodes = filterNodes(layout, activeFilter, query, pinned);
  // While searching, the PRs you open most come first.
  if (query) nodes = rankNodes(nodes, nodePRs, prOpens, pinned);
  const shown = nodes.flatMap(nodePRs);

  if (nodes.length === 0) {
    const message = query ? `No PRs match “${escapeHtml(query)}”` : "No PRs in this filter";
    elements.prList.innerHTML = `<div class="pr-empty">${message}</div>`;
    finish([]);
    return;
  }

  // Only surface source tags when PRs come from more than one query.
  const distinctSources = new Set();
  for (const pr of basePRs) for (const s of pr.sources || []) distinctSources.add(s);
  const showSources = distinctSources.size > 1 && !activeFilter.startsWith("src:");

  const renderItem = (node) => renderPRItem(node.pr, settings, pinned, showSources, node);
  elements.prList.innerHTML = nodes.map((node) => renderNode(node, renderItem, pinned)).join("");

  bindItemEvents();
  finish(shown);
}

function finish(shown) {
  visiblePRs = shown;
  updateCopyAll();
  onRender();
}

// ─── Search and filter chips ──────────────────────────────────────────────

function matchesQuery(pr, q) {
  if (!q) return true;
  const number = pr.number ? `#${pr.number} ${pr.number}` : "";
  const haystack = [pr.title, pr.repoFullName || pr.repo, number, pr.branch, ...(pr.sources || []), statusWords(pr)]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return q.split(/\s+/).every((word) => haystack.includes(word));
}

/** Words that find a PR by its state: "approved", "failing", "changes"… */
function statusWords(pr) {
  const review = pr.review === "changes_requested" ? "needs changes requested" : REVIEWS[pr.review];
  return [review, CHECKS[pr.checks]?.tip].filter(Boolean).join(" ");
}

function isUnread(pr) {
  return Boolean(pr.unread) && !readUrls.has(pr.url);
}

function chipPredicate(filter, pinned) {
  if (filter === "pinned") return (pr) => pinned.has(pr.url);
  if (filter === "unread") return isUnread;
  if (filter.startsWith("src:")) {
    const label = filter.slice(4);
    return (pr) => (pr.sources || []).includes(label);
  }
  return () => true;
}

/**
 * Keep the layout units that match the active chip and the search. A stack or
 * linked group stays whole when any member matches, so its context is kept.
 */
function filterNodes(layout, filter, q, pinned) {
  const inChip = chipPredicate(filter, pinned);
  const matches = (pr) => inChip(pr) && matchesQuery(pr, q);
  return layout.filter((node) => {
    if (filter === "stacked" && !hasStack(node)) return false;
    return nodePRs(node).some(matches);
  });
}

function hasStack(node) {
  if (node.type === "stack") return true;
  if (node.type === "linked") return node.children.some((child) => child.type === "stack");
  return false;
}

function buildChips(layout, settings, pinned) {
  const chips = [{ id: "all", label: "All", count: basePRs.length }];
  if (basePRs.length === 0) return [];

  const sourceCounts = new Map();
  for (const pr of basePRs) {
    for (const s of pr.sources || []) sourceCounts.set(s, (sourceCounts.get(s) || 0) + 1);
  }
  if (sourceCounts.size > 1) {
    for (const [label, count] of sourceCounts) chips.push({ id: `src:${label}`, label, count });
  }

  const pinnedCount = basePRs.filter((pr) => pinned.has(pr.url)).length;
  if (pinnedCount > 0) chips.push({ id: "pinned", label: "Pinned", count: pinnedCount });

  const unreadCount = basePRs.filter(isUnread).length;
  if (unreadCount > 0) chips.push({ id: "unread", label: "Unread", count: unreadCount });

  const stacked = layout.filter(hasStack);
  if (stacked.length > 0) {
    const count = stacked.reduce((sum, node) => sum + nodePRs(node).length, 0);
    chips.push({ id: "stacked", label: "Stacked", count });
  }

  // The row earns its space with at least two ways to narrow the list;
  // "All" next to a lone "Unread" isn't worth a line.
  return chips.length > 2 ? chips : [];
}

function renderChips(chips) {
  elements.filters.innerHTML = chips
    .map(
      (chip) => `<button type="button" class="chip" data-filter="${escapeHtml(chip.id)}" aria-pressed="${chip.id === activeFilter}">
        ${escapeHtml(chip.label)} <span class="chip-count">${chip.count}</span>
      </button>`
    )
    .join("");
  elements.filters.querySelectorAll(".chip").forEach((button) => {
    button.addEventListener("click", async () => {
      activeFilter = button.dataset.filter;
      await chrome.storage.local.set({ popupFilter: activeFilter });
      render();
      elements.search.focus();
    });
  });
}

// ─── Sorting ──────────────────────────────────────────────────────────────

function sortPRs(prs, order, pinned = new Set()) {
  const list = [...prs];
  // Pinned PRs always float to the top; drafts sink; then the chosen order.
  const byDraftThen = (compare) => (a, b) => {
    const aPin = pinned.has(a.url);
    const bPin = pinned.has(b.url);
    if (aPin !== bPin) return aPin ? -1 : 1;
    if (a.isDraft !== b.isDraft) return a.isDraft ? 1 : -1;
    return compare(a, b);
  };

  switch (order) {
    case "created":
      list.sort(byDraftThen((a, b) => date(b.createdAt) - date(a.createdAt)));
      break;
    case "title":
      list.sort(byDraftThen((a, b) => (a.title || "").localeCompare(b.title || "")));
      break;
    case "repo":
      list.sort(byDraftThen((a, b) => (a.repo || "").localeCompare(b.repo || "") || date(b.updatedAt) - date(a.updatedAt)));
      break;
    case "updated":
    default:
      list.sort(byDraftThen((a, b) => date(b.updatedAt) - date(a.updatedAt)));
      break;
  }
  return list;
}

function date(value) {
  const t = value ? new Date(value).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
}

// ─── Group rendering ──────────────────────────────────────────────────────

/**
 * Render one layout unit: a loose PR, a stack, or a linked (cross-repo) group.
 */
function renderNode(node, renderItem, pinned) {
  if (node.type === "stack") return renderStack(node, renderItem, pinned);
  if (node.type === "linked") return renderLinked(node, renderItem, pinned);
  return renderItem(node);
}

/**
 * A linked group bundles PRs that share a branch across 2+ repos. Its children
 * may themselves be stacks (one per repo), rendered nested.
 */
function renderLinked(node, renderItem, pinned) {
  const label = escapeHtml(node.label);
  return renderGroupShell({
    key: node.key,
    className: "pr-group",
    icon: linkedIconSvg(),
    label,
    count: `${node.repoCount} repos`,
    tip: `${label} across ${node.repoCount} repositories`,
    prs: node.prs,
    pinned,
    body: node.children.map((child) => renderNode(child, renderItem, pinned)).join(""),
  });
}

/**
 * A stack: PRs chained by base branch in one repo, top of the stack first.
 */
function renderStack(node, renderItem, pinned) {
  const label = escapeHtml(node.label);
  const repo = escapeHtml(node.repo);
  return renderGroupShell({
    key: node.key,
    className: "pr-group pr-stack",
    icon: stackIconSvg(),
    label: `${label}<span class="pr-group-repo">${repo}</span>`,
    count: `${node.items.length} stacked`,
    tip: `Stack of ${node.items.length} PRs in ${repo}`,
    prs: node.prs,
    pinned,
    body: node.items.map(renderItem).join(""),
  });
}

/**
 * Shared group container: a header that collapses/expands the members, with a
 * star (pins every member) and a copy-all-URLs button.
 */
function renderGroupShell({ key, className, icon, label, count, tip, prs, pinned, body }) {
  const collapsed = collapsedGroups.has(key);
  const urls = prs.map((pr) => pr.url);
  const allPinned = urls.length > 0 && urls.every((u) => pinned.has(u));
  // Space-delimited: newlines don't survive HTML attribute parsing, but URLs
  // never contain spaces, so we split on whitespace when reading back.
  const urlData = escapeHtml(urls.join(" "));
  const keyAttr = escapeHtml(key);

  return `
    <div class="${className}${collapsed ? " collapsed" : ""}" data-group="${keyAttr}">
      <div class="pr-group-header" data-group="${keyAttr}" title="${collapsed ? "Expand" : "Collapse"}: ${tip}">
        <svg class="pr-group-chevron" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06-1.06L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z"/>
        </svg>
        ${icon}
        <span class="pr-group-label">${label}</span>
        <span class="pr-group-count">${count}</span>
        <button type="button" class="pr-group-pin ${allPinned ? "active" : ""}" data-urls="${urlData}" title="${allPinned ? "Unstar group" : "Star whole group"}" aria-label="${allPinned ? "Unstar group" : "Star whole group"}">
          ${starSvg(allPinned)}
        </button>
        <button type="button" class="pr-group-copy" data-urls="${urlData}" title="Copy all ${prs.length} PR URLs" aria-label="Copy all ${prs.length} PR URLs">
          ${copySvg()}
        </button>
      </div>
      <div class="pr-group-items">
        ${body}
      </div>
    </div>
  `;
}

function linkedIconSvg() {
  return `<svg class="pr-group-icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M9.5 3.25a2.25 2.25 0 1 1 3 2.122V6A2.5 2.5 0 0 1 10 8.5H6a1 1 0 0 0-1 1v1.128a2.251 2.251 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.5 0v1.836A2.492 2.492 0 0 1 6 7h4a1 1 0 0 0 1-1v-.628A2.25 2.25 0 0 1 9.5 3.25Zm-6 0a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Zm8.25-.75a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM4.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z"/>
        </svg>`;
}

function stackIconSvg() {
  return `<svg class="pr-group-icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M7.122.392a1.75 1.75 0 0 1 1.756 0l5.003 2.902c.83.481.83 1.68 0 2.162L8.878 8.358a1.75 1.75 0 0 1-1.756 0L2.119 5.456a1.251 1.251 0 0 1 0-2.162ZM8.125 1.69a.248.248 0 0 0-.25 0l-4.63 2.685 4.63 2.685a.248.248 0 0 0 .25 0l4.63-2.685ZM1.601 7.789a.75.75 0 0 1 1.025-.273l5.249 3.044a.248.248 0 0 0 .25 0l5.249-3.044a.75.75 0 0 1 .752 1.298l-5.248 3.044a1.75 1.75 0 0 1-1.756 0L1.874 8.814A.75.75 0 0 1 1.6 7.789Zm0 3.5a.75.75 0 0 1 1.025-.273l5.249 3.044a.248.248 0 0 0 .25 0l5.249-3.044a.75.75 0 0 1 .752 1.298l-5.248 3.044a1.75 1.75 0 0 1-1.756 0l-5.248-3.044a.75.75 0 0 1-.273-1.025Z"/>
        </svg>`;
}

/**
 * Toggle a group's collapsed state and persist it.
 */
async function toggleGroupCollapsed(key) {
  if (collapsedGroups.has(key)) {
    collapsedGroups.delete(key);
  } else {
    collapsedGroups.add(key);
  }
  await chrome.storage.local.set({ collapsedGroups: [...collapsedGroups] });
}

function parseExcluded(excludeRepos) {
  if (!excludeRepos || !excludeRepos.trim()) return new Set();
  return new Set(
    excludeRepos
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

function isExcluded(pr, excluded) {
  const repo = (pr.repo || "").toLowerCase();
  const full = (pr.repoFullName || "").toLowerCase();
  const owner = full.split("/")[0];
  return excluded.has(repo) || excluded.has(full) || excluded.has(owner);
}

// ─── Events ───────────────────────────────────────────────────────────────

/** Copy text and show a check mark on the button for a moment. */
export function copyWithFeedback(button, text) {
  navigator.clipboard.writeText(text);
  const original = button.innerHTML;
  button.innerHTML = checkSvg();
  setTimeout(() => {
    button.innerHTML = original;
  }, 1500);
}

function bindItemEvents() {
  elements.prList.querySelectorAll(".pr-copy").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      copyWithFeedback(button, button.dataset.url);
    });
  });

  elements.prList.querySelectorAll(".pr-pin").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      await togglePinnedPR(button.dataset.url);
      // Reload so the pinned item jumps to the top and the star updates.
      await loadPRList();
    });
  });

  elements.prList.querySelectorAll(".pr-item").forEach((item) => {
    // Ctrl/Cmd+click or middle-click opens in a background tab and keeps the popup open.
    item.addEventListener("click", (event) => openItem(item, { background: event.ctrlKey || event.metaKey }));
    item.addEventListener("auxclick", (event) => {
      if (event.button === 1) openItem(item, { background: true });
    });
    // Stop the middle button's autoscroll cursor from appearing.
    item.addEventListener("mousedown", (event) => {
      if (event.button === 1) event.preventDefault();
    });
  });

  // Copy every PR url in the group.
  elements.prList.querySelectorAll(".pr-group-copy").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const urls = (button.dataset.urls || "").split(/\s+/).filter(Boolean);
      copyWithFeedback(button, urls.join("\n"));
    });
  });

  // Star/unstar the whole group (pins or unpins all its member PRs).
  elements.prList.querySelectorAll(".pr-group-pin").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      const urls = (button.dataset.urls || "").split(/\s+/).filter(Boolean);
      await togglePinnedGroup(urls);
      await loadPRList();
    });
  });

  // Clicking a group header collapses/expands its members. Toggle the class in
  // place (no full re-render) so the popup doesn't flicker or lose scroll.
  elements.prList.querySelectorAll(".pr-group-header").forEach((header) => {
    header.addEventListener("click", async (event) => {
      event.stopPropagation();
      await toggleGroupCollapsed(header.dataset.group);
      header.closest(".pr-group")?.classList.toggle("collapsed");
      onRender();
    });
  });
}

/**
 * Open the PR behind a list row (mouse click or Enter). With `background`, the
 * tab opens behind the popup, which stays open for the next pick.
 */
export async function openItem(item, { background = false } = {}) {
  const url = item.dataset.url;
  prOpens = recordOpen(prOpens, url);
  await chrome.storage.local.set({ prOpens });
  await markRead(url);
  if (!background) {
    await openPR(url);
    return;
  }
  const existing = currentSettings?.reuseExistingTab ? await findOpenTab(url) : null;
  if (!existing) await chrome.tabs.create({ url, active: false });
  item.classList.remove("opened");
  void item.offsetWidth; // restart the flash on repeat opens
  item.classList.add("opened");
}

/**
 * Open a PR according to the user's tab preferences:
 *  - reuseExistingTab: if the PR is already open in a tab, focus it instead of
 *    opening a duplicate.
 *  - openInCurrentTab: navigate the active tab instead of opening a new one.
 */
async function openPR(url) {
  const settings = currentSettings || {};

  if (settings.reuseExistingTab) {
    const existing = await findOpenTab(url);
    if (existing) {
      await chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId != null) {
        try { await chrome.windows.update(existing.windowId, { focused: true }); } catch { /* ignore */ }
      }
      return;
    }
  }

  if (settings.openInCurrentTab) {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    // Don't navigate the extension's own pages; fall back to a new tab.
    if (active && active.id != null && !(active.url || "").startsWith("chrome-extension://")) {
      await chrome.tabs.update(active.id, { url });
      return;
    }
  }

  await chrome.tabs.create({ url });
}

/**
 * Find an open tab already showing this PR. Matches the exact URL and the URL
 * without a hash/query so a PR opened on a sub-tab (e.g. /files) still counts.
 */
async function findOpenTab(url) {
  const base = url.split("#")[0].split("?")[0];
  try {
    const tabs = await chrome.tabs.query({ url: `${base}*` });
    if (tabs.length > 0) return tabs[0];
  } catch {
    // tabs.query with a URL pattern needs the "tabs" permission's host access;
    // fall back to scanning all tabs.
  }
  const all = await chrome.tabs.query({});
  return all.find((t) => (t.url || "").split("#")[0].split("?")[0] === base) || null;
}

/**
 * Mark a PR as locally read: persist it, update the in-memory set, and clear
 * its unread dot in the DOM right away (no full re-render, so the popup doesn't
 * flicker as the tab opens).
 */
async function markRead(url) {
  if (!url || readUrls.has(url)) return;
  readUrls.add(url);
  await chrome.storage.local.set({ readPRs: [...readUrls] });
  const item = elements.prList.querySelector(`.pr-item[data-url="${cssEscape(url)}"]`);
  item?.querySelector(".pr-unread")?.remove();
}

/**
 * Escape a value for safe use inside a CSS attribute selector.
 */
function cssEscape(value) {
  return (window.CSS && CSS.escape) ? CSS.escape(value) : value.replace(/["\\]/g, "\\$&");
}

function updateCopyAll() {
  const count = getCopyTargets().length;
  elements.copyAllButton.classList.toggle("hidden", count === 0);
  elements.copyAllCount.textContent = count ? String(count) : "";
  elements.copyAllIcon.hidden = count === 0;
  if (!elements.copyAllIcon.classList.contains("copied")) {
    elements.copyAllIcon.title = `Copy ${count} PR URL${count === 1 ? "" : "s"}`;
  }
}

// ─── Row rendering ────────────────────────────────────────────────────────

function renderPRItem(pr, settings, pinned, showSources, node = {}) {
  const isPinned = pinned.has(pr.url);
  const classes = ["pr-item"];
  if (isPinned) classes.push("pinned");
  if (pr.isDraft) classes.push("draft");

  const indent = node.indent ? ` style="margin-left:${node.indent * 12}px"` : "";
  const draftBadge = pr.isDraft ? '<span class="draft-badge">DRAFT</span>' : "";
  const newTag = newUrls.has(pr.url) ? '<span class="new-badge">NEW</span>' : "";
  const unreadDot = isUnread(pr) ? '<span class="pr-unread" title="Unread"></span>' : "";
  const sourceTags = showSources ? renderSourceTags(pr) : "";
  const stackPos = node.position
    ? `<span class="pr-stack-pos" title="${escapeHtml(stackPosTip(pr, node))}">${node.position}/${node.total}</span>`
    : "";
  const broken = node.broken
    ? `<span class="pr-stack-broken" title="${escapeHtml(`Based on ${pr.baseBranch}: no open PR for that branch in your list (parent merged or not retargeted?)`)}">⚠</span>`
    : "";

  const url = escapeHtml(pr.url);
  return `
    <div class="${classes.join(" ")}" data-url="${url}" role="option" aria-selected="false"${indent}>
      ${unreadDot}
      <div class="pr-content">
        <div class="pr-title">${isPinned ? pinnedMark() : ""}${escapeHtml(pr.title)}${newTag}${draftBadge}</div>
        <div class="pr-meta">
          ${broken}${stackPos}${checksIcon(pr)}${repoRef(pr)}${reviewState(pr)}${sourceTags}${commentCount(pr)}${ageIndicator(pr, settings)}
        </div>
      </div>
      <div class="pr-actions">
        <button type="button" class="pr-pin ${isPinned ? "active" : ""}" data-url="${url}" title="${isPinned ? "Unpin" : "Pin to top"}" aria-label="${isPinned ? "Unpin" : "Pin to top"}">
          ${starSvg(isPinned)}
        </button>
        <button type="button" class="pr-copy" data-url="${url}" title="Copy URL (Ctrl+C)" aria-label="Copy URL">
          ${copySvg()}
        </button>
      </div>
    </div>
  `;
}

/** "repo#123" in mono; the owner shows on hover. */
function repoRef(pr) {
  const number = pr.number ? `<span class="pr-number">#${pr.number}</span>` : "";
  return `<span class="pr-ref" title="${escapeHtml(pr.repoFullName || pr.repo)}">${escapeHtml(pr.repo)}${number}</span>`;
}

function stackPosTip(pr, node) {
  const where = `${node.position} of ${node.total} in stack`;
  return pr.branch && pr.baseBranch ? `${where} · ${pr.baseBranch} ← ${pr.branch}` : where;
}

/**
 * A full, human-readable date-time for tooltips (e.g. "Sep 3, 2026, 3:12 PM").
 */
function fullTimestamp(ts) {
  return new Date(ts).toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

/**
 * The updated time ("2h ago"), red when older than the stale threshold. The
 * tooltip has the exact updated and opened times.
 */
function ageIndicator(pr, settings) {
  if (!pr.updatedAt) return "";
  const ts = new Date(pr.updatedAt).getTime();
  const created = pr.createdAt ? new Date(pr.createdAt).getTime() : NaN;
  const tips = [`Updated ${fullTimestamp(ts)}`];
  if (Number.isFinite(created)) tips.push(`opened ${fullTimestamp(created)}`);

  const threshold = settings.staleThresholdDays;
  const isStale = threshold > 0 && Date.now() - ts > threshold * 24 * 60 * 60 * 1000;
  if (isStale) tips.push(`no activity for ${Math.floor((Date.now() - ts) / (24 * 60 * 60 * 1000))} days`);
  return `<span class="pr-age${isStale ? " stale" : ""}" title="${escapeHtml(tips.join(" · "))}">${relativeTime(ts)}</span>`;
}

function starSvg(filled) {
  if (filled) {
    return `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>`;
  }
  return `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Zm0 2.445L6.615 5.5a.75.75 0 0 1-.564.41l-3.097.45 2.24 2.184a.75.75 0 0 1 .216.664l-.528 3.084 2.769-1.456a.75.75 0 0 1 .698 0l2.77 1.456-.53-3.084a.75.75 0 0 1 .216-.664l2.24-2.183-3.096-.45a.75.75 0 0 1-.564-.41L8 2.694Z"/></svg>`;
}

function pinnedMark() {
  return `<svg class="pr-pinned-mark" viewBox="0 0 16 16" fill="currentColor" aria-label="Pinned" role="img"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>`;
}

function checkSvg() {
  return `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/></svg>`;
}

const CHECKS = {
  success: { tip: "Checks passing", path: "M8 16A8 8 0 1 1 8 0a8 8 0 0 1 0 16Zm3.78-9.72a.751.751 0 0 0-.018-1.042.751.751 0 0 0-1.042-.018L6.75 9.19 5.28 7.72a.751.751 0 0 0-1.042.018.751.751 0 0 0-.018 1.042l2 2a.75.75 0 0 0 1.06 0Z" },
  failure: { tip: "Checks failing", path: "M2.343 13.657A8 8 0 1 1 13.658 2.343 8 8 0 0 1 2.343 13.657ZM6.03 4.97a.751.751 0 0 0-1.042.018.751.751 0 0 0-.018 1.042L6.94 8 4.97 9.97a.749.749 0 0 0 .326 1.275.749.749 0 0 0 .734-.215L8 9.06l1.97 1.97a.749.749 0 0 0 1.275-.326.749.749 0 0 0-.215-.734L9.06 8l1.97-1.97a.749.749 0 0 0-.326-1.275.749.749 0 0 0-.734.215L8 6.94Z" },
  pending: { tip: "Checks running", path: "M8 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z" },
};

/** CI state as a small icon before the repo: passing, failing or running. */
function checksIcon(pr) {
  const c = CHECKS[pr.checks];
  if (!c) return "";
  return `<span class="pr-ci ${pr.checks}" title="${c.tip}" aria-label="${c.tip}"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="${c.path}"/></svg></span>`;
}

const REVIEWS = { approved: "Approved", changes_requested: "Needs changes" };

function reviewState(pr) {
  const label = REVIEWS[pr.review];
  return label ? `<span class="pr-review ${pr.review}">${label}</span>` : "";
}

function commentCount(pr) {
  if (!pr.commentCount) return "";
  const noun = pr.commentCount === 1 ? "comment" : "comments";
  return `<span class="pr-comments" title="${pr.commentCount} ${noun}"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1 2.75C1 1.784 1.784 1 2.75 1h10.5c.966 0 1.75.784 1.75 1.75v7.5A1.75 1.75 0 0 1 13.25 12H9.06l-2.573 2.573A1.458 1.458 0 0 1 4 13.543V12H2.75A1.75 1.75 0 0 1 1 10.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h4.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/></svg>${pr.commentCount}</span>`;
}

/**
 * One small tag per source query that surfaced this PR (e.g. "Authored",
 * "Review requested"), so it's clear where each PR came from when several
 * queries are combined. Each label gets a stable color.
 */
function renderSourceTags(pr) {
  const sources = pr.sources || [];
  return sources
    .map((label) => {
      const style = `--tag-hue:${labelHue(label)}`;
      return `<span class="pr-source" style="${style}" title="From query: ${escapeHtml(label)}">${escapeHtml(label)}</span>`;
    })
    .join("");
}

/**
 * Map a label to a stable hue so the same source always looks the same. Hues
 * stay blue to pink: green, amber and red mean review and CI state.
 */
function labelHue(label) {
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) % 360;
  }
  return TAG_HUES[hash % TAG_HUES.length];
}
const TAG_HUES = [210, 270, 305, 240, 330];
