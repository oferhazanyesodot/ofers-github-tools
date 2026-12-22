import { getSettings, saveSettings } from "../shared/settings.js";
import { elements } from "./dom.js";
import { sparklineColor, sparklineFill } from "./format.js";
import { formatCredits, shortDate } from "../copilot/projection.js";

/**
 * Copilot sits in the footer as one line (bar + percentage + status). Clicking
 * it opens the details: projection, burn rate, sparkline and any fetch error.
 * The open/closed state is the `copilotCollapsed` setting.
 */
export function bindCopilotActions() {
  elements.copilotToggle.addEventListener("click", async () => {
    const collapsed = !elements.copilotBody.classList.contains("collapsed");
    setCollapsed(collapsed);
    const settings = await getSettings();
    settings.copilotCollapsed = collapsed;
    await saveSettings(settings);
    if (!collapsed) await renderSparkline();
  });

  elements.copilotTitle.addEventListener("click", (event) => {
    event.preventDefault();
    chrome.tabs.create({ url: "https://github.com/settings/copilot/features" });
  });
}

function setCollapsed(collapsed) {
  elements.copilotBody.classList.toggle("collapsed", collapsed);
  elements.copilotToggle.setAttribute("aria-expanded", String(!collapsed));
  elements.copilotToggle.title = collapsed ? "Show Copilot details" : "Hide Copilot details";
}

const STATUS_WORD = { good: "on track", warning: "tight", danger: "over pace" };

export async function loadCopilotUsage() {
  const settings = await getSettings();
  const data = await chrome.storage.local.get("copilotUsage");
  const usage = data.copilotUsage;
  if (!settings.copilotTracking || !usage) {
    elements.copilotUsage.classList.add("hidden");
    return;
  }

  elements.copilotUsage.classList.remove("hidden");
  setCollapsed(settings.copilotCollapsed);

  const hasUsageData = typeof usage.used === "number" && typeof usage.limit === "number";

  // Surface any fetch error so failures aren't silent.
  if (usage.error) {
    renderError(usage.error, hasUsageData);
  } else {
    elements.copilotError.classList.add("hidden");
  }

  if (!hasUsageData) {
    elements.copilotStats.textContent = "unavailable";
    elements.copilotBarContainer.classList.add("hidden");
    elements.copilotDetails.textContent = "";
    elements.copilotProjection.textContent = "";
    elements.copilotSparkline.style.display = "none";
    return;
  }
  elements.copilotBarContainer.classList.remove("hidden");

  const { used, limit, percentage, daysUntilReset, projection } = usage;
  const status = projection?.status || "good";
  const remaining = limit - used;

  elements.copilotBar.style.width = `${Math.min(percentage, 100)}%`;
  elements.copilotBar.className = `copilot-bar ${status}`;
  elements.copilotBarProjected.style.width = projection ? `${Math.min(projection.projectedPercentage, 100)}%` : "0";
  elements.copilotBarContainer.title = `${used.toLocaleString()} used / ${remaining.toLocaleString()} remaining of ${limit.toLocaleString()} credits`;

  // One line: "71% · tight"; the details say what to do about it.
  elements.copilotStats.innerHTML = "";
  elements.copilotStats.append(`${percentage}% · `);
  const word = document.createElement("span");
  word.className = status;
  word.textContent = STATUS_WORD[status] || status;
  elements.copilotStats.append(word);

  elements.copilotProjection.textContent = projection?.message || "";
  elements.copilotProjection.className = `copilot-projection ${status}`;
  elements.copilotDetails.textContent = projection ? detailLine(projection, used, limit, daysUntilReset) : "";

  if (!settings.copilotCollapsed) await renderSparkline();
}

function detailLine(p, used, limit, daysUntilReset) {
  const reset = p.resetAt ? shortDate(p.resetAt) : `in ${daysUntilReset} days`;
  const parts = [
    `${formatCredits(used)} / ${formatCredits(limit)} used`,
    `forecast ${p.lowPercentage === p.highPercentage ? `${p.projectedPercentage}%` : `${p.lowPercentage}–${p.highPercentage}%`} by ${reset}`,
  ];
  const average = `you average ${formatCredits(p.averageRate ?? p.dailyRate)} a workday`;
  // Warning and danger messages already name the budget.
  if (p.status === "good" && p.budgetPerWorkday != null && p.workdaysRemaining > 0) {
    parts.push(`${formatCredits(p.budgetPerWorkday)} left per workday, ${average}`);
  } else if (p.dailyRate > 0) {
    parts.push(average);
  }
  return parts.join(" · ");
}

function renderError(error, hasUsageData) {
  const time = new Date(error.fetchedAt || Date.now()).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const statusPart = error.status ? ` (HTTP ${error.status})` : "";
  const prefix = hasUsageData ? "Couldn't refresh" : "Couldn't load usage";

  elements.copilotError.classList.remove("hidden");
  elements.copilotError.textContent = "";

  const line = document.createElement("div");
  line.className = "copilot-error-msg";
  line.textContent = `${prefix}: ${error.message}${statusPart} · ${time}`;
  elements.copilotError.appendChild(line);

  if (error.url) {
    const urlLine = document.createElement("div");
    urlLine.className = "copilot-error-url";
    urlLine.textContent = error.url;
    urlLine.title = error.url;
    elements.copilotError.appendChild(urlLine);
  }

  if (hasUsageData) {
    const stale = document.createElement("div");
    stale.className = "copilot-error-stale";
    stale.textContent = "Showing last known values.";
    elements.copilotError.appendChild(stale);
  }
}

async function renderSparkline() {
  const data = await chrome.storage.local.get("copilotHistory");
  const history = data.copilotHistory || [];
  if (history.length < 2) {
    elements.copilotSparkline.style.display = "none";
    return;
  }

  elements.copilotSparkline.style.display = "block";
  const context = elements.copilotSparkline.getContext("2d");
  const width = elements.copilotSparkline.width;
  const height = elements.copilotSparkline.height;
  const padding = 2;
  context.clearRect(0, 0, width, height);

  const points = history.map((entry) => entry.percentage);
  const max = Math.max(...points, 100);
  const stepX = (width - padding * 2) / (points.length - 1);
  context.beginPath();
  context.strokeStyle = sparklineColor(points[points.length - 1]);
  context.lineWidth = 1.5;
  context.lineJoin = "round";
  context.lineCap = "round";

  points.forEach((point, index) => {
    const x = padding + index * stepX;
    const y = height - padding - (point / max) * (height - padding * 2);
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.stroke();

  context.lineTo(padding + (points.length - 1) * stepX, height - padding);
  context.lineTo(padding, height - padding);
  context.closePath();
  context.fillStyle = sparklineFill(points[points.length - 1]);
  context.fill();
}
