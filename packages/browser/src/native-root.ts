/**
 * Resolving the root selector of a scoped native read to an element, over
 * the same CDP session the tree is read through. `native-scope.ts` cuts the
 * tree at what this finds.
 *
 * `DOM.querySelector` runs in the browser, not in the page, so nothing the
 * page defines can stand in for it (an `<img name="querySelector">` is
 * `document.querySelector` to page script). It matches what
 * `document.querySelector` matches: the first element, in document order, of
 * the page's own document. It doesn't look into a shadow root or a frame, so
 * a selector for an element inside one matches nothing, as with the DOM
 * producer.
 */

import type { CDPSession } from "playwright";

import type { DomNode } from "./dom-document.js";
import type { NativeRoot } from "./native-scope.js";

/** Chromium's answer to `DOM.querySelector` for a selector it can't parse. */
const SELECTOR_ERROR = "DOM Error while querying";

/**
 * A root selector that names no element to scope a native read to: it is
 * not a CSS selector, or nothing on the page matches it. Worded as
 * `BrowserSession`'s in-page reads word the same two refusals; a surface
 * with wording of its own reads `reason` and `selector`.
 */
export class NativeRootError extends Error {
  readonly reason: "invalid" | "no-match";
  readonly selector: string;

  constructor(reason: "invalid" | "no-match", selector: string) {
    super(
      reason === "invalid"
        ? `Invalid rootSelector: "${selector}".`
        : `rootSelector "${selector}" matched no element on the page.`,
    );
    this.name = "NativeRootError";
    this.reason = reason;
    this.selector = selector;
  }
}

/**
 * The element `selector` names, or `undefined` when that is the page's
 * `<body>` or `<html>`: the whole document, which is read as it always was,
 * with no cut and no `source.root`.
 *
 * `document` is the document as the DOM walk of this read recorded it
 * (`enrichFromDom`), which is what makes its node ids known to the session;
 * one with no node id (a recorded walk) is asked for here. The element's
 * `within` comes from the same walk.
 *
 * Throws {@link NativeRootError} for a selector Chromium can't parse or one
 * that matches nothing. A selector that matches nothing never falls back to
 * the whole page: a typo would then pass every assertion while looking as if
 * it had checked one region.
 */
export async function resolveNativeRoot(
  client: Pick<CDPSession, "send">,
  document: DomNode,
  selector: string,
): Promise<NativeRoot | undefined> {
  const nodeId =
    document.nodeId ??
    (
      (await client.send("DOM.getDocument", { depth: 0 })) as {
        root: { nodeId: number };
      }
    ).root.nodeId;
  let matched: number;
  try {
    ({ nodeId: matched } = (await client.send("DOM.querySelector", {
      nodeId,
      selector,
    })) as { nodeId: number });
  } catch (error) {
    if (error instanceof Error && error.message.includes(SELECTOR_ERROR)) {
      throw new NativeRootError("invalid", selector);
    }
    throw error;
  }
  // Chromium answers a selector that matches nothing with node id 0.
  if (!matched) throw new NativeRootError("no-match", selector);
  const { node } = (await client.send("DOM.describeNode", {
    nodeId: matched,
  })) as {
    node: { backendNodeId: number; localName?: string; nodeName?: string };
  };
  const tag = (node.localName || node.nodeName || "").toLowerCase();
  if (tag === "body" || tag === "html") return undefined;
  return {
    backendNodeId: node.backendNodeId,
    selector,
    within: domNodesWithin(document, node.backendNodeId),
  };
}

/**
 * The backend ids of every DOM node inside element `backendNodeId` of
 * `document`: its children, its shadow roots' and its pseudo-elements, all
 * the way down. Not a frame's document, which is a document of its own, read
 * and placed under its `<iframe>`'s row. Empty for an element the walk
 * didn't record (one added since).
 */
function domNodesWithin(
  document: DomNode,
  backendNodeId: number,
): ReadonlySet<number> {
  const within = new Set<number>();
  // `querySelector` matches in the document's own tree, so the element is
  // found through `children` alone.
  let element: DomNode | undefined;
  const search = [document];
  while (search.length > 0 && !element) {
    const node = search.pop()!;
    if (node.backendNodeId === backendNodeId) element = node;
    else for (const child of node.children ?? []) search.push(child);
  }
  // One at a time: an element can hold more children than a call takes
  // arguments.
  const stack: DomNode[] = [];
  const pushBelow = (node: DomNode): void => {
    for (const child of node.children ?? []) stack.push(child);
    for (const shadowRoot of node.shadowRoots ?? []) stack.push(shadowRoot);
    for (const pseudo of node.pseudoElements ?? []) stack.push(pseudo);
  };
  if (element) pushBelow(element);
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (typeof node.backendNodeId === "number") within.add(node.backendNodeId);
    pushBelow(node);
  }
  return within;
}
