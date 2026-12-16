import type { SemanticNode } from "../types.js";

/**
 * The ids of `seeds`, of everything under them, and of each node above them:
 * what a tree holds that is only there for the sake of `seeds`. A modal dialog
 * hides the page when nothing exposed lies outside this.
 */
export function withinOrAbove(
  nodes: ReadonlyMap<string, SemanticNode>,
  seeds: readonly SemanticNode[],
): Set<string> {
  const ids = new Set<string>();
  const stack = seeds.map((node) => node.id);
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (ids.has(id)) continue;
    ids.add(id);
    stack.push(...(nodes.get(id)?.childIds ?? []));
  }
  for (const seed of seeds) {
    let up = seed.parentId;
    while (up !== null && !ids.has(up)) {
      ids.add(up);
      up = nodes.get(up)?.parentId ?? null;
    }
  }
  return ids;
}
