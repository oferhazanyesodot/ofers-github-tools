/**
 * PR list grouping — stacked PRs and linked branches.
 *
 * Two kinds of relationship tie PRs together:
 *  - Stack edge  (same repo): a PR's base branch is another listed PR's head
 *    branch, e.g. dev ← feat/a ← feat/b.
 *  - Linked edge (cross repo): the same branch name (or title, when the branch
 *    is unknown) appears in 2+ repositories.
 *
 * Connected components over both edge kinds become one display unit, so a
 * stack is never split by linked grouping: a component with only stack edges is
 * a "stack"; one with linked edges is a "linked" group whose children are the
 * per-repo stacks and loose PRs it contains.
 *
 * Pure module (no chrome APIs) — shared by the popup and the bookmark sync.
 */

// Base branches that are expected to have no PR of their own. A PR targeting
// anything else whose PR isn't in the list is flagged as a broken stack link.
const TRUNK_RE = /^(main|master|dev|develop|development|trunk|staging|stage|qa|test|prod|production|(release|releases|hotfix|support)([/_-].*)?)$/i;

/**
 * @typedef {{ type: "pr", pr: object, position?: number, total?: number, indent?: number, broken?: boolean }} PRNode
 * @typedef {{ type: "stack", key: string, label: string, repo: string, items: PRNode[], prs: object[] }} StackNode
 * @typedef {{ type: "linked", key: string, label: string, repoCount: number, children: Array<PRNode|StackNode>, prs: object[] }} LinkedNode
 */

/**
 * Build the display layout for an already-sorted PR list. Units appear at the
 * position of their first (highest-sorted) member, so the caller's sort order
 * — including pinned-first — is preserved.
 *
 * @param {object[]} prs - sorted PRs
 * @param {{ stacks?: boolean, linked?: boolean }} options
 * @returns {Array<PRNode|StackNode|LinkedNode>}
 */
export function buildLayout(prs, { stacks = false, linked = false } = {}) {
  const n = prs.length;
  const all = new UnionFind(n);
  const stackOnly = new UnionFind(n);
  const parentOf = new Array(n).fill(-1);
  const linkedKeyOf = new Array(n).fill(null);

  if (stacks) {
    const byHead = new Map();
    prs.forEach((pr, i) => {
      const head = headOf(pr);
      if (!head || pr.isFork) return;
      const key = `${repoKey(pr)}\n${head}`;
      if (!byHead.has(key)) byHead.set(key, i);
    });
    prs.forEach((pr, i) => {
      const base = baseOf(pr);
      if (!base || pr.isFork) return;
      const p = byHead.get(`${repoKey(pr)}\n${base}`);
      if (p == null || p === i) return;
      if (wouldCycle(parentOf, i, p)) return;
      parentOf[i] = p;
      all.union(i, p);
      stackOnly.union(i, p);
    });
  }

  if (linked) {
    const buckets = new Map();
    prs.forEach((pr, i) => {
      const key = linkKey(pr);
      if (!key) return;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(i);
    });
    for (const [key, members] of buckets) {
      const repos = new Set(members.map((i) => repoKey(prs[i])));
      if (members.length < 2 || repos.size < 2) continue;
      for (const i of members) {
        all.union(members[0], i);
        if (linkedKeyOf[i] == null) linkedKeyOf[i] = key;
      }
    }
  }

  // Bucket members by component, in sorted order.
  const comps = new Map();
  for (let i = 0; i < n; i++) {
    const root = all.find(i);
    if (!comps.has(root)) comps.set(root, []);
    comps.get(root).push(i);
  }

  const emitted = new Set();
  const out = [];
  for (let i = 0; i < n; i++) {
    const root = all.find(i);
    if (emitted.has(root)) continue;
    emitted.add(root);
    const members = comps.get(root);

    if (members.length === 1) {
      out.push(prNode(prs[i], { broken: stacks && isBroken(prs[i], parentOf[i]) }));
      continue;
    }

    // Split the component into stack sub-units (in sorted order).
    const subs = new Map();
    for (const m of members) {
      const s = stackOnly.find(m);
      if (!subs.has(s)) subs.set(s, []);
      subs.get(s).push(m);
    }
    const children = [...subs.values()].map((sub) =>
      sub.length > 1
        ? buildStack(prs, sub, parentOf)
        : prNode(prs[sub[0]], { broken: stacks && isBroken(prs[sub[0]], parentOf[sub[0]]) })
    );

    const keyIdx = members.find((m) => linkedKeyOf[m] != null);
    if (keyIdx == null) {
      // Pure stack — no cross-repo link.
      out.push(children[0]);
      continue;
    }

    const memberPrs = members.map((m) => prs[m]);
    out.push({
      type: "linked",
      key: linkedKeyOf[keyIdx],
      label: linkedLabel(memberPrs.filter((pr) => linkKey(pr) === linkedKeyOf[keyIdx])),
      repoCount: new Set(memberPrs.map(repoKey)).size,
      children,
      prs: children.flatMap(nodePRs),
    });
  }
  return out;
}

/**
 * Stack units only (no linked grouping), keyed for the bookmark sync.
 * @param {object[]} prs
 * @returns {{ stacks: StackNode[], loose: object[] }}
 */
export function splitStacks(prs) {
  const stacks = [];
  const loose = [];
  for (const node of buildLayout(prs, { stacks: true })) {
    if (node.type === "stack") stacks.push(node);
    else loose.push(node.pr);
  }
  return { stacks, loose };
}

/** All PRs in a layout node, in display order. */
export function nodePRs(node) {
  if (node.type === "pr") return [node.pr];
  if (node.type === "stack") return node.items.map((it) => it.pr);
  return node.children.flatMap(nodePRs);
}

