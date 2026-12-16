/**
 * Branch enrichment.
 *
 * The /pulls dashboard payload does NOT include branch names, only the head
 * SHA. To group PRs by shared branch across repos — and to detect stacked PRs —
 * we fetch each PR's hovercard (falling back to the PR page JSON) using the
 * existing GitHub session — no token — and read the head and base refs.
 *
 * Results are cached in chrome.storage.local keyed by PR url, together with the
 * PR's updatedAt, so a PR is fetched again only when it changes (e.g. its base
 * was retargeted after the parent PR merged). The cache is pruned to the PRs
 * still present so it can't grow unbounded.
 */

import { githubFetch } from "../background/github-transport.js";

// v3: entries are { head, base, fork, updatedAt } (v2 stored only the head).
const CACHE_KEY = "prBranchCache_v3";
const LEGACY_CACHE_KEYS = ["prBranchCache_v2"];
// Cap how many PRs we fetch per sync so a large list doesn't fire off dozens of
// requests at once. Remaining PRs get their refs on later syncs.
const MAX_FETCH_PER_SYNC = 20;

/**
 * Return each PR with `branch` (head), `baseBranch` and `isFork` filled in
 * where we can determine them. Uncached PRs are fetched first, then PRs whose
 * updatedAt moved since they were cached.
 * @param {Array} prs
 * @returns {Promise<Array>}
 */
export async function enrichWithBranches(prs) {
  if (!Array.isArray(prs) || prs.length === 0) return prs;

  const store = await chrome.storage.local.get(CACHE_KEY);
  const cache = store[CACHE_KEY] || {};

  const valid = prs.filter((pr) => pr && pr.url);
  const missing = valid.filter((pr) => !(pr.url in cache));
  const changed = valid.filter((pr) => pr.url in cache && cache[pr.url].updatedAt !== (pr.updatedAt || ""));
  // Every PR has a base, so an empty one means the earlier lookup failed — retry.
  const incomplete = valid.filter((pr) => pr.url in cache && !cache[pr.url].base && !changed.includes(pr));

  for (const pr of [...missing, ...changed, ...incomplete].slice(0, MAX_FETCH_PER_SYNC)) {
    const refs = await fetchRefs(pr);
    const previous = cache[pr.url];
    // Cache the attempt either way so a PR with no resolvable refs isn't hit
    // every sync; on a failed lookup keep what we knew before.
    cache[pr.url] = {
      head: refs?.head || previous?.head || "",
      base: refs?.base || previous?.base || "",
      fork: refs ? refs.fork : !!previous?.fork,
      updatedAt: pr.updatedAt || "",
    };
  }

  const enriched = prs.map((pr) => {
    const cached = pr && cache[pr.url];
    if (!cached) return pr;
    return {
      ...pr,
      branch: (pr.branch && pr.branch.trim()) || cached.head || "",
      baseBranch: cached.base || "",
      isFork: !!cached.fork,
    };
  });

  const live = new Set(valid.map((pr) => pr.url));
  for (const url of Object.keys(cache)) {
    if (!live.has(url)) delete cache[url];
  }
  await chrome.storage.local.set({ [CACHE_KEY]: cache });
  await chrome.storage.local.remove(LEGACY_CACHE_KEYS);

  return enriched;
}

/**
 * Fetch a single PR's head/base refs. The PR hovercard is tried first: it's a
 * small HTML fragment that always shows "base ← head", whereas the PR page JSON
 * only carries refs on the classic conversation view (the new overview page
 * omits them). Returns null when they can't be determined (never throws — a
 * failed lookup shouldn't break the whole sync).
 */
async function fetchRefs(pr) {
  return (await tryFetch(`${pr.url.replace(/\/+$/, "")}/hovercard`, "text/html", extractRefsFromHovercard))
    || (await tryFetch(pr.url, "application/json", extractRefsFromPayload));
}

async function tryFetch(url, accept, extract) {
  try {
    const response = await githubFetch(url, {
      redirect: "manual",
      headers: { Accept: accept, "X-Requested-With": "XMLHttpRequest" },
    });
    if (response.status !== 200) return null;
    const refs = extract(await response.text());
    return refs && (refs.head || refs.base) ? refs : null;
  } catch (_) {
    return null;
  }
}

