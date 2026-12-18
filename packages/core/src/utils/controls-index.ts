import type { SemanticNode } from "../types.js";

/**
 * Cross-link index between disclosure triggers and the elements they control.
 *
 * Two link sources are merged here:
 *   1. `aria-controls` — the principled, explicit relationship.
 *   2. A heuristic fallback for triggers that expose `aria-haspopup` +
 *      `aria-expanded="true"` but no `aria-controls`. Many real-world apps
 *      (Google Drive, Gmail, Material UI) skip `aria-controls` and rely on
 *      DOM proximity instead.
 *
 * Both maps are keyed by tree-node id (the synthetic id used throughout the
 * tree), not the DOM `id`. The DOM-id → tree-id resolution happens once,
 * inside `buildControlsIndex`.
 *
 * `inferred` lists the trigger tree-node ids whose link came from the
 * heuristic so callers can render them with a "likely" affordance
 * (different style, hedged tooltip) instead of presenting them as ground
 * truth.
 */
export interface ControlsIndex {
  /** trigger tree-node id → tree-node ids it controls */
  forward: Map<string, string[]>;
  /** controlled tree-node id → tree-node ids of triggers pointing at it */
  reverse: Map<string, string[]>;
  /** subset of `forward` keys whose link came from the heuristic, not aria-controls */
  inferred: Set<string>;
}

/** ARIA `aria-haspopup` value → role of the popup it opens. */
const HASPOPUP_TO_ROLE: Record<string, string> = {
  true: "menu",
  menu: "menu",
  listbox: "listbox",
  tree: "tree",
  grid: "grid",
  dialog: "dialog",
};

/**
 * Walk every node, read its resolved `a11y.relations.controls`, and return
 * forward/reverse adjacency maps. Targets that aren't in the tree (hidden,
 * filtered out of the view) were dropped when the relation was resolved.
 */
export function buildControlsIndex(
  nodes: Map<string, SemanticNode>,
): ControlsIndex {
  const links: ControlLinkSource[] = [];
  for (const [treeId, node] of nodes) {
    links.push({
      id: treeId,
      role: node.a11y.role,
      // Already resolved to this tree's node ids, in the source's own id
      // scope, so two shadow roots that both use `id="x"` do not collide.
      controls: (node.a11y.relations?.controls ?? []).filter((id) =>
        nodes.has(id),
      ),
      haspopup: node.dom?.attributes["aria-haspopup"],
      expanded: node.dom?.attributes["aria-expanded"] === "true",
      hidden: node.dom?.isHidden === true,
    });
  }
  return indexControlLinks(links);
}

/**
 * One node's share of the controls index, in a shape either producer can
 * fill: the DOM tree resolves `aria-controls` against DOM ids
 * (`buildControlsIndex`), the native one gets Chromium's own resolution.
 */
export interface ControlLinkSource {
  id: string;
  role: string;
  /** Ids of the nodes it controls, each present in the tree. */
  controls: string[];
  /** Its `aria-haspopup` token, for the heuristic below. */
  haspopup?: string;
  /** Whether it is expanded (`aria-expanded="true"`). */
  expanded: boolean;
  /** Hidden nodes are never a heuristic's candidate. */
  hidden: boolean;
}

/**
 * The forward/reverse adjacency maps, plus the `aria-haspopup` heuristic,
 * from `links` in tree-traversal order. Shared by both producers' trees, so a
 * native row gets the same chips (inferred "likely" ones included) as a DOM
 * row.
 *
 * @internal Shared with the extension's native tree; not a public API.
 */
