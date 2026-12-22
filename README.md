# Quickpull

Your open GitHub pull requests, a few keystrokes away. Open the popup, type a few letters, hit Enter.

Quickpull runs on your existing GitHub session: no OAuth, no tokens, no backend. It also keeps a bookmark folder of your PRs, forecasts your Copilot usage, and adds a few review helpers to GitHub's diff view.

## Features

### Search-first popup

- **Type to filter**: matches title, repository, number, branch and state ("failing", "approved", "needs changes"). The PRs you open most often rank first. Arrow keys move, Enter opens, `Ctrl+C` copies the highlighted PR's URL, Esc clears.
- **Open several at once**: `Ctrl+Enter`, `Ctrl`+click or middle-click opens a PR in a background tab and keeps the popup open.
- **Commands in the same box**: type "sync", "copy" or "settings" to run Sync now, Copy all visible URLs or Settings. They stay hidden until you type, so the list gets the room. The copy icon next to the gear copies the listed PR URLs, and clicking "Synced 2m ago" in the footer syncs.
- **Filter chips**: All, one per query (Authored, Review requested, …), Pinned, Unread, Stacked. The row only shows when there are at least two ways to narrow the list.
- **Rows that carry what you need**: CI state (green passing, red failing, amber running), `repo#number`, review state (Approved, Needs changes), which query found it, comment count, age (red when stale), NEW and DRAFT tags. Pin and copy appear on hover. Review and CI state come from re-running each query with GitHub's `review:` and `status:` search filters, so they cost five extra requests per query each sync, however many PRs you have.
- **Stacked PRs**: PRs chained by base branch in one repo are grouped into a collapsible stack (top of the stack first) with a `k/n` position. A ⚠ marks a PR whose base branch isn't trunk and has no open PR in your list. With "Group a branch across repos" on, stacks in different repos that share branch names are nested under one group.
- **Themes**: Auto, Light, Dark and Hello Kitty, with six accent colors.

### Settings, inside the popup

There is no separate options page. The gear opens settings in the popup. The first page shows the settings you change most often: queries, sync interval, toolbar badge, notifications, theme, accent and density. Copilot, Bookmarks, Review tools and Advanced are one click deeper. Typing in the search box finds settings too: search "theme" and change it right there.

Backup lives under Advanced: copy your settings as JSON, paste JSON to import, or reset to defaults (pinned PRs are kept).

### Copilot usage forecast

- **Footer line**: credits used this cycle, the forecast at reset, and a status (on track, tight, over pace). Click it for details and a sparkline.
- **Forecast that follows your week**: it counts real working time (your days off, partial days, the real reset date), weighs the last week against the cycle average, and leans on last cycle's pace while the cycle is young. It shows a range, not one number.
- **Budget**: how much you can use per workday to finish the cycle, and when you'd run out at your current pace.
- **No early false alarms**: "over pace" waits until at least five workdays of data exist.
- **Badge and alerts**: the badge can show Copilot usage, and a notification fires when usage passes your threshold.

### PR bookmark folder

- **Automatic sync** every N minutes (default 5), or `Alt+Shift+P` to sync now
- **`[DRAFT]` prefix** on draft PRs
- **Group by repo**: always, or once a repo has a set number of PRs
- **Stacks**: a `Stack · <name>` subfolder per stack, top first, with `[k/n]` positions
- **Stale PRs** move to an "Old PRs" subfolder
- **Never destroys bookmarks on errors**

### PR review tools

Tools that inject directly into GitHub's PR review interface.

- **Toggle All Viewed**: click the progress circle next to "X / Y viewed" to mark all files as viewed (or clear all).
- **Auto-view test files**: on the Files changed tab, test files (`*.test.*`, `*.spec.*`, `e2e/`, `__tests__/`, …, editable in settings) are marked as viewed automatically so review starts on the real code. Un-mark one yourself and it stays un-marked until you reload the page.
- **Revert File**: in the 3-dot menu on any file in the diff, "Revert file" restores it to the base branch version and commits on the PR branch.
- **Reset to Commit**: a small ↩ next to every commit SHA in the PR timeline gives a ready-to-paste `gh` command that resets the branch to that commit.

### Keyboard shortcut

