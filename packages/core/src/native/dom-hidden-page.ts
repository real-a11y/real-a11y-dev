/**
 * Whether a document holds a page that assistive technology can't reach.
 * Chromium's tree has nothing to say it by: content under `inert` or
 * `aria-hidden` leaves no node there at all. The walk of the document a native
 * read already makes does (`DOM.getDocument`, `depth: -1, pierce: true`).
 *
 * Pure. No transport.
 */

import { isAriaHiddenValue } from "../extraction/aria-tokens.js";
import { headingLevel } from "../extraction/heading-level.js";
import { roleSettledByMarkup } from "../extraction/role-map.js";

import {
  attributeOf,
  walkDocument,
  type DomChoiceNode,
} from "./dom-choice-targets.js";

/**
 * Whether the document under `root` has an `<h1>` or a `<main>` that `inert`
 * or `aria-hidden` hides, as an app hides its page behind its own dialog. One
 * in an element to `skip` is not the page's.
 *
 * The attribute alone says nothing: an icon has it, and so does the backdrop
 * beside a dialog. Those two are what a read of a hidden page can't say it
 * lacks, and a page that hides neither has neither, dialog or not.
 *
 * "In" is the flat tree's, as Chromium lays the page out: a slotted element is
 * in its `<slot>`, so an inert one hides it. One that no slot takes is in
 * nothing and one in a frame is in the frame's page, so neither counts.
 */
export function domHidesPage(
  root: DomChoiceNode,
  skip: (backendNodeId: number) => boolean,
): boolean {
  const { elements, above } = walkDocument(root);
  const page = root.children?.find((child) => child.nodeType === 1);
  const isHidden = (id: number): boolean => {
    let hidden = false;
    let top = id;
    for (
      let at: number | undefined = id;
      at !== undefined;
      at = above.get(at)
    ) {
      if (skip(at)) return false;
      hidden ||= hidesContent(elements.get(at)?.node);
      top = at;
    }
    return hidden && top === page?.backendNodeId;
  };
  return [...elements].some(
    ([id, { node }]) => isH1OrMain(node) && isHidden(id),
  );
}

/** The element takes all it holds out of the accessibility tree. */
function hidesContent(node: DomChoiceNode | undefined): boolean {
  return (
    node !== undefined &&
    (attributeOf(node, "inert") !== undefined ||
      isAriaHiddenValue(attributeOf(node, "aria-hidden")))
  );
}

/** The element's markup makes it a level 1 heading or a main landmark. */
function isH1OrMain(node: DomChoiceNode): boolean {
  const tag = (node.localName ?? node.nodeName ?? "").toLowerCase();
  const role = roleSettledByMarkup(attributeOf(node, "role"));
  if ((role ?? tag) === "main") return true;
  return (
    (role ?? "heading") === "heading" &&
    headingLevel(tag, role, attributeOf(node, "aria-level")) === 1
  );
}
