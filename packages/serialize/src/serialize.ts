import type {
  ExtractionResult,
  NodeChange,
  RelationKey,
  SemanticNode,
  TreeDiff,
} from "@real-a11y-dev/core";
import {
  getOutline,
  getTabSequence,
  isGhostStop,
  isExtractionResult,
  linearize,
  requireSameExclude,
  treeInputError,
} from "@real-a11y-dev/core";

import { splitExcluded, underExcluded } from "./excluded-header.js";
import { extractFor } from "./extract.js";
import { carriesState, statesBlock } from "./states-block.js";

/** A DOM root to extract from, or an already-extracted tree. */
export type SerializeInput = Element | ExtractionResult;

export interface SerializeOptions {
  /** `"a11y"` (default) or `"dom"` — only used when a root Element is passed. */
  mode?: "a11y" | "dom";
  /**
   * Redact matching substrings from accessible names and text content — useful
   * for stripping user data or timestamps so the output stays deterministic.
   */
  redact?: RegExp[];
  /** Include generic container nodes (`role="generic"`). Default false. */
  includeGeneric?: boolean;
  /**
   * Mark the element focused at extraction time with a trailing `[focused]`.
   * Default `true`. The marker appears only when something inside the tree
   * actually holds focus — a fresh page (focus on `<body>`) serializes
   * unchanged. Pass `false` for marker-free output, e.g. when diffing against a
   * tree from a source that has no focus concept (a native browser tree).
   */
  markFocus?: boolean;
  /**
   * Print each field's announced value — `textbox "Email" = "jane@x.com"` —
   * from `a11y.value` (ADR-0001). Default `false`, so output is byte-identical
   * to a serializer without values: a committed snapshot only gains values
   * when asked. A sensitive field prints `"[redacted]"`; `redact` patterns
   * apply to values as they do to names.
   */
  values?: boolean;
  /**
   * Print the states, description and announced properties a screen reader
   * presents beyond role and name, as a `{…}` block after `(level N)` and
   * before `[focused]`: `checkbox "Subscribe" {checked=false}`,
   * `button "Menu" {expanded=false, haspopup=menu}`. Default `true`. Tree and
   * tab views only; the outline and the diff labels never print one.
   *
   * Pass `false` for output byte-identical to a serializer without states,
   * e.g. to keep comparing against a baseline committed before them.
   */
  states?: boolean;
  /**
   * Strict mode (ADR-0001), the same option as the native producer's
   * `nativeTree({ redactInput })`: no field value and no rich-text editor
   * content anywhere in the output, names included. A name that would carry
   * one reads `"[redacted]"` whole, and no value prints even with `values`.
   *
   * Given a DOM root, it extracts in strict mode. Given a tree, the tree must
   * already be a strict one (`source.redactInput`), or this throws: a name is
   * built at extraction, and nothing here could take a value back out of it.
   */
  redactInput?: boolean;
  /**
   * CSS selectors for what to leave out of the read: every match in the
   * root's document, with everything under it. For what is on the page and
   * not the page's, such as a dev overlay or a chat widget. The same option
   * as the CLI's `--exclude` and the native producer's `nativeTree({ exclude })`.
   *
   * Given a DOM root, it extracts without them, and the tree's
   * `source.exclude` says what went; a root inside one throws. Given a tree,
   * the tree must have been read with the same list, or this throws: nothing
   * here could take more out of it.
   *
   * The text then opens with one `Excluded: <selector>` line per selector and
   * a blank line, so a snapshot says what its read left out.
   */
  exclude?: readonly string[];
}

/**
 * Redaction must replace EVERY occurrence. `String.prototype.replace(regexp, …)`
 * only replaces the FIRST match unless the RegExp is global, so a name holding a
 * repeated secret or timestamp — two `$`-amounts, two "N min ago"s — would leak
 * every occurrence after the first into output meant to be a committed,
 * deterministic snapshot. Normalize each pattern to global once per serialize
 * call: an already-global regex is returned unchanged, and `.replace` resets a
 * global regex's `lastIndex`, so reusing one instance across every node is safe.
 */
