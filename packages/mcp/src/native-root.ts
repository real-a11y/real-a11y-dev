/**
 * `rootSelector` on the reads of Chromium's accessibility tree: the zod
 * fragment, the line a scoped result opens with, and how a refused root is
 * worded.
 *
 * The scope itself is `browser`'s (`nativeTree`'s `rootSelector`): the whole
 * document is read and classified, then cut at the element, so a scoped tree
 * withholds exactly what the whole one does (ADR-0001), and every row inside
 * the root is the whole tree's own row. `get_tab_order` and `start_timeline`
 * have a `rootSelector` too (`tool-output.ts`), which starts an in-page walk
 * at an element: one name, two mechanisms.
 */

import { scopedTreeIsEmpty } from "@real-a11y-dev/browser";
import { DEFAULT_ROOT, sanitizeText } from "@real-a11y-dev/snapshot";
import { z } from "zod";

import type { SessionRecord } from "./sessions.js";

/** A tree as the session reads it. */
export type NativeTree = Awaited<
  ReturnType<SessionRecord["session"]["nativeTree"]>
>;

/**
 * One read of Chromium's tree, with the server's strict mode applied:
 * the whole document, or the element `rootSelector` names. Rejects with
 * `browser`'s `NativeRootError` for a selector that names no element.
 */
export type ReadTree = (
  rec: SessionRecord,
  rootSelector?: string,
) => Promise<NativeTree>;

/**
 * The scope of a read of Chromium's tree. Optional, with no default: left
 * out, the read is the whole document, byte for byte what it was before the
 * parameter existed.
 */
export const nativeRootSelector = z
  .string()
  .optional()
  .describe(
    "CSS selector for one element to scope this read to: that element and what it holds in the accessibility tree, instead of the whole page. The first match in the page's own document, as document.querySelector finds it — never inside an <iframe> or a shadow root. Omit for the whole page; a selector that names the document's own <body> or <html> is the whole page too. One that matches nothing is refused, never read as the whole page. The scope never widens: behind an open modal dialog a root outside the dialog reads empty.",
  );

/** A selector as one printable line: it is echoed into the agent's context. */
const shown = (selector: string): string =>
  sanitizeText(selector, { singleLine: true });

/**
 * The root a finished read was cut at: the selector the tree records
 * (`source.root`), else `body`. Not always the one that was asked for: the
 * document's own `<body>` and `<html>` are read whole, whatever selector
 * named them, and that tree records no root. A checkpoint is keyed by this,
 * so one tree never gets two identities.
 */
export function rootOfTree(tree: NativeTree): string {
  return tree.source?.root ?? DEFAULT_ROOT;
}

/**
 * The line a scoped read's result opens with, or `undefined` for a
 * whole-document one. A result is read out of sight of the call that made
 * it, and has no structured form to carry the root in, so a scoped one says
 * so itself: findings from one region must not pass for the page's.
 *
 * A root with nothing in the tree says why instead. The empty read is the
 * true answer (an element hidden from assistive technology, inert or behind
 * an open modal dialog, and equally an empty one), but "no issues" over
 * nothing reads as a pass.
 */
export function scopeLine(tree: NativeTree): string | undefined {
  const root = tree.source?.root;
  if (root === undefined) return undefined;
  return scopedTreeIsEmpty(tree)
    ? `Scoped to rootSelector "${shown(root)}", which has nothing in the accessibility tree (the element is empty, hidden, inert, or behind an open modal dialog), so nothing was read.`
    : `Scoped to rootSelector "${shown(root)}": that element and what it holds, not the whole page.`;
}

/** `body` under its {@link scopeLine}; unchanged for a whole-document read. */
export function withScopeLine(tree: NativeTree, body: string): string {
  const line = scopeLine(tree);
  return line === undefined ? body : `${line}\n\n${body}`;
}

/** Why `browser` refused a root (its `NativeRootRefusal`). */
export type RootRefusalReason = "invalid" | "no-match" | "changed";

/** A refused root: the reason, and the selector as the caller gave it. */
export interface RootRefusal {
  reason: RootRefusalReason;
  selector: string;
}

/**
 * `browser`'s `NativeRootError`, read by its name and fields rather than its
 * class: `buildServer` takes any `A11ySession`, and an embedder's may come
 * from another copy of the code. `undefined` for any other error.
 */
export function rootRefusalOf(err: unknown): RootRefusal | undefined {
  if (!(err instanceof Error) || err.name !== "NativeRootError") {
    return undefined;
  }
  const { reason, selector } = err as Error & {
    reason?: unknown;
    selector?: unknown;
  };
  if (reason !== "invalid" && reason !== "no-match" && reason !== "changed") {
    return undefined;
  }
  return { reason, selector: typeof selector === "string" ? selector : "" };
}

/** What each refusal says of the root, after naming it. */
const REFUSALS: Record<RootRefusalReason, (label: string) => string> = {
  "no-match": (label) => `${label} matched no element on the page.`,
  invalid: (label) => `${label} is not a valid CSS selector.`,
  changed: (label) =>
    `The page kept replacing the element ${label} matches while it was read.`,
};

/** `rootSelector "main"`, the way a refusal names the root. */
export function rootLabel(selector: string): string {
  return `rootSelector "${shown(selector)}"`;
}

/** What a refusal says of the root, with no remedy: a tool adds its own. */
export function rootRefusalFact({ reason, selector }: RootRefusal): string {
  return REFUSALS[reason](rootLabel(selector));
}

/** What the caller can do about each refusal of a selector it passed. */
const REMEDIES: Record<RootRefusalReason, string> = {
  "no-match":
    "Pass a CSS selector that matches an element in the page's own document (not inside an <iframe> or a shadow root), or omit rootSelector to read the whole page.",
  invalid:
    "Pass one document.querySelector accepts, such as main or #app, or omit rootSelector to read the whole page.",
  changed: "Let the page settle, then read again.",
};

/**
 * A refused root as a tool error's text, for a selector the call itself
 * passed: what was wrong with it, and what to pass instead. Never an empty
 * result and never the whole page: either would answer a question nobody
 * asked, and the second would report a region's findings as checked.
 */
export function rootRefusalText(refusal: RootRefusal): string {
  return `${rootRefusalFact(refusal)} ${REMEDIES[refusal.reason]}`;
}
