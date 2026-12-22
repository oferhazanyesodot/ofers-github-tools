import { getSettings, saveSettings, parseQueryLine, exportSettings, importSettings, DEFAULTS } from "../shared/settings.js";
import { PAGES, SETTINGS, ACCENTS, getValue, setValue, searchSettings } from "./settings-schema.js";

/**
 * The settings panel slides over the PR list inside the popup. Controls save
 * on change; the popup re-themes and re-renders from storage.onChanged, and
 * the background re-syncs when a fetch-related setting changes.
 */

const QUERY_PRESETS = [
  { label: "Mine", query: "is:pr state:open archived:false sort:updated-desc author:@me" },
  { label: "Review requested", query: "is:pr state:open archived:false sort:updated-desc review-requested:@me" },
  { label: "Assigned", query: "is:pr state:open archived:false sort:updated-desc assignee:@me" },
  { label: "Mentions", query: "is:pr state:open archived:false sort:updated-desc mentions:@me" },
];

const panel = document.getElementById("settings-panel");
const titleEl = document.getElementById("settings-title");
const bodyEl = document.getElementById("settings-body");
const backButton = document.getElementById("settings-back");
const savedEl = document.getElementById("settings-saved");

let page = null; // null = closed
let onClose = () => {};

export function initSettingsPanel({ onClosed }) {
  onClose = onClosed;
  backButton.addEventListener("click", goBack);
}

export function isSettingsOpen() {
  return page !== null;
}

export async function openSettings(target = "main") {
  page = target;
  document.body.classList.add("settings-open");
  panel.hidden = false;
  titleEl.textContent = PAGES[target];
  backButton.setAttribute("aria-label", target === "main" ? "Close settings" : "Back to settings");
  const settings = await getSettings();
  bodyEl.replaceChildren(...renderPage(target, settings));
  bodyEl.scrollTop = 0;
  backButton.focus({ preventScroll: true });
}

/** Esc and the back arrow: a sub-page goes back to the main page, which closes. */
export function goBack() {
  if (page && page !== "main") return openSettings("main");
  page = null;
  panel.hidden = true;
  document.body.classList.remove("settings-open");
  onClose();
}

/**
 * Render the settings that match `text` into `container`, for the search box.
 * Simple controls work in place; bigger ones link to their page.
 * @returns {Promise<number>} how many matched
 */
export async function renderSettingsResults(container, text) {
  const rows = searchSettings(text).slice(0, 5);
  if (rows.length === 0) {
    container.replaceChildren();
    return 0;
  }
  const settings = await getSettings();
  const inline = new Set(["toggle", "segmented", "select", "swatches", "number"]);
  container.replaceChildren(
    ...rows.map((row) => (inline.has(row.type) ? renderRow(row, settings) : renderLinkRow(row))),
  );
  return rows.length;
}

// ─── Rendering ────────────────────────────────────────────────────────────

function renderPage(target, settings) {
  const rows = SETTINGS.filter((row) => row.page === target);
  const out = [];
  let section = null;
  for (const row of rows) {
    if (row.section && row.section !== section) {
      section = row.section;
      out.push(el("div", { class: "set-section" }, section));
    }
    out.push(renderRow(row, settings));
  }
  return out;
}

function renderRow(row, settings) {
  switch (row.type) {
    case "toggle": return toggleRow(row, settings);
    case "segmented": return segmentedRow(row, settings);
    case "select": return selectRow(row, settings);
    case "number": return numberRow(row, settings);
    case "text": return textRow(row, settings);
    case "textarea": return textareaRow(row, settings);
    case "swatches": return swatchRow(row, settings);
    case "queries": return withHint(queriesRow(settings), row);
    case "page": return pageRow(row, settings);
    case "actions": return actionsRow();
    default: return el("div");
  }
}

/** A search result that opens the setting's page. */
function renderLinkRow(row) {
  const button = el("button", { type: "button", class: "set-row set-link" },
    el("span", { class: "set-label" }, row.label),
    row.label === PAGES[row.page] ? null : el("span", { class: "set-summary" }, PAGES[row.page]),
    chevron(),
  );
  button.addEventListener("click", () => openSettings(row.page));
  return button;
}

function toggleRow(row, settings) {
  const on = Boolean(getValue(row, settings));
  const button = el("button", { type: "button", class: "set-row set-toggle", role: "switch", "aria-checked": String(on) },
    el("span", { class: "set-label" }, row.label),
    el("span", { class: "switch", "aria-hidden": "true" }),
  );
  button.addEventListener("click", () => {
    const next = button.getAttribute("aria-checked") !== "true";
    button.setAttribute("aria-checked", String(next));
    save(row, next);
  });
  return withHint(button, row);
}