function ensureGlobalFlags(
  patterns: RegExp[] | undefined,
): RegExp[] | undefined {
  return patterns?.map((p) =>
    p.global ? p : new RegExp(p.source, `${p.flags}g`),
  );
}

/** Apply the redaction patterns (already normalized to global by
 *  {@link ensureGlobalFlags}) to a string. */
function redactText(input: string, patterns: RegExp[] | undefined): string {
  if (!patterns?.length) return input;
  let out = input;
  for (const p of patterns) out = out.replace(p, "[REDACTED]");
  return out;
}

/**
 * Apply `redact` to one string as the serializers apply it to a name: every
 * match of every pattern becomes `[REDACTED]`. For text a reader prints next
 * to serialized lines, such as the timeline's announcements.
 *
 * @internal For `serializeTimeline` (`timeline.ts`), and the CLI's timeline
 * events, which must read as its lines do. Not a stability promise.
 */
export function redactString(input: string, redact?: RegExp[]): string {
  return redactText(input, ensureGlobalFlags(redact));
}

/** ` = "value"`, JSON-escaped and redacted, or `""` when the node has none.
 *  The one place a value is formatted, so every view prints it alike. */
function valueText(node: SemanticNode, redact?: RegExp[]): string {
  const value = node.a11y.value;
  return value === undefined
    ? ""
    : ` = ${JSON.stringify(redactText(value, redact))}`;
}

/**
 * The shared node label — `role "name" = "value" (level N)` — with no
 * indentation and no focus marker. This is the vocabulary every serializer
 * speaks; `serializeTree` wraps it with indent + focus, `serializeTreeDiff`
 * prefixes it with `+`/`-`/`~`. The value appears only when `values` is on and
 * the node has one; it is JSON-escaped, so an empty string, a quote or a
 * trailing space stays visible. Never contains a node id (ids are internal,
 * test-order-dependent).
 */
function nodeLabel(
  node: SemanticNode,
  redact?: RegExp[],
  values = false,
): string {
  const name = redactText(node.a11y.name, redact);
  const nameSuffix = name ? ` "${name}"` : "";
  const valueSuffix = values ? valueText(node, redact) : "";
  const level = node.a11y.properties?.level;
  const levelSuffix = level ? ` (level ${level})` : "";
  return `${node.a11y.role}${nameSuffix}${valueSuffix}${levelSuffix}`;
}

/** A node's ` {…}` states block, or nothing when `states` is off. The diff's
 *  labels never call this, so a `~` line never shows a state twice. */
function blockWriter(
  states: boolean,
  redact: RegExp[] | undefined,
): (node: SemanticNode) => string {
  if (!states) return () => "";
  const redactor = (text: string) => redactText(text, redact);
  return (node) => statesBlock(node.a11y, redactor);
}

/**
 * Is this input a live DOM root (vs an already-extracted tree)? Feature-detects
 * the `Element` global first: in plain Node — no jsdom, no browser — a bare
 * `instanceof Element` throws (`Element` is undefined), which used to make
 * every serializer here unusable on a perfectly good `ExtractionResult`, e.g.
 * one produced over CDP or deserialized from a snapshot. No `Element` global
 * means no way the caller holds a DOM root, so the answer is simply false.
 */
function isDomRoot(input: SerializeInput): input is Element {
  return typeof Element !== "undefined" && input instanceof Element;
}

/**
 * Resolve an input to a tree, extracting from the DOM only when needed.
 *
 * The non-Element branch is CHECKED. Returning `input` unexamined meant
 * `serializeTree(42)` produced `""` — and an empty string committed through
 * `toMatchSnapshot()` is a test that passes forever while asserting nothing,
 * which is a worse failure than a crash and far harder to notice.
 */
