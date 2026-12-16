/**
 * Leaving parts of the page out of a native tree: what the caller's `exclude`
 * selectors match (`NativeReadOptions.exclude`), and always this project's
 * own panels, which the in-page walk skips too (`PANEL_HOST_ATTRIBUTE`).
 *
 * As with a scoped read (`native-scope.ts`), the whole page is read and
 * classified first and the rows are taken away last, so every row left is the
 * one the whole tree has: an excluded subtree changes nothing about how the
 * rest is named, or about what is withheld from it (ADR-0001).
 *
 * "Inside" is the DOM here, not Chromium's tree: a selector names elements,
 * and a widget's markup is what its author wrapped. So an element the widget
 * only points at with `aria-owns` stays, under the nearest row still there,
 * and one the page owns out of the widget goes. A frame goes with its
 * `<iframe>`.
 */

import {
  nativeAncestry,
  type ExcludedSelector,
  type RawAXNameNode as RawAXNode,
  type SemanticNode,
} from "@real-a11y-dev/core";
import type { CDPSession } from "playwright";

import type { DomNode } from "./dom-document.js";
import { SELECTOR_ERROR } from "./native-root.js";
import { cutTextRuns } from "./native-scope-text.js";
import type { NativeDomInfo } from "./native-sensitivity.js";

/** What an `exclude` list left out of one read. */
export interface NativeExclude {
  /** Each selector and how many elements it matched, for `source.exclude`. */
  matched: readonly ExcludedSelector[];
  /** The backend ids of every DOM node at or inside a match, in the page's
   *  own document. */
  ids: ReadonlySet<number>;
}

/** An `exclude` entry Chromium can't parse as a CSS selector. Worded as the
 *  in-page reads word it. */
export class NativeExcludeError extends Error {
  readonly selector: string;

  constructor(selector: string) {
    super(`Invalid exclude: "${selector}".`);
    this.name = "NativeExcludeError";
    this.selector = selector;
  }
}

/**
 * The backend ids of the elements each of `selectors` matches in the page's
 * own document, as `document.querySelectorAll` finds them: never inside a
 * shadow root or a frame. One that matches nothing is an empty list.
 *
 * `document` is the document as this session's DOM walk recorded it, whose
 * node ids it knows; without one the document is asked for here.
 */
export async function matchExcluded(
  client: Pick<CDPSession, "send">,
  selectors: readonly string[],
  document?: DomNode,
): Promise<number[][]> {
  if (selectors.length === 0) return [];
  const root =
    document ??
    ((await client.send("DOM.getDocument", { depth: 0 })) as { root: DomNode })
      .root;
  const known = backendIdsByNodeId(root);
  const backendIdOf = async (nodeId: number): Promise<number> => {
    const id = known.get(nodeId);
    if (id !== undefined) return id;
    const { node } = (await client.send("DOM.describeNode", {
      nodeId,
    })) as { node: { backendNodeId: number } };
    return node.backendNodeId;
  };
  const matches: number[][] = [];
  for (const selector of selectors) {
    let nodeIds: number[];
    try {
      ({ nodeIds } = (await client.send("DOM.querySelectorAll", {
        nodeId: root.nodeId!,
        selector,
      })) as { nodeIds: number[] });
    } catch (error) {
      if (error instanceof Error && error.message.includes(SELECTOR_ERROR)) {
        throw new NativeExcludeError(selector);
      }
      throw error;
    }
    matches.push(await Promise.all(nodeIds.map(backendIdOf)));
  }
  return matches;
}

/** The backend id of each node `querySelectorAll` can answer with. */
function backendIdsByNodeId(document: DomNode): Map<number, number> {
  const ids = new Map<number, number>();
  const stack = [document];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.nodeId !== undefined && node.backendNodeId !== undefined) {
      ids.set(node.nodeId, node.backendNodeId);
    }
    for (const child of node.children ?? []) stack.push(child);
  }
  return ids;
}