export function indexControlLinks(
  links: Iterable<ControlLinkSource>,
): ControlsIndex {
  const ordered = [...links];
  const forward = new Map<string, string[]>();
  const reverse = new Map<string, string[]>();

  for (const link of ordered) {
    if (link.controls.length === 0) continue;
    // `aria-controls="a a"` names one panel once, as one chip.
    const targets = [...new Set(link.controls)];
    forward.set(link.id, targets);
    for (const target of targets) {
      const triggers = reverse.get(target) ?? [];
      triggers.push(link.id);
      reverse.set(target, triggers);
    }
  }

  const inferred = applyHaspopupHeuristic(ordered, forward, reverse);

  return { forward, reverse, inferred };
}

/**
 * The heuristic's triggers, in tree-traversal order: expanded, carrying an
 * `aria-haspopup` token that names a popup role, and not already linked by
 * `aria-controls`.
 */
function haspopupTriggers(
  links: ControlLinkSource[],
  forward: Map<string, string[]>,
): Array<{ treeId: string; targetRole: string }> {
  const triggers: Array<{ treeId: string; targetRole: string }> = [];
  for (const link of links) {
    if (forward.has(link.id)) continue; // aria-controls already linked it
    if (!link.expanded || !link.haspopup) continue;
    const targetRole = HASPOPUP_TO_ROLE[link.haspopup];
    if (!targetRole) continue;
    triggers.push({ treeId: link.id, targetRole });
  }
  return triggers;
}

/**
 * Candidates per role, in tree-traversal order, excluding hidden nodes and
 * nodes already claimed as a controlled element by some explicit
 * aria-controls link.
 */
function unclaimedCandidatesByRole(
  links: ControlLinkSource[],
  reverse: Map<string, string[]>,
): Map<string, string[]> {
  const candidatesByRole = new Map<string, string[]>();
  for (const link of links) {
    if (reverse.has(link.id)) continue;
    if (link.hidden) continue;
    const arr = candidatesByRole.get(link.role) ?? [];
    arr.push(link.id);
    candidatesByRole.set(link.role, arr);
  }
  return candidatesByRole;
}

/**
 * Pair triggers that have `aria-haspopup` + `aria-expanded="true"` (but no
 * `aria-controls`) with a currently-visible element of the matching role.
 *
 * Strategy:
 *   - Walk triggers in tree-traversal order (≈ DOM order).
 *   - For each, take the first unclaimed visible candidate that appears
 *     *after* the trigger. "After the trigger" matches the common pattern
 *     of menu DOM being injected later than its button (Drive, Gmail).
 *   - Mutates `forward` and `reverse` and returns the set of trigger ids
 *     that were linked heuristically.
 *
 * Limitations:
 *   - Triggers whose menu lives BEFORE them in DOM (rare) won't pair.
 *   - When two unrelated menus are visible at once and the first trigger's
 *     "real" menu happens to come second in DOM order, the wrong pairing
 *     can occur. Acceptable for typical "one menu open at a time" use.
 */
function applyHaspopupHeuristic(
  links: ControlLinkSource[],
  forward: Map<string, string[]>,
  reverse: Map<string, string[]>,
): Set<string> {
  const inferred = new Set<string>();

  const positionOf = new Map<string, number>();
  links.forEach((link, i) => positionOf.set(link.id, i));

  const triggers = haspopupTriggers(links, forward);
  if (triggers.length === 0) return inferred;

  const candidatesByRole = unclaimedCandidatesByRole(links, reverse);

  for (const { treeId: triggerId, targetRole } of triggers) {
    const candidates = candidatesByRole.get(targetRole);
    if (!candidates || candidates.length === 0) continue;
    const triggerPos = positionOf.get(triggerId)!;
    const idx = candidates.findIndex(
      (c) => (positionOf.get(c) ?? -1) > triggerPos,
    );
    if (idx === -1) continue;
    const targetTreeId = candidates.splice(idx, 1)[0];

    forward.set(triggerId, [targetTreeId]);
    const triggersForTarget = reverse.get(targetTreeId) ?? [];
    triggersForTarget.push(triggerId);
    reverse.set(targetTreeId, triggersForTarget);
    inferred.add(triggerId);
  }

  return inferred;
}
