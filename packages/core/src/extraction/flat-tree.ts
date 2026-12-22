/**
 * The FLAT tree: what the browser renders and what assistive tech reads.
 *
 * The light-DOM `children` of a shadow host are not what's on screen. A host
 * with an open shadow root renders its shadow tree instead, and each `<slot>`
 * in it renders the light-DOM nodes assigned to it (or its own fallback
 * content when nothing is assigned). Light children that no slot takes are not
 * rendered at all. Chromium builds its accessibility tree from this flat tree,
 * so an extractor that walks light DOM sees an empty `<skip-to-content>` where
 * the native tree has a button, and every web component (Lit, Shoelace,
 * design-system custom elements) extracts as a bare host.
 *
 * Closed shadow roots — including the UA ones behind `<video>` controls and
 * `<input>` internals — are unreachable from page script by design; their
 * hosts stay leaves, as before.
 *
 * Two closed UA roots still have to be modelled, because they decide what
 * renders: a `<details>`' (see {@link isClosedDetails}) and a `<textarea>`'s
 * (see {@link isTextarea}).
 */

import { isAriaHiddenValue } from "./aria-tokens.js";
import {
  safeAssignedSlot,
  safeChildNodes,
  safeChildren,
  safeGetAttribute,
  safeHidden,
  safeNodeType,
  safeOwnerDocument,
  safeParentElement,
  safeParentNode,
  safeQuerySelectorAll,
  safeRootNode,
  safeShadowRoot,
  safeTagName,
} from "./clobber-safe.js";
import type { IdScope } from "./clobber-safe.js";

const ELEMENT_NODE = 1;
const DOCUMENT_NODE = 9;
const DOCUMENT_FRAGMENT_NODE = 11;

function isSlot(node: Node): node is HTMLSlotElement {
  return (
    safeNodeType(node) === ELEMENT_NODE &&
    (node as Element).localName === "slot" &&
    typeof (node as HTMLSlotElement).assignedNodes === "function"
  );
}

/**
 * A hidden slot renders nothing THROUGH it — the whole distributed subtree
 * goes with it, wherever that content's own markup lives. The slot never
 * becomes a node of its own (it is transparent), so the walk cannot prune it
 * later; this is the one chance to drop the assignment.
 *
 * The conditions mirror `isSubtreeHidden` (plus `aria-hidden`, which the walk
 * applies separately) and they matter in both directions:
 *
 * - **`visibility:hidden` and `collapse` are NOT here**, for the same reason `isSubtreeHidden`
 *   omits it: visibility is inherited but not subtree-hiding, so an assigned
 *   child may set `visibility:visible` and render after all. Real browsers
 *   inherit through the flat tree, so a child that doesn't override it is
 *   hidden by its own computed style anyway.
 * - **`inert` IS here.** It hides its flat-tree subtree from AT and from the
 *   keyboard, and skipping the slot removes the only ancestor where the walk
 *   would have seen it.
 *
 * Duplicated rather than calling `isSubtreeHidden`, because `role-map`
 * imports this module — keep the two in step.
 */
function slotHidesItsAssignment(
  slot: HTMLSlotElement,
  keepAriaHidden = false,
): boolean {
  if (
    safeHidden(slot) ||
    slot.hasAttribute("inert") ||
    (!keepAriaHidden &&
      isAriaHiddenValue(safeGetAttribute(slot, "aria-hidden")))
  ) {
    return true;
  }
  const style =
    typeof getComputedStyle === "function" ? getComputedStyle(slot) : null;
  return style?.display === "none" || style?.contentVisibility === "hidden";
}

/**
 * What a slot renders, resolved one slot at a time so that each slot a node is
 * forwarded through is checked too (`assignedNodes({ flatten: true })` erases
 * them). Only the `aria-hidden` check is waived, as in {@link flatChildNodes}:
 * a `hidden`, `inert` or `display: none` slot on the way still renders nothing.
 */
function slotRendering(slot: HTMLSlotElement): Node[] {
  const assigned = slot.assignedNodes();
  const out: Node[] = [];
  for (const node of assigned.length > 0
    ? assigned
    : Array.from(safeChildNodes(slot))) {
    if (!isSlot(node)) out.push(node);
    else if (!slotHidesItsAssignment(node, true)) {
      out.push(...slotRendering(node));
    }
  }
  return out;
}

