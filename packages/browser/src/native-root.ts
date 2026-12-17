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

/** Chromium's answer to `DOM.querySelector` and `DOM.querySelectorAll` for a
 *  selector it can't parse. */
export const SELECTOR_ERROR = "DOM Error while querying";

/** Why a root selector names no element to scope a native read to. */
export type NativeRootRefusal = "invalid" | "no-match" | "changed" | "excluded";

const REFUSALS: Record<NativeRootRefusal, (selector: string) => string> = {
  invalid: (selector) => `Invalid rootSelector: "${selector}".`,
  "no-match": (selector) =>
    `rootSelector "${selector}" matched no element on the page.`,
  changed: (selector) =>
    `rootSelector "${selector}" named a different element by the end of the read: the page is still changing.`,
  excluded: (selector) =>
    `rootSelector "${selector}" names an element inside what exclude leaves out.`,
};

/**
 * A root selector that names no element to scope a native read to: it is
 * not a CSS selector, nothing on the page matches it, what it matches kept
 * changing while the page was read, or it is part of what the same read was
 * asked to leave out. All but `changed` are worded as `BrowserSession`'s
 * in-page reads word them; a surface with wording of its own reads `reason`
 * and `selector`.
 */
export class NativeRootError extends Error {
  readonly reason: NativeRootRefusal;
  readonly selector: string;

  constructor(reason: NativeRootRefusal, selector: string) {
    super(REFUSALS[reason](selector));
    this.name = "NativeRootError";
    this.reason = reason;
    this.selector = selector;
  }
}

/** The element a root selector matched. */
export interface NativeRootMatch {
  backendNodeId: number;
  /** A `<body>` or an `<html>` element. The document's own is the whole
   *  document ({@link isDocumentRoot}), read as it always was, with no cut
   *  and no `source.root`. */
  wholeDocument: boolean;
}

/**
 * The element `selector` names in the page's own document.
 *
 * `documentNodeId` is the node id of a document this session already knows
 * (the DOM walk's, which is what makes its node ids known to the session);
 * without one the document is asked for here.
 *
 * Throws {@link NativeRootError} for a selector Chromium can't parse or one
 * that matches nothing. A selector that matches nothing never falls back to
 * the whole page: a typo would then pass every assertion while looking as if
 * it had checked one region.
 */
export async function matchNativeRoot(
  client: Pick<CDPSession, "send">,
  selector: string,
  documentNodeId?: number,
): Promise<NativeRootMatch> {
  const nodeId =
    documentNodeId ??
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
  return {
    backendNodeId: node.backendNodeId,
    wholeDocument: tag === "body" || tag === "html",
  };
}

/**
 * Whether element `backendNodeId` is `document`'s own `<html>` or `<body>`,
 * in the document as the DOM walk recorded it. A page can make a second
 * `<body>` element anywhere (`createElement("body")`), and a root that names
 * one is scoped like any other element: its tag alone doesn't make it the
 * page. True as well when the walk recorded no `<html>` to compare with,
 * where the tag is all there is to go on.
 */
export function isDocumentRoot(
  document: DomNode,
  backendNodeId: number,
): boolean {
  const html = (document.children ?? []).find((node) => node.nodeType === 1);
  if (!html) return true;
  if (html.backendNodeId === backendNodeId) return true;
  const body = (html.children ?? []).find(
    (node) => node.nodeName?.toLowerCase() === "body",
  );
  return body?.backendNodeId === backendNodeId;
}

/**
 * The backend ids of every DOM node inside element `backendNodeId` of
 * `document`, the document as the DOM walk recorded it: its children, its
 * shadow roots' and its pseudo-elements, all the way down. Not a frame's
 * document, which is a document of its own, read and placed under its
 * `<iframe>`'s row. Empty for an element the walk didn't record.
 *
 * What a scoped read falls back on for an element Chromium's tree has no
 * node for (`NativeRoot.within`).
 */
export function domNodesWithin(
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
