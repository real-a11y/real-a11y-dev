/**
 * Pure normalization of a flat CDP `Accessibility.getFullAXTree` node list
 * into an ordered, depth-annotated tree in this engine's vocabulary.
 *
 * See `ax-vocabulary.ts` for why this lives in core (one copy, pure,
 * importable from Node / workers / browsers) and what is deliberately NOT
 * here (transport, DOM enrichment, the attribute allowlist —
 * `@real-a11y-dev/browser`). One redaction rule IS here, because it is a
 * naming rule: a node's value never becomes its name (see
 * {@link carriesValue}). Every native transport inherits it, so none can
 * forget it.
 *
 * Ordering note (a real drift bug this consolidation fixed): the flat list
 * CDP returns is NOT in document order — a parent's children are ordered by
 * its `childIds` array, while unrelated subtrees interleave in the flat
 * list. Early spike normalizers grouped siblings by flat-list position and
 * silently shuffled them. This walker follows `childIds` from the roots, so
 * sibling order is Chromium's own.
 */

import { TEXT_RUN_ROLE } from "../text-run.js";
import { collapseAscii } from "../utils/ascii-whitespace.js";

import { nativeAXRelatedIds } from "./ax-relations.js";

import {
  mapNativeAXRole,
  mapNativeDateTimeRole,
  NATIVE_AX_AUTHOR_NAMED_ROLES,
  NATIVE_AX_DROP_ROLES,
  NATIVE_AX_DROP_UNLESS_NAMED,
  NATIVE_AX_DROP_WHEN_BARE,
  NATIVE_AX_EXPOSING_PROPERTIES,
  NATIVE_AX_NAME_FROM_CONTENT_ROLES,
  NATIVE_AX_NAME_SOURCE_ROLES,
  NATIVE_AX_OWN_TEXT_ROLES,
  NATIVE_AX_TEXT_OWNING_ROLES,
} from "./ax-vocabulary.js";

/** The subset of CDP `Accessibility.AXNode` this normalizer consumes. */
export interface RawNativeAXNode {
  nodeId: string;
  parentId?: string;
  childIds?: string[];
  backendDOMNodeId?: number;
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: string };
  /** Read only for its property NAMES and the `focusable` flag — see
   *  `NATIVE_AX_DROP_WHEN_BARE`. Values are never inspected otherwise. */
  properties?: Array<{
    name: string;
    value?: { type?: string; value?: unknown };
  }>;
  /** Read only for whether there is one — see {@link carriesValue}. Never
   *  copied onto a normalized node. */
  value?: { value?: unknown };
}

/** One kept node of the normalized native tree, in document order. */
export interface NativeAXNode {
  /**
   * `ax-dom-<backendDOMNodeId>` when Chromium exposes a backing DOM node,
   * else `ax-<nodeId>`. Session-scoped — backend ids do not survive
   * navigation. A producer that resolves the DOM node should replace this
   * with the engine's shared id-generator id (RFC v3 §5.1 / R2).
   */
  id: string;
  role: string;
  name: string;
  /** Number of kept ancestors — indentation depth in serialized output. */
  depth: number;
  /** CDP backing-DOM reference for enrichment/dispatch; null for pure AX nodes. */
  backendDOMNodeId: number | null;
  /** Ids (in this normalized id space) of kept children, in Chromium's order. */
  childIds: string[];
}

function collapseWhitespace(text: string): string {
  // ASCII whitespace only: Chromium and the AccName WPT cases keep U+00A0.
  return collapseAscii(text);
}

function isEditable(node: RawNativeAXNode | undefined): boolean {
  return (node?.properties ?? []).some((p) => p.name === "editable");
}

/**
 * The root of a rich-text editing region: Chromium marks it
 * `editable: "richtext"` and its parent is not editable. A role-less
 * `<div contenteditable>` is such a root; the spans and paragraphs inside it
 * are editable too, but not roots. A native text field's inner editor is
 * `"plaintext"` — UA-shadow plumbing, not a field of its own — and a
 * `plaintext-only` editor is kept by its value instead (see `isKept`).
 */
function isEditingRoot(
  node: RawNativeAXNode,
  byId: ReadonlyMap<string, RawNativeAXNode>,
): boolean {
  const editable = node.properties?.find((p) => p.name === "editable");
  if (editable?.value?.value !== "richtext") return false;
  return !isEditable(node.parentId ? byId.get(node.parentId) : undefined);
}