function toTree(
  input: SerializeInput,
  mode: "a11y" | "dom",
  fn: string,
  { redactInput, exclude }: Pick<SerializeOptions, "redactInput" | "exclude">,
): ExtractionResult {
  // Any truthy value, as the extractor reads it: one answer to "was strict
  // mode asked for", whichever branch runs.
  const strict = Boolean(redactInput);
  if (isDomRoot(input)) {
    return extractFor(fn, input, mode, { redactInput: strict, exclude });
  }
  if (!isExtractionResult(input)) throw treeInputError(fn, input);
  requireSameExclude(fn, input, exclude);
  // A privacy option that silently did nothing would be worse than none.
  if (strict && input.source?.redactInput !== true) {
    throw new TypeError(
      `${fn}: { redactInput: true } needs a tree extracted in strict mode. ` +
        "Pass the DOM root instead, or extract with { redactInput: true }.",
    );
  }
  return input;
}

/**
 * Indent depth for each node we print, counted as its number of *printed*
 * ancestors.
 *
 * `node.depth` is the node's depth in the extracted tree, which is the wrong
 * ruler here: this serializer hides nodes (generics, and anything `linearize`
 * filters), and a hidden node's slot has to close up behind it. Printing
 * `node.depth` instead left children indented under a parent that isn't on the
 * page — a `<div aria-label="Decor">` around a button rendered the button as a
 * child of whatever preceded it. Counting printed ancestors is also why this
 * walks `parentId` rather than comparing depths: two nodes at the same depth
 * can have different parents, only one of which survived.
 */
function printedDepths(
  tree: ExtractionResult,
  printed: SemanticNode[],
): Map<string, number> {
  const printedIds = new Set(printed.map((n) => n.id));
  const depths = new Map<string, number>();

  const depthOf = (id: string): number => {
    const cached = depths.get(id);
    if (cached !== undefined) return cached;
    const parentId = tree.nodes.get(id)?.parentId;
    const depth = parentId
      ? depthOf(parentId) + (printedIds.has(parentId) ? 1 : 0)
      : 0;
    depths.set(id, depth);
    return depth;
  };

  for (const node of printed) depthOf(node.id);
  return depths;
}

/**
 * Serialize the full semantic tree (or a DOM root) as a deterministic indented
 * string of roles + accessible names.
 *
 * The format is stable across runs: roles, accessible names, a `{…}` states
 * block (see {@link SerializeOptions.states}), and a `[focused]` marker on the
 * element focused at extraction time — no node ids, no timestamps. Determinism is run-to-run (same steps → same focus → same
 * output); pass `markFocus: false` to drop the marker. Suitable for snapshot
 * comparisons and shareable reports.
 */
export function serializeTree(
  input: SerializeInput,
  options: SerializeOptions = {},
): string {
  const {
    mode = "a11y",
    includeGeneric = false,
    markFocus = true,
    values = false,
    states = true,
  } = options;
  const redact = ensureGlobalFlags(options.redact);
  const tree = toTree(input, mode, "serializeTree", options);
  const block = blockWriter(states, redact);
  const focusedId = markFocus ? tree.focusedId : undefined;

  const printed = linearize(tree).filter(
    (node) =>
      includeGeneric ||
      node.a11y.role !== "generic" ||
      // A role-less editor is a `generic` holding what was typed: with values
      // on, it is a field worth a line, not a wrapper to fold away.
      (values && node.a11y.value !== undefined) ||
      // Likewise a `generic` with a state, such as a `<details>` summary's
      // `expanded`: with states on, the state is what a line is for.
      (states && carriesState(node.a11y)) ||
      // And the focused one (an unnamed `<form tabindex="-1">` focused after a
      // failed submit): its line is where the `[focused]` marker goes.
      node.id === focusedId,
  );
  const depths = printedDepths(tree, printed);

  const lines: string[] = [];
  for (const node of printed) {
    const indent = "  ".repeat(depths.get(node.id) ?? 0);
    const focusSuffix = node.id === focusedId ? " [focused]" : "";
    lines.push(
      `${indent}${nodeLabel(node, redact, values)}${block(node)}${focusSuffix}`,
    );
  }
  return underExcluded(lines.join("\n"), options.exclude);
}

