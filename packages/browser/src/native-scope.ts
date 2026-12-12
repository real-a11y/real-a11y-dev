/**
 * Scoping a native tree to one element: the cut `buildNativeTree` makes when
 * its caller named a root (`rootSelector`, resolved in `native-root.ts`).
 *
 * The cut is made last, on the finished tree of the whole document, and it
 * only takes rows away. Which rows a tree keeps and how each is named depend
 * on what is around them (core's `normalizeNativeAX`: a block of text its
 * parent is named after, text a button owns), and so does what is withheld
 * (ADR-0001: a field's internals, a container named from one, an editor's
 * content in strict mode). A tree normalized or classified from the element's
 * own nodes alone could read differently inside the root, or show what the
 * whole-document tree withholds. Cut last, every row inside the root is the
 * row the whole-document tree has.
 *
 * "Inside" is Chromium's own tree, not the DOM: the element's node and
 * everything under it there. So what an element inside the root owns by
 * `aria-owns` is in, wherever its markup sits, and what an element outside
 * owns is out. A frame under a row inside the root comes with that row.
 *
 * Only an element Chromium's tree has no node for is read by the DOM, since
 * there is no node to cut at. A `role="presentation"` wrapper is one: its
 * button hangs from the nearest node around the wrapper. What the element
 * holds in the DOM (`NativeRoot.within`) then says which nodes are inside.
 * Such a root can sit in the middle of a sentence (`<b>`), where the one
 * row that is not the whole-document tree's own is made: a run of text cut
 * to the part inside the root (`native-scope-text.ts`).
 */

import type {
  ExtractionResult,
  RawAXNameNode as RawAXNode,
  SemanticNode,
} from "@real-a11y-dev/core";

import { cutTextRuns } from "./native-scope-text.js";
import type { NativeDomInfo } from "./native-sensitivity.js";

/** The element a native tree is scoped to. */
export interface NativeRoot {
  /** The element, as `matchNativeRoot` found it for the selector. */
  backendNodeId: number;
  /** The selector as the caller gave it, stamped on `source.root`. */
  selector: string;
  /**
   * The backend ids of the DOM nodes inside the element, for an element
   * Chromium's tree has no node for: the only case it is read in. Absent:
   * such an element holds nothing.
   */
  within?: ReadonlySet<number>;
}

/**
 * What {@link scopeNativeNodes} reads besides the tree: the raw nodes of the
 * page's own document (a selector never reaches into a frame, so the root is
 * one of these), the id the tree gives a raw node, and the root's element as
 * the DOM walk recorded it.
 */
export interface NativeScopeInput {
  rawNodes: readonly RawAXNode[];
  idOf: (raw: RawAXNode) => string;
  element: NativeDomInfo | undefined;
}

/**
 * The tree of `root` and what it holds, out of `nodes`, the whole document's
 * finished tree (parents wired). Returns the rows in document order, the
 * root first, and the root's id. The rows are `nodes`' own, re-parented at
 * the top; their depths are the caller's to recount.
 *
 * The root is always the element's own row. Where the tree kept one, that
 * row. Where it kept none (a bare `<div>`, which the tree flattens), a
 * `generic` row made for it, holding the kept rows under it: the serializers
 * leave a `generic` out unless asked, so the default text is those rows from
 * the left margin, as the DOM producer prints the same root. Never the
 * nearest row around the element, which would bring back the page the caller
 * scoped away. That row has no name and no attributes: it says where the
 * tree was cut, and takes nothing from the page that the tree didn't already
 * hold.
 *
 * An element with no node in Chromium's tree is marked as not exposed, and
 * holds the rows of what it holds in the DOM: a `role="presentation"`
 * wrapper's content, or nothing at all for `display: none` and
 * `aria-hidden`, where assistive technology is given nothing.
 */
export function scopeNativeNodes(
  nodes: ReadonlyMap<string, SemanticNode>,
  root: NativeRoot,
  { rawNodes, idOf, element }: NativeScopeInput,
): { nodes: Map<string, SemanticNode>; rootId: string } {
  const rootId = `ax-dom-${root.backendNodeId}`;
  const rootRaw = rawNodes.find(
    (raw) => raw.backendDOMNodeId === root.backendNodeId,
  );
  const inside = idsInside(root, rootRaw, rawNodes, idOf);
  // Only a root with no node of its own can cut through a run of text.
  const runs = rootRaw
    ? undefined
    : cutTextRuns({ nodes, inside, rawNodes, idOf });
  const tops = topRows(nodes, inside, runs);
  const out = new Map<string, SemanticNode>();

  // The tree kept the element's own row: that is the root, with what the
  // tree holds under it.
  const own = tops.find((top) => top.id === rootId);
  if (own) {
    own.parentId = null;
    takeRows(nodes, own, out);
    return { nodes: out, rootId };
  }

  out.set(rootId, {
    id: rootId,
    parentId: null,
    childIds: tops.map((top) => top.id),
    depth: 0,
    a11y: {
      role: "generic",
      name: "",
      description: "",
      states: {},
      properties: {},
      isExposedToAT: rootRaw !== undefined && rootRaw.ignored !== true,
    },
    ...rootDomFacet(element),
  });
  for (const top of tops) {
    top.parentId = rootId;
    takeRows(nodes, top, out);
  }
  return { nodes: out, rootId };
}

