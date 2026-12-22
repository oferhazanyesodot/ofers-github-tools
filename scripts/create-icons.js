/**
 * Generates the Quickpull icons from SVG, rendered by the local Chrome or Edge.
 * Usage: node scripts/create-icons.js
 *
 *   app-icon{16,48,128}.png  store/app icon: ink tile, white pull request glyph, orange head
 *   icon{16,48,128}.png      default toolbar and notification icon (the same tile)
 *   icon{16,48}-light.png    toolbar glyph for the light theme (ink glyph)
 *   icon{16,48}-dark.png     toolbar glyph for the dark theme (white glyph)
 *   icon{16,48}-kitty.png    toolbar glyph for the hello-kitty theme (pink glyph)
 *
 * icon-theme.js swaps the toolbar variants to match the theme setting.
 */

const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const INK = "#18181b";
const WHITE = "#ffffff";
const ORANGE = "#ea580c";
const PINK = "#ff5fa2";
const KITTY_HEAD = "#e11d74";

const ICONS = path.join(__dirname, "..", "icons");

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
  if (!found) throw new Error("No Chrome or Edge found to render the icons.");
  return found;
}

/**
 * The pull request glyph on a 24-unit grid: a branch stem with two rings, and
 * a line that bends from the top into the filled "head" node at bottom right.
 * Strokes thicken at small sizes so the glyph stays readable at 16px.
 */
function glyph({ color, head, size }) {
  const w = size <= 16 ? 2.9 : size <= 48 ? 2.4 : 2.2;
  return `
    <g fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="6.5" cy="5.5" r="2.4"/>
      <circle cx="6.5" cy="18.5" r="2.4"/>
      <path d="M6.5 8v8"/>
      <path d="M17.5 15.6V10a3.5 3.5 0 0 0-3.5-3.5h-3"/>
      <path d="M12.6 4l-2.5 2.5 2.5 2.5"/>
    </g>
    <circle cx="17.5" cy="18.5" r="3.1" fill="${head}"/>`;
}

function tileSvg(size) {
  // The glyph fills 64% of the tile, centred; more at 16px, where every pixel counts.
  const scale = size <= 16 ? 0.76 : 0.64;
  const offset = (24 - 24 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">
    <rect width="24" height="24" rx="5.5" fill="${INK}"/>
    <g transform="translate(${offset} ${offset}) scale(${scale})">${glyph({ color: WHITE, head: ORANGE, size: size * scale })}</g>
  </svg>`;
}

function glyphSvg(size, color, head) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">
    ${glyph({ color, head, size })}
  </svg>`;
}

const outputs = [
  ...[16, 48, 128].flatMap((size) => [
    { file: `app-icon${size}.png`, size, svg: tileSvg(size) },
    { file: `icon${size}.png`, size, svg: tileSvg(size) },
  ]),
  ...[16, 48].flatMap((size) => [
    { file: `icon${size}-light.png`, size, svg: glyphSvg(size, INK, ORANGE) },
    { file: `icon${size}-dark.png`, size, svg: glyphSvg(size, WHITE, ORANGE) },
    { file: `icon${size}-kitty.png`, size, svg: glyphSvg(size, PINK, KITTY_HEAD) },
  ]),
];

(async () => {
  fs.mkdirSync(ICONS, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: "new" });
  try {
    const page = await browser.newPage();
    for (const { file, size, svg } of outputs) {
      await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
      await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`);
      await page.screenshot({ path: path.join(ICONS, file), omitBackground: true });
      console.log(`Created icons/${file}`);
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
