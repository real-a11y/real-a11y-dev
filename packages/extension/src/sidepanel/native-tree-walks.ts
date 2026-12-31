/**
 * The pure walks over a native tree that the tree view memoizes: the
 * controls index, the role-filter list, and the visible rows. Moved out of
 * `NativeTreeView.tsx` unchanged so the component stays within the size
 * budgets.
 */

import { indexControlLinks, type ControlLinkSource } from "@real-a11y-dev/core";

import type { NativeNode } from "../native/native-actions.js";

import type { FilteredListItem } from "./FilteredList.js";
import { toListItem } from "./native-rows.js";

/** The controls index of the tree, walked in pre-order from `rootId`. */
export function controlsIndexOf(
  nodes: Map<string, NativeNode>,
  rootId: string,
): ReturnType<typeof indexControlLinks> {
  const links: ControlLinkSource[] = [];
  const stack = rootId ? [rootId] : [];
  while (stack.length > 0) {
    const node = nodes.get(stack.pop()!);
    if (!node) continue;
    links.push({
      id: node.id,
      role: node.role,
      controls: (node.relations?.controls ?? []).filter((t) => nodes.has(t)),
      haspopup: node.properties?.["haspopup"],
      expanded: node.states?.["expanded"] === true,
      // A native tree holds only what Chromium exposes.
      hidden: false,
    });
    const children = node.childIds ?? [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
  }
  return indexControlLinks(links);
}

/** Every direct match under `walkRoot`, in document order. */
export function filteredListItems(
  nodes: Map<string, NativeNode>,
  walkRoot: string | null | undefined,
  directIds: ReadonlySet<string>,
  selects: (node: NativeNode) => boolean,
): FilteredListItem[] {
  const items: FilteredListItem[] = [];
  const stack = walkRoot ? [walkRoot] : [];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = nodes.get(id);
    if (!node) continue;
    if (directIds.has(id)) items.push(toListItem(node, selects(node)));
    const children = node.childIds ?? [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
  }
  return items;
}

/**
 * The rows showing, with each one's aria-posinset/aria-setsize. With a
 * filter on, `filterVisibleIds` holds the ids it leaves; `null` is no filter.
 */
export function visibleRows(
  nodes: Map<string, NativeNode>,
  walkRoot: string | null | undefined,
  expanded: ReadonlySet<string>,
  filterVisibleIds: ReadonlySet<string> | null,
): {
  visibleIds: string[];
  visiblePositions: Map<string, { posinset: number; setsize: number }>;
} {
  const ids: string[] = [];
  const positions = new Map<string, { posinset: number; setsize: number }>();
  function walk(id: string, posinset: number, setsize: number) {
    const node = nodes.get(id);
    if (!node) return;
    if (filterVisibleIds && !filterVisibleIds.has(id)) return;
    ids.push(id);
    positions.set(id, { posinset, setsize });
    if (expanded.has(id)) {
      const children = (node.childIds ?? []).filter(
        (childId) => !filterVisibleIds || filterVisibleIds.has(childId),
      );
      children.forEach((childId, i) => walk(childId, i + 1, children.length));
    }
  }
  if (walkRoot) walk(walkRoot, 1, 1);
  return { visibleIds: ids, visiblePositions: positions };
}
