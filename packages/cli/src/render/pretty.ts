/**
 * The default human report. Contract (also the accessible-output contract):
 * severity always as a text tag, findings grouped by rule+message with
 * locators beneath, and the summary as the LAST line so the `--fail-on`
 * outcome is always findable. ASCII markers only; LF only; deterministic.
 */

import {
  sanitizeText,
  type FingerprintedFinding,
} from "@real-a11y-dev/snapshot";

import { elementCount, shownSelector } from "../exclude.js";

import { palette, type Palette } from "./color.js";
import { summarizeAll, type PageReport } from "./json.js";

const MAX_LOCATORS = 8;

interface Group {
  severity: "error" | "warning";
  rule: string;
  message: string;
  findings: FingerprintedFinding[];
}

function groupFindings(findings: readonly FingerprintedFinding[]): Group[] {
  const groups = new Map<string, Group>();
  for (const finding of findings) {
    const key = `${finding.severity}|${finding.rule}|${finding.message}`;
    const group = groups.get(key);
    if (group) group.findings.push(finding);
    else {
      groups.set(key, {
        severity: finding.severity,
        rule: finding.rule,
        message: finding.message,
        findings: [finding],
      });
    }
  }
  // Errors before warnings, then larger groups first; ties keep insertion
  // (document) order — Map preserves it, and sort() is stable.
  return [...groups.values()].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "error" ? -1 : 1;
    return b.findings.length - a.findings.length;
  });
}

/** The last line: the fixed clean line, or the counts and the failed pages. */
function summaryLine(pages: readonly PageReport[], c: Palette): string {
  const total = summarizeAll(pages);
  const failed = pages.filter((p) => p.error).length;
  if (total.total === 0 && failed === 0) {
    return "No accessibility issues found.";
  }
  // A failed page must never read as a clean bill of health — the summary
  // is the last line people scan, so failures belong in it.
  const bits: string[] = [];
  if (total.total > 0) {
    const noun = total.total === 1 ? "issue" : "issues";
    bits.push(
      `${total.total} ${noun} — ${total.errors} error(s), ${total.warnings} warning(s)`,
    );
  }
  if (failed > 0) {
    bits.push(
      failed === pages.length
        ? `${failed} page(s) failed to load — nothing was audited`
        : `${failed} page(s) failed to load`,
    );
  }
  const summary = bits.join(" · ");
  return c.bold(
    total.errors > 0 || failed > 0 ? c.red(summary) : c.yellow(summary),
  );
}

export interface PrettyOptions {
  color: boolean;
}

/** One page's lines: its failure, or its issues and the checks it skipped. */
function pageLines(page: PageReport, multi: boolean, c: Palette): string[] {
  if (page.error) return [`  ${c.red("[error]")} page failed: ${page.error}`];
  const lines: string[] = [];
  // A page read at a root says so first: what follows is that element's
  // issues, not the page's, and "no issues" is about that element only.
  if (page.root !== undefined) {
    lines.push(
      `  ${c.dim("Root:")} ${sanitizeText(page.root, { singleLine: true })}`,
    );
  }
  // What it left out, `(0 elements)` included: a selector that matches
  // nothing any more must not read as one still doing its job.
  for (const entry of page.exclude ?? []) {
    lines.push(
      `  ${c.dim("Excluded:")} ${shownSelector(entry.selector)} (${elementCount(entry)})`,
    );
  }
  const groups = groupFindings(page.findings);
  if (groups.length === 0 && multi) lines.push(`  ${c.dim("no issues")}`);
  for (const group of groups) {
    const tag =
      group.severity === "error" ? c.red("[error]") : c.yellow("[warning]");
    const count =
      group.findings.length > 1 ? ` (×${group.findings.length})` : "";
    lines.push(`  ${tag} ${group.rule}: ${group.message}${count}`);
    const located = group.findings.filter((f) => f.locator);
    for (const finding of located.slice(0, MAX_LOCATORS)) {
      const context = finding.context ? `  ${c.dim(finding.context)}` : "";
      lines.push(`      ${finding.locator}${context}`);
    }
    if (located.length > MAX_LOCATORS) {
      lines.push(c.dim(`      … +${located.length - MAX_LOCATORS} more`));
    }
  }
  // A check that couldn't run, under the page's issues: never counted, but
  // never silent, so "no issues" can't read as "checked and passed".
  for (const s of page.skipped ?? []) {
    lines.push(`  ${c.dim("Skipped:")} ${s.message}`);
  }
  return lines;
}

export function renderPretty(
  pages: readonly PageReport[],
  options: PrettyOptions,
): string {
  const c = palette(options.color);
  const lines: string[] = [];
  const multi = pages.length > 1;

  for (const page of pages) {
    if (multi) {
      if (lines.length) lines.push("");
      lines.push(c.bold(`== ${page.name}`));
    }
    lines.push(...pageLines(page, multi, c));
  }

  if (lines.length) lines.push("");
  lines.push(summaryLine(pages, c));
  return `${lines.join("\n")}\n`;
}
