import { RELATION_KEYS, type RelationKey } from "../a11y-properties.js";
import type { SemanticNode } from "../types.js";

import { nodesOf, type QueryInput } from "./types.js";

/** A single field whose value changed between two extractions of the same node. */
export interface NodeChange {
  id: string;
  before: SemanticNode;
  after: SemanticNode;
  /** List of dot-paths that differ (e.g. `"a11y.name"`, `"a11y.states.expanded"`). */
  changes: string[];
  /**
   * The nodes the changed `a11y.relations.<key>` lists name, by id, each side
   * from its own tree: what a serializer needs to say a target by its role
   * and name, since an id is stable but means nothing to a reader. Absent
   * when no relation changed.
   */
  targets?: {
    before: ReadonlyMap<string, SemanticNode>;
    after: ReadonlyMap<string, SemanticNode>;
  };
}

/** Result of `diffTrees`. */
export interface TreeDiff {
  /** Nodes present in `after` but not in `before`. */
  added: SemanticNode[];
  /** Nodes present in `before` but not in `after`. */
  removed: SemanticNode[];
  /** Nodes present in both, with at least one observable field change. */
  changed: NodeChange[];
}

/** The keys whose values differ between two shallow records, `a`'s keys first. */
function differingKeys(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const diffs: string[] = [];
  for (const k of keys) if (a[k] !== b[k]) diffs.push(k);
  return diffs;
}

/** The single-valued fields that differ, as dot-paths in report order. */
function scalarChanges(before: SemanticNode, after: SemanticNode): string[] {
  const changes: string[] = [];

  if (before.a11y.role !== after.a11y.role) changes.push("a11y.role");
  if (before.a11y.name !== after.a11y.name) changes.push("a11y.name");
  if (before.a11y.description !== after.a11y.description) {
    changes.push("a11y.description");
  }
  // What a field holds (ADR-0001). Reported here unconditionally; whether it is
  // PRINTED is the serializer's `values` option, off by default.
  if (before.a11y.value !== after.a11y.value) changes.push("a11y.value");
  // Optional facets: two native nodes both lack `dom`/`interaction` (undefined
  // on both sides → no change reported); a facet appearing/disappearing across
  // producers reads as a change, which is the honest signal.
  if (before.dom?.textContent !== after.dom?.textContent) {
    changes.push("dom.textContent");
  }
  if (before.dom?.isHidden !== after.dom?.isHidden) {
    changes.push("dom.isHidden");
  }
  if (before.a11y.isExposedToAT !== after.a11y.isExposedToAT) {
    changes.push("a11y.isExposedToAT");
  }
  if (before.interaction?.isFocusable !== after.interaction?.isFocusable) {
    changes.push("interaction.isFocusable");
  }
  return changes;
}

function sameIds(a: string[] | undefined, b: string[] | undefined): boolean {
  return (
    (a?.length ?? 0) === (b?.length ?? 0) &&
    (a ?? []).every((id, i) => id === b![i])
  );
}

/** The nodes `node`'s changed relation paths name, from its own tree. */
function relationTargets(
  node: SemanticNode,
  changes: string[],
  tree: ReadonlyMap<string, SemanticNode>,
): Map<string, SemanticNode> {
  const targets = new Map<string, SemanticNode>();
  for (const path of changes) {
    if (!path.startsWith("a11y.relations.")) continue;
    const key = path.slice("a11y.relations.".length) as RelationKey;
    for (const id of node.a11y.relations?.[key] ?? []) {
      const target = tree.get(id);
      if (target) targets.set(id, target);
    }
  }
  return targets;
}

/** Fields we consider observable for a change diff. */
function collectChanges(before: SemanticNode, after: SemanticNode): string[] {
  const changes = scalarChanges(before, after);

  // Shallow record diffs
  for (const k of differingKeys(before.a11y.states, after.a11y.states)) {
    changes.push(`a11y.states.${k}`);
  }
  for (const k of differingKeys(
    before.a11y.properties,
    after.a11y.properties,
  )) {
    changes.push(`a11y.properties.${k}`);
  }

  // Relations compare by node id: ids are stable while the page lives.
  for (const key of RELATION_KEYS) {
    if (!sameIds(before.a11y.relations?.[key], after.a11y.relations?.[key])) {
      changes.push(`a11y.relations.${key}`);
    }
  }

  // Structural: child list change (different length or different ids in order)
  const sameChildren =
    before.childIds.length === after.childIds.length &&
    before.childIds.every((id, i) => id === after.childIds[i]);
  if (!sameChildren) changes.push("childIds");

  return changes;
}

/**
 * Diff two extractions of (presumably) the same DOM subtree.
 *
 * Because node ids are derived from a per-DOM-node WeakMap (`getNodeId`),
 * the same DOM node receives the same id across extractions — so id-keyed
 * comparison is a reliable proxy for "is this the same element".
 *
 * Use this to detect the effect of an action: diff the tree before and
 * after `click`, assert the expected children were added, the expected
 * states flipped, etc.
 */
export function diffTrees(before: QueryInput, after: QueryInput): TreeDiff {
  const beforeNodes = nodesOf(before);
  const afterNodes = nodesOf(after);

  const added: SemanticNode[] = [];
  const removed: SemanticNode[] = [];
  const changed: NodeChange[] = [];

  for (const [id, afterNode] of afterNodes) {
    const beforeNode = beforeNodes.get(id);
    if (!beforeNode) {
      added.push(afterNode);
      continue;
    }
    const changes = collectChanges(beforeNode, afterNode);
    if (changes.length) {
      const targets = changes.some((c) => c.startsWith("a11y.relations."))
        ? {
            before: relationTargets(beforeNode, changes, beforeNodes),
            after: relationTargets(afterNode, changes, afterNodes),
          }
        : undefined;
      changed.push({
        id,
        before: beforeNode,
        after: afterNode,
        changes,
        ...(targets ? { targets } : {}),
      });
    }
  }

  for (const [id, beforeNode] of beforeNodes) {
    if (!afterNodes.has(id)) removed.push(beforeNode);
  }

  return { added, removed, changed };
}