/**
 * Serialize the heading outline (`h1`..`h6` in document order) as an indented
 * string. Accepts a DOM root or a pre-extracted tree.
 */
export function serializeOutline(
  input: SerializeInput,
  options: SerializeOptions = {},
): string {
  const { markFocus = true } = options;
  const redact = ensureGlobalFlags(options.redact);
  const tree = toTree(input, "a11y", "serializeOutline", options);
  const focusedId = markFocus ? tree.focusedId : undefined;
  const entries = getOutline(tree);
  const lines = entries.map((e) => {
    const marker = e.id === focusedId ? " [focused]" : "";
    const name = redactText(e.name, redact);
    return `${"  ".repeat(Math.max(0, e.level - 1))}h${e.level} ${name}${marker}`;
  });
  return underExcluded(lines.join("\n") || "(no headings)", options.exclude);
}

/**
 * Serialize the computed tab order — role + accessible name, one stop per line,
 * in the order a user encounters while pressing Tab. Accepts a DOM root or a
 * pre-extracted tree.
 *
 * Given an element, the sequence is read from the DOM view, so a focusable
 * control inside `aria-hidden="true"` is listed, marked `[aria-hidden]` before
 * any `[focused]`: keyboard focus lands there and a screen reader announces
 * nothing. A tree handed in is used as given, so an a11y-view tree still prints,
 * without ghost stops.
 *
 * Lines are NOT prefixed with a sequence number. Line order already conveys the
 * sequence, and a hard-coded `NN.` prefix renumbered every following line the
 * moment one focusable element was inserted near the top — turning a committed
 * snapshot's diff into whole-file churn for a single real change. This is the
 * canonical, diff-stable form: store and diff it as-is.
 *
 * For a human- or agent-read listing where an explicit "stop 7" helps — a
 * terminal print, an MCP response, an exported report — wrap the result with
 * {@link numberTabStops} at render time. Keep numbering a presentation step;
 * never store the numbered form.
 */
export function serializeTabSequence(
  input: SerializeInput,
  options: SerializeOptions = {},
): string {
  const { markFocus = true, values = false, states = true } = options;
  const redact = ensureGlobalFlags(options.redact);
  // The DOM view, which keeps a focusable control inside `aria-hidden`; the
  // a11y view drops it, so a ghost stop could never show.
  const tree = toTree(input, "dom", "serializeTabSequence", options);
  const line = tabStopWriter(redact, values, states);
  const focusedId = markFocus ? tree.focusedId : undefined;
  const stops = getTabSequence(tree).map(
    (n) =>
      `${line(n)}${isGhostStop(n) ? " [aria-hidden]" : ""}${n.id === focusedId ? " [focused]" : ""}`,
  );
  return underExcluded(
    stops.join("\n") || "(nothing focusable)",
    options.exclude,
  );
}

/** One tab stop's line, `role "name" = "value" {states}`, with no marker.
 *  `redact` is already normalized by {@link ensureGlobalFlags}. */
function tabStopWriter(
  redact: RegExp[] | undefined,
  values: boolean,
  states: boolean,
): (node: SemanticNode) => string {
  const block = blockWriter(states, redact);
  return (n) => {
    const redacted = redactText(n.a11y.name, redact);
    const name = redacted ? ` "${redacted}"` : "";
    const value = values ? valueText(n, redact) : "";
    return `${n.a11y.role}${name}${value}${block(n)}`;
  };
}

