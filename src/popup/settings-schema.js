/**
 * Every setting the popup shows, in one list. The settings panel renders it by
 * page and section, and the search box matches it by label and keywords.
 *
 * Row types:
 *  toggle     on/off switch for a boolean
 *  segmented  a few mutually exclusive choices
 *  select     a longer list of choices
 *  number     a number; 0 means "off" when `zeroOff` is set
 *  text       one line of text
 *  textarea   several lines of text
 *  swatches   the accent color picker
 *  queries    the PR search queries editor
 *  page       a link to a sub-page
 *  actions    backup and reset buttons
 *
 * `get(settings)` and `set(settings, value)` default to `settings[key]`.
 * The background re-fetches by itself when a fetch-related setting changes.
 */

import { resolveQueries } from "../shared/settings.js";

export const PAGES = {
  main: "Settings",
  queries: "Queries",
  copilot: "Copilot",
  bookmarks: "Bookmarks",
  review: "Review tools",
  advanced: "Advanced",
};

export const ACCENTS = [
  { value: "#ea580c", label: "Quickpull orange" },
  { value: "#2563eb", label: "Blue" },
  { value: "#8250df", label: "Purple" },
  { value: "#1a7f37", label: "Green" },
  { value: "#bf3989", label: "Pink" },
  { value: "#cf222e", label: "Red" },
];

