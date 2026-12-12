/**
 * Render a findings-aware diff. Leads with NEW violations, then CHANGED, then
 * FIXED, then the structural view diff.
 *
 * The structural half is a real UNIFIED DIFF (context + order + indentation) —
 * what a reviewer reads to locate a change, like a PR file diff. Neutral by
 * default: findings + that diff, both facts. `--explain` adds the interpretive
 * plain-language statements on top. Full by default; `--max-lines` and
 * `--max-pages` cap the output for CI comments (the full diff still prints to
 * the job log; json is uncapped).
 *
 * `--findings-only` / `--views-only` filter the PER-PAGE DETAIL of one axis
 * out of every format (json omits the filtered arrays) — the headline summary
 * always reports both axes, and the exit gate is computed from the full
 * result regardless, so a filter in a CI job can't disable enforcement.
 */

import type {
  DiffEntry,
  DiffResult,
  NotCompared,
  PageDiff,
} from "@real-a11y-dev/snapshot";
import { hunkHeader, notComparedWhy } from "@real-a11y-dev/snapshot";

import { palette, type Palette } from "./color.js";

const ORDER: Record<DiffEntry["kind"], number> = {
  new: 0,
  changed: 1,
  removed: 2,
  unchanged: 3,
};

/** Plain-language statements shown per page before "… N more" (json is uncapped). */
const STATEMENT_CAP = 10;

const VIEW_NAMES = ["tree", "outline", "tabs"] as const;

function sortEntries(entries: readonly DiffEntry[]): DiffEntry[] {
  return [...entries].sort(
    (a, b) =>
      ORDER[a.kind] - ORDER[b.kind] ||
      (a.finding.severity === b.finding.severity
        ? 0
        : a.finding.severity === "error"
          ? -1
          : 1) ||
      a.finding.rule.localeCompare(b.finding.rule),
  );
}

function shownEntries(page: PageDiff): DiffEntry[] {
  return sortEntries(page.entries).filter((e) => e.kind !== "unchanged");
}

/** The serialized structure differs (any view has a hunk). */
function hasHunks(page: PageDiff): boolean {
  return VIEW_NAMES.some((v) => page.viewHunks[v].length > 0);
}

/** Which axis of the report to render; undefined = both. */
export type DiffSection = "findings" | "views";

/**
 * State plainly that a view wasn't compared, rather than letting silence imply
 * it was and found nothing.
 *
 * A view one side never measured is skipped by `diffArtifacts` — that is what
 * keeps a producer change from reporting every tab stop as removed. But a
 * silently skipped axis is its own hazard in the other direction: a reviewer
 * who sees no tab-order changes should not read that as "tab order is fine".
 *
 * The advice depends on why. A view neither side measured is the normal case —
 * `snapshot` never captures `tabs` — and re-capturing changes nothing, so the
 * note points at the command that does read tab order. Only a mismatched pair,
 * one side measuring what the other didn't, is fixed by re-capturing.
 *
 * One line per view. `code` formats a command for the surface: quoted in the
 * terminal, a code span in markdown (where a bare `<url>` would parse as HTML).
 */
function skippedNotes(
  result: DiffResult,
  code: (command: string) => string,
): string[] {
  const { base, pr } = result.unmeasured;
  return result.skippedViews.map((view) => {
    const lead = `Not compared: the ${view} view — `;
    if (base.includes(view) && pr.includes(view)) {
      return view === "tabs"
        ? `${lead}${code("real-a11y snapshot")} doesn't capture tab order, so ` +
            `neither side has one (check it with ${code("real-a11y tabs <url>")}).`
        : `${lead}neither snapshot measured it.`;
    }
    const which = base.includes(view) ? "PR" : "base";
    return (
      `${lead}only the ${which} snapshot measured it (re-capture both sides ` +
      `with the same version so they measure the same views).`
    );
  });
}

/** A page worth showing under the active filter: a finding change, a
 * structural diff, or incomparable (an errored side matters to both axes). */
function isChanged(page: PageDiff, only?: DiffSection): boolean {
  if (page.status === "incomparable") return true;
  // A check one side skipped is worth showing even when nothing else moved:
  // it is the reason a finding is missing from the counts.
  const findings = shownEntries(page).length > 0 || hasNotCompared(page);
  if (only === "findings") return findings;
  if (only === "views") return hasHunks(page);
  return findings || hasHunks(page);
}

function hasNotCompared(page: PageDiff): boolean {
  return (page.notCompared?.length ?? 0) > 0;
}