/**
 * The raw role the normalizer's rules read for `node`: Chromium's own, except
 * that an unnamed `form` reads as `generic`. HTML-AAM §3.5.45: "If a form has
 * no accessible name, do not expose the element as a landmark." Chromium
 * exposes `<form>` with no name as `form` anyway; the DOM producer maps it to
 * `generic` (`role-map.ts`), so reading it as one here drops it as a bare
 * wrapper, or keeps it as a block of text, exactly as that producer does.
 */
function ruleRole(node: RawNativeAXNode): string {
  const role = node.role?.value ?? "";
  if (role === "form" && collapseWhitespace(node.name?.value ?? "") === "") {
    return "generic";
  }
  return role;
}

function isFocusable(node: RawNativeAXNode): boolean {
  return (node.properties ?? []).some(
    (p) => p.name === "focusable" && p.value?.value === true,
  );
}

/**
 * Whether an unnamed `generic` is kept anyway: a field (see `isKept`), or an
 * unnamed form that can take focus (`<form tabindex="-1">`, focused after a
 * failed submit), which the DOM producer keeps as an interactive generic.
 */
function keepsUnnamedGeneric(
  node: RawNativeAXNode,
  byId: ReadonlyMap<string, RawNativeAXNode>,
  withRelations: boolean,
): boolean {
  return (
    isEditingRoot(node, byId) ||
    // The source or a target of a relation it resolves: a reference needs an
    // accessible object to point at, and Chromium exposes the generic.
    (withRelations &&
      ruleRole(node) === "generic" &&
      relatedOf(byId).has(node.nodeId)) ||
    carriesValue(node) ||
    (node.role?.value === "form" && isFocusable(node))
  );
}

function isKept(
  node: RawNativeAXNode,
  byId: ReadonlyMap<string, RawNativeAXNode>,
  withRelations = true,
): boolean {
  const role = ruleRole(node);
  if (node.ignored || role === "" || NATIVE_AX_DROP_ROLES.has(role)) {
    return false;
  }
  // A `generic` (and any drop-unless-named role) is noise when bare but a
  // meaningful labelled container when named — keep it only if it has a name.
  // Or if it is a field: a role-less `<div contenteditable>` is a `generic`
  // holding what was typed, and a text that sits directly in it is nowhere
  // else in the tree. It is a field, not a wrapper (ADR-0001), as the DOM
  // producer keeps it. Kept for being an EDITING ROOT, not for holding a value
  // right now — a node that came and went with its contents would print as
  // `+ generic` / `- generic` in a diff whenever someone typed into an empty
  // editor or cleared one. (A generic that carries a value without being
  // editable is kept too, the one other shape a field takes.) Its text still
  // never names it — see {@link carriesValue}.
  // A focusable unnamed form is kept as the `generic` it reads as, too.
  if (NATIVE_AX_DROP_UNLESS_NAMED.has(role)) {
    return (
      collapseWhitespace(node.name?.value ?? "") !== "" ||
      keepsUnnamedGeneric(node, byId, withRelations)
    );
  }
  if (NATIVE_AX_DROP_WHEN_BARE.has(role)) {
    if (collapseWhitespace(node.name?.value ?? "") !== "") return true;
    return (
      isFocusable(node) ||
      (node.properties ?? []).some((p) =>
        NATIVE_AX_EXPOSING_PROPERTIES.has(p.name),
      )
    );
  }
  return true;
}

/**
 * The raw nodes by `nodeId`, plus which of them are the source or a target of
 * a relation they resolve ({@link nativeAXRelatedIds}), which the keep rules
 * read through the map they already take.
 */
class RawNodeIndex extends Map<string, RawNativeAXNode> {
  readonly related: ReadonlySet<string>;
  constructor(rawNodes: RawNativeAXNode[]) {
    super(rawNodes.map((n) => [n.nodeId, n]));
    this.related = nativeAXRelatedIds(rawNodes);
  }
}

const NO_RELATED: ReadonlySet<string> = new Set();

function relatedOf(
  byId: ReadonlyMap<string, RawNativeAXNode>,
): ReadonlySet<string> {
  return byId instanceof RawNodeIndex ? byId.related : NO_RELATED;
}

function idOf(node: RawNativeAXNode): string {
  return typeof node.backendDOMNodeId === "number"
    ? `ax-dom-${node.backendDOMNodeId}`
    : `ax-${node.nodeId}`;
}

