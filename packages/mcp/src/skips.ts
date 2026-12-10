/**
 * The checks an audit skipped (`skippedChecks`), as the MCP tools read and
 * compare them: `audit_page` / `inspect_page` print them, and the findings
 * checkpoints keep them so a diff doesn't read a skipped check as fixed.
 */

import {
  skippedChecks,
  withoutSkippedAbsences,
  type A11yRule,
  type SkippedCheck,
} from "@real-a11y-dev/audit";
import type { ExtractionResult } from "@real-a11y-dev/core";
import type { SnapshotPage } from "@real-a11y-dev/snapshot";

/**
 * The checks an audit of `tree` skipped, over the same rules
 * `projectNativeTree` ran: an empty or missing list means every rule.
 */
export function skippedOn(
  tree: ExtractionResult,
  rules: readonly A11yRule[] | undefined,
): SkippedCheck[] {
  return skippedChecks(tree, rules?.length ? rules : undefined);
}

/** What a skipped check left out of a comparison, by rule. */
const UNCOMPARED: Readonly<Partial<Record<string, string>>> = {
  "heading-order": "Missing <h1>",
  "landmark-structure": "Missing <main>",
};

/**
 * Two pages to diff, with a skipped check's absence finding taken out of both
 * when either side skipped it, and one line per such check saying so. A
 * checkpoint saved with the dialog closed and a page read with it open would
 * otherwise report `Missing <h1>` as fixed, though one side never looked.
 *
 * Only for two pages the diff pairs (`paired`): two different pages are
 * reported each on its own, so one page's modal says nothing about whether
 * the other has an `<h1>`, and its finding stays.
 */
export function compareAcrossSkips(
  base: { page: SnapshotPage; skipped?: readonly SkippedCheck[] },
  head: { page: SnapshotPage; skipped?: readonly SkippedCheck[] },
  sides: { base: string; head: string; paired: boolean },
): { base: SnapshotPage; head: SnapshotPage; note?: string } {
  const b = base.skipped ?? [];
  const h = head.skipped ?? [];
  const rules = [...new Set([...b, ...h].map((s) => s.rule))];
  if (rules.length === 0 || !sides.paired)
    return { base: base.page, head: head.page };
  const all = [...b, ...h];
  const lines = rules.map((rule) => {
    const onBase = b.some((s) => s.rule === rule);
    const onHead = h.some((s) => s.rule === rule);
    const where = onBase && onHead ? "both" : onBase ? sides.base : sides.head;
    return `Not compared: ${UNCOMPARED[rule] ?? rule} — the check was skipped on ${where} (a modal dialog was open), so it reads as neither fixed nor new.`;
  });
  return {
    base: {
      ...base.page,
      findings: withoutSkippedAbsences(base.page.findings, all),
    },
    head: {
      ...head.page,
      findings: withoutSkippedAbsences(head.page.findings, all),
    },
    note: lines.join("\n"),
  };
}