/**
 * Whether a scoped read came back with nothing in it: `tree` was cut at a
 * root (`source.root`), and that root is an unnamed `generic` row holding no
 * row. That is the row {@link scopeNativeNodes} makes for an element the
 * tree keeps none for, with nothing under it: an element hidden from
 * assistive technology, inert or behind an open modal dialog, and equally an
 * empty one, such as an app's mount point read before the app rendered.
 *
 * The empty tree is the true answer, and an audit over it has nothing to
 * find, so a surface that reports on a scoped read asks this to say why
 * rather than pass quietly. A root that is one row of its own (a `<button>`)
 * is not empty, and neither is a whole-document tree, whatever it holds.
 */
export function scopedTreeIsEmpty(tree: ExtractionResult): boolean {
  if (tree.source?.root === undefined) return false;
  const row = tree.nodes.get(tree.rootId);
  return (
    row !== undefined &&
    row.childIds.length === 0 &&
    row.a11y.role === "generic" &&
    row.a11y.name === ""
  );
}

/**
 * The tree ids of every node inside the root in Chromium's tree, kept as a
 * row or not: the root's own node and everything under it, or, for an
 * element with no node, the node of each DOM node it holds (`root.within`)
 * and everything under those.
 */
function idsInside(
  root: NativeRoot,
  rootRaw: RawAXNode | undefined,
  rawNodes: readonly RawAXNode[],
  idOf: (raw: RawAXNode) => string,
): Set<string> {
  const within = root.within ?? new Set<number>();
  const stack = rootRaw
    ? [rootRaw]
    : rawNodes.filter(
        (raw) =>
          raw.backendDOMNodeId !== undefined &&
          within.has(raw.backendDOMNodeId),
      );
  const byNodeId = new Map(rawNodes.map((raw) => [raw.nodeId, raw]));
  const seen = new Set<string>();
  const inside = new Set<string>();
  while (stack.length > 0) {
    const raw = stack.pop()!;
    if (seen.has(raw.nodeId)) continue;
    seen.add(raw.nodeId);
    inside.add(idOf(raw));
    for (const childId of raw.childIds ?? []) {
      const child = byNodeId.get(childId);
      if (child) stack.push(child);
    }
  }
  return inside;
}

/**
 * The kept rows nearest the top of the scope: the root's own, or, when the
 * tree kept none for it, each row inside whose parent is outside. In the
 * order the whole tree reads them, which is its `childIds`, not the Map's.
 * `runs` has the last word on a run of text the root cuts through: the row
 * to take in its place, or `null` for none.
 */
function topRows(
  nodes: ReadonlyMap<string, SemanticNode>,
  inside: ReadonlySet<string>,
  runs?: ReadonlyMap<string, SemanticNode | null>,
): SemanticNode[] {
  const tops: SemanticNode[] = [];
  const walk = [...nodes.values()]
    .filter((node) => node.parentId === null)
    .reverse();
  const walked = new Set<string>();
  while (walk.length > 0) {
    const node = walk.pop()!;
    if (walked.has(node.id)) continue;
    walked.add(node.id);
    const run = runs?.get(node.id);
    if (run !== undefined) {
      if (run) tops.push(run);
      continue;
    }
    if (inside.has(node.id)) {
      // Everything under a top comes with it.
      tops.push(node);
      continue;
    }
    for (let i = node.childIds.length - 1; i >= 0; i--) {
      const child = nodes.get(node.childIds[i]);
      if (child) walk.push(child);
    }
  }
  return tops;
}

/** Put `top` and everything under it, a frame's rows included, into `out`:
 *  parents before their children, siblings in order. */
function takeRows(
  nodes: ReadonlyMap<string, SemanticNode>,
  top: SemanticNode,
  out: Map<string, SemanticNode>,
): void {
  const stack = [top];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (out.has(node.id)) continue;
    out.set(node.id, node);
    for (let i = node.childIds.length - 1; i >= 0; i--) {
      const child = nodes.get(node.childIds[i]);
      if (child) stack.push(child);
    }
  }
}

/**
 * The `dom` facet of the row made for a root the tree kept none for: which
 * element it is and how to find it, and none of what the element says. No
 * attributes and no text, so the row can't carry a value the tree withholds.
 */
function rootDomFacet(
  element: NativeDomInfo | undefined,
): Pick<SemanticNode, "dom"> {
  if (!element || element.pseudo === true) return {};
  return {
    dom: {
      tagName: element.tagName,
      attributes: {},
      textContent: null,
      descendantText: "",
      isHidden: false,
      ...(element.locator ? { locator: element.locator } : {}),
    },
  };
}