/**
 * Keep whole layout units until at least `max` PRs are shown, so a stack or
 * group is never cut in half. `max <= 0` keeps everything.
 * @returns {{ nodes: Array, shown: object[], hidden: number }}
 */
export function capLayout(nodes, max) {
  const total = nodes.reduce((sum, node) => sum + nodePRs(node).length, 0);
  if (!(max > 0)) return { nodes, shown: nodes.flatMap(nodePRs), hidden: 0 };
  const kept = [];
  let count = 0;
  for (const node of nodes) {
    if (count >= max) break;
    kept.push(node);
    count += nodePRs(node).length;
  }
  return { nodes: kept, shown: kept.flatMap(nodePRs), hidden: total - count };
}

/**
 * Normalized key used to link PRs across repos: the head branch when known,
 * otherwise the title. Case/whitespace-insensitive.
 */
export function linkKey(pr) {
  const raw = headOf(pr) || pr.title || "";
  return raw.trim().toLowerCase();
}

// ─── Stacks ──────────────────────────────────────────────────────────────────

/**
 * Order a stack bottom-up by walking parent→child edges from the root, then
 * flip it so the top of the stack (newest) renders first. A branch point (two
 * PRs on the same base) is walked depth-first; non-first children are
 * indented so the fork stays visible.
 */
function buildStack(prs, members, parentOf) {
  const memberSet = new Set(members);
  const childrenOf = new Map();
  const roots = [];
  for (const m of members) {
    const p = parentOf[m];
    if (p >= 0 && memberSet.has(p)) {
      if (!childrenOf.has(p)) childrenOf.set(p, []);
      childrenOf.get(p).push(m);
    } else {
      roots.push(m);
    }
  }
  const byNumber = (a, b) => (prs[a].number || 0) - (prs[b].number || 0);
  roots.sort(byNumber);
  for (const list of childrenOf.values()) list.sort(byNumber);

  const bottomUp = [];
  const walk = (i, level, indent) => {
    bottomUp.push({ i, level, indent });
    (childrenOf.get(i) || []).forEach((c, k) => walk(c, level + 1, indent + (k > 0 ? 1 : 0)));
  };
  roots.forEach((r, k) => walk(r, 1, k > 0 ? 1 : 0));

  const total = Math.max(...bottomUp.map((e) => e.level));
  const items = bottomUp.reverse().map(({ i, level, indent }) =>
    prNode(prs[i], {
      position: level,
      total,
      indent: Math.min(indent, 2),
      broken: parentOf[i] < 0 && isBroken(prs[i], -1),
    })
  );

  const root = prs[roots[0]];
  const stackPrs = items.map((it) => it.pr);
  return {
    type: "stack",
    key: `stack:${repoKey(root)}:${headOf(root).toLowerCase()}`,
    label: stackLabel(stackPrs),
    repo: root.repo || root.repoFullName || "",
    items,
    prs: stackPrs,
  };
}

/**
 * Human label for a stack: the shared title prefix ("Support assistant" from
 * "Support assistant 1/6: …"), else the shared branch prefix, else the root's
 * branch.
 */
function stackLabel(stackPrs) {
  const fromTitles = trimLabel(commonPrefix(stackPrs.map((pr) => pr.title || "")), true);
  if (fromTitles.length >= 4) return fromTitles;
  const fromBranches = trimLabel(commonPrefix(stackPrs.map(headOf)), false);
  if (fromBranches.length >= 4) return fromBranches;
  return headOf(stackPrs[stackPrs.length - 1]) || stackPrs[0].title || "Stack";
}

function commonPrefix(strings) {
  if (strings.length === 0) return "";
  let prefix = strings[0];
  for (const s of strings.slice(1)) {
    let k = 0;
    while (k < prefix.length && k < s.length && prefix[k] === s[k]) k++;
    prefix = prefix.slice(0, k);
  }
  return prefix;
}

function trimLabel(prefix, wordBoundary) {
  let s = prefix;
  // For titles, don't end mid-word ("Support assi" → "Support").
  if (wordBoundary && s && !/\s$/.test(s)) {
    const cut = s.lastIndexOf(" ");
    s = cut > 0 ? s.slice(0, cut) : s;
  }
  return s.replace(/[\s\-_/:.#(\[]*\d*[\s\-_/:.#(\[]*$/, "").trim();
}

/**
 * True when a PR targets a non-trunk branch that no listed PR has as its head
 * (e.g. its parent merged but it wasn't retargeted, or the parent is filtered).
 */
function isBroken(pr, parentIdx) {
  if (parentIdx >= 0 || pr.isFork) return false;
  const base = baseOf(pr);
  return !!base && !TRUNK_RE.test(base);
}

function wouldCycle(parentOf, child, parent) {
  for (let p = parent, guard = 0; p >= 0 && guard <= parentOf.length; p = parentOf[p], guard++) {
    if (p === child) return true;
  }
  return false;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function prNode(pr, extra = {}) {
  return { type: "pr", pr, ...extra };
}

function linkedLabel(prs) {
  const withBranch = prs.find((pr) => headOf(pr));
  return withBranch ? headOf(withBranch) : prs[0]?.title || "";
}

function headOf(pr) {
  return (pr.branch || "").trim();
}

function baseOf(pr) {
  return (pr.baseBranch || "").trim();
}

function repoKey(pr) {
  return (pr.repoFullName || pr.repo || "").toLowerCase();
}

class UnionFind {
  constructor(n) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(i) {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]];
      i = this.parent[i];
    }
    return i;
  }
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    // Keep the lower (earlier-sorted) index as root — not required, just tidy.
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}