export const SETTINGS = [
  // ─── Main: pull requests ────────────────────────────────────────────────
  { id: "page-queries", page: "main", section: "Pull requests", type: "page", target: "queries", label: "Queries", summary: (s) => resolveQueries(s).map((q) => q.label).join(", ") },
  {
    id: "interval", page: "main", section: "Pull requests", type: "select", label: "Sync every", key: "intervalMinutes", keywords: "refresh interval minutes fetch",
    options: [1, 2, 5, 10, 15, 30, 60].map((m) => ({ value: m, label: m === 60 ? "1 hour" : `${m} min` })),
  },
  {
    id: "badge", page: "main", section: "Pull requests", type: "segmented", label: "Toolbar badge", keywords: "badge icon count number toolbar",
    options: [{ value: "prCount", label: "PRs" }, { value: "review", label: "Review" }, { value: "copilot", label: "Copilot" }, { value: "off", label: "Off" }],
    get: (s) => (s.badgeEnabled ? s.badgeMode : "off"),
    set: (s, v) => {
      s.badgeEnabled = v !== "off";
      if (v !== "off") s.badgeMode = v;
    },
  },
  { id: "notifications", page: "main", section: "Pull requests", type: "toggle", label: "Notify on new PRs", key: "notifications", keywords: "notification alert desktop popup new" },

  // ─── Main: look ─────────────────────────────────────────────────────────
  {
    id: "theme", page: "main", section: "Look", type: "segmented", label: "Theme", key: "theme", keywords: "dark light mode appearance color scheme kitty",
    options: [{ value: "system", label: "Auto" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "hello-kitty", label: "Kitty" }],
  },
  { id: "accent", page: "main", section: "Look", type: "swatches", label: "Accent", key: "accentColor", keywords: "color colour highlight accent" },
  {
    id: "compact", page: "main", section: "Look", type: "toggle", label: "Compact rows", keywords: "density compact dense small rows",
    get: (s) => s.density === "compact",
    set: (s, v) => { s.density = v ? "compact" : "comfortable"; },
  },

  // ─── Main: links to sub-pages ───────────────────────────────────────────
  { id: "page-copilot", page: "main", section: "More", type: "page", target: "copilot", label: "Copilot", summary: (s) => (s.copilotTracking ? `${weekendLabel(s.copilotWeekend)} off · alert ${s.copilotAlertThreshold ? `${s.copilotAlertThreshold}%` : "off"}` : "Off") },
  { id: "page-bookmarks", page: "main", section: "More", type: "page", target: "bookmarks", label: "Bookmarks", summary: (s) => (s.bookmarksEnabled ? `On · “${s.folderName}”` : "Off") },
  { id: "page-review", page: "main", section: "More", type: "page", target: "review", label: "Review tools", summary: (s) => (s.autoViewTests ? "Auto-view tests" : "Off") },
  { id: "page-advanced", page: "main", section: "More", type: "page", target: "advanced", label: "Advanced", summary: () => "Grouping, tabs, backup" },

  // ─── Queries ────────────────────────────────────────────────────────────
  {
    id: "queries", page: "queries", type: "queries", label: "Queries", keywords: "search query author review requested assigned mentions filter",
    hint: "Each query is a GitHub pull request search; the results are merged. Start one with “Name:” to label it.",
  },

  // ─── Copilot ────────────────────────────────────────────────────────────
  { id: "copilotTracking", page: "copilot", type: "toggle", label: "Track Copilot usage", key: "copilotTracking", keywords: "copilot credits usage track" },
  {
    id: "copilotWeekend", page: "copilot", type: "segmented", label: "Days off", key: "copilotWeekend", keywords: "weekend work week workdays friday saturday sunday forecast",
    hint: "The forecast skips these days.",
    options: [{ value: "fri-sat", label: "Fri–Sat" }, { value: "sat-sun", label: "Sat–Sun" }, { value: "none", label: "None" }],
  },
  { id: "copilotAlert", page: "copilot", type: "number", label: "Alert at", key: "copilotAlertThreshold", min: 0, max: 100, suffix: "%", zeroOff: true, keywords: "copilot alert threshold notification percent", hint: "A notification when usage passes this. 0 turns it off." },

  // ─── Bookmarks ──────────────────────────────────────────────────────────
  { id: "bookmarksEnabled", page: "bookmarks", type: "toggle", label: "Keep a bookmark folder", key: "bookmarksEnabled", keywords: "bookmarks folder mirror bar" },
  { id: "folderName", page: "bookmarks", type: "text", label: "Folder name", key: "folderName", keywords: "bookmark folder name" },
  { id: "groupByRepo", page: "bookmarks", type: "toggle", label: "A subfolder per repository", key: "groupByRepo", keywords: "bookmark group repository subfolder" },
  { id: "autoGroup", page: "bookmarks", type: "number", label: "Or once a repo has", key: "autoGroupThreshold", min: 0, max: 50, suffix: "PRs", zeroOff: true, keywords: "bookmark auto group subfolder threshold", hint: "0 keeps the folder flat." },
  { id: "staleDays", page: "bookmarks", type: "number", label: "Move to “Old PRs” after", key: "staleThresholdDays", min: 0, max: 365, suffix: "days", zeroOff: true, keywords: "stale old archive days inactive", hint: "Also marks the age red in the list. 0 turns it off." },

  // ─── Review tools ───────────────────────────────────────────────────────
  { id: "autoViewTests", page: "review", type: "toggle", label: "Auto-mark test files as viewed", key: "autoViewTests", keywords: "review test files viewed auto mark files changed" },
  { id: "autoViewPatterns", page: "review", type: "textarea", label: "Test file patterns", key: "autoViewPatterns", rows: 8, keywords: "test patterns glob files", hint: "One pattern per line. # starts a comment." },

  // ─── Advanced ───────────────────────────────────────────────────────────
  {
    id: "sortOrder", page: "advanced", type: "select", label: "Sort by", key: "sortOrder", keywords: "sort order updated created title repository",
    options: [{ value: "updated", label: "Recently updated" }, { value: "created", label: "Recently created" }, { value: "title", label: "Title (A–Z)" }, { value: "repo", label: "Repository" }],
  },
  { id: "showDraftPRs", page: "advanced", type: "toggle", label: "Show draft PRs", key: "showDraftPRs", keywords: "draft drafts hide show" },
  { id: "groupStacks", page: "advanced", type: "toggle", label: "Group stacked PRs", key: "groupStacks", keywords: "stack stacked group branch base" },
  { id: "groupLinked", page: "advanced", type: "toggle", label: "Group a branch across repos", key: "groupBySharedBranch", keywords: "linked branch group repositories cross repo" },
  { id: "excludeRepos", page: "advanced", type: "text", label: "Hide repositories", key: "excludeRepos", placeholder: "repo, owner/repo, owner", keywords: "exclude hide ignore repository repo", hint: "Comma-separated. Hidden from the list and the bookmarks." },
  { id: "reuseTab", page: "advanced", type: "toggle", label: "Reuse a tab that has the PR open", key: "reuseExistingTab", keywords: "tab reuse duplicate open focus" },
  { id: "currentTab", page: "advanced", type: "toggle", label: "Open PRs in the current tab", key: "openInCurrentTab", keywords: "tab current open new" },
  { id: "backup", page: "advanced", type: "actions", label: "Backup", keywords: "export import backup reset defaults copy paste" },
];

export function weekendLabel(value) {
  return { "fri-sat": "Fri–Sat", "sat-sun": "Sat–Sun", none: "No days" }[value] || value;
}

export function getValue(row, settings) {
  return row.get ? row.get(settings) : settings[row.key];
}

export function setValue(row, settings, value) {
  if (row.set) row.set(settings, value);
  else settings[row.key] = value;
}

/** Rows that match a search, best first: label hits before keyword hits. */
export function searchSettings(text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0 || text.trim().length < 2) return [];
  const scored = [];
  for (const row of SETTINGS) {
    if (row.type === "page") continue;
    const label = row.label.toLowerCase();
    const haystack = `${label} ${PAGES[row.page].toLowerCase()} ${row.keywords || ""}`;
    if (!words.every((w) => haystack.includes(w))) continue;
    scored.push({ row, score: words.every((w) => label.includes(w)) ? 0 : 1 });
  }
  return scored.sort((a, b) => a.score - b.score).map((s) => s.row);
}
