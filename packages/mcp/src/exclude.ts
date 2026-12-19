/**
 * `exclude` on the reads, the checkpoints and the act tools: the zod
 * fragments, and how a refused selector is worded. The lines a result opens
 * with are `readLines`' (`native-root.ts`).
 *
 * Leaving out is `browser`'s and `core`'s (`nativeTree`'s and the in-page
 * walk's `exclude`). Each selector comes from the model, as a `rootSelector`
 * does, so each is held to the same grammar (`selector-grammar.ts`) before it
 * reaches the page: a result says how many elements a selector matched, and
 * `input:checked` would say what was chosen, which every read withholds.
 */

import type { ExcludedSelector } from "@real-a11y-dev/core";
import { shownSelector } from "@real-a11y-dev/snapshot";
import { z } from "zod";

import { grammarRemedy, refusedSelectorPart } from "./selector-grammar.js";

/** What an `exclude` selector may say, for the parameter's description. */
const GRAMMAR =
  "Name elements by what they are and where they are, never by their state: a selector on what a field holds, what was chosen in it, or what points at the choice (:checked, [value], [aria-checked], [tabindex]) is refused, as in `rootSelector`.";

/** What a read or a checkpoint leaves out. */
export const excludeSelectors = z
  .array(z.string())
  .optional()
  .describe(
    `CSS selectors for what to leave out of this read, such as a dev-tools overlay: every match in the page's own document, as document.querySelectorAll finds them (never inside an <iframe> or a shadow root), each with everything under it. The result opens with one line per selector and how many elements it matched, 0 when none did. Checks of the whole page still run, on what is left: leave out the only <h1> and it is reported missing. ${GRAMMAR}`,
  );

/** What an act tool leaves out of the read it finds its target in. */
export const actExclude = z
  .array(z.string())
  .optional()
  .describe(
    `CSS selectors for what to leave out when finding the target, as the reads' \`exclude\`. Pass the list your reads and checkpoint_tree were given, and role, name and nth pick from the same tree. A target inside what it leaves out is refused, never acted on. The timeline still covers the whole page. ${GRAMMAR}`,
  );

/** The options field for a list: each selector once, and no field at all for
 *  nothing to leave out, so that read's options are what they always were. */
export function excludeOption(exclude: readonly string[] | undefined): {
  exclude?: string[];
} {
  return exclude?.length ? { exclude: [...new Set(exclude)] } : {};
}

/** The selectors a finished read was given, to make the same read again. */
export function selectorsOf(
  exclude: readonly ExcludedSelector[] | undefined,
): string[] {
  return (exclude ?? []).map(({ selector }) => selector);
}

/** A refused `exclude` entry: the reason, and the selector as it was given. */
export interface ExcludeRefusal {
  reason: "invalid" | "grammar";
  selector: string;
  /** For `grammar`: the part of the selector it may not use (`:checked`). */
  part?: string;
}

/** An `exclude` entry outside the selector grammar, refused before anything
 *  reaches the page. */
export class ExcludeRefused extends Error {
  override readonly name = "ExcludeRefused";
  constructor(readonly refusal: ExcludeRefusal) {
    super(`exclude "${refusal.selector}" uses ${refusal.part}.`);
  }
}

/** The refusal of the first entry outside the selector grammar, if any. */
export function excludeGrammarRefusal(
  exclude: readonly string[] | undefined,
  redactInput: boolean,
): ExcludeRefusal | undefined {
  for (const selector of exclude ?? []) {
    const part = refusedSelectorPart(selector, redactInput);
    if (part !== undefined) return { reason: "grammar", selector, part };
  }
  return undefined;
}

/** {@link excludeGrammarRefusal}, thrown: for the paths that catch one. */
export function assertExcludeGrammar(
  exclude: readonly string[] | undefined,
  redactInput: boolean,
): void {
  const refusal = excludeGrammarRefusal(exclude, redactInput);
  if (refusal) throw new ExcludeRefused(refusal);
}

/**
 * `browser`'s `NativeExcludeError`, read by its name and field rather than
 * its class, as `rootRefusalOf` reads a root's: an embedder's session may come
 * from another copy of the code. `undefined` for any other error.
 */
export function excludeRefusalOf(err: unknown): ExcludeRefusal | undefined {
  if (err instanceof ExcludeRefused) return err.refusal;
  if (!(err instanceof Error) || err.name !== "NativeExcludeError") {
    return undefined;
  }
  const { selector } = err as Error & { selector?: unknown };
  return {
    reason: "invalid",
    selector: typeof selector === "string" ? selector : "",
  };
}

/**
 * The in-page walk's refusal of one of the selectors a call passed, or
 * `undefined` for any other error. It arrives inside Playwright's message, so
 * it is found by its wording, for those selectors.
 */
export function pageExcludeRefusal(
  err: unknown,
  exclude: readonly string[],
): ExcludeRefusal | undefined {
  const message = err instanceof Error ? err.message : String(err);
  const selector = exclude.find((s) =>
    message.includes(`Invalid exclude: "${s}".`),
  );
  return selector === undefined ? undefined : { reason: "invalid", selector };
}

/** What a refusal says of the selector, with no remedy: a tool adds its own. */
export function excludeRefusalFact({
  reason,
  selector,
  part,
}: ExcludeRefusal): string {
  const label = `exclude "${shownSelector(selector)}"`;
  return reason === "grammar"
    ? `${label} uses ${shownSelector(part ?? "")}.`
    : `${label} is not a valid CSS selector.`;
}

/** What an `exclude` entry may say, for the refusal of one that says more. */
export const EXCLUDE_GRAMMAR_REMEDY = grammarRemedy("An exclude selector");

/** A refused entry as a tool error's text, for a list the call itself passed:
 *  what was wrong with it, and what to pass instead. */
export function excludeRefusalText(refusal: ExcludeRefusal): string {
  const remedy =
    refusal.reason === "grammar"
      ? `${EXCLUDE_GRAMMAR_REMEDY} Or omit exclude to leave nothing out.`
      : "Pass selectors document.querySelectorAll accepts, such as #dev-overlay or .ad, or omit exclude to leave nothing out.";
  return `${excludeRefusalFact(refusal)} ${remedy}`;
}