/**
 * A `<details>`' summary: its first `<summary>` child, even with other content
 * before it. A DOM child, not a flat-tree one, so a light-DOM summary slotted
 * into a shadow `<details>` is body like anything else slotted there, and
 * Chromium renders its default "Details" summary instead. A loop over the
 * children rather than `:scope > summary`, which jsdom's selector engine
 * misses inside a shadow root.
 */
function detailsSummary(details: Element): Element | null {
  for (const child of safeChildren(details)) {
    if (child.localName === "summary") return child;
  }
  return null;
}

/**
 * True if `node` is a closed `<details>`, which renders its summary alone. Its
 * UA shadow root has one slot for the summary and one for everything else, and
 * the second hides its assignment until the details opens: a hidden slot, like
 * those {@link slotHidesItsAssignment} drops, except that the slot is out of
 * reach and nothing on the body's own nodes says it is hidden. Chromium leaves
 * that body out of its accessibility tree, and Tab never reaches a control in
 * it.
 *
 * `open` decides, whatever the details' role: `role="none"` changes what it is,
 * not what renders. An author stylesheet can show a closed body through
 * `::details-content`, but no attribute changes when it does, so a live tree
 * could not follow it; this goes by `open`, which a MutationObserver sees.
 */
function isClosedDetails(node: Node): boolean {
  return (
    safeNodeType(node) === ELEMENT_NODE &&
    (node as Element).localName === "details" &&
    (node as HTMLDetailsElement).open === false
  );
}

/**
 * True if `node` is a `<textarea>`, which renders none of its children. Its UA
 * shadow root shows the field's current value and slots nothing, so its child
 * text — the markup DEFAULT value — is not page text: it goes stale once the
 * user types, and for a sensitive field (ADR-0001) it is the secret itself.
 * Chromium's accessibility tree has no node for it. The value reaches the tree
 * through `a11y.value` alone, classified first; no text walk may find it here.
 */
function isTextarea(node: Node): boolean {
  return (
    node.nodeType === ELEMENT_NODE && (node as Element).localName === "textarea"
  );
}

/**
 * Child nodes in the flat tree. A `<slot>` is transparent (it renders like
 * `display: contents`): it is replaced by its flattened assignment, which
 * already falls back to the slot's own children when nothing is assigned and
 * resolves slots nested through several hosts. A closed `<details>` has only
 * its summary (see {@link isClosedDetails}), and a `<textarea>` has none (see
 * {@link isTextarea}).
 *
 * A slot marked `aria-hidden` drops its assignment too, since every name and
 * text read through here must leave it out. The DOM walk passes
 * `keepAriaHiddenSlots` instead: Tab still reaches a control in one, so the
 * tree has to hold it (flagged hidden from AT by the walk).
 */
export function flatChildNodes(
  node: Node,
  { keepAriaHiddenSlots = false }: { keepAriaHiddenSlots?: boolean } = {},
): Node[] {
  if (isTextarea(node)) return [];
  if (isClosedDetails(node)) {
    const summary = detailsSummary(node as Element);
    return summary ? [summary] : [];
  }
  const shadow =
    safeNodeType(node) === ELEMENT_NODE
      ? safeShadowRoot(node as Element)
      : null;
  const out: Node[] = [];
  for (const child of safeChildNodes(shadow ?? node)) {
    if (isSlot(child)) {
      if (!slotHidesItsAssignment(child, keepAriaHiddenSlots)) {
        out.push(
          ...(keepAriaHiddenSlots
            ? slotRendering(child)
            : child.assignedNodes({ flatten: true })),
        );
      }
    } else out.push(child);
  }
  return out;
}

/**
 * True if `element` is rendered at all: every shadow host above it actually
 * distributes it through a slot, no closed `<details>` above it holds it in its
 * body, and no `<textarea>` holds it at all (only script can put one there).
 * An unrendered element must not act as an IDREF referrer — folding a
 * visible description target for a reference nobody can reach loses page
 * content.
 *
 * Climbs through the slot a node is assigned to, not straight to its host, so
 * a `<details>` in the shadow tree around that slot counts too. Every read on
 * the way up is clobber-safe: a `<form>` holding `<input name="parentElement">`
 * would otherwise send the climb round the form and that input forever.
 */
