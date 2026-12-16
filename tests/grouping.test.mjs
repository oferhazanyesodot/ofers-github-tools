import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLayout, capLayout, nodePRs, splitStacks } from "../src/shared/grouping.js";
import { extractRefsFromHovercard, extractRefsFromPayload } from "../src/fetcher/branches.js";

let seq = 0;
function pr(repo, number, head, base, extra = {}) {
  return {
    url: `https://github.com/org/${repo}/pull/${number}`,
    repo,
    repoFullName: `org/${repo}`,
    number,
    title: extra.title || `PR ${number}`,
    branch: head,
    baseBranch: base,
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, seq++)).toISOString(),
    ...extra,
  };
}

const backend = [6, 5, 4, 3, 2, 1].map((k) =>
  pr("intelligate-backend", 354 + k, `feat/support-${k}`, k === 1 ? "dev" : `feat/support-${k - 1}`, {
    title: `Support assistant ${k}/6: part ${k}`,
  })
);
const client = [3, 2, 1].map((k) =>
  pr("intelligate-client", 242 + k, `feat/support-c${k}`, k === 1 ? "dev" : `feat/support-c${k - 1}`, {
    title: `IntelliBot ${k}/3: part ${k}`,
  })
);
const loose = pr("alpha-team-actions", 83, "chore/drop-token", "main");

test("real stacks group top-down with positions and labels", () => {
  // #358 is most recently updated, so its stack sorts first.
  const others = backend.filter((p) => p.number !== 358);
  const layout = buildLayout([backend[2], loose, ...client, ...others], { stacks: true, linked: true });
  assert.deepEqual(layout.map((n) => n.type), ["stack", "pr", "stack"]);

  const [be, , cl] = layout;
  assert.equal(be.label, "Support assistant");
  assert.deepEqual(be.items.map((it) => it.pr.number), [360, 359, 358, 357, 356, 355]);
  assert.deepEqual(be.items.map((it) => `${it.position}/${it.total}`), ["6/6", "5/6", "4/6", "3/6", "2/6", "1/6"]);
  assert.ok(be.items.every((it) => !it.broken));
  assert.equal(cl.label, "IntelliBot");
  assert.deepEqual(cl.items.map((it) => it.pr.number), [245, 244, 243]);
});

test("stacks off leaves a flat list", () => {
  const layout = buildLayout([...backend, loose], { stacks: false, linked: false });
  assert.ok(layout.every((n) => n.type === "pr" && !n.position && !n.broken));
});

test("same branch names across repos nest each repo's stack in one linked group", () => {
  const a = [pr("api", 2, "feat/x-2", "feat/x-1"), pr("api", 1, "feat/x-1", "main")];
  const b = [pr("web", 8, "feat/x-2", "feat/x-1"), pr("web", 7, "feat/x-1", "main")];
  const layout = buildLayout([a[0], b[0], a[1], b[1]], { stacks: true, linked: true });

  assert.equal(layout.length, 1);
  const [group] = layout;
  assert.equal(group.type, "linked");
  assert.equal(group.repoCount, 2);
  assert.deepEqual(group.children.map((c) => [c.type, c.repo]), [["stack", "api"], ["stack", "web"]]);
  assert.equal(group.prs.length, 4);
});

test("linked grouping alone keeps the old behaviour (no stacks)", () => {
  const prs = [pr("api", 1, "feat/y", "main"), pr("web", 2, "feat/y", "main"), pr("web", 3, "feat/z", "feat/y")];
  const layout = buildLayout(prs, { stacks: false, linked: true });
  assert.deepEqual(layout.map((n) => n.type), ["linked", "pr"]);
  assert.deepEqual(nodePRs(layout[0]).map((p) => p.number), [1, 2]);
});

test("a fork in the stack indents the side branch", () => {
  const prs = [
    pr("api", 1, "base-1", "main"),
    pr("api", 2, "a-2", "base-1"),
    pr("api", 3, "b-2", "base-1"),
  ];
  const [stack] = buildLayout(prs, { stacks: true });
  assert.equal(stack.type, "stack");
  const byNum = Object.fromEntries(stack.items.map((it) => [it.pr.number, it]));
  assert.equal(byNum[1].position, 1);
  assert.equal(byNum[2].position, 2);
  assert.equal(byNum[3].position, 2);
  assert.equal(byNum[2].indent, 0);
  assert.equal(byNum[3].indent, 1);
  assert.equal(stack.items[stack.items.length - 1].pr.number, 1);
});

test("a missing middle PR splits the stack and flags the orphan as broken", () => {
  const prs = [pr("api", 3, "s-3", "s-2"), pr("api", 1, "s-1", "main")];
  const layout = buildLayout(prs, { stacks: true });
  assert.deepEqual(layout.map((n) => [n.type, n.pr.number, !!n.broken]), [["pr", 3, true], ["pr", 1, false]]);
});

test("release-style bases are trunk, not broken", () => {
  const [node] = buildLayout([pr("api", 1, "fix", "release/2.1")], { stacks: true });
  assert.equal(node.broken, false);
});

