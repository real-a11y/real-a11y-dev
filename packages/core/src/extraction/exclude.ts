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
import type {
  ExcludedSelector,
  ExtractionResult,
  SemanticNode,
  TreeSource,
} from "../types.js";
import type { ElementRefMap } from "../utils/element-ref.js";

import {
  safeMatches,
  safeOwnerDocument,
  safeQuerySelectorAll,
} from "./clobber-safe.js";
import { behindModalOf, modalsShown } from "./exclude-modal.js";
import { flatParentElement } from "./flat-tree.js";
import { isModal } from "./overlay-scope.js";

/** The option a whole read takes to leave parts of the page out. */
export interface ExcludeOption {
  /**
   * CSS selectors for what to leave out: every match in the root's document,
   * never inside a shadow root or a frame, goes with everything under it. The
   * tree's `source.exclude` says what was left out. A whole extraction only:
   * a partial one ignores it. Throws on a string that is not a selector.
   */
  exclude?: readonly string[];
}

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

/**
 * Whether a read from `root` has nothing to read, because `selectors` name
 * it or an element it is inside. `<html>` and `<body>` are the page, which a
 * list can empty but not hold.
 */
export function isLeftOut(
  root: Element,
  selectors: readonly string[] = [],
): boolean {
  if (selectors.length === 0 || safeMatches(root, "html, body")) return false;
  return isExcluded(root, exclusionOf(root, selectors).elements);
}

/**
 * Refuse a read from a `root` that `exclude` leaves nothing of, for the
 * helper `fn`. Its tree would be empty: an empty snapshot, and a page with
 * nothing on it to find fault with.
 */
export function requireRootKept(
  fn: string,
  root: Element,
  exclude: readonly string[] | undefined,
): void {
  if (!isLeftOut(root, exclude)) return;
  throw new TypeError(
    `${fn}: the root element is inside what exclude leaves out, so there is nothing to read.`,
  );
}

/**
 * Refuse `exclude` for a `tree` that was read with another list, for the
 * helper `fn`. A helper handed a tree can take nothing more out of it, and
 * one that used the tree as it came would look as if it had.
 */
export function requireSameExclude(
  fn: string,
  tree: ExtractionResult,
  exclude: readonly string[] | undefined,
): void {
  if (exclude === undefined) return;
  const read = (tree.source?.exclude ?? []).map((entry) => entry.selector);
  const same =
    read.length === exclude.length &&
    read.every((selector, index) => selector === exclude[index]);
  if (same) return;
  throw new TypeError(
    `${fn}: { exclude } needs a tree read with the same list. ` +
      "Pass the DOM root instead, or extract with { exclude }.",
  );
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

/** Take each of `elements` out of `nodes`, and say of each radio group that
 *  lost its one tab stop that it did. */
function cutElements(
  nodes: Map<string, SemanticNode>,
  elements: ReadonlySet<Element>,
  refs: ElementRefMap,
): void {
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
  // What the page showed of its modal dialogs, read before any of it goes.
  const shown = elements.size > 0 ? modalsShown(nodes, root, refs) : undefined;
  cutElements(nodes, elements, refs);
  const behindModal = shown && behindModalOf(shown, nodes, elements);
  return {
    exclude: matched,
    ...(behindModal === undefined ? {} : { behindModal }),
  };
}