export function isRenderedInFlatTree(element: Element): boolean {
  let node: Element | null = element;
  while (node) {
    const parent: Element | null = safeParentElement(node);
    if (parent && safeShadowRoot(parent)) {
      node = safeAssignedSlot(node);
      if (!node) return false;
      continue;
    }
    if (parent) {
      if (isClosedDetails(parent) && detailsSummary(parent) !== node) {
        return false;
      }
      if (isTextarea(parent)) return false;
      node = parent;
      continue;
    }
    const root: Node = safeRootNode(node);
    node =
      root.nodeType === DOCUMENT_FRAGMENT_NODE
        ? ((root as ShadowRoot).host ?? null)
        : null;
  }
  return true;
}

/**
 * Element children in the flat tree.
 *
 * Kept by a clobber-safe type read: `<input name="nodeType">` makes a form's
 * `nodeType` that input, so a plain `n.nodeType === 1` took the form for no
 * element at all, and the walk dropped it with everything inside it.
 */
export function flatChildren(
  element: Element,
  options?: { keepAriaHiddenSlots?: boolean },
): Element[] {
  return flatChildNodes(element, options).filter(
    (n): n is Element => safeNodeType(n) === ELEMENT_NODE,
  );
}

/**
 * Parent in the flat tree: the slot a node is assigned to (skipped, since
 * slots are transparent), else the light parent, else — at the top of a
 * shadow tree — the host.
 *
 * Each read is clobber-safe: through a `<form>` whose control is named
 * `parentElement` or `assignedSlot`, a plain read cycles back to the form, and
 * every loop over ancestors would spin forever. One named `parentNode` would
 * end the climb at the top of a shadow root instead, short of the host.
 */
export function flatParent(element: Element): Element | null {
  // A slotted node's parent is its slot's parent; a forwarded slot recurses.
  const slot = safeAssignedSlot(element);
  if (slot) return flatParent(slot);
  const parent = flatParentElement(element);
  // Slot fallback content: skip the transparent slot.
  return parent && isSlot(parent) ? flatParent(parent) : parent;
}

/**
 * The parent in the flat tree with the `<slot>`s still in it — Chromium's
 * `FlatTreeTraversal::ParentElement`, which is what its role rules read. A
 * slotted node's parent is its slot, a shadow root's top-level node's parent
 * is the host. {@link flatParent} skips the slots instead, as a layout would.
 */
export function flatParentElement(element: Element): Element | null {
  const slot = safeAssignedSlot(element);
  if (slot) return slot;
  return safeParentElement(element) ?? shadowHostAbove(element);
}

/**
 * The element `element` is in, as the page is laid out: its slot, else its
 * parent, else the host of its shadow root, and `null` at the top.
 * `undefined` for one that is in nothing: a child of a shadow host that no
 * slot takes, or a slot's own content where something is slotted in its place.
 */
export function laidOutIn(element: Element): Element | null | undefined {
  const slot = safeAssignedSlot(element);
  if (slot) return slot;
  const parent = safeParentElement(element);
  if (!parent) return shadowHostAbove(element);
  if (safeShadowRoot(parent)) return undefined;
  if (isSlot(parent) && parent.assignedNodes().length > 0) return undefined;
  return parent;
}

/** The host of the shadow root `element` sits directly in, if it does. */
function shadowHostAbove(element: Element): Element | null {
  const parentNode = safeParentNode(element);
  return parentNode?.nodeType === DOCUMENT_FRAGMENT_NODE
    ? ((parentNode as ShadowRoot).host ?? null)
    : null;
}

/**
 * The element that renders `element`: the slot it is assigned to, else its
 * parent, else the host of its shadow root. Unlike {@link flatParent}, this
 * stops at slots, because a hidden slot hides everything it renders: a climb
 * asking whether an element is rendered has to see them.
 */