/**
 * Extract head/base refs from a PR hovercard fragment, which renders
 *   <span id="base-ref-…" class="commit-ref … base-ref"><span class="user">cli</span>:trunk</span>
 *   <span id="head-ref-…" class="commit-ref …"><span class="user">fork-owner</span>:fix/x</span>
 * A different owner on the head means the PR comes from a fork.
 *
 * @param {string} html
 * @returns {{ head: string, base: string, fork: boolean } | null}
 */
export function extractRefsFromHovercard(html) {
  const base = hovercardRef(html, "base");
  const head = hovercardRef(html, "head");
  if (!head && !base) return null;
  const fork = !!(head?.owner && base?.owner && head.owner.toLowerCase() !== base.owner.toLowerCase());
  return { head: head?.branch || "", base: base?.branch || "", fork };
}

function hovercardRef(html, kind) {
  const m = html.match(new RegExp(
    `<span[^>]*\\bid="${kind}-ref-[^"]*"[^>]*>\\s*(?:<span[^>]*class="[^"]*\\buser\\b[^"]*"[^>]*>([^<]*)</span>:)?([^<]*)<`,
  ));
  if (!m) return null;
  const owner = decodeEntities(m[1] || "").trim();
  const text = decodeEntities(m[2] || "").trim();
  // Without a user span the text is "owner:branch" (or just the branch).
  const branch = m[1] ? text : text.replace(/^[^:]*:/, "");
  return branch ? { owner, branch } : null;
}

function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Extract head/base refs from a single-PR JSON payload text.
 *
 * The PR page payload doesn't expose clean ref names; instead it carries named
 * base64 "channel" tokens whose decoded content names the branch, e.g.
 *   "headRefChannel": "<b64 of {"c":"repo:1494940210:branch:fix/x","t":…}>--<sig>"
 *   "baseRefChannel": "<b64 of {"c":"repo:212613049:branch:trunk","t":…}>--<sig>"
 * Different repo ids on head and base mean the PR comes from a fork.
 *
 * @param {string} text
 * @returns {{ head: string, base: string, fork: boolean } | null}
 */
export function extractRefsFromPayload(text) {
  const head = channelRef(text, "headRefChannel") || cleanField(text, "headRefName");
  const base = channelRef(text, "baseRefChannel") || cleanField(text, "baseRefName");

  if (head || base) {
    const fork = !!(head?.repoId && base?.repoId && head.repoId !== base.repoId);
    return { head: head?.branch || "", base: base?.branch || "", fork };
  }

  // Older payloads without named channels: the first branch channel is the head.
  const tokens = text.match(/[A-Za-z0-9+/]{40,}={0,2}(?:--[a-f0-9]{16,})?/g) || [];
  for (const token of tokens) {
    const ref = refFromChannel(token);
    if (ref) return { head: ref.branch, base: "", fork: false };
  }
  return null;
}

function channelRef(text, name) {
  const m = text.match(new RegExp(`"${name}"\\s*:\\s*"([^"]+)"`));
  return m ? refFromChannel(m[1]) : null;
}

function cleanField(text, name) {
  const m = text.match(new RegExp(`"${name}"\\s*:\\s*"([^"]+)"`));
  return m && m[1].trim() ? { branch: m[1].trim(), repoId: "" } : null;
}

/**
 * Decode one channel token ("<base64>--<sig>") and pull the repo id and branch
 * out of its "repo:<id>:branch:<name>" descriptor. Returns null if the token
 * isn't a branch channel.
 */
function refFromChannel(token) {
  let decoded;
  try {
    const binary = atob(token.split("--")[0]);
    decoded = new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)));
  } catch (_) {
    return null;
  }
  let channel = decoded;
  try {
    channel = JSON.parse(decoded).c ?? decoded;
  } catch (_) { /* not JSON — scan the raw text */ }
  const m = String(channel).match(/repo:(\d+):branch:([^"\\]+)/);
  return m ? { repoId: m[1], branch: m[2].trim() } : null;
}