const SKIPPED_ON: Readonly<Record<NotCompared["side"], string>> = {
  base: "the base",
  pr: "the PR",
  both: "both sides",
};

/** ` (a modal dialog was open)`: why a side skipped the check, or nothing
 *  when the two sides had different reasons. */
function skipWhy(n: NotCompared): string {
  const why = notComparedWhy(n);
  return why ? ` (${why})` : "";
}

/**
 * `not compared: Missing <h1> — skipped on the PR (…)`, one per check. The
 * check names are the audit's own constants, never page text; markdown wraps
 * them in backticks so `<h1>` shows as text rather than a tag.
 */
function notComparedLines(page: PageDiff, code = false): string[] {
  return (page.notCompared ?? []).map(
    (n) =>
      `not compared: ${code ? `\`${n.check}\`` : n.check} — the check was skipped on ${SKIPPED_ON[n.side]}${skipWhy(n)}, so it reads as neither fixed nor new`,
  );
}

// ── unified diff → capped line blocks ────────────────────────────────────────

interface DiffBlock {
  view: string;
  /** Raw diff-content lines: `@@ … @@` headers and `±text`/` text` lines. */
  lines: string[];
}

/** Flatten a page's per-view hunks into blocks, capping the TOTAL diff-content
 * lines across all views at `maxLines` (Infinity = uncapped). */
function cappedBlocks(
  page: PageDiff,
  maxLines: number,
): { blocks: DiffBlock[]; hidden: number } {
  let budget = maxLines;
  let hidden = 0;
  const blocks: DiffBlock[] = [];
  for (const view of VIEW_NAMES) {
    const hunks = page.viewHunks[view];
    if (hunks.length === 0) continue;
    const content: string[] = [];
    for (const h of hunks) {
      content.push(hunkHeader(h));
      for (const l of h.lines) content.push(`${l.tag}${l.text}`);
    }
    if (budget <= 0) {
      hidden += content.length;
    } else if (content.length > budget) {
      blocks.push({ view, lines: content.slice(0, budget) });
      hidden += content.length - budget;
      budget = 0;
    } else {
      blocks.push({ view, lines: content });
      budget -= content.length;
    }
  }
  return { blocks, hidden };
}

// ── shared helpers ───────────────────────────────────────────────────────────

const plural = (n: number) => (n === 1 ? "" : "s");

/** Wrap page-controlled text in a backtick-safe inline code span. A code span
 * renders its content literally (so `<`, `**`, `</details>` are inert), and
 * sizing the fence past the longest backtick run + padding handles a name that
 * itself contains backticks. */
function codeSpan(text: string): string {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

function pageList(pages: readonly PageDiff[]): string {
  return pages.map((p) => codeSpan(p.name)).join(", ");
}

export interface DiffRenderOptions {
  color: boolean;
  /** Add the plain-language structural statements (interpretive layer). */
  explain?: boolean;
  /** Cap the structural diff to N lines per page (default: unlimited). */
  maxLines?: number;
  /** Detail at most N changed pages (default: unlimited). */
  maxPages?: number;
  /** Render only one axis's per-page detail (--findings-only / --views-only). */
  only?: DiffSection;
  /** Why the two snapshots were captured differently (mixed-pair notes). */
  notes?: string[];
}

// ── pretty (terminal) ────────────────────────────────────────────────────────

function prettyViewDiff(
  page: PageDiff,
  maxLines: number,
  c: Palette,
): string[] {
  const { blocks, hidden } = cappedBlocks(page, maxLines);
  const out: string[] = [];
  for (const b of blocks) {
    out.push(c.dim(`  ${b.view}`));
    for (const line of b.lines) {
      const head = line[0];
      const colored =
        head === "-"
          ? c.red(line)
          : head === "+"
            ? c.green(line)
            : head === "@"
              ? c.dim(line)
              : line;
      out.push(`  ${colored}`);
    }
  }
  if (hidden > 0) {
    out.push(
      c.dim(
        `  … ${hidden} more diff line${plural(hidden)} (run without --max-lines, or see the job log)`,
      ),
    );
  }
  return out;
}

function prettyFindingEntries(page: PageDiff, c: Palette): string[] {
  const out: string[] = [];
  for (const e of shownEntries(page)) {
    const f = e.finding;
    if (e.kind === "new") {
      const tag = f.suppressed
        ? c.dim("+ new [baselined]")
        : f.severity === "error"
          ? c.red("+ new [error]")
          : c.yellow("+ new [warning]");
      out.push(`  ${tag} ${f.rule}: ${f.message}`);
      if (f.locator)
        out.push(
          `      ${f.locator}${f.context ? `  ${c.dim(f.context)}` : ""}`,
        );
    } else if (e.kind === "changed") {
      out.push(
        `  ${c.yellow("~ changed")} ${f.rule}: ${(e.changes ?? []).join("; ")}`,
      );
      if (f.locator) out.push(`      ${c.dim(f.locator)}`);
    } else if (e.kind === "removed") {
      out.push(`  ${c.dim(`- fixed [${f.severity}]`)} ${f.rule}: ${f.message}`);
    }
  }
  for (const line of notComparedLines(page)) out.push(`  ${c.dim(line)}`);
  return out;
}

/** The advisory structural statements `--explain` adds under a page. */
function prettyStatements(page: PageDiff, c: Palette): string[] {
  const out = [c.dim("  structure changed (advisory):")];
  for (const s of page.structural.slice(0, STATEMENT_CAP)) {
    out.push(c.dim(`    · ${s.message}`));
  }
  if (page.structural.length > STATEMENT_CAP) {
    out.push(
      c.dim(
        `    · … ${page.structural.length - STATEMENT_CAP} more (see --format json)`,
      ),
    );
  }
  return out;
}

interface PrettyPageOptions {
  c: Palette;
  only: DiffSection | undefined;
  explain: boolean;
  maxLines: number;
}

/** One page's block: heading, finding entries, then structure detail. */
function prettyPageLines(page: PageDiff, o: PrettyPageOptions): string[] {
  const { c, only, explain, maxLines } = o;
  if (page.status === "incomparable") {
    return [
      c.bold(`== ${page.name}`),
      `  ${c.yellow("incomparable")}: ${page.note ?? "a snapshot errored"}`,
    ];
  }
  const lines: string[] = [
    c.bold(`== ${page.name}${page.status !== "ok" ? ` (${page.status})` : ""}`),
  ];
  if (only !== "views") lines.push(...prettyFindingEntries(page, c));
  if (only !== "findings") {
    if (explain && page.structural.length) {
      lines.push(...prettyStatements(page, c));
    }
    lines.push(...prettyViewDiff(page, maxLines, c));
  }
  return lines;
}

export function renderDiffPretty(
  result: DiffResult,
  options: DiffRenderOptions,
): string {
  const c = palette(options.color);
  const explain = options.explain ?? false;
  const maxLines = options.maxLines ?? Infinity;
  const maxPages = options.maxPages ?? Infinity;
  const only = options.only;
  const lines: string[] = [];

  const changed = result.pages.filter((p) => isChanged(p, only));
  const structPages = result.pages.filter(hasHunks).length;
  const detailed = changed.slice(0, maxPages);
  const overflow = changed.slice(maxPages);

  for (const page of detailed) {
    lines.push(...prettyPageLines(page, { c, only, explain, maxLines }));
  }

  if (overflow.length) {
    lines.push(
      c.dim(
        `… and ${overflow.length} more page${plural(overflow.length)} with changes: ${overflow.map((p) => p.name).join(", ")}`,
      ),
    );
  }
  if (!explain && structPages > 0 && only !== "findings") {
    lines.push(
      c.dim("Run with --explain for a plain-language structural summary."),
    );
  }
  if (only !== "findings") {
    for (const note of skippedNotes(result, (cmd) => `'${cmd}'`)) {
      lines.push(c.dim(note));
    }
  }
  for (const note of options.notes ?? []) lines.push(c.dim(note));

  const { new: n, changed: ch, removed } = result.summary;
  if (lines.length) lines.push("");
  // "findings:" mirrors the markdown header's labeled axes — the trailing count
  // is findings (the gate), distinct from the per-page structure notes above.
  const summary = `findings: ${n} new · ${ch} changed · ${removed} fixed`;
  lines.push(c.bold(n > 0 ? c.red(summary) : summary));
  return `${lines.join("\n")}\n`;
}

// ── json (machine surface — only-filters omit one axis's detail arrays) ─────

export function renderDiffJson(
  result: DiffResult,
  only?: DiffSection,
  notes: string[] = [],
): string {
  const page = (p: PageDiff) => ({
    name: p.name,
    status: p.status,
    ...(p.note ? { note: p.note } : {}),
    // Findings detail — omitted under --views-only. The top-level `summary`
    // and per-page `structuralDiff` always ship: they're the headline both
    // axes need (the summary is also what explains a non-zero exit code).
    ...(only !== "views"
      ? {
          new: p.entries.filter((e) => e.kind === "new").map((e) => e.finding),
          changed: p.entries
            .filter((e) => e.kind === "changed")
            .map((e) => ({
              finding: e.finding,
              base: e.base,
              changes: e.changes,
            })),
          removed: p.entries
            .filter((e) => e.kind === "removed")
            .map((e) => e.finding),
          ...(p.notCompared?.length ? { notCompared: p.notCompared } : {}),
        }
      : {}),
    // Structural detail — omitted under --findings-only.
    ...(only !== "findings"
      ? { views: p.views, structural: p.structural }
      : {}),
    // Whether the unified diff has any hunk — the "did the structure change"
    // signal for consumers that don't render the hunks (the a11y-diff workflow
    // reads this to decide the comment). `structural` misses a pure TREE
    // reorder (no tree-reorder statement pass); `viewHunks` catches it, so this
    // is the honest per-page changed flag.
    structuralDiff: hasHunks(p),
  });
  return `${JSON.stringify(
    {
      schemaVersion: 1,
      command: "diff",
      summary: result.summary,
      // Additive: which view axes weren't compared, because at least one
      // snapshot never measured them. Empty on a like-for-like diff. A
      // consumer that ignores it sees exactly what it saw before.
      skippedViews: result.skippedViews,
      // Additive: why the pair is not like-for-like (one side carries field
      // values or `{…}` states blocks the other doesn't). Empty otherwise.
      notes,
      pages: result.pages.map(page),
    },
    null,
    2,
  )}\n`;
}

// ── markdown (PR comment) ────────────────────────────────────────────────────

/** Escape a statement for a markdown bullet. Accessible names are page content
 * — a name containing `</details>`, `**`, or backticks must render literally,
 * never as structure. */
function mdEscape(text: string): string {
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[`*_[\]#|~]/g, (ch) => `\\${ch}`);
}