/**
 * One node as a line of {@link serializeTabSequence} prints it —
 * `role "name" {states}`, with ` = "value"` when `values` is on — and no
 * `[focused]` marker. For a reader that names one node the way the tab view
 * does, such as the timeline's focus lines.
 *
 * @internal For `serializeTimeline` (`timeline.ts`); not in the package's index.
 */
export function serializeTabStop(
  node: SemanticNode,
  options: Pick<SerializeOptions, "redact" | "values" | "states"> = {},
): string {
  const { values = false, states = true } = options;
  return tabStopWriter(ensureGlobalFlags(options.redact), values, states)(node);
}

/**
 * Add a `NN. ` sequence number to each line of {@link serializeTabSequence}
 * output — `link "Home"` → `01. link "Home"` — for a human- or agent-read
 * listing where an explicit ordinal helps.
 *
 * This is a PRESENTATION step: apply it at render time (a terminal print, an MCP
 * response, an exported report) and never store or diff the result — the numbers
 * renumber on every insertion, which is exactly the churn the unnumbered
 * canonical form avoids. It is the inverse of the diff engine's `stripTabIndex`
 * (`@real-a11y-dev/snapshot`): `stripTabIndex(numberTabStops(line)) === line`.
 *
 * The `(nothing focusable)` sentinel and empty input pass through unchanged.
 */
export function numberTabStops(tabs: string): string {
  // A sequence read with `exclude` opens with what it left out: no stop.
  const { header, view } = splitExcluded(tabs);
  if (view === "" || view === "(nothing focusable)") return tabs;
  const numbered = view
    .split("\n")
    .map((line, i) => `${String(i + 1).padStart(2, "0")}. ${line}`);
  return header + numbered.join("\n");
}

// ─── tree diff ───────────────────────────────────────────────────────────────

export interface TreeDiffSerializeOptions {
  /** Redact matching substrings from names/values (like `SerializeOptions.redact`). */
  redact?: RegExp[];
  /**
   * Focus at the two capture points, resolved by the CALLER (a captured tree
   * can't answer "what was focused then" after the fact, and core `diffTrees`
   * stays focus-agnostic). When the focused node differs, a trailing
   * `focus: <before> → <after>` line is rendered; `(none)` marks a null side.
   */
  focusBefore?: SemanticNode | null;
  focusAfter?: SemanticNode | null;
  /**
   * Report what fields hold (ADR-0001): an `a11y.value` change line
   * (`~ textbox "Search": a11y.value (unset) → "hello"`), and the value on an
   * added or removed node's label. Default `false`, which leaves value changes
   * out entirely — a diff that differs only in a field's contents renders
   * `(no changes)`, exactly as before values were modelled.
   */
  values?: boolean;
  /**
   * Print a container's `childIds` line when its `+`/`-` lines already
   * explain it. Default `true`. With `false`, the line is left out when every
   * child the container gained or lost has its own `+`/`-` line and the
   * children it kept stay in order. It still prints for a child that moved in
   * from elsewhere (no `+`/`-` line), a reorder, and a change that also
   * reorders the children it kept. The line is also the only one that says
   * which container a node was added to or removed from.
   */
  childIds?: boolean;
}

/** `n children` / `1 child` — child-LIST changes render as counts, never ids. */
function childCount(n: number): string {
  return `${n} ${n === 1 ? "child" : "children"}`;
}

/**
 * A child-list change, id-free. core flags `childIds` when the child count OR
 * the child order differs, so counts alone would render a pure reorder as an
 * identical `N → N` (a change line showing no difference). Instead: report the
 * count transition, annotate `(reordered)` when surviving children moved, and
 * render a pure reorder as `reordered (N children)` — no misleading arrow. Ids
 * are used only to detect membership/order changes, never emitted; the exact
 * permutation isn't recoverable here (the moved children carry no change of
 * their own), so a reorder is reported as a fact, not a sequence.
 */
