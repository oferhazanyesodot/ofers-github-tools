/**
 * Composes the raw popup renders in screenshots/out into store assets:
 *   store-assets/screenshot-{1..5}-*.png   1280x800 listing screenshots
 *   store-assets/promo-1400x560.png        1400x560 marquee promo tile
 *   store-assets/promo-440x280.png         440x280 small promo tile
 *
 * Each asset is a small HTML page around the raw renders, captured by the local
 * Chrome or Edge. Run `node screenshots/generate.js` first.
 */

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const puppeteer = require("puppeteer-core");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(__dirname, "out");
const STORE = path.join(ROOT, "store-assets");

const INK = "#18181b";
const ORANGE = "#ea580c";
const FONT = `Inter, "Segoe UI", system-ui, sans-serif`;

function findBrowser() {
  const candidates = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ];
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) throw new Error("No Chrome or Edge found to compose the store assets.");
  return found;
}

const raw = (name) => {
  const file = path.join(OUT, name);
  if (!fs.existsSync(file)) throw new Error(`Missing ${path.relative(ROOT, file)}; run node screenshots/generate.js first.`);
  return pathToFileURL(file).href;
};
const icon = pathToFileURL(path.join(ROOT, "icons", "app-icon128.png")).href;

// The raw renders are 380px-wide popups captured at 2x; their height follows the content.
const popup = (name, width = 380) =>
  `<img class="popup" src="${raw(name)}" style="width:${width}px">`;

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; }
  body { font-family: ${FONT}; -webkit-font-smoothing: antialiased; overflow: hidden; }
  .popup { display: block; border-radius: 14px; box-shadow: 0 1px 0 rgba(255,255,255,.06) inset, 0 30px 70px -20px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.08); }
  .brand { display: flex; align-items: center; gap: 12px; font-weight: 700; letter-spacing: -0.01em; }
  .brand img { border-radius: 22%; }
  /* On dark backdrops: a hairline lifts the ink icon and dark popups off the page,
     and a faint orange glow keeps the slide from reading as flat black. */
  .on-dark { background: radial-gradient(900px 500px at 78% 30%, rgba(234,88,12,.16), transparent 70%), #0c0c0e; }
  .on-dark .brand img { box-shadow: 0 0 0 1px rgba(255,255,255,.16); }
  .on-dark .popup { box-shadow: 0 0 0 1px rgba(255,255,255,.1), 0 30px 80px -20px rgba(0,0,0,.8); }
`;

function slide({ title, sub, shots, dark = false }) {
  const bg = dark ? "" : "background: #f6f5f4;";
  const fg = dark ? "#fafafa" : INK;
  const muted = dark ? "#a1a1aa" : "#57534e";
  return {
    dark,
    width: 1280,
    height: 800,
    html: `<style>${BASE_CSS}
      body { width: 1280px; height: 800px; ${bg} color: ${fg}; display: flex; align-items: center; gap: 72px; padding: 0 96px; }
      .copy { flex: 1; }
      .brand { font-size: 20px; margin-bottom: 40px; }
      h1 { font-size: 46px; line-height: 1.1; letter-spacing: -0.025em; font-weight: 750; }
      h1 em { font-style: normal; color: ${ORANGE}; }
      p { margin-top: 20px; font-size: 20px; line-height: 1.5; color: ${muted}; max-width: 440px; }
      .shots { display: flex; gap: 28px; align-items: center; }
    </style>
    <div class="copy">
      <div class="brand"><img src="${icon}" width="36" height="36">Quickpull</div>
      <h1>${title}</h1>
      <p>${sub}</p>
    </div>
    <div class="shots">${shots}</div>`,
  };
}

const assets = {
  "screenshot-1-popup.png": slide({
    title: "Your pull requests,<br><em>a few keystrokes</em> away.",
    sub: "Everything you authored or need to review, in one list, stacks included. Type to narrow it down.",
    shots: popup("popup-light.png", 430),
  }),
  "screenshot-2-search.png": slide({
    title: "Type a few letters.<br><em>Enter</em> opens it.",
    sub: "Filter by title, repo, number or branch. Arrow keys move, Ctrl+C copies the link.",
    shots: popup("search-light.png", 430),
  }),
  "screenshot-3-settings.png": slide({
    dark: true,
    title: "Settings that<br><em>stay out of the way.</em>",
    sub: "No separate page. The ones you change most are one click away, and search finds the rest.",
    shots: popup("settings-dark.png", 360) + popup("search-settings-dark.png", 360),
  }),
  "screenshot-4-copilot.png": slide({
    title: "A Copilot forecast that<br><em>knows your week.</em>",
    sub: "Counts your real working days, shows a range instead of a guess, and tells you what you can spend per day.",
    shots: popup("popup-copilot-light.png", 430),
  }),
  "screenshot-5-themes.png": {
    width: 1280,
    height: 800,
    html: `<style>${BASE_CSS}
      body { width: 1280px; height: 800px; background: #f6f5f4; color: ${INK}; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 36px; }
      h1 { font-size: 36px; letter-spacing: -0.02em; font-weight: 750; }
      .shots { display: flex; gap: 32px; }
    </style>
    <h1>Light, dark and Hello Kitty.</h1>
    <div class="shots">${popup("popup-light.png", 340)}${popup("popup-dark.png", 340)}${popup("popup-kitty.png", 340)}</div>`,
  },
  "promo-1400x560.png": {
    dark: true,
    width: 1400,
    height: 560,
    html: `<style>${BASE_CSS}
      body { width: 1400px; height: 560px; color: #fafafa; display: flex; align-items: center; padding: 0 110px; gap: 80px; }
      .copy { flex: 1; }
      .brand { font-size: 64px; gap: 24px; letter-spacing: -0.03em; }
      p { margin-top: 24px; font-size: 26px; color: #a1a1aa; line-height: 1.4; }
      p em { font-style: normal; color: ${ORANGE}; }
      .shot { align-self: flex-start; margin-top: 70px; }
    </style>
    <div class="copy">
      <div class="brand"><img src="${icon}" width="96" height="96">Quickpull</div>
      <p>Your GitHub pull requests,<br><em>a few keystrokes</em> away.</p>
    </div>
    <div class="shot">${popup("popup-dark.png", 420)}</div>`,
  },
  "promo-440x280.png": {
    dark: true,
    width: 440,
    height: 280,
    html: `<style>${BASE_CSS}
      body { width: 440px; height: 280px; color: #fafafa; display: flex; flex-direction: column; justify-content: center; padding: 0 40px; }
      .brand { font-size: 38px; gap: 16px; letter-spacing: -0.02em; }
      p { margin-top: 16px; font-size: 17px; color: #a1a1aa; line-height: 1.4; }
      p em { font-style: normal; color: ${ORANGE}; }
    </style>
    <div class="brand"><img src="${icon}" width="60" height="60">Quickpull</div>
    <p>Your pull requests, <em>a few keystrokes</em> away.</p>`,
  },
};

(async () => {
  fs.mkdirSync(STORE, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: findBrowser(),
    headless: "new",
    args: ["--allow-file-access-from-files", "--force-color-profile=srgb"],
  });
  try {
    const page = await browser.newPage();
    for (const [file, { width, height, html, dark }] of Object.entries(assets)) {
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      // A file:// page may load the file:// renders; setContent would be about:blank.
      const tmp = path.join(OUT, `_compose.html`);
      fs.writeFileSync(tmp, `<!DOCTYPE html><meta charset="utf-8"><body class="${dark ? "on-dark" : ""}">${html}`);
      await page.goto(pathToFileURL(tmp).href, { waitUntil: "load" });
      await page.screenshot({ path: path.join(STORE, file) });
      fs.rmSync(tmp);
      console.log(`Wrote store-assets/${file}`);
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
