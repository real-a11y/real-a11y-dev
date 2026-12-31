/**
 * The DOM half of a native read: one batched walk of a document, recording
 * per backend node what the accessibility tree can't say (tag, allowlisted
 * attributes, locator, labels, the field a UA-shadow node belongs to). Split
 * out of `native-tree.ts`, so a frame read in its own session
 * (`native-read.ts`) walks its document the same way.
 */

import {
  buildCssPath,
  domChoiceReads,
  domLabels,
  LOCATOR_BOUNDARY,
  nativePageAttributes,
  opensFieldInternals,
  PANEL_HOST_ATTRIBUTE,
} from "@real-a11y-dev/core";
import type { CDPSession } from "playwright";

import { attributeOf, readDomRoot, type DomNode } from "./dom-document.js";
import { createLocatorIndex } from "./native-locator.js";
import type { NativeDomInfo } from "./native-sensitivity.js";

/** Structural / accessibility attributes we surface on the `dom` facet.
 *  Deliberately an ALLOWLIST — `value` and any other content-bearing or
 *  potentially-sensitive attribute is simply never copied (R1). */
const DOM_ATTR_ALLOWLIST = new Set([
  "id",
  "type",
  "role",
  "href",
  "alt",
  "title",
  "placeholder",
  "aria-label",
  "aria-describedby",
  "name",
  "for",
  "controls",
  "autoplay",
  "loop",
  "muted",
  "poster",
  "src",
  "lang",
  "dir",
  "disabled",
  "readonly",
  "required",
  "checked",
  "selected",
  "multiple",
  "open",
  "hidden",
  "autocomplete",
]);

/**
 * Filter a CDP flat attribute list (`[name, value, name, value, …]`) down to
 * {@link DOM_ATTR_ALLOWLIST}. This is the R1 redaction gate: any attribute not
 * on the allowlist — most importantly `value` — is dropped, so no field value
 * ever reaches a node's `dom` facet. Exported so the gate is directly
 * unit-testable.
 */
export function allowlistAttributes(flat: string[]): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const key = flat[i];
    if (DOM_ATTR_ALLOWLIST.has(key)) attributes[key] = flat[i + 1];
  }
  return attributes;
}

/** The field a node in `node`'s shadow root `sub` belongs to: `host` if
 *  the node already is inside one, else `node` itself when `sub` is where a
 *  form control draws what it holds (core's `opensFieldInternals`). */
function shadowHost(
  node: DomNode,
  sub: DomNode,
  host: number | undefined,
): number | undefined {
  if (host !== undefined) return host;
  return opensFieldInternals(node.nodeName, sub.shadowRootType)
    ? node.backendNodeId
    : undefined;
}

/** The prefix a path inside `node`'s shadow root `sub` starts after: the
 *  host's locator (`hostLocator`), for an author root, open or closed, and
 *  for a user-agent one such as a `<video controls>`'s media controls. The
 *  one exception is where a form control draws what it holds (core's
 *  `opensFieldInternals`): those nodes belong to the control, through
 *  `fieldHost`, and keep the host's own `prefix`. */
function shadowPrefix(
  node: DomNode,
  sub: DomNode,
  hostLocator: string | undefined,
  prefix: string | undefined,
): string | undefined {
  if (opensFieldInternals(node.nodeName, sub.shadowRootType)) return prefix;
  return hostLocator || prefix;
}

/** What {@link enrichFromDom} records: each backend node's info, and (in
 *  strict mode) the backend ids below an editable region. */
export interface NativeDom {
  info: Map<number, NativeDomInfo>;
  inEditable: ReadonlySet<number>;
  /** The document as walked. Its node ids are known to this session from
   *  the walk, which is what lets `DOM.querySelector` resolve a root
   *  selector against it (`matchNativeRoot`). */
  document: DomNode;
}

/**
 * One CDP round-trip: the whole DOM tree (backendNodeId + tagName +
 * attributes) → a `backendDOMNodeId → { tagName, attributes, locator }` map.
 * Attributes are filtered to {@link DOM_ATTR_ALLOWLIST} as they are read, so no
 * field value is ever placed on a node (R1). This is the batched enrichment of
 * RFC finding R3 — no per-node `resolveNode` / `callFunctionOn`.
 *
 * The locator is computed *here*, during this same walk, because this is the
 * only place the native path ever sees document structure. Findings run in
 * Node with no live element, so without this they carry no "where" at all —
 * and `audit` is documented as rule · severity · locator. Computing it here
 * costs nothing extra: the parent/child links are already in hand.
 *
 * Below an `editableRoots` element the walk ignores `id`s, so a locator inside
 * an editor anchors on the nearest id outside it (typically the host's own):
 * an editor may derive a heading's `id` from its typed text. Only strict mode
 * passes any.
 *
 * The walk enters every same-process frame's document (`contentDocument`),
 * where a path stops at the frame's own `<html>`, and every shadow root, where
 * a path stops at the root. A locator inside either starts with its
 * `<iframe>`'s or its shadow host's and core's `LOCATOR_BOUNDARY` (` >>> `),
 * chained through every frame and author shadow root on the way down
 * (`#frame >>> x-card >>> button`), and through a user-agent root such as a
 * `<video controls>`'s. The user-agent root where a form control draws its
 * value takes no prefix: its nodes belong to the control (`fieldHost`).
 *
 * A frame in another process is walked in its own session, from `start`: the
 * locator of its `<iframe>` in the parent document (`frame`), and whether
 * that `<iframe>` sits inside an editable region there (`inside`).
 */
