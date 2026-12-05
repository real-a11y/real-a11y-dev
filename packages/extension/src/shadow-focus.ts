/// <reference types="chrome" />

// Reads of the page's DOM that see through shadow roots, closed ones too, and
// survive the page clobbering `shadowRoot` or `activeElement`.

/** The element an event happened on. `e.target` is retargeted to the
 *  outermost shadow host, and `composedPath()[0]` reaches into open roots
 *  only. */
export function composedTarget(e: Event): Element | null {
  const first = e.composedPath()[0] ?? e.target;
  return first instanceof Element ? first : null;
}

/** The element focus landed on, inside closed shadow roots too. */
export function deepFocusTarget(e: Event): Element | null {
  return focusedWithin(composedTarget(e));
}

/** `el`'s author shadow root, open or closed — only
 *  `chrome.dom.openOrClosedShadowRoot` sees a closed one. */
export function authorShadowRoot(el: Element): ShadowRoot | null {
  if (!(el instanceof HTMLElement)) return null;
  return chrome.dom?.openOrClosedShadowRoot
    ? chrome.dom.openOrClosedShadowRoot(el)
    : openShadowRoot(el);
}

/** `el.shadowRoot`, read past a `<form>` control named `shadowRoot`. */
const shadowRootGetter = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "shadowRoot",
)?.get;
function openShadowRoot(el: Element): ShadowRoot | null {
  const root: unknown = shadowRootGetter ? shadowRootGetter.call(el) : null;
  return root instanceof ShadowRoot ? root : null;
}

/** `el`, or the element focused inside its shadow root, and so on down. A
 *  closed root's own `activeElement` says which of its elements has focus,
 *  where nothing outside it can. */
function focusedWithin(el: Element | null): Element | null {
  for (let depth = 0; el && depth < 32; depth++) {
    const inner = authorShadowRoot(el)?.activeElement;
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

/** The node at the root of `node`'s tree: a shadow root, or the document. */
export const rootNodeOf = (node: Node): Node =>
  Node.prototype.getRootNode.call(node);

/** Where focus is now, inside shadow roots too. Read clobber-safely: a named
 *  `<img>` or `<form>` called `activeElement` shadows the document's own. */
export function deepActiveElement(): Element | null {
  const get = Object.getOwnPropertyDescriptor(
    Document.prototype,
    "activeElement",
  )?.get;
  const active: unknown = get ? get.call(document) : document.activeElement;
  return focusedWithin(active instanceof Element ? active : null);
}
