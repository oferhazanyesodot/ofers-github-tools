// Ranks search results by how often and how recently each PR was opened from
// the popup. Opens are stored per URL as { n: count, last: timestamp }.

const HALF_LIFE_DAYS = 14;
const DAY = 86400000;

/** Opens decay by half every two weeks, so old habits fade. */
export function frecency(entry, now = Date.now()) {
  if (!entry || !entry.n) return 0;
  const days = Math.max(0, (now - (entry.last || 0)) / DAY);
  return entry.n * 0.5 ** (days / HALF_LIFE_DAYS);
}

/** Count one more open of `url`; returns a new map. */
export function recordOpen(opens, url, now = Date.now()) {
  const prev = opens[url];
  return { ...opens, [url]: { n: (prev?.n || 0) + 1, last: now } };
}

/**
 * Reorder layout nodes: pinned first, then by the best score among a node's
 * PRs. The sort is stable, so ties keep the list's own order.
 */
export function rankNodes(nodes, prsOf, opens, pinned, now = Date.now()) {
  const scored = nodes.map((node) => {
    const prs = prsOf(node);
    return {
      node,
      pinned: prs.some((pr) => pinned.has(pr.url)),
      score: Math.max(0, ...prs.map((pr) => frecency(opens[pr.url], now))),
    };
  });
  scored.sort((a, b) => (b.pinned - a.pinned) || (b.score - a.score));
  return scored.map((s) => s.node);
}
