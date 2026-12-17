/**
 * Human markdown rendering of a snapshot artifact (`snapshot --md`) — the
 * successor to the diff-bot guide's copy-pasted markdown snapshot, but with a
 * findings section the old format lacked. Page-derived text lives only inside
 * fenced blocks (it's already sanitized at the browser edge, but fences keep an
 * accessible name from ever rendering as markdown).
 */

import {
  DEFAULT_ROOT,
  sanitizeText,
  type SnapshotArtifact,
  type SnapshotPage,
} from "@real-a11y-dev/snapshot";

import { elementCount } from "../exclude.js";

/** Which axis of the report to render; undefined = both. Mirrors the diff
 * renderer's filter — an OUTPUT concern only (the --fail-on gate always runs
 * on the full findings, and the JSON artifact is never filtered). */
export type SnapshotSection = "findings" | "views";

function fence(body: string): string {
  return `\`\`\`\n${body.trim() === "" ? "(empty)" : body}\n\`\`\``;
}

/** A selector as inline code: the operator's text, on one line, with no
 *  backtick to close the span early. */
function selectorCode(selector: string): string {
  return `\`${sanitizeText(selector, { singleLine: true }).replaceAll("`", "'")}\``;
}

/** What a page was read at and what that left out, under its heading: the
 *  findings and the views below are of that, not of the whole page. */
function scopeParts(page: SnapshotPage): string[] {
  const lines = (page.exclude ?? []).map(
    (entry) =>
      `Excluded: ${selectorCode(entry.selector)} (${elementCount(entry)})`,
  );
  if (page.root && page.root !== DEFAULT_ROOT) {
    lines.unshift(`Root: ${selectorCode(page.root)}`);
  }
  return lines.flatMap((line) => [line, ""]);
}

function pageSection(page: SnapshotPage, only?: SnapshotSection): string {
  const parts: string[] = [`## ${page.name}`, "", ...scopeParts(page)];
  if (page.status === "error") {
    parts.push(`> Snapshot failed: ${page.error ?? "unknown error"}`, "");
    return parts.join("\n");
  }
  // `--only views` is an EXPORT of the structure — no findings content at
  // all, not even the count (a --fail-on exit is explained on stderr by the
  // snapshot command instead, where CI logs show it next to the exit code).
  if (only !== "views") {
    const errors = page.findings.filter((f) => f.severity === "error").length;
    const warnings = page.findings.length - errors;
    parts.push(
      `${page.findings.length} issue(s) — ${errors} error(s), ${warnings} warning(s)`,
      "",
    );
    for (const f of page.findings) {
      const where = f.locator ? ` \`${f.locator}\`` : "";
      parts.push(`- [${f.severity}] \`${f.rule}\`: ${f.message}${where}`);
    }
    // A check the audit couldn't run: never counted above, never silent. Its
    // message names the check as a tag (`Missing <h1>`); escaped, so a
    // renderer that allows inline HTML shows it as text.
    for (const s of page.skipped ?? []) {
      parts.push(`- Skipped: ${s.message.replaceAll("<", "\\<")}`);
    }
    if (page.findings.length || page.skipped?.length) parts.push("");
  }
  if (only !== "findings") {
    parts.push(
      "### Semantic tree",
      fence(page.tree),
      "",
      "### Heading outline",
      fence(page.outline),
      "",
    );
    // A view the run never measured is omitted, not rendered empty: an empty
    // "Tab order" block reads as "nothing on this page is focusable", which is
    // a very different — and alarming — claim than "not measured".
    if (page.tabs !== undefined) {
      parts.push("### Tab order", fence(page.tabs), "");
    }
  }
  return parts.join("\n");
}

export function renderSnapshotMarkdown(
  artifact: SnapshotArtifact,
  only?: SnapshotSection,
): string {
  const header = `# Accessibility snapshot — ${artifact.pages.length} page(s)`;
  return `${[header, "", ...artifact.pages.map((p) => pageSection(p, only))].join("\n")}`;
}
