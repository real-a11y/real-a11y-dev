/**
 * JSONL — one finding per line, for `jq`/grep pipelines and log ingesters.
 * Just findings: no header/footer framing records (deliberately cut — a
 * consumer that wants the run metadata reads the JSON artifact instead).
 * Suppressed findings are included, flagged — filter with
 * `jq 'select(.suppressed | not)'`. A check the audit skipped (a modal dialog
 * hid the page, or the page was read at a root) is a line of its own, flagged
 * `skipped`, with the `reason` when the capture recorded one. A page read at
 * a root carries `root` on each of its lines, and one read with something left
 * out carries `exclude`.
 */

import type { SnapshotArtifact } from "@real-a11y-dev/snapshot";

import { isScoped } from "./page-label.js";

export function renderJsonl(artifact: SnapshotArtifact): string {
  const lines: string[] = [];
  for (const page of artifact.pages) {
    // The root a scoped page was read at and what the read left out, on every
    // line of that page. A whole-page line is what it was.
    const scope = {
      ...(isScoped(page.root) ? { root: page.root } : {}),
      ...(page.exclude?.length ? { exclude: page.exclude } : {}),
    };
    for (const f of page.findings) {
      lines.push(
        JSON.stringify({
          page: page.name,
          url: page.url,
          ...scope,
          rule: f.rule,
          severity: f.severity,
          message: f.message,
          ...(f.locator !== undefined ? { locator: f.locator } : {}),
          ...(f.context !== undefined ? { context: f.context } : {}),
          fingerprint: f.fingerprint,
          ...(f.suppressed ? { suppressed: true } : {}),
        }),
      );
    }
    // A check the audit couldn't run, one line each, marked `skipped` and
    // with no severity or fingerprint: it is not a finding. Findings only:
    // `jq 'select(.skipped | not)'`.
    for (const s of page.skipped ?? []) {
      lines.push(
        JSON.stringify({
          page: page.name,
          url: page.url,
          ...scope,
          rule: s.rule,
          skipped: true,
          ...(s.reason ? { reason: s.reason } : {}),
          message: s.message,
        }),
      );
    }
  }
  return lines.length ? `${lines.join("\n")}\n` : "";
}