function segmentedRow(row, settings) {
  const current = getValue(row, settings);
  const group = el("div", { class: "segmented", role: "radiogroup", "aria-label": row.label });
  for (const option of row.options) {
    const button = el("button", { type: "button", role: "radio", "aria-checked": String(option.value === current) }, option.label);
    button.addEventListener("click", () => {
      group.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b === button)));
      save(row, option.value);
    });
    group.append(button);
  }
  // Arrow keys move between the choices, like native radio buttons.
  group.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const buttons = [...group.querySelectorAll("button")];
    const i = buttons.indexOf(document.activeElement);
    const next = buttons[(i + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
    next.focus();
    next.click();
  });
  return withHint(el("div", { class: "set-row" }, el("span", { class: "set-label" }, row.label), group), row);
}

function selectRow(row, settings) {
  const id = `set-${row.id}`;
  const select = el("select", { id, class: "set-select" });
  const current = getValue(row, settings);
  for (const option of row.options) {
    const opt = el("option", { value: String(option.value) }, option.label);
    if (String(option.value) === String(current)) opt.selected = true;
    select.append(opt);
  }
  select.addEventListener("change", () => {
    const option = row.options.find((o) => String(o.value) === select.value);
    save(row, option.value);
  });
  return el("div", { class: "set-row" }, el("label", { class: "set-label", for: id }, row.label), select);
}

function numberRow(row, settings) {
  const id = `set-${row.id}`;
  const input = el("input", { id, type: "number", class: "set-number", min: String(row.min), max: String(row.max), value: String(getValue(row, settings) ?? 0) });
  const commit = () => {
    const n = Math.max(row.min, Math.min(row.max, parseInt(input.value, 10) || 0));
    input.value = String(n);
    save(row, n);
  };
  input.addEventListener("change", commit);
  return withHint(el("div", { class: "set-row" },
    el("label", { class: "set-label", for: id }, row.label),
    el("span", { class: "set-number-wrap" }, input, row.suffix ? el("span", { class: "set-suffix" }, row.suffix) : null),
  ), row);
}

function textRow(row, settings) {
  const id = `set-${row.id}`;
  const input = el("input", { id, type: "text", class: "set-text", value: getValue(row, settings) || "", placeholder: row.placeholder || "", spellcheck: "false" });
  input.addEventListener("change", () => {
    const value = input.value.trim() || (row.key === "folderName" ? DEFAULTS.folderName : "");
    input.value = value;
    save(row, value);
  });
  return withHint(el("div", { class: "set-row set-stack" }, el("label", { class: "set-label", for: id }, row.label), input), row);
}

function textareaRow(row, settings) {
  const id = `set-${row.id}`;
  const area = el("textarea", { id, class: "set-textarea", rows: String(row.rows || 4), spellcheck: "false" });
  area.value = getValue(row, settings) || "";
  area.addEventListener("change", () => save(row, area.value));
  return withHint(el("div", { class: "set-row set-stack" }, el("label", { class: "set-label", for: id }, row.label), area), row);
}

function swatchRow(row, settings) {
  const current = (getValue(row, settings) || "").toLowerCase();
  const group = el("div", { class: "swatches", role: "radiogroup", "aria-label": row.label });
  const custom = el("input", { type: "color", class: "swatch-custom", "aria-label": "Custom color", title: "Custom color", value: current || ACCENTS[0].value });
  const select = (value) => {
    group.querySelectorAll(".swatch").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.value === value)));
    custom.classList.toggle("selected", !ACCENTS.some((a) => a.value === value));
    save(row, value);
  };
  for (const accent of ACCENTS) {
    const button = el("button", { type: "button", class: "swatch", role: "radio", "data-value": accent.value, "aria-checked": String(accent.value === current), "aria-label": accent.label, title: accent.label, style: `--sw:${accent.value}` });
    button.addEventListener("click", () => select(accent.value));
    group.append(button);
  }
  custom.classList.toggle("selected", Boolean(current) && !ACCENTS.some((a) => a.value === current));
  custom.addEventListener("change", () => select(custom.value.toLowerCase()));
  group.append(custom);
  return el("div", { class: "set-row" }, el("span", { class: "set-label" }, row.label), group);
}

function pageRow(row, settings) {
  const button = el("button", { type: "button", class: "set-row set-link" },
    el("span", { class: "set-label" }, row.label),
    el("span", { class: "set-summary" }, row.summary(settings)),
    chevron(),
  );
  button.addEventListener("click", () => openSettings(row.target));
  return button;
}

// ─── Queries editor ───────────────────────────────────────────────────────

/**
 * A query is one line, but too long for one row of the popup: a textarea that
 * wraps and grows with its text shows all of it. Enter commits instead of
 * adding a line break.
 */
function queryField(attrs, onCommit) {
  const field = el("textarea", { class: "q-input", rows: "1", spellcheck: "false", ...attrs });
  const fit = () => { field.style.height = "auto"; field.style.height = `${field.scrollHeight + 2}px`; };
  if (!CSS.supports("field-sizing", "content")) {
    field.addEventListener("input", fit);
    requestAnimationFrame(fit);
  }
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); field.blur(); }
  });
  field.addEventListener("change", () => onCommit(field.value.replace(/\s*\n\s*/g, " ")));
  return field;
}

