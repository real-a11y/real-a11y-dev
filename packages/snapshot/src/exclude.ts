/**
 * How a surface says what a read left out (`exclude`). A read that leaves
 * something out always says so, or "no issues" would be about a page nobody
 * described; the command and the MCP server say it in the same words.
 */

import type { ExcludedSelector } from "@real-a11y-dev/core";

import { sanitizeText } from "./sanitize.js";

/** A selector as any output prints it: the caller's text, on one line. */
export function shownSelector(selector: string): string {
  return sanitizeText(selector, { singleLine: true });
}

/** `3 elements`, `1 element`. */
export function elementCount({ elements }: ExcludedSelector): string {
  return `${elements} element${elements === 1 ? "" : "s"}`;
}

/**
 * One line per selector, `Excluded: #dev-overlay (3 elements)`. None when the
 * read was asked to leave nothing out.
 */
export function excludedLines(
  exclude: readonly ExcludedSelector[] | undefined,
): string[] {
  return (exclude ?? []).map(
    (entry) =>
      `Excluded: ${shownSelector(entry.selector)} (${elementCount(entry)})`,
  );
}

/**
 * The selectors alone, in one order and each once: `#a, #b`, or `nothing`.
 * For saying how two captures differ, where a count is no difference: a page
 * that now holds two of what it excludes is still captured the same way.
 */
export function excludedList(
  exclude: readonly ExcludedSelector[] | undefined,
): string {
  const selectors = (exclude ?? []).map((e) => shownSelector(e.selector));
  return [...new Set(selectors)].sort().join(", ") || "nothing";
}

/**
 * What two reads of one page left out, as one list. A step can add or remove
 * what a selector matches, so each selector's count is the larger of the two.
 */
export function excludedAcross(
  before: readonly ExcludedSelector[] = [],
  after: readonly ExcludedSelector[] = [],
): ExcludedSelector[] {
  const counts = new Map<string, number>();
  for (const { selector, elements } of [...before, ...after]) {
    counts.set(selector, Math.max(counts.get(selector) ?? 0, elements));
  }
  return [...counts].map(([selector, elements]) => ({ selector, elements }));
}

/**
 * What an in-page read left out: the selectors it was `asked` to, with the
 * counts the page `reported` for them. The report came from the page, so no
 * selector in it is taken as one that was asked for.
 */
export function excludedCounts(
  asked: readonly string[],
  reported: unknown,
): ExcludedSelector[] {
  const counts = new Map<unknown, number>();
  for (const entry of Array.isArray(reported) ? reported : []) {
    const { selector, elements } = (entry ?? {}) as Record<string, unknown>;
    if (Number.isSafeInteger(elements) && (elements as number) >= 0) {
      counts.set(selector, elements as number);
    }
  }
  return asked.map((selector) => ({
    selector,
    elements: counts.get(selector) ?? 0,
  }));
}
