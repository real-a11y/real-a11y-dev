/**
 * How the MCP findings diffs word a check one side skipped. The diff itself
 * (`diffArtifacts`) leaves such a check's finding out of both paired pages and
 * records it as `notCompared`; this phrases it with the tools' own names for
 * the two sides.
 */

import { notComparedWhy, type DiffResult } from "@real-a11y-dev/snapshot";

/**
 * One `Not compared:` line per check a side skipped, or `undefined` when no
 * paired page had one. A checkpoint saved with the dialog closed and a page
 * read with it open would otherwise report `Missing <h1>` as fixed, though
 * one side never looked.
 */
export function notComparedNote(
  result: DiffResult,
  sides: { base: string; head: string },
): string | undefined {
  const where = { base: sides.base, pr: sides.head, both: "both" } as const;
  const lines = result.pages.flatMap((page) =>
    (page.notCompared ?? []).map((n) => {
      // No reason when the two sides skipped it for different ones.
      const reason = notComparedWhy(n);
      const why = reason ? ` (${reason})` : "";
      return `Not compared: ${n.check} — the check was skipped on ${where[n.side]}${why}, so it reads as neither fixed nor new.`;
    }),
  );
  return lines.length > 0 ? lines.join("\n") : undefined;
}