function queriesRow(settings) {
  const wrap = el("div", { class: "set-queries" });
  let lines = settings.queries.length > 0 ? [...settings.queries] : [settings.query];

  const persist = async () => {
    lines = lines.map((l) => l.trim()).filter((l, i, all) => l && all.indexOf(l) === i);
    if (lines.length === 0) lines = [DEFAULTS.query];
    const s = await getSettings();
    s.queries = lines;
    s.query = parseQueryLine(lines[0]).query;
    await saveSettings(s);
    flashSaved();
    draw();
  };

  const draw = () => {
    const rows = lines.map((line, index) => {
      const parsed = parseQueryLine(line);
      const input = queryField(
        { "aria-label": `Query: ${parsed.label}`, title: "Prefix a name and a colon to label it, e.g. “Team: is:pr team-review-requested:org/team”" },
        (value) => { lines[index] = value; persist(); },
      );
      input.value = line;
      const remove = el("button", { type: "button", class: "q-remove", "aria-label": `Remove ${parsed.label}`, title: "Remove" }, "×");
      remove.disabled = lines.length === 1;
      remove.addEventListener("click", () => { lines.splice(index, 1); persist(); });
      return el("div", { class: "q-row" }, el("span", { class: "q-label" }, parsed.label), input, remove);
    });

    const present = new Set(lines.map((l) => parseQueryLine(l).query));
    const add = el("div", { class: "q-add" },
      ...QUERY_PRESETS.filter((p) => !present.has(p.query)).map((preset) => {
        const b = el("button", { type: "button", class: "q-preset" }, `+ ${preset.label}`);
        b.addEventListener("click", () => { lines.push(preset.query); persist(); });
        return b;
      }),
    );
    const customButton = el("button", { type: "button", class: "q-preset" }, "+ Custom");
    customButton.addEventListener("click", () => {
      const input = queryField(
        { placeholder: "Name: is:pr state:open …", "aria-label": "New query" },
        (value) => { if (value.trim()) { lines.push(value); persist(); } },
      );
      add.replaceWith(el("div", { class: "q-row" }, el("span", { class: "q-label" }, "New"), input));
      input.focus();
    });
    add.append(customButton);
    wrap.replaceChildren(...rows, add);
  };

  draw();
  return wrap;
}

// ─── Backup and reset ─────────────────────────────────────────────────────

function actionsRow() {
  const status = el("div", { class: "set-hint", role: "status" });
  const copy = el("button", { type: "button", class: "set-button" }, "Copy settings");
  copy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(await exportSettings());
    status.textContent = "Settings copied as JSON.";
  });

  const importButton = el("button", { type: "button", class: "set-button" }, "Paste settings…");
  const area = el("textarea", { class: "set-textarea", rows: "4", placeholder: "Paste the JSON from “Copy settings”", "aria-label": "Settings JSON", hidden: "" });
  const apply = el("button", { type: "button", class: "set-button set-primary", hidden: "" }, "Import");
  importButton.addEventListener("click", () => { area.hidden = false; apply.hidden = false; area.focus(); });
  apply.addEventListener("click", async () => {
    const ok = await importSettings(area.value);
    status.textContent = ok ? "Imported." : "That isn't valid settings JSON.";
    if (ok) openSettings("advanced");
  });

  // Two clicks to reset, so a stray click can't wipe everything.
  const reset = el("button", { type: "button", class: "set-button set-danger" }, "Reset to defaults");
  reset.addEventListener("click", async () => {
    if (reset.dataset.armed !== "true") {
      reset.dataset.armed = "true";
      reset.textContent = "Click again to reset";
      return;
    }
    const s = await getSettings();
    // Keep pinned PRs; they're data, not preferences.
    await saveSettings({ ...DEFAULTS, pinnedPRs: s.pinnedPRs });
    openSettings("advanced");
  });

  return el("div", { class: "set-row set-stack" },
    el("span", { class: "set-label" }, "Backup"),
    el("div", { class: "set-buttons" }, copy, importButton, reset),
    area, apply, status,
  );
}

// ─── Saving ───────────────────────────────────────────────────────────────

async function save(row, value) {
  const settings = await getSettings();
  setValue(row, settings, value);
  await saveSettings(settings);
  flashSaved();
}

let savedTimer = null;
function flashSaved() {
  savedEl.textContent = "Saved";
  savedEl.classList.add("show");
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => savedEl.classList.remove("show"), 1200);
}

// ─── Helpers ──────────────────────────────────────────────────────────────

function withHint(node, row) {
  if (!row.hint) return node;
  return el("div", { class: "set-group" }, node, el("div", { class: "set-hint" }, row.hint));
}

function chevron() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "set-chevron");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = '<path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
  return svg;
}

/** Tiny DOM builder: el("div", { class: "x" }, "text", child). Text is never parsed as HTML. */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value == null) continue;
    if (name === "value" && "value" in node && tag !== "option") node.value = value;
    else node.setAttribute(name, value);
  }
  for (const child of children) {
    if (child == null) continue;
    node.append(child);
  }
  return node;
}
