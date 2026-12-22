import { test } from "node:test";
import assert from "node:assert/strict";
import { frecency, rankNodes, recordOpen } from "../src/popup/frecency.js";

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 1);
const node = (url) => ({ type: "pr", pr: { url } });
const prsOf = (n) => [n.pr];

test("frecency halves every two weeks and is 0 for unopened PRs", () => {
  assert.equal(frecency(undefined, NOW), 0);
  assert.equal(frecency({ n: 4, last: NOW }, NOW), 4);
  assert.equal(frecency({ n: 4, last: NOW - 14 * DAY }, NOW), 2);
});

test("recordOpen counts opens without mutating the input", () => {
  const before = {};
  const once = recordOpen(before, "a", NOW);
  const twice = recordOpen(once, "a", NOW + 1);
  assert.deepEqual(before, {});
  assert.deepEqual(twice.a, { n: 2, last: NOW + 1 });
});

test("rankNodes puts often-opened PRs first and keeps order on ties", () => {
  const nodes = ["a", "b", "c", "d"].map(node);
  const opens = { c: { n: 5, last: NOW }, b: { n: 1, last: NOW } };
  const ranked = rankNodes(nodes, prsOf, opens, new Set(), NOW).map((n) => n.pr.url);
  assert.deepEqual(ranked, ["c", "b", "a", "d"]);
});

test("rankNodes keeps pinned PRs above opened ones", () => {
  const nodes = ["a", "b"].map(node);
  const opens = { b: { n: 9, last: NOW } };
  const ranked = rankNodes(nodes, prsOf, opens, new Set(["a"]), NOW).map((n) => n.pr.url);
  assert.deepEqual(ranked, ["a", "b"]);
});

test("a recent open beats many stale ones", () => {
  const nodes = ["old", "new"].map(node);
  const opens = { old: { n: 6, last: NOW - 60 * DAY }, new: { n: 1, last: NOW } };
  const ranked = rankNodes(nodes, prsOf, opens, new Set(), NOW).map((n) => n.pr.url);
  assert.deepEqual(ranked, ["new", "old"]);
});