function childIdsDetail(change: NodeChange): string {
  const { before, after, gained, lost, reordered } = childListChange(change);
  if (gained.length + lost.length === 0) {
    // Same membership, so `childIds` was flagged for order alone.
    return `childIds reordered (${childCount(after.length)})`;
  }
  const suffix = reordered ? " (reordered)" : "";
  return `childIds ${childCount(before.length)} → ${childCount(after.length)}${suffix}`;
}

/** What a container's child list did, from {@link childListChange}. */
interface ChildListChange {
  before: string[];
  after: string[];
  /** Ids in `after` and not in `before`. */
  gained: string[];
  /** Ids in `before` and not in `after`. */
  lost: string[];
  /** Whether the children on BOTH sides changed relative order. */
  reordered: boolean;
}

/** What a container's child list did between the two sides of a change. */
function childListChange(change: NodeChange): ChildListChange {
  const before = change.before.childIds;
  const after = change.after.childIds;
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  const kept = (ids: string[], other: Set<string>) =>
    ids.filter((id) => other.has(id)).join(",");
  return {
    before,
    after,
    gained: after.filter((id) => !beforeSet.has(id)),
    lost: before.filter((id) => !afterSet.has(id)),
    reordered: kept(before, afterSet) !== kept(after, beforeSet),
  };
}

/** Walk a dot-path (`a11y.states.expanded`) to its value; undefined if absent. */
function resolvePath(node: SemanticNode, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (acc, key) =>
        acc == null ? undefined : (acc as Record<string, unknown>)[key],
      node,
    );
}

/** A single field value, rendered: strings quoted (and redacted), `(unset)`
 *  for a field present on only one side. */
function formatValue(value: unknown, redact?: RegExp[]): string {
  if (value === undefined) return "(unset)";
  if (typeof value === "string") {
    return JSON.stringify(redactText(value, redact));
  }
  return JSON.stringify(value);
}

/**
 * True when a container's `childIds` change says nothing its `+`/`-` lines
 * don't: it gained or lost a child, every child it gained is in `diff.added`
 * and every child it lost in `diff.removed`, and the children it kept stay in
 * order.
 */
function childIdsExplained(change: NodeChange, diff: TreeDiff): boolean {
  const { gained, lost, reordered } = childListChange(change);
  const listed = (ids: string[], nodes: SemanticNode[]) =>
    ids.every((id) => nodes.some((n) => n.id === id));
  return (
    gained.length + lost.length > 0 &&
    !reordered &&
    listed(gained, diff.added) &&
    listed(lost, diff.removed)
  );
}

/**
 * True when a node's `dom.textContent` change repeats its `a11y.name` change:
 * on each side the text is the name, so the name changed between the same two
 * strings and its line already says it. Where the two differ — an `aria-label`
 * that stays put, a name from `aria-labelledby`, or one that also reads nested
 * elements — both lines print. So does the text line of a diff whose `changes`
 * a caller filtered `a11y.name` out of: no name line would say it.
 */
const textRepeatsName = ({ before, after, changes }: NodeChange): boolean =>
  changes.includes("a11y.name") &&
  before.dom?.textContent === before.a11y.name &&
  after.dom?.textContent === after.a11y.name;

const RELATIONS_PATH = "a11y.relations.";

/**
 * A changed relation, its targets by label, never by id: `a11y.relations.
 * activedescendant option "Spain" → option "France"`, `(none)` for a key
 * the node did not have.
 */
function relationDetail(
  change: NodeChange,
  path: string,
  redact?: RegExp[],
): string {
  const key = path.slice(RELATIONS_PATH.length) as RelationKey;
  const side = (node: SemanticNode, targets: "before" | "after"): string => {
    const ids = node.a11y.relations?.[key] ?? [];
    const labels = ids.map((id) => {
      const target = change.targets?.[targets].get(id);
      return target ? nodeLabel(target, redact) : "(unknown)";
    });
    return labels.length > 0 ? labels.join(", ") : "(none)";
  };
  return `${path} ${side(change.before, "before")} → ${side(change.after, "after")}`;
}

