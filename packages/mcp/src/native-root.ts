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
 * at an element: one name, two mechanisms, and one wording for a root either
 * refuses (`rootRefusalText`).
 */

import {
  type NativeRootRefusal,
  scopedTreeIsEmpty,
} from "@real-a11y-dev/browser";
import type { ExcludedSelector } from "@real-a11y-dev/core";
import {
  DEFAULT_ROOT,
  excludedLines,
  sanitizeText,
} from "@real-a11y-dev/snapshot";
import { z } from "zod";

import {
  grammarRemedy,
  refusedSelectorPart,
  SELECTOR_GRAMMAR,
} from "./selector-grammar.js";
import type { SessionRecord } from "./sessions.js";
import { underLines } from "./tool-output.js";

/** A tree as the session reads it. */
export type NativeTree = Awaited<
  ReturnType<SessionRecord["session"]["nativeTree"]>
>;

/** How much of the page a read takes in: all of it, unless it says less. */
export interface ReadScope {
  /** The element to cut the tree at. */
  rootSelector?: string;
  /** What to leave out of it (`exclude.ts`). */
  exclude?: readonly string[];
}

/**
 * One read of Chromium's tree, with the server's strict mode applied:
 * the whole document, or the element `rootSelector` names, without what
 * `exclude` leaves out. Rejects with `browser`'s `NativeRootError` for a root
 * that names no element and its `NativeExcludeError` for an `exclude` entry
 * that is no selector, and with {@link RootSelectorRefused} or
 * `ExcludeRefused`, before anything reaches the page, for either outside the
 * selector grammar (`selector-grammar.ts`).
 */
