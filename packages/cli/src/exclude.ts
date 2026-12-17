/**
 * What a read leaves out: `--exclude`, the config's `defaults.exclude` and a
 * page's own `exclude`, each a list of CSS selectors. The list is put together
 * here; how a read says what it left out is `snapshot`'s, shared with the MCP
 * server.
 */

import type { ExcludedSelector } from "@real-a11y-dev/core";
import { excludedLines } from "@real-a11y-dev/snapshot";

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

/**
 * The lines a text view opens on, with a blank one after them:
 * `Excluded: #dev-overlay (3 elements)`, one per selector. Empty when the
 * read was asked to leave nothing out.
 */
export function excludedHeader(
  exclude: readonly ExcludedSelector[] | undefined,
): string {
  const lines = excludedLines(exclude);
  return lines.length === 0 ? "" : `${lines.join("\n")}\n\n`;
}