/** `<path> <before> → <after>` for one changed field of a node. */
function changeDetail(
  change: NodeChange,
  path: string,
  redact?: RegExp[],
): string {
  if (path === "childIds") return childIdsDetail(change);
  if (path.startsWith(RELATIONS_PATH))
    return relationDetail(change, path, redact);
  const before = formatValue(resolvePath(change.before, path), redact);
  const after = formatValue(resolvePath(change.after, path), redact);
  return `${path} ${before} → ${after}`;
}

/** `focus: <before> → <after>`, or null when focus didn't move. */
function focusLine(
  before: SemanticNode | null | undefined,
  after: SemanticNode | null | undefined,
  redact?: RegExp[],
): string | null {
  // A transition needs BOTH endpoints. `undefined` = "not supplied" (caller
  // isn't tracking focus, or supplied only one side); only an explicit `null`
  // means "nothing focused". Conflating them would render a one-sided call as
  // a false focus-lost/gained claim, so require both to be present.
  if (before === undefined || after === undefined) return null;
  const beforeId = before?.id ?? null;
  const afterId = after?.id ?? null;
  if (beforeId === afterId) return null; // both null, or the same node
  const from = before ? nodeLabel(before, redact) : "(none)";
  const to = after ? nodeLabel(after, redact) : "(none)";
  return `focus: ${from} → ${to}`;
}

/**
 * Serialize a {@link TreeDiff} (from core `diffTrees`) as a committable,
 * snapshot-stable change list — the interaction-effect counterpart to
 * `serializeTree`. Assert what one interaction changed in a single line each:
 *
 * ```
 * + option "Spain"
 * - listitem "Old entry"
 * ~ combobox "Country": a11y.states.expanded false → true
 * ~ main "Results": childIds 3 children → 5 children
 * focus: button "Country" → listbox "Countries"
 * ```
 *
 * One line per added/removed node, one per (node, changed-field) pair, then an
 * optional focus transition (see {@link TreeDiffSerializeOptions}). A text
 * change that is also the node's name change prints once, as `a11y.name`: the
 * `dom.textContent` line would repeat its strings. Nodes are
 * labeled `role "name" (level N)` — never a node id, so the output is stable
 * across runs and safe to commit. Section order and within-section order follow
 * the diff's own (document) order; an empty diff renders `(no changes)`.
 */
export function serializeTreeDiff(
  diff: TreeDiff,
  options: TreeDiffSerializeOptions = {},
): string {
  const { focusBefore, focusAfter, values = false, childIds = true } = options;
  const redact = ensureGlobalFlags(options.redact);
  const lines: string[] = [];
  // A field left out: a value change unless asked for, a text change its name
  // line already says, or a child list its +/- lines already explain when
  // `childIds` is off.
  const omitted = (change: NodeChange, path: string): boolean =>
    (path === "a11y.value" && !values) ||
    (path === "dom.textContent" && textRepeatsName(change)) ||
    (path === "childIds" && !childIds && childIdsExplained(change, diff));

  for (const node of diff.added) {
    lines.push(`+ ${nodeLabel(node, redact, values)}`);
  }
  for (const node of diff.removed) {
    lines.push(`- ${nodeLabel(node, redact, values)}`);
  }
  for (const change of diff.changed) {
    // A changed node's label carries no value: its `a11y.value` line does.
    const label = nodeLabel(change.after, redact);
    for (const path of change.changes) {
      if (omitted(change, path)) continue;
      lines.push(`~ ${label}: ${changeDetail(change, path, redact)}`);
    }
  }

  const focus = focusLine(focusBefore, focusAfter, redact);
  if (focus) lines.push(focus);

  return lines.length ? lines.join("\n") : "(no changes)";
}
