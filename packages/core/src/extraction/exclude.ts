/**
 * Leaving parts of the page out of one whole extraction
 * (`ExtractDomTreeOptions.exclude`): a dev overlay, a chat widget, anything
 * on the page that is not the page's.
 *
 * The tree is extracted first and cut afterwards. What an excluded element
 * does to the rest of the page stays true whether or not it is shown: a
 * scroller holding its only tab stop is no stop itself, and a name computed
 * from it through `aria-labelledby` is the name assistive technology reads.
 * A radio group whose one tab stop went has none among the radios that stay.
 */

import { inTabOrder, radioStops } from "../query/tab-stops.js";
import type { ExcludedSelector, SemanticNode, TreeSource } from "../types.js";
import type { ElementRefMap } from "../utils/element-ref.js";

import { safeOwnerDocument, safeQuerySelectorAll } from "./clobber-safe.js";
import { flatParentElement } from "./flat-tree.js";
import { isModal } from "./overlay-scope.js";

/** What an `exclude` list names on the page. */
export interface Exclusion {
  /** Each selector with how many elements it matched, in the order given. */
  matched: ExcludedSelector[];
  /** Every element matched, by any of them. */
  elements: ReadonlySet<Element>;
}

/**
 * Resolve `selectors` in `root`'s document, as `querySelectorAll` does: never
 * inside a shadow root or a frame. One that matches nothing is no error,
 * since an overlay is often not there yet; one that is not a selector throws.
 */
export function exclusionOf(
  root: Element,
  selectors: readonly string[] = [],
): Exclusion {
  const elements = new Set<Element>();
  const matched = selectors.map((selector) => {
    let found: ArrayLike<Element>;
    try {
      found = safeQuerySelectorAll(safeOwnerDocument(root)!, selector);
    } catch {
      throw new Error(`Invalid exclude: "${selector}".`);
    }
    for (const element of Array.from(found)) elements.add(element);
    return { selector, elements: found.length };
  });
  return { matched, elements };
}

/** Is `element` one of `excluded`, or inside one in the flat tree, where a
 *  shadow root's content is inside its host? */
function isExcluded(element: Element, excluded: ReadonlySet<Element>): boolean {
  for (let el: Element | null = element; el; el = flatParentElement(el)) {
    if (excluded.has(el)) return true;
  }
  return false;
}

/** Take `node` out of `nodes`, with everything under it. */
function cutNode(nodes: Map<string, SemanticNode>, node: SemanticNode): void {
  const parent = node.parentId === null ? null : nodes.get(node.parentId);
  if (parent) {
    parent.childIds = parent.childIds.filter((child) => child !== node.id);
  }
  const stack = [node];
  while (stack.length > 0) {
    const gone = stack.pop()!;
    nodes.delete(gone.id);
    for (const child of gone.childIds) {
      const below = nodes.get(child);
      if (below) stack.push(below);
    }
  }
}

/**
 * Take every excluded element's node out of `nodes`, with everything under
 * it. Nothing is left when `root`, where the walk started, is one or sits
 * inside one. Returns what the tree's `source` says about it.
 */
export function cutExcluded(
  nodes: Map<string, SemanticNode>,
  root: Element,
  { elements, matched }: Exclusion,
  refs: ElementRefMap,
): Pick<TreeSource, "exclude" | "behindModal"> {
  if (matched.length === 0) return {};
  if (isExcluded(root, elements)) {
    nodes.clear();
    // The page is inert behind the dialog, left out of the tree or not.
    return {
      exclude: matched,
      ...(isModal(root) ? { behindModal: true } : {}),
    };
  }
  // Where Tab enters each radio group, settled before any of it goes.
  const held = radioStops(inTabOrder([...nodes.values()]));
  for (const element of elements) {
    const id = refs.findId(element);
    const node = id === undefined ? undefined : nodes.get(id);
    if (node) cutNode(nodes, node);
  }
  for (const { interaction } of nodes.values()) {
    const stop = held.get(interaction?.radioGroup ?? "");
    if (stop && !nodes.has(stop.id)) interaction!.radioStopLeftOut = true;
  }
  return { exclude: matched };
}