export async function enrichFromDom(
  client: CDPSession,
  editableRoots: ReadonlySet<number> = new Set(),
  start: { frame?: string; inside?: boolean } = {},
): Promise<NativeDom> {
  const out = new Map<number, NativeDomInfo>();
  const inEditable = new Set<number>();
  const root = await readDomRoot(client);
  const labelsOf = domLabels(root);

  const locators = createLocatorIndex();

  // Record `node` (an element, a document, a shadow root), backend id `id`,
  // and return its locator: its path, after `prefix` (the locator of the
  // `<iframe>` or shadow host whose tree holds it) if it has one. The node itself, never a copy: the locator index knows nodes
  // by identity.
  const record = (
    node: DomNode,
    id: number,
    host: number | undefined,
    prefix: string | undefined,
  ): string | undefined => {
    if (!node.nodeName) return undefined;
    const ariaValueText = attributeOf(node, "aria-valuetext");
    const pageAttributes = nativePageAttributes(node.attributes ?? []);
    const labels = labelsOf(id) ?? [];
    const path = buildCssPath(node, locators.adapter);
    const locator =
      prefix === undefined
        ? path
        : path
          ? `${prefix}${LOCATOR_BOUNDARY}${path}`
          : prefix;
    out.set(id, {
      tagName: node.nodeName.toLowerCase(),
      attributes: allowlistAttributes(node.attributes ?? []),
      locator,
      ...(ariaValueText !== null ? { ariaValueText } : {}),
      ...(pageAttributes ? { pageAttributes } : {}),
      ...(host !== undefined ? { fieldHost: host } : {}),
      ...(labels.length > 0 ? { labels } : {}),
    });
    return locator;
  };

  // A `::before` or `::after` Chromium lays out as a box has a node of its
  // own in the tree: recorded as seen, with no element to describe.
  const recordPseudo = (pseudo: DomNode, host: number | undefined): void => {
    if (typeof pseudo.backendNodeId !== "number") return;
    out.set(pseudo.backendNodeId, {
      tagName: (pseudo.nodeName ?? "").toLowerCase(),
      attributes: {},
      pseudo: true,
      ...(host !== undefined ? { fieldHost: host } : {}),
    });
  };

  // `host`: the form control whose user-agent shadow root, where it draws its
  // value, holds this node (`NativeDomInfo.fieldHost`). `prefix`: the
  // locator of the `<iframe>` or author shadow host whose tree holds it, if
  // any.
  const walk = (
    node: DomNode,
    inside: boolean,
    host: number | undefined,
    prefix: string | undefined,
  ): void => {
    locators.link(node, inside);
    const id = node.backendNodeId;
    if (inside && id !== undefined) inEditable.add(id);
    const locator =
      id === undefined ? undefined : record(node, id, host, prefix);
    const below = inside || (id !== undefined && editableRoots.has(id));
    for (const child of node.children ?? []) walk(child, below, host, prefix);
    if (node.contentDocument) {
      walk(node.contentDocument, below, undefined, locator || prefix);
    }
    for (const sub of node.shadowRoots ?? []) {
      walk(
        sub,
        below,
        shadowHost(node, sub, host),
        shadowPrefix(node, sub, locator, prefix),
      );
    }
    for (const pseudo of node.pseudoElements ?? []) recordPseudo(pseudo, host);
  };
  walk(root, start.inside === true, undefined, start.frame);
  // Where a sensitive field's choice is made by a relation Chromium's tree
  // drops, and what marks itself chosen where the tree doesn't say: see
  // NativeDomInfo.choiceTarget and .chosen.
  markChoiceReads(out, domChoiceReads(root));
  markPanels(out, root);
  return { info: out, inEditable, document: root };
}

/** Mark every node of `out` at or under one of this project's own panels
 *  (`NativeDomInfo.panel`), its shadow roots and frames included. */
function markPanels(out: Map<number, NativeDomInfo>, root: DomNode): void {
  const stack = [{ node: root, panel: false }];
  while (stack.length > 0) {
    const { node, panel: above } = stack.pop()!;
    const panel = above || attributeOf(node, PANEL_HOST_ATTRIBUTE) !== null;
    const info =
      panel && node.backendNodeId !== undefined
        ? out.get(node.backendNodeId)
        : undefined;
    if (info) info.panel = true;
    const below = [
      ...(node.children ?? []),
      ...(node.shadowRoots ?? []),
      ...(node.pseudoElements ?? []),
      ...(node.contentDocument ? [node.contentDocument] : []),
    ];
    for (const child of below) stack.push({ node: child, panel });
  }
}

/** Record core's `domChoiceReads` on each element of `out` it names. */
function markChoiceReads(
  out: Map<number, NativeDomInfo>,
  reads: ReturnType<typeof domChoiceReads>,
): void {
  const flags = [
    [reads.targets, "choiceTarget"],
    [reads.chosen, "chosen"],
    [reads.items, "choiceItem"],
  ] as const;
  for (const [ids, flag] of flags) {
    for (const id of ids) {
      const info = out.get(id);
      if (info) info[flag] = true;
    }
  }
}