/**
 * The node `raw` is kept as, with the role and name it prints. It has no
 * children until they are visited.
 */
function keptNode(
  raw: RawNativeAXNode,
  role: string,
  name: string,
  depth: number,
): NativeAXNode {
  return {
    id: idOf(raw),
    role,
    name,
    depth,
    backendDOMNodeId:
      typeof raw.backendDOMNodeId === "number" ? raw.backendDOMNodeId : null,
    childIds: [],
  };
}

/**
 * Whether Chromium reports a value for `node` — in which case the text inside
 * it is that value, not its name, and name promotion leaves it alone. (It is
 * also what keeps a role-less editor in the tree — see `isKept`.)
 *
 * An editable region's text is its value, and Chromium 151 reports it twice: as
 * the AX `value` and on a `StaticText` child. That covers `<div
 * role="application" contenteditable>`, `role="document"` and `role="log"`
 * editors, and a contenteditable `<p>`. Promoting the child would print what a
 * user typed as the node's name, which the R1 gate exists to prevent. Chromium
 * leaves all of them unnamed.
 *
 * The same holds one level removed: a value carrier that normalization drops
 * must not name the kept ancestor it flattens into either. (A role-less
 * `<div contenteditable>` was the case that motivated it; it is kept as a
 * `generic` now, so its text is its own value, never an ancestor's name.)
 *
 * The field roles and the range widgets (`progressbar`, `meter`, `scrollbar`,
 * `separator`) never reach this check — {@link NATIVE_AX_AUTHOR_NAMED_ROLES}
 * already keeps them unnamed, value or not — so it is what covers the roles
 * that otherwise read their text. A `0` is a value; an empty string or `null`
 * is none.
 */
function carriesValue(node: RawNativeAXNode): boolean {
  const value = node.value?.value;
  return value !== undefined && value !== null && String(value) !== "";
}

/**
 * The text Chromium hung DIRECTLY on `node`: its own `StaticText` children,
 * concatenated in document order, with a `LineBreak` read as a space. The
 * native analog of the DOM producer's own-text name fallback, which
 * concatenates an element's own text-node children and the text of the
 * role-less inline wrappers Chromium gives no node (`isTextRun` in
 * extraction/dom-extractor) — the very runs Chromium hangs here — and skips
 * every other child element's text.
 *
 * It names a leaf: `<p>Pure <b>bold</b> text.</p>` puts "Pure ", "bold" and
 * " text." on `StaticText` children of the paragraph, and Chromium keeps each
 * run's own whitespace, so plain concatenation reads right. A prose node that
 * also has kept children (`<p>See <a>#386</a> and <code>x</code> here.</p>`)
 * is not named from it: the same runs print as `text` rows between those
 * children — see `visitTextRuns` in {@link normalizeNativeAX}, which asks here
 * only whether there is any text to print.
 *
 * Strictly direct: it never enters another node, dropped or kept. A kept child
 * owns its text; a dropped wrapper (`LabelText`, a bare `generic`, an ignored
 * span) is one Chromium gave a node of its own, whose text the DOM producer
 * keeps off the element around it too — and crossing into an out-of-flow one
 * glues words, because the whitespace beside it has already collapsed.
 *
 * On a node with kept children only the prose roles in
 * {@link NATIVE_AX_OWN_TEXT_ROLES} keep this text, as rows: a dialog or landmark
 * with a loose sentence beside its buttons has no accessible name, and must
 * keep reading that way.
 * It never runs for {@link NATIVE_AX_AUTHOR_NAMED_ROLES}, even on a leaf, nor
 * for a node that {@link carriesValue}. It also names a block of text that is
 * kept for holding it — see {@link textBlock}.
 */
function directText(
  node: RawNativeAXNode,
  byId: Map<string, RawNativeAXNode>,
): string {
  let text = "";
  for (const childId of node.childIds ?? []) {
    const child = byId.get(childId);
    if (!child || child.ignored) continue;
    const role = child.role?.value;
    if (role === "StaticText") text += child.name?.value ?? "";
    else if (role === "LineBreak") text += " ";
  }
  return collapseWhitespace(text);
}