/**
 * What `selectors` leave out of a read whose accessibility tree was taken
 * between two matches, `before` it and `after` the DOM walk. An element the
 * page replaced in that time is still in the tree under its old id, so both
 * matches count for what goes. The number reported is the larger of the two,
 * which says neither `0` for something left out nor counts a replaced element
 * twice.
 */
export function nativeExclude(
  selectors: readonly string[],
  before: readonly (readonly number[])[],
  after: readonly (readonly number[])[],
  document: DomNode,
): NativeExclude {
  const roots = new Set([...before, ...after].flat());
  return {
    matched: selectors.map((selector, i) => ({
      selector,
      elements: Math.max(before[i].length, after[i].length),
    })),
    ids: new Set([...roots, ...nodesUnder(document, roots)]),
  };
}

/** The backend ids of every DOM node at or inside one of `roots`: children,
 *  shadow roots and pseudo-elements. Not a frame's document, whose rows go
 *  with the `<iframe>`'s. */
function nodesUnder(
  document: DomNode,
  roots: ReadonlySet<number>,
): Set<number> {
  const ids = new Set<number>();
  const stack = [{ node: document, inside: false }];
  while (stack.length > 0) {
    const { node, inside: above } = stack.pop()!;
    const id = node.backendNodeId;
    const inside = above || (id !== undefined && roots.has(id));
    if (inside && id !== undefined) ids.add(id);
    for (const child of node.children ?? []) {
      stack.push({ node: child, inside });
    }
    for (const sub of node.shadowRoots ?? []) stack.push({ node: sub, inside });
    for (const pseudo of node.pseudoElements ?? []) {
      stack.push({ node: pseudo, inside });
    }
  }
  return ids;
}

/** One document of a native tree, as `native-tree.ts` assembled it. */
interface TreeDocument {
  prepared: { nodes: readonly RawAXNode[] };
  enrichment: ReadonlyMap<number, NativeDomInfo>;
  /** Empty for a document in the page's own process. */
  suffix: string;
}

/** What {@link leaveOutRows} reads besides the rows. */
export interface LeaveOutInput<D extends TreeDocument> {
  exclude: NativeExclude | undefined;
  /** The element the tree is scoped to, if any. A tree asked for from inside
   *  a panel is a tree of that panel, and keeps it. */
  root: number | undefined;
  /** The page's own document first, then each frame's. */
  documents: readonly D[];
  /** The raw node a row came from, and its document. */
  sourceOf: (rowId: string) => { raw: RawAXNode; document: D } | undefined;
  /** A document's raw nodes by their own id. */
  rawById: (document: D) => ReadonlyMap<string, RawAXNode>;
  idOf: (raw: RawAXNode) => string;
}

/**
 * `nodes`, the finished rows of a native tree (parents wired), without the
 * ones left out. What is left keeps its order. A row whose parent went hangs
 * from the nearest one still there, or is a root.
 *
 * `behindModal` is core's `TreeSource.behindModal`: before the cut, the whole
 * tree was an open modal dialog, and no such dialog is left after it.
 * `focusLeftOut` is its namesake: the focused row went.
 */
