/**
 * What a read leaves out: `--exclude`, the config's `defaults.exclude` and a
 * page's own `exclude`, each a list of CSS selectors. The list is put together
 * here, and so are the lines that say what it did: a read that leaves
 * something out always says so, or "no issues" would be about a page nobody
 * described.
 */

import type { ExcludedSelector } from "@real-a11y-dev/core";
import { sanitizeText } from "@real-a11y-dev/snapshot";

import type { FlagValues } from "./args.js";

/** Each selector once, in the order first given. */
export function excludeList(
  ...lists: readonly (readonly string[] | undefined)[]
): string[] {
  return [...new Set(lists.flatMap((list) => list ?? []))];
}

/**
 * What one read leaves out: `--exclude`, then the page's own list.
 *
 * `--exclude` is typed, or seeded from `defaults.exclude` when it wasn't, so
 * a typed one replaces the config's default for this run. A page's own list
 * always applies: it describes that page, whatever the run asked for.
 */
export function excludeOf(
  flags: FlagValues,
  page: { exclude?: readonly string[] } = {},
): string[] {
  const raw = flags.exclude;
  const flag = typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : [];
  return excludeList(flag, page.exclude);
}

/** `{ exclude }` for a report entry that left something out, and nothing for
 *  one that was asked to leave nothing out. */
export function excludeField(
  exclude: readonly ExcludedSelector[] | undefined,
): { exclude?: readonly ExcludedSelector[] } {
  return exclude?.length ? { exclude } : {};
}

/** A selector as any output prints it: the operator's text, on one line. */
export function shownSelector(selector: string): string {
  return sanitizeText(selector, { singleLine: true });
}

/** `3 elements`, `1 element`. */
export function elementCount({ elements }: ExcludedSelector): string {
  return `${elements} element${elements === 1 ? "" : "s"}`;
}

/**
 * The lines a text view opens on, with a blank one after them:
 * `Excluded: #dev-overlay (3 elements)`, one per selector. Empty when the
 * read was asked to leave nothing out.
 */
export function excludedHeader(
  exclude: readonly ExcludedSelector[] | undefined,
): string {
  if (!exclude?.length) return "";
  const lines = exclude.map(
    (entry) =>
      `Excluded: ${shownSelector(entry.selector)} (${elementCount(entry)})\n`,
  );
  return `${lines.join("")}\n`;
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