`Alt+Shift+P` syncs now. Change it at `chrome://extensions/shortcuts`, where you can also add one that opens the popup.

## How It Works

The extension uses your existing GitHub browser session cookies. No API tokens or OAuth registrations needed.

- **PR sync**: Fetches `github.com/pulls?q=...` with `Accept: application/json` to get structured PR data
- **Branches (linked branches / stacks)**: Fetches each PR's hovercard once and reads its `base ← head` refs (falling back to the PR page JSON); cached per PR and refreshed when the PR is updated (e.g. retargeted) or an earlier lookup came back empty
- **Copilot tracking**: Fetches `github.com/settings/copilot/features` and parses the "Usage this cycle" counter from the HTML
- **Revert file**: Loads the GitHub edit page to extract a CSRF token, fetches the file from the base branch, and submits the edit form — same as manually editing via the GitHub web UI
- **Reset to commit**: Generates the `gh api` command for force-pushing a branch to a specific SHA

**If you can see your PRs at github.com/pulls and your Copilot usage at github.com/settings/copilot/features, this extension works.**

## Installation

### Chrome

1. Clone or download this repository
2. Open `chrome://extensions/`
3. Enable "Developer mode" (top-right toggle)
4. Click "Load unpacked" and select the extension root directory
5. Ensure you are logged in to GitHub in Chrome

### Build (Chrome + Firefox, one package)

Build the universal upload package from the repository root:

```sh
node scripts/build.js
```

This produces a single `dist/quickpull-<version>.zip` that you upload to **both** the Chrome Web Store and Firefox AMO. One manifest serves both browsers: it declares both `background.service_worker` (Chrome) and `background.scripts` (Firefox), plus `browser_specific_settings.gecko` for Firefox. Each browser reads the fields it supports and ignores the rest (works in Chrome 121+ and Firefox 121+). The HTML-parsing fallback feature-detects `DOMParser` vs the Chrome offscreen document at runtime, so no browser-specific code is needed.

The script copies only extension runtime files, validates the manifest version and description length, and places `manifest.json` at the ZIP root.

Before submitting, provide the public URL for [PRIVACY.md](PRIVACY.md) in each store's privacy section. The listing must disclose the `bookmarks`, `cookies`, `offscreen`, `storage`, and `notifications` permissions, and explain that GitHub session cookies are used only for requests to `github.com`.

### Publishing to the Chrome Web Store

Bump `"version"` in `manifest.json` and push (or merge) to `main`. The [Publish workflow](.github/workflows/publish.yml) builds `dist/quickpull-<version>.zip`, uploads it to the Chrome Web Store, submits it for review, then tags `v<version>` and makes a GitHub Release. Pushes that don't change the version publish nothing.

Google sign-in is keyless (Workload Identity Federation, service account `cws-publisher` in the "Chrome Web Store publishing" Google Cloud project; only this account's repos, on `main`, can use it). The repository variables `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT`, `CWS_PUBLISHER_ID` and `CWS_EXTENSION_ID` hold the IDs; there are no secrets. Store listing text and images are still edited in the dashboard.

### Demo preview

The tracked `demo/` folder contains local-only preview fixtures and a GitHub-style composition page. Open `demo/demo-frame.html` in a browser to preview the popup with sample data. Demo files are excluded from the upload package.

### Load unpacked for testing

- **Chrome:** `chrome://extensions` → Developer mode → "Load unpacked" → select the repo root.
- **Firefox:** `about:debugging#/runtime/this-firefox` → "Load Temporary Add-on" → select `manifest.json`.

### Firefox AMO submission

Submit the same package to addons.mozilla.org with Mozilla's `web-ext` CLI. Get API
credentials from AMO → **Manage API Keys**, then (do not commit these):

```sh
node scripts/build.js
$env:WEB_EXT_API_KEY="user:XXXX:YYY"        # PowerShell; use export on macOS/Linux
$env:WEB_EXT_API_SECRET="your-secret"
npx web-ext sign --source-dir dist/pkg --channel=listed --amo-metadata=scripts/amo-metadata.json --no-config
```

`scripts/amo-metadata.json` supplies the license and category slugs AMO requires for
listed versions. After signing, the version enters Mozilla's review queue (status
`nominated`) and goes public once approved. Rotate your API secret when done.

