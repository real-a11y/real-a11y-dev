/**
 * The locator algorithm, once — shared by both producers.
 *
 * A finding is only actionable if it says *where*. The DOM producer computes
 * that from a live `Element`; the native producer has no live element (it runs
 * in Node, over a CDP snapshot of the document), so it walks a different node
 * shape entirely. The rule for what a locator looks like is the same either
 * way, and it is fiddly enough — id shortcuts, `nth-of-type` disambiguation, a
 * depth cap — that two copies would drift.
 *
 * So the traversal is expressed once against a {@link CssPathAdapter}, and each
 * producer supplies the four accessors for its own node type.
 */

import {
  safeChildNodes,
  safeChildren,
  safeGetAttribute,
  safeNodeType,
  safeParentElement,
  safeParentNode,
  safeRootNode,
  safeTagName,
} from "../extraction/clobber-safe.js";

/** Valid enough to use as a bare `#id` selector without escaping. */
export const isValidCssId = (value: string | null | undefined): boolean =>
  typeof value === "string" && /^[A-Za-z][\w-]*$/.test(value);

/**
 * What joins a locator to the locator of the element it is reached through,
 * where no single `querySelector` can cross: an `<iframe>` and the document
 * it shows (`#checkout >>> body > form > button`), or a shadow host and its
 * shadow root (`#logo >>> a > img`). The segments chain, outermost first
 * (`#frame >>> x-card >>> button`). Without the prefix a path inside the
 * boundary reads as a path from the document, where it can match another
 * element, and, in a finding's fingerprint, share that element's identity.
 *
 * Which boundary a ` >>> ` crosses follows from the element before it: an
 * `<iframe>` can't host a shadow root, so a reader that resolves the prefix
 * steps into `contentDocument` for an `<iframe>` and `shadowRoot` for any
 * other element. (A closed shadow root has none to step into from page
 * script; the native producer reads it anyway, and locates it the same way.)
 */
export const LOCATOR_BOUNDARY = " >>> ";

/** How to read one node's shape, whatever "node" means to the caller. */
export interface CssPathAdapter<T> {
  /** Lowercased tag name. */
  tagName(node: T): string;
  /** Raw `id` attribute, or null. */
  id(node: T): string | null;
  /** Parent element, or null at the top. */
  parent(node: T): T | null;
  /** Element children of `node`, in document order (no text nodes). */
  children(node: T): T[];
  /**
   * True where the path must stop — the node is a boundary, never a segment.
   * The document element for both producers; also a shadow root or the document
   * itself for the native producer, whose walk sees node kinds a CSS path can't
   * cross. Stopping yields the path inside the boundary; emitting the
   * boundary would yield a selector that matches nothing. The caller puts the
   * locator of what it is reached through in front, after
   * {@link LOCATOR_BOUNDARY}.
   */
  isRoot(node: T): boolean;
  /**
   * Optional: where `node` sits among its same-tag siblings — 1-based `index`,
   * and how many same-tag siblings (itself included) its parent has. A caller
   * that has already seen every parent's children once can answer from a
   * precomputed record instead of {@link CssPathAdapter.children} being
   * filtered per segment, which is quadratic under one wide parent. Must agree
   * with what the scan would find; absent, the scan is used. Also asked of a
   * node with no {@link CssPathAdapter.parent} (the top of a shadow root,
   * where there is no element to scan), which is otherwise printed bare.
   */
  nthOfType?(node: T): { index: number; count: number } | undefined;
}

/** How many ancestor segments a path may carry before it stops being useful. */
const MAX_DEPTH = 6;

/**
 * Best-effort unique-ish CSS path: prefer an id, else an `nth-of-type` chain,
 * anchored on the nearest ancestor id if one turns up on the way out.
 */
export function buildCssPath<T>(node: T, dom: CssPathAdapter<T>): string {
  const ownId = dom.id(node);
  if (isValidCssId(ownId)) return `#${ownId}`;

  const parts: string[] = [];
  let cur: T | null = node;
  for (let depth = 0; cur && !dom.isRoot(cur) && depth < MAX_DEPTH; depth++) {
    const current: T = cur;
    const tag = dom.tagName(current);
    const parent = dom.parent(current);
    if (!parent) {
      // No parent element, but maybe a parent: the top of a shadow root,
      // where same-tag siblings still need telling apart.
      const top = dom.nthOfType?.(current);
      parts.unshift(
        top && top.count > 1 ? `${tag}:nth-of-type(${top.index})` : tag,
      );
      break;
    }
    let index: number;
    let count: number;
    const known = dom.nthOfType?.(current);
    if (known) {
      ({ index, count } = known);
    } else {
      const sameTag = dom
        .children(parent)
        .filter((child) => dom.tagName(child) === tag);
      index = sameTag.indexOf(current) + 1;
      count = sameTag.length;
    }
    parts.unshift(count > 1 ? `${tag}:nth-of-type(${index})` : tag);
    // An ancestor id anchors the path and ends the walk early — shorter and
    // more stable than continuing to the document element.
    const parentId = dom.id(parent);
    if (isValidCssId(parentId)) {
      parts.unshift(`#${parentId}`);
      return parts.join(" > ");
    }
    cur = parent;
  }
  return parts.join(" > ");
}

/**
 * Adapter for live DOM elements — what the in-page producer walks. `tagName`,
 * `parent` and `children` are clobber-safe: a `<form>` control named
 * `parentElement` walks the path round the form and that control, one named
 * `children` drops the form's `nth-of-type`, and one named `tagName` threw —
 * on the form itself, or on any path that counts it among its siblings.
 */
export const DOM_ELEMENT_ADAPTER: CssPathAdapter<Element> = {
  tagName: safeTagName,
  id: (el) => safeGetAttribute(el, "id"),
  parent: safeParentElement,
  children: safeChildren,
  isRoot: (el) => el === el.ownerDocument?.documentElement,
  // Only for an element at the top of a shadow root, whose parent is no
  // element: its place among the root's same-tag children, as the native
  // producer's walk counts it. Everywhere else the scan answers.
  nthOfType: (el) => {
    if (safeParentElement(el)) return undefined;
    const parent = safeParentNode(el) as Node | null;
    if (!parent || safeNodeType(parent) !== 11) return undefined;
    const tag = safeTagName(el);
    const kin = safeChildNodes(parent).filter(
      (n) => safeNodeType(n) === 1 && safeTagName(n as Element) === tag,
    );
    return { index: kin.indexOf(el) + 1, count: kin.length };
  },
};

/**
 * The locator of a live element: its {@link buildCssPath} path, after its
 * shadow host's locator and {@link LOCATOR_BOUNDARY} when it sits in a shadow
 * root, recursively. A path stops at the top of the shadow root it starts in,
 * so without the host it reads as a path from the document, where it matches
 * nothing or another element (`a` for a shadow root's unnamed link, matching
 * the page's named one). `dom` reads every element, hosts included.
 */
export function buildElementLocator(
  element: Element,
  dom: CssPathAdapter<Element> = DOM_ELEMENT_ADAPTER,
): string {
  const path = buildCssPath(element, dom);
  const root = safeRootNode(element);
  // A shadow root is the one DocumentFragment with a host; a detached
  // fragment's elements have none, and their path is all there is.
  const host =
    safeNodeType(root) === 11 ? (root as Partial<ShadowRoot>).host : undefined;
  if (!host) return path;
  return `${buildElementLocator(host, dom)}${LOCATOR_BOUNDARY}${path}`;
}
