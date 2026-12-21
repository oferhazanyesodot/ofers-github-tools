# Ofer's GitHub Tools

A Chrome extension that bundles personal GitHub productivity tools into one lightweight package — all powered by your existing GitHub session. No OAuth, no tokens, no backend.

## Features

### PR Review Tools

Tools that inject directly into GitHub's PR review interface.

- **Toggle All Viewed** — click the progress circle next to "X / Y viewed" to mark all files as viewed (or clear all). Clicks each checkbox sequentially with progress feedback.
- **Auto-view test files** — on the Files changed tab, test files (`*.test.*`, `*.spec.*`, `e2e/`, `__tests__/`, … — editable in Options) are marked as viewed automatically so review starts on the real code. Un-mark one yourself and it stays un-marked until you reload the page; files GitHub resets after new commits are marked again.
- **Revert File** — in the 3-dot menu on any file in the diff, a "Revert file" option restores it to the base branch version with a single click. Creates a commit automatically on the PR branch.
- **Reset to Commit** — a small ↩ icon next to every commit SHA in the PR timeline. Click it to get a ready-to-paste `gh` CLI command that resets the branch to that commit.

### PR Bookmark Folder

Automatically maintains a bookmark folder with your open Pull Requests.

- **Automatic sync** every N minutes (configurable, default 5)
- **Draft indicator** — `[DRAFT]` prefix on draft PRs
- **Hide drafts** — optionally hide draft PRs from the popup list
- **Group by repo** — optional subfolders per repository
- **Stacked PRs** — PRs based on another open PR's branch (e.g. `dev ← part-1 ← part-2`) get a `Stack · <name>` subfolder, top of the stack first, with `[k/n]` positions
- **Desktop notifications** for new PRs
- **Stale PR detection** — moves untouched PRs to "Old PRs" subfolder
- **Configurable query** — presets for "My PRs", "Review Requested", "Assigned", "Mentions"
- **Custom folder name**
- **Keyboard shortcut** — `Alt+Shift+P` to sync instantly

### Copilot Usage Tracker

Monitors your GitHub Copilot AI credit consumption with projections.

- **Usage bar** — visual progress of credits used this cycle
- **Burn-rate projection** — calculates if you'll run out before reset based on your work schedule
- **Sparkline chart** — daily usage trend over the billing cycle
- **Badge color shift** — extension badge turns yellow/red when usage is concerning
- **Threshold alerts** — desktop notification when usage exceeds configured percentage
- **Configurable work days** — set 1-7 days/week for accurate projections
- **Collapsible card** — hide/show in popup, state persisted

### General

- **PR list in popup** — click to open, copy URL, relative timestamps
- **Stacked PRs in popup** — on by default. PRs chained by base branch in one repo are grouped into a collapsible stack (newest on top) with a `k/n` position badge. A ⚠ marks a PR whose base branch isn't trunk and has no open PR in your list (e.g. the parent merged but it wasn't retargeted). With "Group linked branches" on too, stacks in different repos that share branch names are nested under one linked group.
- **Badge count** — number of open PRs on the extension icon
- **Light/dark mode** — follows system theme
- **Import/export settings** — share config as JSON
- **Graceful failure** — never destroys bookmarks on errors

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
2. Generate icons (requires Node.js): `node scripts/create-icons.js`
3. Open `chrome://extensions/`
4. Enable "Developer mode" (top-right toggle)
5. Click "Load unpacked" and select the extension root directory
6. Ensure you are logged in to GitHub in Chrome

### Build (Chrome + Firefox, one package)

Build the universal upload package from the repository root:

```sh
node scripts/build.js
```

This produces a single `dist/ofers-github-tools-<version>.zip` that you upload to **both** the Chrome Web Store and Firefox AMO. One manifest serves both browsers: it declares both `background.service_worker` (Chrome) and `background.scripts` (Firefox), plus `browser_specific_settings.gecko` for Firefox. Each browser reads the fields it supports and ignores the rest (works in Chrome 121+ and Firefox 121+). The HTML-parsing fallback feature-detects `DOMParser` vs the Chrome offscreen document at runtime, so no browser-specific code is needed.

The script copies only extension runtime files, validates the manifest version and description length, and places `manifest.json` at the ZIP root.

Before submitting, provide the public URL for [PRIVACY.md](PRIVACY.md) in each store's privacy section. The listing must disclose the `bookmarks`, `cookies`, `offscreen`, `storage`, and `notifications` permissions, and explain that GitHub session cookies are used only for requests to `github.com`.

### Publishing to the Chrome Web Store

Bump `"version"` in `manifest.json` and push (or merge) to `main`. The [Publish workflow](.github/workflows/publish.yml) builds `dist/ofers-github-tools-<version>.zip`, uploads it to the Chrome Web Store, submits it for review, then tags `v<version>` and makes a GitHub Release. Pushes that don't change the version publish nothing.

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
│   │   └── projection.js        Burn-rate calculation and projections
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
│   ├── popup/
│   │   ├── popup.html            Extension popup
│   │   ├── popup.css             Popup styles (light/dark)
│   │   ├── popup.js              Popup orchestration
│   │   ├── dom.js                Popup DOM bindings
│   │   ├── status.js             Sync status and footer
│   │   ├── pr-list.js            Pull request list
│   │   ├── copilot.js            Copilot usage display
│   │   └── format.js              Display and SVG helpers
│   └── options/
│       ├── options.html           Settings page
│       ├── options.css            Settings styles
│       ├── options.js             Settings orchestration
│       ├── dom.js                 Settings DOM bindings
│       ├── form.js                Form state and validation
│       ├── import-export.js        Settings import/export
│       └── toast.js               Toast notifications
├── scripts/
│   ├── create-icons.js           Icon generation
│   └── build.js                  Universal build (Chrome + Firefox, one zip)
├── screenshots/                  Store screenshot generation (dev-only)
├── tests/                        Unit tests — `npm test` (node:test)
├── PRIVACY.md                    Privacy policy
└── README.md
```

## Attribution

Inspired by [PR Live Folder](https://github.com/shiruten/pr-live-folder) by shiruten. The PR bookmark sync concept and incremental folder update pattern originated there. Everything else — session-cookie auth, Copilot tracking, PR review tools, popup UI, settings — was built from scratch.

## License

MIT