## Privacy

- **No data leaves your browser.** Everything is processed locally.
- **No external servers** contacted (only github.com).
- **No telemetry** collected.
- **No credentials stored.** Relies on Chrome's existing session.
- **Bookmarks are local.** They sync only if you have Chrome bookmark sync enabled.

See [PRIVACY.md](PRIVACY.md) for the full privacy policy.

## Permissions

| Permission | Why |
|---|---|
| `bookmarks` | Create and manage the PR bookmark folder |
| `alarms` | Schedule periodic sync |
| `storage` | Store sync status, PR list, usage data, and settings |
| `offscreen` | Offscreen document for HTML fallback parsing |
| `notifications` | Desktop alerts for new PRs and usage thresholds |
| `cookies` | Read GitHub session cookies for authenticated API calls (revert file) |
| `https://github.com/*` | Fetch PR listing, Copilot settings, and file edit pages |

No `identity`, `tabs`, or `scripting` permissions requested.

## File Structure

```
├── manifest.json                 Extension manifest (MV3)
├── src/
│   ├── background/
│   │   ├── index.js              Service worker entry and message routing
│   │   ├── alarm.js              Alarm scheduling
│   │   ├── sync.js               PR sync orchestration
│   │   ├── copilot-sync.js       Copilot persistence and projection
│   │   ├── notifications.js      PR and Copilot notifications
│   │   ├── badge.js              Badge state updates
│   │   ├── github-transport.js   Authenticated GitHub requests
│   │   └── revert-file.js        Web-based file revert service
│   ├── content/
│   │   ├── shared.js             Shared dialogs, banners, and page helpers
│   │   ├── test-patterns.js      Test-file pattern matcher (shared with settings)
│   │   ├── viewed-toggle.js      Toggle all files viewed/unviewed
│   │   ├── auto-view-tests.js    Auto-mark test files as viewed
│   │   ├── revert-file.js        Revert file menu injection
│   │   └── reset-commit.js      Reset branch to commit button
│   ├── fetcher/
│   │   ├── index.js              PR fetch strategies (JSON + HTML fallback)
│   │   ├── branches.js           Head/base branch enrichment (cached per PR)
│   │   └── parser.js            JSON payload parser
│   ├── copilot/
│   │   ├── fetcher.js            Copilot usage page scraper
│   │   └── projection.js         Workday-aware usage forecast
│   ├── bookmarks/
│   │   └── index.js              Bookmark folder sync engine
│   ├── shared/
│   │   ├── constants.js          Shared constants
│   │   ├── grouping.js           Stacked-PR and linked-branch grouping (pure)
│   │   ├── settings.js           Settings management
│   │   └── status.js            Sync status persistence
│   ├── offscreen/
│   │   ├── offscreen.html        Offscreen document shell
│   │   └── offscreen.js         DOM-based HTML parser (fallback)
│   └── popup/
│       ├── popup.html            Extension popup: search, list, commands, settings
│       ├── popup.css             Popup styles (light, dark, hello kitty)
│       ├── popup.js              Search, commands and keyboard navigation
│       ├── dom.js                Popup DOM bindings
│       ├── status.js             Sync status and footer
│       ├── pr-list.js            Pull request list and filter chips
│       ├── frecency.js           Ranks search results by how often you open each PR
│       ├── copilot.js            Copilot footer and details
│       ├── settings-schema.js    Every setting: page, type, label, keywords
│       ├── settings-panel.js     In-popup settings pages and settings search
│       └── format.js             Display and SVG helpers
├── scripts/
│   ├── create-icons.js           Icon generation (SVG rendered by local Chrome)
│   └── build.js                  Universal build (Chrome + Firefox, one zip)
├── screenshots/                  Store screenshot generation (dev-only)
├── tests/                        Unit tests — `npm test` (node:test)
├── PRIVACY.md                    Privacy policy
└── README.md
```

## Attribution

Inspired by [PR Live Folder](https://github.com/shiruten/pr-live-folder) by shiruten. The PR bookmark sync concept and incremental folder update pattern originated there. Everything else (session-cookie auth, Copilot tracking, PR review tools, the popup and settings) was built from scratch.

## License

MIT