export type ReadTree = (
  rec: SessionRecord,
  scope?: ReadScope,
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
    `CSS selector for one element to scope this read to: that element and what it holds in the accessibility tree, instead of the whole page. The first match in the page's own document, as document.querySelector finds it — never inside an <iframe> or a shadow root. Omit for the whole page; a selector that names the document's own <body> or <html> is the whole page too. One that matches nothing is refused, never read as the whole page. The scope never widens: behind an open modal dialog a root outside the dialog reads empty. ${SELECTOR_GRAMMAR}`,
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
function scopeLine(tree: NativeTree): string | undefined {
  const { root, exclude } = tree.source ?? {};
  if (root === undefined) return undefined;
  if (!scopedTreeIsEmpty(tree)) {
    return `Scoped to rootSelector "${shown(root)}": that element and what it holds, not the whole page.`;
  }
  const why = exclude?.some(({ elements }) => elements > 0)
    ? "hidden, inert, behind an open modal dialog, or holds only what exclude leaves out"
    : "hidden, inert, or behind an open modal dialog";
  return `Scoped to rootSelector "${shown(root)}", which has nothing in the accessibility tree (the element is empty, ${why}), so nothing was read.`;
}

/**
 * The lines a result opens with: its {@link scopeLine}, then one `Excluded:`
 * line for each selector the read was asked to leave out. None for a read of
 * the whole page. A diff passes what its two reads left out between them
 * (`excluded`), in place of what this one did.
 */
export function readLines(
  tree: NativeTree,
  excluded: readonly ExcludedSelector[] | undefined = tree.source?.exclude,
): string[] {
  const scope = scopeLine(tree);
  return [...(scope === undefined ? [] : [scope]), ...excludedLines(excluded)];
}

/** `body` under its {@link readLines}; unchanged for a whole-page read. */
export function withReadLines(
  tree: NativeTree,
  body: string,
  excluded?: readonly ExcludedSelector[],
): string {
  return underLines(readLines(tree, excluded), body);
}

/**
 * Why a root was refused: `browser`'s reasons (its `NativeRootRefusal`), and
 * `grammar` for a selector this server refuses before reading anything.
 */
export type RootRefusalReason = NativeRootRefusal | "grammar";

/** A refused root: the reason, and the selector as the caller gave it. */
export interface RootRefusal {
  reason: RootRefusalReason;
  selector: string;
  /** For `grammar`: the part of the selector it may not use (`:checked`). */
  part?: string;
}

/**
 * A `rootSelector` outside the selector grammar, refused before it reaches
 * the page: a selector that matched on what the reads withhold would answer
 * by matching, so the refusal has to come before any match is tried.
 */
export class RootSelectorRefused extends Error {
  override readonly name = "RootSelectorRefused";
  readonly reason = "grammar";
  constructor(
    readonly selector: string,
    readonly part: string,
  ) {
    super(`rootSelector "${selector}" uses ${part}.`);
  }
}

/**
 * The refusal of a `rootSelector` outside the selector grammar, or
 * `undefined` for one inside it, and for no selector at all.
 */
export function grammarRefusal(
  selector: string | undefined,
  redactInput: boolean,
): RootRefusal | undefined {
  if (selector === undefined) return undefined;
  const part = refusedSelectorPart(selector, redactInput);
  return part === undefined ? undefined : { reason: "grammar", selector, part };
}

/** {@link grammarRefusal}, thrown: for the paths that already catch one. */
export function assertGrammar(
  selector: string | undefined,
  redactInput: boolean,
): void {
  const refusal = grammarRefusal(selector, redactInput);
  if (refusal)
    throw new RootSelectorRefused(selector ?? "", refusal.part ?? "");
}

/**
 * `browser`'s `NativeRootError`, read by its name and fields rather than its
 * class: `buildServer` takes any `A11ySession`, and an embedder's may come
 * from another copy of the code. `undefined` for any other error.
 */
export function rootRefusalOf(err: unknown): RootRefusal | undefined {
  if (err instanceof RootSelectorRefused) {
    return { reason: "grammar", selector: err.selector, part: err.part };
  }
  if (!(err instanceof Error) || err.name !== "NativeRootError") {
    return undefined;
  }
  const { reason, selector } = err as Error & {
    reason?: unknown;
    selector?: unknown;
  };
  if (typeof reason !== "string" || !Object.hasOwn(REFUSALS, reason)) {
    return undefined;
  }
  return {
    reason: reason as RootRefusalReason,
    selector: typeof selector === "string" ? selector : "",
  };
}

/**
 * How the in-page walks word a root they can't start at:
 * `BrowserSession.call`'s (`get_tab_order`) and the timeline recorder's
 * (`start_timeline`).
 */
const PAGE_REFUSALS: Record<
  "no-match" | "invalid" | "excluded",
  readonly ((selector: string) => string)[]
> = {
  "no-match": [
    (selector) => `rootSelector "${selector}" matched no element on the page.`,
    (selector) => `root selector "${selector}" matched no element on the page.`,
  ],
  invalid: [
    (selector) => `Invalid rootSelector: "${selector}".`,
    (selector) => `Invalid root selector: "${selector}".`,
  ],
  excluded: [
    (selector) =>
      `rootSelector "${selector}" names an element inside what exclude leaves out.`,
  ],
};

/**
 * An in-page walk's refusal of the `selector` a call passed, or `undefined`
 * for any other error. The walk throws inside the page, so its refusal
 * arrives as Playwright rewrote it, after a `page.evaluate:` prefix and
 * before the page's stack frames: it is found by its wording, for that
 * selector, and the agent gets {@link rootRefusalText} instead.
 */
export function pageRootRefusal(
  err: unknown,
  selector: string,
): RootRefusal | undefined {
  const message = err instanceof Error ? err.message : String(err);
  for (const reason of ["no-match", "invalid", "excluded"] as const) {
    if (PAGE_REFUSALS[reason].some((says) => message.includes(says(selector))))
      return { reason, selector };
  }
  return undefined;
}

/** What each refusal says of the root, after naming it. */
const REFUSALS: Record<
  RootRefusalReason,
  (label: string, part: string) => string
> = {
  "no-match": (label) => `${label} matched no element on the page.`,
  invalid: (label) => `${label} is not a valid CSS selector.`,
  changed: (label) =>
    `The page kept replacing the element ${label} matches while it was read.`,
  excluded: (label) =>
    `${label} names an element inside what exclude leaves out.`,
  grammar: (label, part) => `${label} uses ${part}.`,
};

/** `rootSelector "main"`, the way a refusal names the root. */
export function rootLabel(selector: string): string {
  return `rootSelector "${shown(selector)}"`;
}

/** What a refusal says of the root, with no remedy: a tool adds its own. */
export function rootRefusalFact({
  reason,
  selector,
  part,
}: RootRefusal): string {
  return REFUSALS[reason](rootLabel(selector), shown(part ?? ""));
}

/** What a `rootSelector` may say, for the refusal of one that says more. */
export const GRAMMAR_REMEDY = grammarRemedy("A rootSelector");

/**
 * What the caller can do about each refusal of a selector it passed. The
 * same for a read and for `start_timeline`, which records rather than reads,
 * so none of them says "read".
 */
const REMEDIES: Record<RootRefusalReason, string> = {
  "no-match":
    "Pass a CSS selector that matches an element in the page's own document (not inside an <iframe> or a shadow root), or omit rootSelector for the whole page.",
  invalid:
    "Pass one document.querySelector accepts, such as main or #app, or omit rootSelector for the whole page.",
  changed: "Let the page settle, then read again.",
  excluded:
    "There is nothing to read there: pass another rootSelector, or drop the selector that holds it from exclude.",
  grammar: `${GRAMMAR_REMEDY} Or omit rootSelector for the whole page.`,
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
