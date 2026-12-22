// Standalone demo/screenshot stub. Provides a fully simulated `chrome` API with
// fake repos and PRs so the popup renders realistically for store screenshots
// without touching any real GitHub data. Theme and feature flags can be driven
// from the URL, e.g. popup.html?demo=1&theme=dark
const params = new URLSearchParams(location.search);
const theme = params.get("theme") || "dark";

// Apply theme synchronously for screenshots so the render doesn't depend on the
// async settings→applyTheme chain resolving within the capture window.
if (theme && theme !== "system") {
  document.documentElement.setAttribute("data-theme", theme);
} else {
  document.documentElement.removeAttribute("data-theme");
}
if (params.get("accent")) {
  document.documentElement.style.setProperty("--accent", params.get("accent"));
}

const H = 3600000;
const D = 86400000;

const demoSettings = {
  query: "is:pr state:open archived:false sort:updated-desc author:@me",
  intervalMinutes: 5,
  folderName: "GitHub PRs",
  showDraftPRs: true,
  groupByRepo: false,
  notifications: true,
  staleThresholdDays: 14,
  excludeRepos: "",
  autoGroupThreshold: 0,
  pinnedPRs: ["https://github.com/lumina-labs/orbit-console/pull/482"],
  bookmarksEnabled: true,
  copilotTracking: true,
  copilotWeekend: "fri-sat",
  copilotAlertThreshold: 85,
  copilotCollapsed: true,

  theme,
  accentColor: "#ea580c",
  density: "comfortable",

  sortOrder: "updated",

  badgeEnabled: true,
  badgeMode: "prCount",
};

const demoData = {
  lastSync: { state: "ok", message: "7 open pull requests synced", timestamp: Date.now() - 62000 },
  prList: [
    { repo: "orbit-console", number: 482, title: "Keep event results stable across retries", url: "https://github.com/lumina-labs/orbit-console/pull/482", repoFullName: "lumina-labs/orbit-console", commentCount: 13, unread: true, checks: "success", review: "approved", sources: ["Authored"], createdAt: new Date(Date.now() - 4 * D).toISOString(), updatedAt: new Date(Date.now() - 18 * 60000).toISOString() },
    { repo: "northstar-api", number: 277, title: "Normalize questionnaire responses on ingest and drop empty answers", url: "https://github.com/lumina-labs/northstar-api/pull/277", repoFullName: "lumina-labs/northstar-api", commentCount: 5, checks: "failure", sources: ["Authored"], createdAt: new Date(Date.now() - 6 * D).toISOString(), updatedAt: new Date(Date.now() - 2 * H).toISOString() },
    { repo: "northstar-api", number: 271, title: "Add local dev hot-reload workflow", url: "https://github.com/lumina-labs/northstar-api/pull/271", repoFullName: "lumina-labs/northstar-api", commentCount: 4, unread: true, checks: "success", review: "changes_requested", sources: ["Review requested"], branch: "dev-hot-reload", baseBranch: "main", createdAt: new Date(Date.now() - 3 * D).toISOString(), updatedAt: new Date(Date.now() - 7 * D).toISOString() },
    { repo: "field-notes-service", number: 87, title: "Tighten candidate schema validation", url: "https://github.com/lumina-labs/field-notes-service/pull/87", repoFullName: "lumina-labs/field-notes-service", commentCount: 2, checks: "pending", sources: ["Authored"], createdAt: new Date(Date.now() - 5 * D).toISOString(), updatedAt: new Date(Date.now() - 5 * H).toISOString() },
    { repo: "orbit-console", number: 214, title: "Show load failures in node details", url: "https://github.com/lumina-labs/orbit-console/pull/214", repoFullName: "lumina-labs/orbit-console", isDraft: true, sources: ["Authored"], createdAt: new Date(Date.now() - 8 * D).toISOString(), updatedAt: new Date(Date.now() - 1 * D).toISOString() },
    { repo: "northstar-api", number: 272, title: "Wire file watcher into the dev server", url: "https://github.com/lumina-labs/northstar-api/pull/272", repoFullName: "lumina-labs/northstar-api", commentCount: 1, checks: "success", sources: ["Review requested"], branch: "dev-hot-reload-watcher", baseBranch: "dev-hot-reload", createdAt: new Date(Date.now() - 2 * D).toISOString(), updatedAt: new Date(Date.now() - 6 * D).toISOString() },
    { repo: "release-automation", number: 31, title: "Add a timeout to the deployment job", url: "https://github.com/lumina-labs/release-automation/pull/31", repoFullName: "lumina-labs/release-automation", sources: ["Review requested"], createdAt: new Date(Date.now() - 20 * D).toISOString(), updatedAt: new Date(Date.now() - 16 * D).toISOString() },
  ],
  newPrUrls: ["https://github.com/lumina-labs/northstar-api/pull/271"],
  copilotUsage: {
    used: 18420,
    limit: 30000,
    percentage: 61,
    daysUntilReset: 10,
    resetDate: new Date(Date.now() + 10 * D).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    projection: {
      status: "warning", projectedPercentage: 94, lowPercentage: 88, highPercentage: 103,
      dailyRate: 1150, averageRate: 1290, budgetPerWorkday: 1524, workdaysRemaining: 7.6, resetAt: Date.now() + 10 * D,
      message: "Tight · ~94% by reset · keep to ~1,524 a workday",
    },
  },
  copilotHistory: [
    { percentage: 8 }, { percentage: 15 }, { percentage: 21 }, { percentage: 24 }, { percentage: 33 },
    { percentage: 41 }, { percentage: 46 }, { percentage: 52 }, { percentage: 58 }, { percentage: 61 },
  ],
};

const demoGet = async (keys) => {
  if (typeof keys === "string") return { [keys]: demoData[keys] };
  if (Array.isArray(keys)) {
    const out = {};
    for (const k of keys) out[k] = demoData[k];
    return out;
  }
  return { ...demoData };
};

globalThis.chrome = {
  storage: {
    local: { get: demoGet, set: async () => {} },
    sync: { get: async () => ({ settings: demoSettings }), set: async () => {} },
    onChanged: { addListener: () => {} },
  },
  runtime: { openOptionsPage: () => {}, sendMessage: async () => {}, getContexts: async () => [] },
  tabs: { create: () => {} },
};
