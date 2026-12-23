/**
 * The DOM producer's reader for `a11y.relations`: `aria-controls`,
 * `aria-details`, `aria-errormessage`, `aria-flowto` and
 * `aria-activedescendant`, resolved to the ids of nodes the tree holds.
 *
 * Resolution runs over a finished DOM-view map (a whole extraction, or a live
 * extractor's map after its patches), because what a target resolves to
 * depends on the whole tree: a target that is hidden or absent from it is
 * dropped. The a11y view then filters each list to its own nodes
 * (`buildA11yTree`).
 */
import {
  RELATION_ATTRIBUTES,
  RELATION_KEYS,
  type RelationKey,
} from "../a11y-properties.js";
import type { SemanticNode } from "../types.js";

import { elementById } from "./aria-owner.js";
import { withReadIndexes } from "./choice-withholding.js";
import {
  safeContains,
  safeGetAttribute,
  safeMatches,
  safeOwnerDocument,
} from "./clobber-safe.js";
import {
  assignedThroughAriaHiddenSlot,
  deepQuerySelectorAll,
  idScope,
  inAriaHiddenSlotAbove,
} from "./flat-tree.js";
import { withholdsChoiceItem } from "./strict-mode.js";
import { isHiddenOnlyByVisibility } from "./visibility-hidden.js";

/** The attributes {@link resolveRelations} reads, for the observer. */
export const RELATION_ATTRIBUTE_NAMES: readonly string[] = RELATION_KEYS.map(
  (key) => RELATION_ATTRIBUTES[key],
);

/** The lookups a resolution needs from the extraction's element map. */
interface RelationRefs {
  get(id: string): Element | undefined;
  findId(element: Element): string | undefined;
}

/** Whether `value` is an `aria-invalid` that is set and not false. */
function isInvalid(value: string | boolean | undefined): boolean {
  return value !== undefined && value !== false && value !== "false";
}

/** The same ids, in the same order, under every key. */
function sameRelations(
  a: SemanticNode["a11y"]["relations"],
  b: SemanticNode["a11y"]["relations"],
): boolean {
  return RELATION_KEYS.every((key) => {
    const x = a?.[key] ?? [];
    const y = b?.[key] ?? [];
    return x.length === y.length && x.every((id, i) => id === y[i]);
  });
}

/**
 * Set `a11y.relations` on the `sources` among `nodes` that have resolvable
 * targets, and clear it on every other. Idempotent. A target resolves when its
 * id names an element in the source's own id scope (the first, for a
 * duplicated id), that has a node in `nodes` and is exposed to AT. Not
 * following ARIA element reflection (`el.ariaControlsElements`) is
 * deliberate: no other DOM-producer reference follows it either.
 *
 * A node whose relations change gets a new `a11y` object, never an edit in
 * place: an earlier result's nodes share the old one, and a result already
 * handed out must not change under its holder.
 */
export function resolveRelations(
  nodes: Map<string, SemanticNode>,
  refs: RelationRefs,
  redactInput: boolean,
  sources: Iterable<string>,
): void {
  const context: Resolution = { nodes, refs, redactInput };
  for (const id of sources) {
    const node = nodes.get(id);
    if (!node) continue;
    const element = refs.get(id);
    const relations: Partial<Record<RelationKey, string[]>> = {};
    for (const key of element ? RELATION_KEYS : []) {
      const raw = safeGetAttribute(element!, RELATION_ATTRIBUTES[key]);
      if (raw === null) continue;
      // WAI-ARIA 1.2: user agents MUST NOT expose `aria-errormessage` for an
      // object that is not invalid.
      if (key === "errormessage" && !isInvalid(node.a11y.states["invalid"])) {
        continue;
      }
      const ids = targetIds(element!, raw, key, context);
      if (ids.length > 0) relations[key] = ids;
    }
    const next = Object.keys(relations).length > 0 ? relations : undefined;
    if (sameRelations(node.a11y.relations, next)) continue;
    const { relations: _old, ...rest } = node.a11y;
    node.a11y = next ? { ...rest, relations: next } : rest;
  }
}

/**
 * Whether `node`, and every ancestor in the tree, is exposed to AT. The DOM
 * view keeps what `aria-hidden` hides, and marks only the element that carries
 * the attribute, so a target inside a hidden wrapper is found by its parents.
 * An ancestor hidden by `visibility:hidden` alone doesn't hide a child that
 * sets `visibility:visible`, as in the a11y view's own projection.
 */
function exposedInTree(
  node: SemanticNode,
  nodes: ReadonlyMap<string, SemanticNode>,
  refs: RelationRefs,
): boolean {
  // The target itself must be exposed. Only an ancestor hidden by
  // `visibility:hidden` is passed through, since a child can set it visible.
  if (!node.a11y.isExposedToAT) return false;
  const seen = new Set<string>();
  for (
    let cur: SemanticNode | undefined = node.parentId
      ? nodes.get(node.parentId)
      : undefined;
    cur && !seen.has(cur.id);
    cur = cur.parentId ? nodes.get(cur.parentId) : undefined
  ) {
    seen.add(cur.id);
    if (cur.a11y.isExposedToAT) continue;
    const element = refs.get(cur.id);
    if (!element || !isHiddenOnlyByVisibility(element)) return false;
  }
  return true;
}

