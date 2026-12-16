/**
 * Runs of text at the edge of a scoped native tree.
 *
 * Core's `normalizeNativeAX` prints a paragraph's own text as `text` rows
 * between its kept children, each row one run: every `StaticText` the
 * paragraph holds directly, up to the next child that prints, joined into
 * one name and given the first one's id. Chromium flattens an inline element
 * it has no node for (`<b>`, `<i>`), so that element's text is one of those
 * `StaticText` nodes, in a run with the text on either side of it.
 *
 * A root with a node of its own never cuts through a run: the text it holds
 * hangs from that node or below it, and a run is the direct text of one
 * node. A root with no node can (`NativeRoot.within`): `<b>` in
 * `<p>Pure <b>bold</b> text. <a>…</a></p>` holds the middle of
 * `text "Pure bold text."`. Taken whole by its first node's id, that row is
 * either left out with the root's text in it, or kept with text from outside
 * the root. So the cut works out which `StaticText` nodes each run was made
 * of, and for a run the root cuts through keeps a copy named from the ones
 * inside.
 *
 * The copy is made only from text the whole-document tree printed in that
 * row (ADR-0001: a scoped tree withholds what the whole one does). The pieces
 * are the classified raw nodes the row was built from, and they are used
 * only when, joined, they are exactly the row's name. Anything else (a run
 * that can't be worked out, a name something changed since) is left out
 * unless everything around it is inside the root: no text is better than
 * text from outside it.
 */

import {
  TEXT_RUN_ROLE,
  type RawAXNameNode as RawAXNode,
  type SemanticNode,
} from "@real-a11y-dev/core";

/** What the cut reads to place a run: the tree, the ids of what is inside
 *  the root, and the page's raw nodes with the id the tree gives each. */
export interface TextRunScope {
  nodes: ReadonlyMap<string, SemanticNode>;
  inside: ReadonlySet<string>;
  rawNodes: readonly RawAXNode[];
  idOf: (raw: RawAXNode) => string;
}

/** One piece of a run: a `StaticText`, or the space a line break reads as. */
interface Fragment {
  raw: RawAXNode;
  text: string;
  isText: boolean;
}

/** The raw nodes, by their own id and by the id of the row each prints as. */
interface RawLookup {
  byNodeId: ReadonlyMap<string, RawAXNode>;
  byRowId: ReadonlyMap<string, RawAXNode>;
}

// Core's `collapseAscii`: the ASCII whitespace set, which leaves U+00A0. A
// name that differs from the row's is never used, so drifting from core
// costs a row and never shows the wrong text.
const collapse = (text: string): string =>
  text.replace(/[\t\n\f\r ]+/g, " ").replace(/^ | $/g, "");

const roleOf = (raw: RawAXNode | undefined): string | undefined =>
  raw && raw.ignored !== true ? raw.role?.value : undefined;

/**
 * What to do with each `text` row a root with no node of its own cuts
 * through, by the row's id: the row to keep in its place, or `null` to leave
 * it out. A row with no entry is the whole-document tree's own, in or out by
 * its id like any other row.
 */
export function cutTextRuns(
  scope: TextRunScope,
): Map<string, SemanticNode | null> {
  const { nodes, rawNodes, idOf } = scope;
  const byNodeId = new Map(rawNodes.map((raw) => [raw.nodeId, raw]));
  const byRowId = new Map<string, RawAXNode>();
  for (const raw of rawNodes) {
    // An inline text box can carry its text node's id: the text comes first.
    if (raw.role?.value === "InlineTextBox") continue;
    if (!byRowId.has(idOf(raw))) byRowId.set(idOf(raw), raw);
  }
  const cuts = new Map<string, SemanticNode | null>();
  for (const row of nodes.values()) {
    if (row.a11y.role !== TEXT_RUN_ROLE) continue;
    const first = byRowId.get(row.id);
    // A frame's row, or not a run of the page's own text: nothing to cut.
    if (!first || roleOf(first) !== "StaticText") continue;
    const cut = cutOf(row, first, { byNodeId, byRowId }, scope);
    if (cut !== undefined) cuts.set(row.id, cut);
  }
  return cuts;
}

