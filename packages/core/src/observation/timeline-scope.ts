// Where the timeline recorder looks: which elements its root holds, and the
// live regions among them, across open shadow roots and slots. Kept apart
// from the recorder, which decides what a change to them means.

import { safeNodeType, safeShadowRoot } from "../extraction/clobber-safe.js";
import { renderingParent } from "../extraction/flat-tree.js";

import {
  holds,
  regionLevel,
  renderedIn,
  rendersIn,
} from "./timeline-regions.js";

/**
 * The recorder's root, and the regions it holds.
 *
 * @internal For the timeline recorder. Not a stability promise.
 */
export class RootScope {
  // Through the prototype, read here, not at module scope, as the recorder
  // reads its own: `<img name="createTreeWalker">` shadows the document's,
  // and plain Node has no DOM to read at import.
  private readonly createTreeWalker = Document.prototype.createTreeWalker;

  constructor(
    private readonly root: Element,
    private readonly doc: Document,
  ) {}

  /** Is `element` the root, or rendered inside it? */
  inRoot(element: Element): boolean {
    return rendersIn(this.root, element);
  }

  /**
   * Every region rendering `node`, nearest first, if the root holds it:
   * regions switched off as well, and the regions around a region. A change
   * under an `aria-live` inside a region is still the region's change,
   * though it announces nothing for the text that change shows
   * ({@link gains}).
   */
  regionsHolding(node: Node): Element[] {
    const found: Element[] = [];
    // Text a slot renders belongs to the regions around the slot.
    let el =
      safeNodeType(node) === Node.ELEMENT_NODE
        ? (node as Element)
        : renderedIn(node);
    for (; el; el = renderingParent(el)) {
      if (regionLevel(el) !== null) found.push(el);
      if (el === this.root) return found;
    }
    return [];
  }

  /** Every region in `element`'s subtree that the root holds, open shadow
   *  trees included, and those switched off. */
  regionsWithin(element: Element): Element[] {
    let scope: Element | null = null;
    if (this.inRoot(element)) scope = element;
    else if (holds(element, this.root)) scope = this.root;
    const found: Element[] = [];
    if (scope) {
      this.eachElement(scope, (el) => {
        if (regionLevel(el) !== null) found.push(el);
      });
    }
    return found;
  }

  /** `start`, if an element, and every element under it, into open shadow
   *  roots. */
  eachElement(start: Node, each: (el: Element) => void): void {
    const walker = this.createTreeWalker.call(
      this.doc,
      start,
      NodeFilter.SHOW_ELEMENT,
    );
    let n: Node | null =
      safeNodeType(start) === Node.ELEMENT_NODE ? start : walker.nextNode();
    for (; n; n = walker.nextNode()) {
      each(n as Element);
      const shadow = this.shadowOf(n);
      if (shadow) this.eachElement(shadow, each);
    }
  }

  /** `node`'s open shadow root, if it is an element with one. */
  shadowOf(node: Node): ShadowRoot | null {
    return safeNodeType(node) === Node.ELEMENT_NODE
      ? safeShadowRoot(node as Element)
      : null;
  }
}
