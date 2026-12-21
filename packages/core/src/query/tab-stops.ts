/**
 * The rules `getTabSequence` places its stops by, apart from how it reads a
 * tree: `exclude` settles a radio group by them before it cuts one.
 */

import { parseTabindex } from "../extraction/focusability.js";
import type { SemanticNode } from "../types.js";

/**
 * Whether `node` is a tab stop of its own. A node with no `interaction` facet
 * (native read-only) is not known focusable, and a negative tabindex takes a
 * focusable node out of the sequence. A radio whose group Tab enters on one
 * that was left out is none either.
 */
export function isStop(node: SemanticNode): boolean {
  if (!node.interaction?.isFocusable) return false;
  return !node.interaction.radioStopLeftOut && tabindexOf(node) >= 0;
}

function tabindexOf(node: SemanticNode): number {
  return parseTabindex(node.dom?.attributes?.tabindex) ?? 0;
}

/** The stops among `nodes`, which are in document order, as Tab reaches them:
 *  each positive tabindex in ascending order, then the rest. */
export function inTabOrder(nodes: readonly SemanticNode[]): SemanticNode[] {
  // A tabindex is a 32-bit integer, so no real one is this high.
  const place = (node: SemanticNode) => tabindexOf(node) || 2 ** 32;
  return nodes.filter(isStop).sort((a, b) => place(a) - place(b));
}

/**
 * The one stop of each radio button group (`interaction.radioGroup`), by its
 * key: the group's checked radio when it is among `stops`, else its first
 * there.
 */
export function radioStops(
  stops: readonly SemanticNode[],
): Map<string, SemanticNode> {
  const held = new Map<string, SemanticNode>();
  const isChecked = (stop: SemanticNode | undefined) =>
    stop?.a11y.states.checked === true ||
    stop?.interaction?.radioChecked === true;
  for (const stop of stops) {
    const group = stop.interaction?.radioGroup;
    if (group === undefined) continue;
    if (!held.has(group) || (isChecked(stop) && !isChecked(held.get(group)))) {
      held.set(group, stop);
    }
  }
  return held;
}