/** {@link cutTextRuns} for one run, `row`, whose first piece is `first`. */
function cutOf(
  row: SemanticNode,
  first: RawAXNode,
  lookup: RawLookup,
  scope: TextRunScope,
): SemanticNode | null | undefined {
  const { nodes, inside, idOf } = scope;
  const host =
    first.parentId === undefined
      ? undefined
      : lookup.byNodeId.get(first.parentId);
  const hostRow = row.parentId === null ? undefined : nodes.get(row.parentId);
  const run =
    host && hostRow
      ? fragmentsOf(row, first, { host, hostRow }, lookup)
      : undefined;
  if (run) return cutRun(row, run, scope);
  // Can't tell what the run holds. Under a parent that is inside the root
  // it is all inside; anywhere else it may hold text from outside.
  const hostInside = host !== undefined && inside.has(idOf(host));
  return inside.has(row.id) && !hostInside ? null : undefined;
}

/**
 * The pieces `row` was joined from: `host`'s direct text from `first` up to
 * the child that printed the row after it. `undefined` when they can't be
 * worked out, or when, joined, they are not the row's name.
 */
function fragmentsOf(
  row: SemanticNode,
  first: RawAXNode,
  parent: { host: RawAXNode; hostRow: SemanticNode },
  lookup: RawLookup,
): Fragment[] | undefined {
  const children = parent.host.childIds ?? [];
  const start = children.indexOf(first.nodeId);
  const end = runEnd(row, parent, lookup);
  if (start < 0 || end === undefined || end <= start) return undefined;
  const fragments: Fragment[] = [];
  for (const childId of children.slice(start, end)) {
    const raw = lookup.byNodeId.get(childId);
    const role = roleOf(raw);
    if (raw && role === "StaticText") {
      fragments.push({ raw, text: raw.name?.value ?? "", isText: true });
    } else if (raw && role === "LineBreak") {
      fragments.push({ raw, text: " ", isText: false });
    }
    // Anything else printed nothing, and the run went on through it.
  }
  const joined = collapse(fragments.map((f) => f.text).join(""));
  return joined === row.a11y.name ? fragments : undefined;
}

/**
 * Where `row`'s run ends among `host`'s children: at the child the next row
 * under the same parent came out of, or after the last child when `row` is
 * the last row there.
 */
function runEnd(
  row: SemanticNode,
  { host, hostRow }: { host: RawAXNode; hostRow: SemanticNode },
  { byNodeId, byRowId }: RawLookup,
): number | undefined {
  const children = host.childIds ?? [];
  const at = hostRow.childIds.indexOf(row.id);
  if (at < 0) return undefined;
  const next = hostRow.childIds[at + 1];
  if (next === undefined) return children.length;
  let raw = byRowId.get(next);
  // Up from the next row's node to the child of `host` it is under. Bounded:
  // a payload is not trusted to be a tree.
  for (let hops = 0; raw && raw.parentId !== host.nodeId; hops++) {
    if (hops > byNodeId.size || raw.parentId === undefined) return undefined;
    raw = byNodeId.get(raw.parentId);
  }
  const end = raw ? children.indexOf(raw.nodeId) : -1;
  return end < 0 ? undefined : end;
}

/**
 * `row` cut to the pieces of `run` inside the root: `undefined` for a run
 * wholly inside or wholly outside, or one that reads the same cut (the row
 * as it is), `null` when what is inside is only white space, otherwise a
 * row of its own, named from the inside pieces and given the first one's id.
 */
function cutRun(
  row: SemanticNode,
  run: readonly Fragment[],
  { inside, idOf }: TextRunScope,
): SemanticNode | null | undefined {
  const texts = run.filter((fragment) => fragment.isText);
  const kept = texts.filter((fragment) => inside.has(idOf(fragment.raw)));
  if (kept.length === 0 || kept.length === texts.length) return undefined;
  // One element's text is one stretch of the run, first piece to last. What
  // is left around an excluded element (`native-exclude.ts`) has a gap in it.
  const from = run.indexOf(kept[0]);
  const to = run.indexOf(kept[kept.length - 1]);
  const name = collapse(
    run
      .slice(from, to + 1)
      .filter((fragment) => !fragment.isText || kept.includes(fragment))
      .map((fragment) => fragment.text)
      .join(""),
  );
  if (name === "") return null;
  const id = idOf(kept[0].raw);
  // Only white space fell outside: the same text under the same id.
  if (id === row.id && name === row.a11y.name) return undefined;
  // The role and the text, and nothing else of the row's: its `dom` facet
  // and the rest describe the run's first node, which may be outside.
  return {
    id,
    parentId: row.parentId,
    childIds: [],
    depth: row.depth,
    a11y: {
      role: row.a11y.role,
      name,
      description: "",
      states: {},
      properties: {},
      isExposedToAT: row.a11y.isExposedToAT,
    },
  };
}
