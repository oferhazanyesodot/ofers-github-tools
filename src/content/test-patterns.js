/**
 * Test-file patterns for "Auto-mark test files as viewed".
 *
 * A classic script (no import/export) so it can run as a content script; ES
 * modules (settings.js) import it for its side effect to share the defaults.
 * Exposes `globalThis.oferTestPatterns`.
 *
 * Pattern syntax (case-insensitive, one per line, `#` starts a comment):
 *   - `name/`        a directory with that name anywhere in the path (`e2e/`)
 *   - `*.test.*`     no slash: matched against the file name
 *   - `src/**\/x.ts` with a slash: matched against the full path, from any
 *                    directory boundary
 *   `*` matches within one path segment, `**` across segments, `?` one char.
 */

(() => {
  "use strict";

  if (globalThis.oferTestPatterns) return;

  const DEFAULT_PATTERNS = [
    "*.test.*",
    "*.spec.*",
    "*.fixture.*",
    "e2e/",
    "test/",
    "tests/",
    "__tests__/",
    "__mocks__/",
    "__snapshots__/",
    "fixtures/",
    "playwright*.config.*",
    "*_test.go",
    "test_*.py",
    "*.snap",
  ];

  function globSource(glob) {
    let out = "";
    for (let i = 0; i < glob.length; i++) {
      const ch = glob[i];
      if (ch === "*" && glob[i + 1] === "*") {
        out += ".*";
        i++;
        if (glob[i + 1] === "/") i++; // "**/" also matches zero directories
      } else if (ch === "*") {
        out += "[^/]*";
      } else if (ch === "?") {
        out += "[^/]";
      } else {
        out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
      }
    }
    return out;
  }

  /** Split a patterns string (newline or comma separated) into clean patterns. */
  function parsePatterns(text) {
    return String(text || "")
      .split(/[\n,]/)
      .map((p) => p.trim())
      .filter((p) => p && !p.startsWith("#"));
  }

  /**
   * Build a predicate `(path) => boolean` from a list or string of patterns.
   * @param {string | string[]} patterns
   */
  function compileMatcher(patterns) {
    const list = Array.isArray(patterns) ? patterns : parsePatterns(patterns);
    const tests = [];
    for (const raw of list) {
      const isDir = raw.endsWith("/");
      const body = raw.replace(/^\/+|\/+$/g, "");
      if (!body) continue;
      const src = globSource(body);
      if (!body.includes("/")) {
        const re = new RegExp(`^${src}$`, "i");
        tests.push(isDir
          ? (_, dirs) => dirs.some((d) => re.test(d))
          : (name) => re.test(name));
      } else {
        const re = new RegExp(`(^|/)${src}${isDir ? "/" : "$"}`, "i");
        tests.push((_, __, path) => re.test(path));
      }
    }
    return (path) => {
      const clean = String(path || "").trim().replace(/^\/+/, "");
      if (!clean) return false;
      const parts = clean.split("/");
      const name = parts.pop();
      return tests.some((t) => t(name, parts, clean));
    };
  }

  globalThis.oferTestPatterns = { DEFAULT_PATTERNS, parsePatterns, compileMatcher };
})();