export function leaveOutRows<D extends TreeDocument>(
  nodes: Map<string, SemanticNode>,
  input: LeaveOutInput<D>,
): LeftOut {
  const isOut = leftOutTest(input);
  if (!isOut) return { nodes, behindModal: false, focusLeftOut: false };
  const { sourceOf, documents, idOf } = input;
  const roots = [...nodes.values()].filter((node) => node.parentId === null);
  const isModal = (row: SemanticNode): boolean =>
    (row.a11y.role === "dialog" || row.a11y.role === "alertdialog") &&
    row.a11y.states["modal"] === true &&
    // A dialog in a frame hides that frame's page, not this one.
    sourceOf(row.id)?.document === documents[0];
  // Every row is a modal dialog's, or above one.
  const onlyModal = (row: SemanticNode): boolean =>
    isModal(row) ||
    (row.childIds.length > 0 &&
      row.childIds.every((id) => {
        const child = nodes.get(id);
        return child === undefined || onlyModal(child);
      }));
  const modalAlone = roots.length > 0 && roots.every(onlyModal);

  const page = documents[0];
  const runs = cutTextRuns({
    nodes,
    inside: new Set(
      page.prepared.nodes.filter((raw) => !isOut(raw, page)).map(idOf),
    ),
    rawNodes: page.prepared.nodes,
    idOf,
  });

  const kept = new Map<string, SemanticNode>();
  const walked = new Set<string>();
  // Keep what stays of `row` and everything under it, and return the rows
  // that are now at its level: itself, or what it held when it goes.
  const take = (row: SemanticNode, above: Above<D>): SemanticNode[] => {
    if (walked.has(row.id)) return [];
    walked.add(row.id);
    const source = sourceOf(row.id);
    const document = source?.document ?? above.document;
    // A frame's document goes with its `<iframe>`, whatever is in it.
    const frameOut =
      above.frameOut || (document !== above.document && above.out);
    const out =
      frameOut || (source !== undefined && isOut(source.raw, document));
    const run = runs.get(row.id);
    const shown = run === undefined ? (out ? null : row) : run;
    if (shown) kept.set(shown.id, shown);
    const below = row.childIds.flatMap((id) => {
      const child = nodes.get(id);
      return child ? take(child, { out, frameOut, document }) : [];
    });
    if (!shown) return below;
    shown.childIds = below.map((child) => child.id);
    for (const child of below) child.parentId = shown.id;
    return [shown];
  };
  for (const root of roots) {
    const tops = take(root, { out: false, frameOut: false, document: page });
    for (const top of tops) top.parentId = null;
  }
  const isFocused = (row: SemanticNode) => row.a11y.states.focused === true;
  const left = [...kept.values()];
  return {
    nodes: kept,
    behindModal: modalAlone && !left.some(isModal),
    focusLeftOut: [...nodes.values()].some(isFocused) && !left.some(isFocused),
  };
}

/** What {@link leaveOutRows} left, and what the tree's `source` says of it. */
interface LeftOut {
  nodes: Map<string, SemanticNode>;
  behindModal: boolean;
  focusLeftOut: boolean;
}

/** What a row's parent says about it, for {@link leaveOutRows}. */
interface Above<D> {
  /** The parent was left out. */
  out: boolean;
  /** Everything here is in a frame whose `<iframe>` was left out. */
  frameOut: boolean;
  document: D;
}

/**
 * Whether a raw node is one to leave out, or `undefined` when nothing is.
 *
 * The DOM walk says where a node's element sits. One it never saw (removed or
 * replaced since the accessibility tree was read, or a node with no element)
 * is wherever its nearest ancestor with an answer is.
 */
function leftOutTest<D extends TreeDocument>({
  exclude,
  root,
  documents,
  rawById,
}: LeaveOutInput<D>): ((raw: RawAXNode, document: D) => boolean) | undefined {
  const page = documents[0].enrichment;
  const insidePanel = root !== undefined && page.get(root)?.panel === true;
  const panels =
    !insidePanel &&
    documents.some(({ enrichment }) =>
      [...enrichment.values()].some((info) => info.panel),
    );
  const ids = exclude?.ids ?? new Set<number>();
  if (!panels && ids.size === 0) return undefined;
  return (raw, document) => {
    for (const node of nativeAncestry(raw, rawById(document))) {
      const id = node.backendDOMNodeId;
      if (typeof id !== "number") continue;
      // Backend ids restart in another process.
      if (document.suffix === "" && ids.has(id)) return true;
      const seen = document.enrichment.get(id);
      if (seen) return panels && seen.panel === true;
    }
    return false;
  };
}