/** A ``` fence breaks if the content contains one — use one backtick more than
 * the longest run in the content (min 3). */
function fenceFor(lines: readonly string[]): string {
  let longest = 0;
  for (const line of lines) {
    for (const run of line.match(/`+/g) ?? []) {
      longest = Math.max(longest, run.length);
    }
  }
  return "`".repeat(Math.max(3, longest + 1));
}

function mdStatements(page: PageDiff): string[] {
  if (page.structural.length === 0) return [];
  const out: string[] = ["**Structure (advisory — never blocks merge):**", ""];
  for (const s of page.structural.slice(0, STATEMENT_CAP)) {
    out.push(`- ${mdEscape(s.message)}`);
  }
  if (page.structural.length > STATEMENT_CAP) {
    out.push(
      `- … ${page.structural.length - STATEMENT_CAP} more — see the diff below`,
    );
  }
  out.push("");
  return out;
}

/** The page's new / changed / fixed finding bullets, plus a trailing blank
 * line when there are any. */
function mdFindingEntries(page: PageDiff): string[] {
  const shown = shownEntries(page);
  const out: string[] = [];
  for (const e of shown) {
    const f = e.finding;
    if (e.kind === "new")
      out.push(
        f.suppressed
          ? `- ⚪ **new (baselined)** \`${f.rule}\`: ${f.message}`
          : `- ❌ **new** \`${f.rule}\`: ${f.message}`,
      );
    else if (e.kind === "changed")
      out.push(
        `- 🔁 **changed** \`${f.rule}\`: ${(e.changes ?? []).join("; ")}`,
      );
    else if (e.kind === "removed")
      out.push(`- ✅ **fixed** \`${f.rule}\`: ${f.message}`);
  }
  for (const line of notComparedLines(page, true)) out.push(`- ${line}`);
  if (shown.length || hasNotCompared(page)) out.push("");
  return out;
}

/** Per-view unified diff, rendered inline as ```diff blocks (not in <details>
 * — email keeps the green/red coloring). */
function mdViewDiff(page: PageDiff, maxLines: number): string[] {
  const { blocks, hidden } = cappedBlocks(page, maxLines);
  const out: string[] = [];
  for (const b of blocks) {
    const fence = fenceFor(b.lines);
    out.push(`_${b.view}_`, "", `${fence}diff`, ...b.lines, fence, "");
  }
  if (hidden > 0) {
    out.push(
      `_… ${hidden} more diff line${plural(hidden)} — see the full diff in the job log._`,
      "",
    );
  }
  return out;
}

export interface DiffMarkdownOptions {
  explain?: boolean;
  maxLines?: number;
  maxPages?: number;
  /** Render only one axis's per-page detail (--findings-only / --views-only). */
  only?: DiffSection;
  /** Why the two snapshots were captured differently (mixed-pair notes). */
  notes?: string[];
}

interface MdPageOptions {
  only: DiffSection | undefined;
  explain: boolean;
  maxLines: number;
}

/** One page's block: heading, finding entries, then structure detail. */
function mdPageLines(page: PageDiff, o: MdPageOptions): string[] {
  // Page names come from config and notes wrap arbitrary error strings —
  // both are page-controlled, so escape them before they hit the heading /
  // prose (a name/error with `<`, `**`, or `</details>` must not inject).
  if (page.status === "incomparable") {
    return [
      `#### ${mdEscape(page.name)}`,
      "",
      `⚠️ incomparable — ${mdEscape(page.note ?? "a snapshot errored")}`,
      "",
    ];
  }
  const out: string[] = [`#### ${mdEscape(page.name)}`, ""];
  if (o.only !== "views") out.push(...mdFindingEntries(page));
  if (o.only !== "findings") {
    if (o.explain) out.push(...mdStatements(page));
    out.push(...mdViewDiff(page, o.maxLines));
  }
  return out;
}

/** Trailing advisory notes under the page details. */
function mdFooterNotes(
  result: DiffResult,
  explain: boolean,
  structPages: number,
  notes: string[],
): string[] {
  const out: string[] = [];
  if (explain && structPages > 0) {
    out.push(
      "_Structural notes are advisory and never fail the check; container/nesting moves are not tracked._",
      "",
    );
  } else if (!explain && structPages > 0) {
    out.push(
      "_Run with `--explain` for a plain-language summary of the structural changes._",
      "",
    );
  }
  for (const note of skippedNotes(result, (cmd) => `\`${cmd}\``)) {
    out.push(`_${note}_`, "");
  }
  // A note may name a page and its root, which come from an artifact file:
  // escaped, as a page's heading is.
  for (const note of notes) out.push(`_${mdEscape(note)}_`, "");
  return out;
}

export function renderDiffMarkdown(
  result: DiffResult,
  options: DiffMarkdownOptions = {},
): string {
  const explain = options.explain ?? false;
  const maxLines = options.maxLines ?? Infinity;
  const maxPages = options.maxPages ?? Infinity;
  const only = options.only;
  const { new: n, changed, removed } = result.summary;
  const noFindings = n === 0 && changed === 0 && removed === 0;

  const changedPages = result.pages.filter((p) => isChanged(p, only));
  const structPages = result.pages.filter(hasHunks).length;
  // Two labeled axes so the counts can't be misread. **Findings** are the
  // accessibility problems that gate CI; **structure** is the shape of the
  // semantic tree (advisory, never gates). Reporting both on one line let an
  // all-zero findings triplet sit next to "structure changed" and read as a
  // contradiction — adding a valid new section moves the structure without
  // introducing a single new finding.
  const findingsLine =
    `${n} new · ${changed} changed · ${removed} fixed` +
    (noFindings ? " — none changed" : "");
  const structureLine =
    structPages > 0
      ? `changed on ${structPages} page${plural(structPages)} — new or reordered headings, landmarks, or tab stops`
      : "unchanged";
  const out: string[] = [
    "### Accessibility diff",
    "",
    `**Findings** (gate CI): ${findingsLine}`,
    `**Structure** (advisory): ${structureLine}`,
    "",
  ];

  // Route index — scan the affected pages at a glance before the details.
  if (changedPages.length >= 2) {
    out.push(
      `**Pages with a11y changes (${changedPages.length}):** ${pageList(changedPages)}`,
      "",
    );
  }

  const detailed = changedPages.slice(0, maxPages);
  const overflow = changedPages.slice(maxPages);

  for (const page of detailed) {
    out.push(...mdPageLines(page, { only, explain, maxLines }));
  }

  if (overflow.length) {
    out.push(
      `_… and ${overflow.length} more page${plural(overflow.length)} with changes: ${pageList(overflow)} — see the full diff in the job log._`,
      "",
    );
  }

  if (only !== "findings") {
    out.push(
      ...mdFooterNotes(result, explain, structPages, options.notes ?? []),
    );
  }
  return `${out.join("\n")}`;
}
