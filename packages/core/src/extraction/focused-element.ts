import type { SemanticNode } from "../types.js";

import { safeOwnerDocument } from "./clobber-safe.js";

/**
 * Resolve the element that actually holds focus in `doc`, or `null` when
 * nothing meaningful does.
 *
 * Two normalizations matter:
 *  - Focus resting on `<body>`/`<html>` (or `null`) is the *absence* of focus,
 *    not "the body is focused" — treat it as none, so a fresh page produces no
 *    marker and committed snapshots don't churn.
 *  - `document.activeElement` reports the shadow *host* when focus is inside a
 *    shadow tree; descend through nested roots to the real target.
 */
export function resolveFocusedElement(doc: Document | null): Element | null {
  if (!doc) return null;
  let active: Element | null = doc.activeElement;
  if (!active || active === doc.body || active === doc.documentElement) {
    return null;
  }
  while (active.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
}

/**
 * The id of the focused element, kept only if that element was captured as a
 * node in `nodes` (i.e. it's inside the extracted subtree). `findId` is a pure
 * reverse lookup — an element never walked in this extraction has no id here,
 * and a stale id from a prior extraction fails the `nodes.has` membership check.
 */
export function focusedNodeId(
  root: Element,
  nodes: Map<string, SemanticNode>,
  refs: { findId(element: Element): string | undefined },
): string | undefined {
  const el = resolveFocusedElement(safeOwnerDocument(root));
  if (!el) return undefined;
  const id = refs.findId(el);
  return id && nodes.has(id) ? id : undefined;
}