/**
 * Chromium often leaves a node's visible text on a `StaticText`/`LabelText`
 * descendant while the node's own name is empty — and the text is not always
 * a DIRECT child (`LabelText` usually carries no name itself; its text sits
 * on its own `StaticText` child, sometimes under a dropped `generic` too).
 * So promotion searches depth-first through the node's DROPPED descendants,
 * in document order, for the first named `StaticText`/`LabelText`. Kept
 * descendants are never entered: their text belongs to them.
 *
 * Callers only invoke this for normalized LEAVES (no kept descendants) with
 * an empty name, and only once {@link directText} found nothing. The leaf
 * guard is what keeps deep search safe — without it a container like `main`
 * would steal the text of a dropped form label deep in its subtree. Nor is it
 * ever invoked for an author-named role (NATIVE_AX_AUTHOR_NAMED_ROLES): a
 * `textbox` whose *value* lives in a StaticText child, or an `<svg role="img">`
 * with a `<text>` inside, stays as unnamed as Chromium left it. Nor for a node
 * that {@link carriesValue}: an editor's typed text is not its name.
 * And the search never enters a dropped descendant that carries a value.
 *
 * The block of text a leaf is named after stays dropped: `<li><div>Alpha</div>
 * </li>` reads `listitem "Alpha"`. Every other block is kept as a node of its
 * own, and a node whose only kept children are blocks is still named here as
 * a leaf — see {@link textBlock}.
 */
function promoteNameFromDroppedDescendants(
  node: RawNativeAXNode,
  byId: Map<string, RawNativeAXNode>,
): string {
  return collapseWhitespace(promotionSource(node, byId)?.name?.value ?? "");
}

/** Whether `node` is a text run with text in it: a role a name is read from
 *  ({@link NATIVE_AX_NAME_SOURCE_ROLES}) whose own name is more than
 *  whitespace. */
function isNamedTextRun(node: RawNativeAXNode): boolean {
  return (
    NATIVE_AX_NAME_SOURCE_ROLES.has(node.role?.value ?? "") &&
    collapseWhitespace(node.name?.value ?? "") !== ""
  );
}

/** The text run {@link promoteNameFromDroppedDescendants} names `node` after,
 *  if any. */
function promotionSource(
  node: RawNativeAXNode,
  byId: Map<string, RawNativeAXNode>,
): RawNativeAXNode | undefined {
  for (const childId of node.childIds ?? []) {
    const child = byId.get(childId);
    // A generic kept only for a relation still hands its text up: the name a
    // node reads from it is the one it read before the relation named it.
    if (!child || isKept(child, byId, false)) continue;
    // A dropped node's value is no more its ancestor's name than its own. (A
    // role-less `<div contenteditable>` is kept, not dropped, so the `isKept`
    // check above already stops there; this guards any other value carrier.)
    if (carriesValue(child)) continue;
    // A dropped sectionheader/sectionfooter is name-from-author only: its
    // loose text (a byline) must not name the ancestor it flattened into —
    // the DOM producer never names anything from it either.
    if (NATIVE_AX_DROP_WHEN_BARE.has(child.role?.value ?? "")) continue;
    if (isNamedTextRun(child)) return child;
    const fromDescendants = promotionSource(child, byId);
    if (fromDescendants) return fromDescendants;
  }
  return undefined;
}

/**
 * Whether the text inside `node` is its own, so no block of it is loose: a
 * role in {@link NATIVE_AX_TEXT_OWNING_ROLES} (naming another node with that
 * text, holding it as a value, or keeping it presentational); one in
 * {@link NATIVE_AX_NAME_FROM_CONTENT_ROLES} that Chromium named, from that
 * text; or a node that {@link carriesValue} or is editable, whatever its role,
 * since an editor's text is what was typed into it. It holds for the whole
 * subtree, through kept nodes and dropped ones alike.
 */
function ownsText(node: RawNativeAXNode): boolean {
  const role = node.role?.value ?? "";
  return (
    NATIVE_AX_TEXT_OWNING_ROLES.has(role) ||
    (NATIVE_AX_NAME_FROM_CONTENT_ROLES.has(role) &&
      collapseWhitespace(node.name?.value ?? "") !== "") ||
    carriesValue(node) ||
    isEditable(node)
  );
}