test("fork PRs and cross-repo bases never form stacks", () => {
  const prs = [
    pr("api", 2, "feat/a", "feat/base", { isFork: true }),
    pr("api", 1, "feat/base", "main"),
    pr("web", 3, "feat/c", "feat/base"),
  ];
  const layout = buildLayout(prs, { stacks: true });
  assert.ok(layout.every((n) => n.type === "pr"));
  assert.equal(layout.find((n) => n.pr.number === 2).broken, false);
});

test("cap keeps whole units and counts what's hidden", () => {
  const layout = buildLayout([loose, ...backend, ...client], { stacks: true });
  const { nodes, shown, hidden } = capLayout(layout, 2);
  assert.deepEqual(nodes.map((n) => n.type), ["pr", "stack"]);
  assert.equal(shown.length, 7);
  assert.equal(hidden, 3);
  assert.equal(capLayout(layout, 0).hidden, 0);
});

test("splitStacks separates stacks from loose PRs for bookmarks", () => {
  const { stacks, loose: rest } = splitStacks([loose, ...client]);
  assert.equal(stacks.length, 1);
  assert.deepEqual(stacks[0].prs.map((p) => p.number), [245, 244, 243]);
  assert.deepEqual(rest.map((p) => p.number), [83]);
});

// Channel tokens captured from a public cli/cli PR page payload.
const HEAD = "eyJjIjoicmVwbzoxNDk0OTQwMjEwOmJyYW5jaDpmaXgtMTUzMTktcHItY2xvc2Utb3Blbi1vbmx5IiwidCI6MTc5NzE3MzgyMH0=--8125bff0e94bd973e96b3fe92ecffa54b642df9d6f0e470ada74059d7af18a53";
const BASE = "eyJjIjoicmVwbzoyMTI2MTMwNDk6YnJhbmNoOnRydW5rIiwidCI6MTc5NzE3MzgyMH0=--8bf659377c6cc9d6958160620be99b9963b60b2b5eebef475b90177c0f0f5d7e";
const OTHER = "eyJjIjoicHVsbF9yZXF1ZXN0OjU4MDQwNjI1NzY6dGltZWxpbmUiLCJ0IjoxNzk3MTczODIwfQ==--8a4384d2559ab1ea9412d9aa024eca760ec5c5ae8eeb4c444118b0589bb0e110";

test("payload parsing reads named head/base channels and detects forks", () => {
  const text = JSON.stringify({ payload: { r: { aliveChannel: OTHER, baseRefChannel: BASE, headRefChannel: HEAD } } });
  assert.deepEqual(extractRefsFromPayload(text), { head: "fix-15319-pr-close-open-only", base: "trunk", fork: true });
});

test("payload parsing: same repo id is not a fork; unnamed tokens fall back to head", () => {
  const sameRepo = Buffer.from(JSON.stringify({ c: "repo:212613049:branch:feat/x", t: 1 })).toString("base64");
  const text = JSON.stringify({ headRefChannel: `${sameRepo}--abcdefabcdefabcdef`, baseRefChannel: BASE });
  assert.deepEqual(extractRefsFromPayload(text), { head: "feat/x", base: "trunk", fork: false });

  assert.deepEqual(extractRefsFromPayload(`{"x":"${OTHER}","y":"${HEAD}"}`), {
    head: "fix-15319-pr-close-open-only",
    base: "",
    fork: false,
  });
  assert.equal(extractRefsFromPayload("{}"), null);
});

// Trimmed from a real github.com/<repo>/pull/<n>/hovercard response.
const hovercard = (baseUser, base, headUser, head) => `
  <tool-tip for="base-ref-1" class="sr-only">${base}</tool-tip>
  <span id="base-ref-1" class="commit-ref css-truncate css-truncate-target user-select-contain base-ref" style="max-width: 140px">
    <span class="user">${baseUser}</span>:${base}
  </span>
  <span class="mx-1">&larr;</span>
  <tool-tip for="head-ref-1" class="sr-only">${head}</tool-tip>
  <span id="head-ref-1" class="commit-ref css-truncate css-truncate-target user-select-contain" style="max-width: 140px">
    <span class="user">${headUser}</span>:${head}
  </span>
  </div>`;

test("extractRefsFromHovercard reads base and head refs and detects forks", () => {
  assert.deepEqual(
    extractRefsFromHovercard(hovercard("DigitalIDF", "feat/support-4-answer-engine", "DigitalIDF", "feat/support-5-api")),
    { head: "feat/support-5-api", base: "feat/support-4-answer-engine", fork: false },
  );
  assert.deepEqual(
    extractRefsFromHovercard(hovercard("cli", "trunk", "A2wkiller", "fix-15319-pr-close-open-only")),
    { head: "fix-15319-pr-close-open-only", base: "trunk", fork: true },
  );
  assert.deepEqual(extractRefsFromHovercard(hovercard("o", "dev", "o", "feat/a&amp;b")).head, "feat/a&b");
  assert.equal(extractRefsFromHovercard("<div>no refs</div>"), null);
});