/** What one resolution reads. */
interface Resolution {
  nodes: Map<string, SemanticNode>;
  refs: RelationRefs;
  redactInput: boolean;
}

function targetIds(
  source: Element,
  raw: string,
  key: RelationKey,
  { nodes, refs, redactInput }: Resolution,
): string[] {
  const tokens = raw.split(/[ \t\n\f\r]+/).filter(Boolean);
  const scope = idScope(source);
  const out: string[] = [];
  // `aria-activedescendant` takes a single IDREF.
  for (const token of key === "activedescendant"
    ? tokens.slice(0, 1)
    : tokens) {
    const target = elementById(scope, token);
    const targetId = target ? refs.findId(target) : undefined;
    const node = targetId ? nodes.get(targetId) : undefined;
    if (!targetId || !node || !exposedInTree(node, nodes, refs)) continue;
    // ADR-0001: a link to one item of a withheld choice singles it out, which
    // is what `choiceWithheld` says must not be singled out. Whatever the key:
    // `aria-controls` naming the chosen option says as much as the active
    // descendant does. A link to the popup around the items stays.
    if (
      node.a11y.choiceWithheld ||
      withholdsChoiceItem(target!, node.a11y.role, redactInput)
    ) {
      continue;
    }
    out.push(targetId);
  }
  return out;
}

const SOURCE_SELECTOR = RELATION_ATTRIBUTE_NAMES.map((n) => `[${n}]`).join(",");

/**
 * {@link resolveRelations} for an extraction rooted at `root`, with the
 * extraction's read indexes so each id lookup is not a scan. Only the
 * elements that carry a relation attribute are read (one selector over the
 * tree, light and shadow), and the nodes that have relations already, to
 * clear them: the cost follows the relations on the page, not its size.
 */
export function resolveRelationsIn(
  root: Element,
  nodes: Map<string, SemanticNode>,
  refs: RelationRefs,
  redactInput: boolean,
): void {
  const sources = new Set<string>();
  // From the document, not only from `root`: a scope inside a shadow root can
  // hold light-DOM controls that a slot assigns to it, which no walk down from
  // `root` meets. And from `root` too, since a closed shadow root's inside is
  // not reachable from the document. Only elements the extraction walked have
  // an id to find.
  const top = safeOwnerDocument(root).documentElement;
  // `contains` stops at a shadow boundary; `isConnected` does not.
  const from =
    top && (root.isConnected || safeContains(top, root)) ? top : root;
  const found = new Set([
    root,
    ...deepQuerySelectorAll(from, SOURCE_SELECTOR),
    ...(from === root ? [] : deepQuerySelectorAll(root, SOURCE_SELECTOR)),
  ]);
  for (const el of found) {
    const id = refs.findId(el);
    if (
      id &&
      nodes.has(id) &&
      (el !== root || safeMatches(el, SOURCE_SELECTOR)) &&
      // What an `aria-hidden` slot renders refers to nothing AT can reach: the
      // walk keeps it for Tab, and its relations must not hold a target's
      // generic wrapper in the a11y view.
      !(assignedThroughAriaHiddenSlot(el) || inAriaHiddenSlotAbove(el))
    ) {
      sources.add(id);
    }
  }
  for (const [id, node] of nodes) if (node.a11y.relations) sources.add(id);
  if (sources.size === 0) return;
  withReadIndexes(root, () =>
    resolveRelations(nodes, refs, redactInput, sources),
  );
}

/**
 * The ids of the nodes that are a source or a target of a relation they
 * resolve: a `generic` among them is not folded away, since a reference needs
 * an accessible object to point at.
 */
export function relatedNodeIds(
  nodes: ReadonlyMap<string, SemanticNode>,
): Set<string> {
  const related = new Set<string>();
  for (const [id, node] of nodes) {
    const relations = node.a11y.relations;
    if (!relations) continue;
    related.add(id);
    for (const key of RELATION_KEYS) {
      for (const target of relations[key] ?? []) related.add(target);
    }
  }
  return related;
}

/**
 * `node`'s relations with the targets `has` doesn't hold left out, or the
 * node's own `a11y` when nothing is left out. Never mutates `node`: a view's
 * node shares its `a11y` with the DOM view's.
 */
export function relationsWithin(
  node: SemanticNode,
  has: (id: string) => boolean,
): SemanticNode["a11y"] {
  const relations = node.a11y.relations;
  if (!relations) return node.a11y;
  const kept: Partial<Record<RelationKey, string[]>> = {};
  let changed = false;
  for (const key of RELATION_KEYS) {
    const ids = relations[key];
    if (!ids) continue;
    const within = ids.filter(has);
    if (within.length !== ids.length) changed = true;
    if (within.length > 0) kept[key] = within;
  }
  if (!changed) return node.a11y;
  const { relations: _dropped, ...rest } = node.a11y;
  return Object.keys(kept).length > 0 ? { ...rest, relations: kept } : rest;
}