/**
 * The text of a block that holds text of its own, or `""` for anything else:
 * a bare `generic` (the `<div>` around a sentence) with text on its own
 * `StaticText` children ({@link directText}).
 *
 * Chromium names no generic, so the normalizer drops one as a wrapper, and with
 * it the text runs only it carried. One block can still name the kept ancestor
 * it flattens into (see {@link promoteNameFromDroppedDescendants}): that block
 * stays dropped. Every other one is kept, named from its own text —
 * `generic "A window splitter is a moveable separator."`, the line the DOM
 * producer prints for the same `<div>` — where its text vanished before:
 * beside a kept sibling (an APG pattern card's description beside the link to
 * the pattern, a sentence beside a button in `main` or in a dialog), beside the
 * block a list item is named after, under an ancestor that takes no name from
 * it (a `<main>` holding nothing but a `<div>` of text, a byline in a bare
 * `<header>`), and with no kept ancestor at all. A kept child, such as an
 * inline link, nests beneath it. Which block names its ancestor is
 * `namingBlock` in {@link normalizeNativeAX}.
 *
 * Never inside a node that {@link ownsText}. Nor is an ignored node a block,
 * even with text of its own: Chromium ignores a `<div>` that mixes text with
 * blocks, and a `<span>` that is a flex or grid item, and their text is still
 * dropped beside a kept sibling.
 */
function textBlock(
  node: RawNativeAXNode,
  byId: Map<string, RawNativeAXNode>,
): string {
  if (node.ignored || !NATIVE_AX_DROP_UNLESS_NAMED.has(ruleRole(node))) {
    return "";
  }
  return directText(node, byId);
}

/** What a transport can tell {@link normalizeNativeAX} beyond the AX tree. */
export interface NormalizeNativeAXOptions {
  /**
   * The `type` attribute of the `<input>` behind backend DOM node `id`, from
   * the transport's own DOM read. Read only for Chromium's `DateTime` token,
   * which it shares between three input types (see `mapNativeDateTimeRole`).
   * Without it, or when it answers `undefined`, a `DateTime` prints raw.
   */
  inputTypeOf?: (backendDOMNodeId: number) => string | undefined;
}

/**
 * Normalize a flat `getFullAXTree` node list: drop vocabulary noise and
 * ignored nodes, re-parent surviving descendants to the nearest kept
 * ancestor, keep a block of text wherever its text would otherwise be lost,
 * promote names off dropped text children, and map Blink roles to engine
 * roles. Returns kept nodes in document order (parents before their children).
 */