export function renderingParent(element: Element): Element | null {
  const slot = safeAssignedSlot(element);
  if (slot) return slot;
  const parentNode = safeParentNode(element);
  return (
    safeParentElement(element) ??
    (parentNode?.nodeType === DOCUMENT_FRAGMENT_NODE
      ? (parentNode as ShadowRoot).host
      : null)
  );
}

/**
 * The node IDREFs resolve against: the root of the element's own tree.
 * `aria-labelledby`, `aria-describedby`, `aria-owns`, `label[for]` and the
 * rest are scoped to it, since HTML's ids are unique per node tree: inside a
 * shadow root they look in that root, not the document, and in a tree that is
 * not in any document, such as a fixture a test built and never appended,
 * they look in that tree, whose root is an element. An element there that
 * carries the same id never names it, and the root itself is a candidate.
 * {@link safeGetElementById} resolves an id in any of the three.
 *
 * The root is read clobber-safely: on a `<form>` holding
 * `<input name="getRootNode">` the method is that input, so calling it throws
 * and the labelled form is dropped from the tree with everything inside it.
 * So is its `nodeType`: a document whose `<img name="nodeType">` shadows it
 * still reads as a document.
 */
export function idScope(element: Element): IdScope {
  const root = safeRootNode(element);
  const type = safeNodeType(root);
  return type === DOCUMENT_NODE ||
    type === DOCUMENT_FRAGMENT_NODE ||
    type === ELEMENT_NODE
    ? (root as IdScope)
    : safeOwnerDocument(element);
}

/**
 * `querySelectorAll` that also searches every open shadow root under `root`.
 * Used for the extraction-wide IDREF pre-pass, which has to see references
 * made from inside components. Like `querySelectorAll`, `root` itself is not
 * a candidate — only its descendants, light and shadow.
 */
export function deepQuerySelectorAll(
  root: Element,
  selector: string,
): Element[] {
  const out: Element[] = [];
  const visit = (scope: Element | ShadowRoot): void => {
    out.push(...safeQuerySelectorAll(scope, selector));
    for (const el of safeQuerySelectorAll(scope, "*")) {
      const shadow = safeShadowRoot(el);
      if (shadow) visit(shadow);
    }
  };
  const own = safeShadowRoot(root);
  if (own) visit(own);
  visit(root);
  return out;
}

/**
 * Whether any flat-tree ancestor is sectioning content (`article`, `aside`,
 * `nav` or `section`). Unlike the header/footer scope it excludes `main`: an
 * `<aside>` in `main` stays a landmark. Any such ancestor decides, even past a
 * `main`.
 */
export function hasSectioningAncestor(element: Element): boolean {
  const tags = ["article", "aside", "nav", "section"];
  let p = flatParent(element);
  while (p && !tags.includes(safeTagName(p))) p = flatParent(p);
  return p !== null;
}

/**
 * True if `element` is rendered through a slot marked `aria-hidden`, directly
 * or by way of a slot that forwards to it. The slot hides it from AT, though
 * no attribute on the element or its light-DOM ancestors says so.
 */
export function assignedThroughAriaHiddenSlot(element: Element): boolean {
  const seen = new Set<Element>();
  for (
    let slot = renderingSlot(element);
    slot && !seen.has(slot);
    slot = renderingSlot(slot)
  ) {
    seen.add(slot);
    if (isAriaHiddenValue(safeGetAttribute(slot, "aria-hidden"))) return true;
  }
  return false;
}

/** The slot that renders `element`: the one it is assigned to, else the one it is fallback content of. */
function renderingSlot(element: Element): HTMLSlotElement | null {
  const assigned = safeAssignedSlot(element);
  if (assigned) return assigned as HTMLSlotElement;
  const parent = safeParentElement(element);
  return parent && isSlot(parent) ? parent : null;
}

/**
 * True if an ancestor of `element` is rendered through an `aria-hidden` slot,
 * so a partial extraction starting below it still knows what the slot hides.
 */
export function inAriaHiddenSlotAbove(element: Element): boolean {
  const seen = new Set<Element>();
  for (
    let el = renderingParent(element);
    el && !seen.has(el);
    el = renderingParent(el)
  ) {
    seen.add(el);
    if (assignedThroughAriaHiddenSlot(el)) return true;
  }
  return false;
}
