/**
 * Keyboard-focusable scrollers. Since Chromium 130 a scroll container that
 * overflows and holds no tab stop of its own is itself a Tab stop, so a
 * keyboard user can scroll it. The rule, pinned on Chromium 157:
 *
 *   1. On at least one axis its computed `overflow` is `auto` or `scroll` and
 *      its content overflows (`scrollHeight > clientHeight`, or the same
 *      across).
 *   2. It has no `tabindex` of its own: `0` already makes it a stop, a
 *      negative one keeps it out.
 *   3. No descendant in the flat tree (shadow roots included) is itself a
 *      stop. A nested scroller that qualifies counts; something focusable only
 *      from script, disabled, `visibility: hidden` or `inert` does not.
 *
 * The first rule reads layout, so it is decided at extraction time and only
 * for the few elements whose `overflow` can scroll. jsdom has no layout
 * (`scrollHeight` is 0), so no scroller qualifies there. Overflow can change
 * with no DOM mutation (a resize, an image loading), and the live extractor
 * re-reads only on mutation, so the answer can be stale until the next one.
 * A re-read of a subtree does not revisit the scroller above it either, so a
 * stop added or removed inside one shows on the scroller at the next full read.
 *
 * A descendant counts when it is in the tab sequence: focusable, `tabindex` not
 * negative, and exposed to AT. A focusable `aria-hidden` control is outside the
 * sequence today (a separate known gap), so it does not count here either.
 *
 * Like a frame, a scroller is a stop for the tab sequence only:
 * `isFocusable()` keeps its answer, and so do states and roles.
 */

import type { SemanticNode } from "../types.js";
import type { ElementRefMap } from "../utils/element-ref.js";

import { safeGetAttribute, safeParentElement } from "./clobber-safe.js";
import { parseTabindex } from "./focusability.js";
import { getCachedComputedStyle, type StyleCache } from "./role-map.js";
import { isOwnVisibilityHidden } from "./visibility.js";

const SCROLLING = new Set(["auto", "scroll"]);

/** Rules 1 and 2: an element that scrolls, overflows and has no `tabindex`. */
export function overflowsAsScroller(
  element: Element,
  style: Pick<CSSStyleDeclaration, "overflowX" | "overflowY"> | null,
): boolean {
  if (!style) return false;
  const x = SCROLLING.has(style.overflowX);
  const y = SCROLLING.has(style.overflowY);
  if (!x && !y) return false;
  // The viewport's scroller is not a stop of its own.
  if (element.localName === "html" || element.localName === "body") {
    return false;
  }
  if (safeGetAttribute(element, "tabindex") !== null) return false;
  // Layout is read only here, for an element that can scroll at all.
  return (
    (y && element.scrollHeight > element.clientHeight) ||
    (x && element.scrollWidth > element.clientWidth)
  );
}

/** Whether the node `id` is a tab stop that Chromium would press through. */
function isStopBelow(
  nodes: Map<string, SemanticNode>,
  id: string,
  styleCache: StyleCache,
  refs: ElementRefMap,
): boolean {
  const node = nodes.get(id);
  if (!node) return false;
  if (node.interaction?.isFocusable && node.a11y.isExposedToAT) {
    const ti = parseTabindex(node.dom?.attributes?.tabindex);
    if ((ti === null || ti >= 0) && isReachable(id, styleCache, refs))
      return true;
  }
  return node.childIds.some((child) =>
    isStopBelow(nodes, child, styleCache, refs),
  );
}

/** Not `visibility: hidden` and not `inert`, which the node records do not say. */
function isReachable(
  id: string,
  styleCache: StyleCache,
  refs: ElementRefMap,
): boolean {
  const el = refs.get(id);
  if (!el) return true;
  if (isOwnVisibilityHidden(el, getCachedComputedStyle(el, styleCache))) {
    return false;
  }
  for (let e: Element | null = el; e; e = safeParentElement(e)) {
    if (safeGetAttribute(e, "inert") !== null) return false;
  }
  return true;
}

/**
 * Called once a node's children are walked: makes the node a stop when it is a
 * qualifying scroller holding none. Sets the `interaction` facet only, with a
 * `focus` action so the a11y view keeps the otherwise unnamed generic.
 */
export function markScrollerStop(
  element: Element,
  node: SemanticNode,
  nodes: Map<string, SemanticNode>,
  { styleCache, refs }: { styleCache: StyleCache; refs: ElementRefMap },
): void {
  const interaction = node.interaction;
  if (!interaction || interaction.isFocusable) return;
  if (
    !overflowsAsScroller(element, getCachedComputedStyle(element, styleCache))
  ) {
    return;
  }
  if (node.childIds.some((id) => isStopBelow(nodes, id, styleCache, refs)))
    return;
  interaction.isFocusable = true;
  if (!interaction.actions.includes("focus")) {
    interaction.actions = [...interaction.actions, "focus"];
  }
  interaction.isInteractive = true;
}