export function normalizeNativeAX(
  rawNodes: RawNativeAXNode[],
  options: NormalizeNativeAXOptions = {},
): NativeAXNode[] {
  const { inputTypeOf } = options;
  /** The role `raw` prints as: see `mapNativeAXRole`. */
  const printedRole = (raw: RawNativeAXNode): string => {
    const role = ruleRole(raw);
    if (role !== "DateTime") return mapNativeAXRole(role);
    const element = raw.backendDOMNodeId;
    return mapNativeDateTimeRole(
      typeof element === "number" ? inputTypeOf?.(element) : undefined,
    );
  };
  const byId = new RawNodeIndex(rawNodes);
  const out: NativeAXNode[] = [];
  const rawOf = new Map<NativeAXNode, RawNativeAXNode>();

  // Whether `raw` has a kept node anywhere below it, reached through dropped
  // ones, so that it is no leaf whatever blocks of text are kept beneath it.
  // Memoized, since every block under it asks.
  const keptBelow = new Map<string, boolean>();
  const hasKeptBelow = (raw: RawNativeAXNode): boolean => {
    let known = keptBelow.get(raw.nodeId);
    if (known === undefined) {
      known = (raw.childIds ?? []).some((childId) => {
        const child = byId.get(childId);
        return (
          child !== undefined &&
          (isKept(child, byId, false) || hasKeptBelow(child))
        );
      });
      keptBelow.set(raw.nodeId, known);
    }
    return known;
  };

  // The block of text `parent`'s name would come from, by raw id: the one
  // whose own text promotion names it after, when promotion is what names it
  // — a node whose only kept children are blocks of text is still named as a
  // leaf (see the post-pass). That block stays dropped, since kept it would
  // say the name twice; every other block under `parent` is kept. So keeping
  // blocks never changes a name: `<li><div>Alpha</div></li>` still reads
  // `listitem "Alpha"`, and `<li><div>Alice</div><div>Engineer</div></li>`
  // reads `listitem "Alice"` holding `generic "Engineer"`, which was lost.
  // Memoized: every block under one node asks.
  const namingBlockOf = new Map<NativeAXNode, string | null>();
  const namingBlock = (parent: NativeAXNode): string | null => {
    let known = namingBlockOf.get(parent);
    if (known === undefined) {
      known = findNamingBlock(parent);
      namingBlockOf.set(parent, known);
    }
    return known;
  };
  const findNamingBlock = (parent: NativeAXNode): string | null => {
    const parentRaw = rawOf.get(parent);
    if (parentRaw === undefined) return null;
    // Named already, or no leaf: promotion never runs for it.
    if (parent.name !== "" || hasKeptBelow(parentRaw)) return null;
    // Named by its author only: it takes no name from any text.
    if (NATIVE_AX_AUTHOR_NAMED_ROLES.has(ruleRole(parentRaw))) {
      return null;
    }
    // Named after its own text, which comes first, not a block's.
    if (directText(parentRaw, byId) !== "") return null;
    // The node holding the text run promotion names it after: a block, or
    // something no block is (a label, an ignored wrapper), so none stays
    // dropped for it.
    return promotionSource(parentRaw, byId)?.parentId ?? null;
  };
  // Visits `raw`'s children, in order, as children of `parent` at `depth`.
  const visitChildren = (
    raw: RawNativeAXNode,
    depth: number,
    parent: NativeAXNode | null,
    owned: boolean,
  ): void => {
    for (const childId of raw.childIds ?? []) {
      visit(childId, depth, parent, owned);
    }
  };
  const visit = (
    nodeId: string,
    depth: number,
    parent: NativeAXNode | null,
    inOwner: boolean,
  ): void => {
    const raw = byId.get(nodeId);
    if (!raw) return;
    const owned = inOwner || ownsText(raw);
    const kept = isKept(raw, byId);
    const text = kept || owned ? "" : textBlock(raw, byId);
    const block =
      text !== "" && (parent === null || namingBlock(parent) !== raw.nodeId);
    if (!kept && !block) {
      // Flattened: children re-parent to the nearest kept ancestor,
      // at the same depth.
      visitChildren(raw, depth, parent, owned);
      return;
    }
    const node = keptNode(
      raw,
      printedRole(raw),
      block ? text : collapseWhitespace(raw.name?.value ?? ""),
      depth,
    );
    out.push(node);
    rawOf.set(node, raw);
    parent?.childIds.push(node.id);
    if (!block && readsAsTextRuns(raw)) {
      visitTextRuns(raw, node, depth + 1, owned);
      return;
    }
    visitChildren(raw, depth + 1, node, owned);
  };

  // Whether `raw` has a kept node below it that every view prints: anything
  // but a `generic`, which the serializers leave out unless asked. Looked for
  // through dropped nodes and kept generics alike, as the DOM producer does
  // (`holdsPrintedNode` in extraction/a11y-extractor.ts). Memoized.
  const printedBelow = new Map<string, boolean>();
  const hasPrintedBelow = (raw: RawNativeAXNode): boolean => {
    let known = printedBelow.get(raw.nodeId);
    if (known === undefined) {
      known = (raw.childIds ?? []).some((childId) => {
        const child = byId.get(childId);
        return (
          child !== undefined &&
          ((isKept(child, byId) && printedRole(child) !== "generic") ||
            hasPrintedBelow(child))
        );
      });
      printedBelow.set(raw.nodeId, known);
    }
    return known;
  };

  // Whether `raw`'s own text prints as `text` rows between its kept children,
  // not as its name: a prose role (NATIVE_AX_OWN_TEXT_ROLES) Chromium left
  // unnamed, with text of its own and a printed node below it. Everything else
  // keeps the post-pass: a leaf is still named from its text, and so is a
  // paragraph whose only kept child is a `generic` (a `<span title>`), where
  // rows would read as a sentence with a hole no printed row fills.
  const readsAsTextRuns = (raw: RawNativeAXNode): boolean =>
    NATIVE_AX_OWN_TEXT_ROLES.has(raw.role?.value ?? "") &&
    collapseWhitespace(raw.name?.value ?? "") === "" &&
    !carriesValue(raw) &&
    hasPrintedBelow(raw) &&
    directText(raw, byId) !== "";

  // `raw`'s children in reading order, each run of its own `StaticText` as one
  // `text` row: `<p>See <a>#386</a> and <code>x</code> here.</p>` is
  //
  //     paragraph
  //       text "See"
  //       link "#386"
  //       text "and"
  //       code "x"
  //       text "here."
  //
  // which is Chromium's own order, where `paragraph "See and here."` said
  // neither where the link sits nor a sentence anyone reads. A run goes on
  // through a child that leaves nothing in the tree (an ignored span), as the
  // DOM producer's does (`splitTextRuns` in extraction/a11y-extractor.ts).
  const visitTextRuns = (
    raw: RawNativeAXNode,
    node: NativeAXNode,
    depth: number,
    owned: boolean,
  ): void => {
    textRunHosts.add(node);
    let run = "";
    let first: RawNativeAXNode | undefined;
    // Ends the run before the rows from `at` on, which a child just added.
    const endRun = (at: number, childAt: number): void => {
      const name = collapseWhitespace(run);
      if (name !== "" && first !== undefined) {
        const row = keptNode(first, TEXT_RUN_ROLE, name, depth);
        out.splice(at, 0, row);
        node.childIds.splice(childAt, 0, row.id);
      }
      run = "";
      first = undefined;
    };
    for (const childId of raw.childIds ?? []) {
      const child = byId.get(childId);
      const role = child && !child.ignored ? child.role?.value : undefined;
      if (child && role === "StaticText") {
        run += child.name?.value ?? "";
        first ??= child;
        continue;
      }
      if (role === "LineBreak") {
        run += " ";
        continue;
      }
      const at = out.length;
      const childAt = node.childIds.length;
      visit(childId, depth, node, owned);
      if (out.length > at) endRun(at, childAt);
    }
    endRun(out.length, node.childIds.length);
  };

  // The nodes whose text went into `text` rows, which the post-pass leaves
  // unnamed.
  const textRunHosts = new Set<NativeAXNode>();

  // Multi-frame note: every raw node without a parentId is treated as a
  // top-level root, so a cross-frame payload (multiple RootWebAreas)
  // serializes child documents as separate top-level subtrees. Nesting them
  // at their <iframe> location needs frame metadata only a transport has
  // (frameId → DOM.getFrameOwner): the transport reads each frame on its own
  // and grafts it with `graftNativeFrame` (./frames.ts), as the extension's
  // debugger mode does. This pure module never sees more than one document.
  for (const root of rawNodes.filter((n) => !n.parentId)) {
    visit(root.nodeId, 0, null, false);
  }

  // Name promotion is a post-pass so the leaf guard can see the normalized
  // shape. An unnamed leaf takes the text on its own StaticText children
  // (directText), else the first text in its dropped subtree
  // (promoteNameFromDroppedDescendants). A node with kept children takes its
  // own text only if it is a prose role — see NATIVE_AX_OWN_TEXT_ROLES — and
  // only where that text is not in `text` rows already (visitTextRuns): one
  // whose kept children are all generics, such as a `<span title>`. A
  // block of text was named from its own text as it was kept, and is no kept
  // child here: a node holding only blocks is named as a leaf, after its own
  // text or the one block left dropped for it (see namingBlock).
  for (const node of out) {
    if (node.name || textRunHosts.has(node)) continue;
    const raw = rawOf.get(node);
    if (!raw) continue;
    const role = ruleRole(raw);
    // Named by its author only: Chromium's empty name is the finding, and no
    // text inside it stands in for one, leaf or not. An unlabeled
    // `<span role="img">🎉</span>` stays a bare `img` — see
    // NATIVE_AX_AUTHOR_NAMED_ROLES.
    if (NATIVE_AX_AUTHOR_NAMED_ROLES.has(role)) continue;
    // Its text is its value: what was typed into an editor, or a range
    // widget's fallback. Never a name — see carriesValue.
    if (carriesValue(raw)) continue;
    // No kept node anywhere below it but blocks of text (a link inside a
    // block still counts).
    const isLeaf = !hasKeptBelow(raw);
    if (isLeaf || NATIVE_AX_OWN_TEXT_ROLES.has(role)) {
      node.name = directText(raw, byId);
    }
    if (!node.name && isLeaf) {
      node.name = promoteNameFromDroppedDescendants(raw, byId);
    }
  }

  return out;
}

/**
 * Serialize a normalized native tree in the engine's standard shape —
 * indented `role "name"` lines, comparable with `serializeTree` output.
 */
export function serializeNativeAX(nodes: NativeAXNode[]): string {
  return nodes
    .map((n) => {
      const label = n.name ? `${n.role} "${n.name}"` : n.role;
      return `${"  ".repeat(n.depth)}${label}`;
    })
    .join("\n");
}
