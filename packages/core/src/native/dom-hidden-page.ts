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

import {
  attributeOf,
  walkDocument,
  type DomChoiceNode,
} from "./dom-choice-targets.js";
import { markupRole } from "./markup-role.js";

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
 * nothing, one a slot holds for want of anything slotted gives way to what is,
 * and one in a frame is in the frame's page, so none of them counts.
 *
 * One the page doesn't render for another reason (`display: none`, whitespace
 * slotted over it) does, and so does an `<h1>` that a list around it makes a
 * list item: this walk can't tell, and a check said not to have run is a
 * smaller miss than an absence claimed wrongly.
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
      const node = elements.get(at)?.node;
      if (isReplaced(node, elements.get(above.get(at) ?? -1)?.node)) {
        return false;
      }
      hidden ||= hidesContent(node);
      top = at;
    }
    return hidden && top === page?.backendNodeId;
  };
  return [...elements].some(
    ([id, { node, scope }]) =>
      isH1OrMain(node, (ref) => scope.has(ref)) && isHidden(id),
  );
}

/** `node` is what `holder`, a `<slot>`, shows when nothing is slotted into it,
 *  and something is. */
function isReplaced(
  node: DomChoiceNode | undefined,
  holder: DomChoiceNode | undefined,
): boolean {
  if (!holder?.distributedNodes?.length) return false;
  // eslint-disable-next-line no-restricted-properties -- a field of CDP's plain object, not the element's: nothing on the page shadows it
  return node?.assignedSlot?.backendNodeId !== holder.backendNodeId;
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
function isH1OrMain(
  node: DomChoiceNode,
  hasId: (id: string) => boolean,
): boolean {
  const tag = (node.localName ?? node.nodeName ?? "").toLowerCase();
  const role = markupRole((name) => attributeOf(node, name), hasId);
  if ((role ?? tag) === "main") return true;
  return (
    (role ?? "heading") === "heading" &&
    headingLevel(tag, role, attributeOf(node, "aria-level")) === 1
  );
}
