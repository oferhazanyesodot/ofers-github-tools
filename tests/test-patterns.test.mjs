import { test } from "node:test";
import assert from "node:assert/strict";
import "../src/content/test-patterns.js";

const { DEFAULT_PATTERNS, compileMatcher } = globalThis.oferTestPatterns;

test("default patterns match test, e2e and fixture files from the Intelligate repos", () => {
  const matches = compileMatcher(DEFAULT_PATTERNS);
  for (const path of [
    "shared/src/event/models/index.test.ts",
    "apps/jitsi-room-service/src/modules/recording/x.manager.test.ts",
    "shared/src/recordings/sample.fixture.ts",
    "e2e/specs/login.spec.ts",
    "e2e/api/events.api.spec.ts",
    "e2e/pages/LoginPage.ts",
    "e2e/mock/filesForUpload/doc.pdf",
    "test/helpers/extract-handler.mjs",
    "test/interview-exit-flow.test.mjs",
    "src/__tests__/a.js",
    "src/__snapshots__/a.js.snap",
    "playwright.config.ts",
    "playwright.api.config.ts",
    "pkg/server_test.go",
    "app/test_views.py",
  ]) {
    assert.ok(matches(path), `expected match: ${path}`);
  }
  for (const path of [
    "shared/src/event/models/index.ts",
    "shared/src/event/utils.ts",
    "src/common/EventSummaries/components/TestComponent/index.jsx",
    "src/latest/index.ts",
    "mockserver/index.js",
    "e2e.md",
    ".github/workflows/e2e.yml",
  ]) {
    assert.ok(!matches(path), `expected no match: ${path}`);
  }
});

test("custom patterns: comments, commas, path globs and case-insensitivity", () => {
  const matches = compileMatcher("# mocks\nmockserver/, apps/**/seed/*.ts\n*.STORIES.*");
  assert.ok(matches("mockserver/user/db.js"));
  assert.ok(matches("apps/monolith/src/seed/users.ts"));
  assert.ok(matches("apps/seed/users.ts"));
  assert.ok(matches("src/Button.stories.tsx"));
  assert.ok(!matches("libs/seed/users.ts"));
  assert.ok(!matches("src/Button.tsx"));
  assert.ok(!compileMatcher("")("a.test.ts"));
});
