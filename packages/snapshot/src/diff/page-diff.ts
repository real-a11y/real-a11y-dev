/**
 * Join two snapshot artifacts page-by-page (by `name`, never URL — base and PR
 * legitimately differ in host/port) and diff each pair. Pure: artifacts in,
 * classified result out, no browser.
 */

import {
  skippedCheckName,
  skipReasonNote,
  withoutSkippedAbsences,
  type SkippedCheck,
  type SkipReason,
} from "@real-a11y-dev/audit";
import { splitStatesBlock } from "@real-a11y-dev/serialize";

import {
  carriesValues,
  measuredViews,
  SNAPSHOT_VIEWS,
  type SnapshotArtifact,
  type SnapshotPage,
  type SnapshotView,
} from "../snapshot-artifact.js";

import {
  diffFindings,
  summarize,
  type DiffEntry,
  type DiffSummary,
} from "./findings-diff.js";
import { joinPages } from "./page-join.js";
import { unifiedDiff, type ViewHunks } from "./unified-diff.js";
import {
  diffViews,
  stripFocusMarker,
  stripTabIndex,
  type ViewDiff,
} from "./views-diff.js";
import { summarizeViews, type ViewChange } from "./views-summary.js";

export type PageDiffStatus =
  | "ok"
  | "added" // page only in PR
  | "removed" // page only in base
  | "incomparable"; // one side errored

export interface PageDiff {
  name: string;
  status: PageDiffStatus;
  entries: DiffEntry[];
  views: { tree: ViewDiff; outline: ViewDiff; tabs: ViewDiff };
  /** Human structural summary — plain-language statements derived from the
   * view diffs. Advisory: the exit gate never reads it. Empty for
   * added/removed/incomparable pages. */
  structural: ViewChange[];
  /** Git-style unified diff of each view (context + order + indentation) — the
   * neutral, reviewable structural output. Empty hunks for
   * added/removed/incomparable pages. */
  viewHunks: ViewHunks;
  /** Why a page is incomparable (the errored side's message). */
  note?: string;
  /**
   * Checks skipped on one side or both (such as `Missing <h1>` while a modal
   * dialog hid the page), whose finding was therefore left out of both
   * sides: it reads as neither fixed nor new, and never gates. Absent when
   * neither side skipped a check, and when both skipped it because the page
   * is read at a root: that is how the page is always captured, so nothing
   * was left out of either side.
   */
  notCompared?: NotCompared[];
}

/** One check a page diff couldn't compare, because a side skipped it. */
export interface NotCompared {
  rule: string;
  /** The check's short name, `Missing <h1>`. */
  check: string;
  /** Which capture skipped it. */
  side: "base" | "pr" | "both";
  /** Why it was skipped. Absent when the two sides had different reasons. */
  reason?: SkipReason;
}

/**
 * Why the check was skipped, in a few words for the line that reports it
 * (`a modal dialog was open`), or `undefined` when the two sides skipped it
 * for different reasons and no one phrase is true of both. One place for the
 * CLI's and the MCP server's diffs to read it from.
 */
export function notComparedWhy(n: NotCompared): string | undefined {
  if (n.side === "both" && n.reason === undefined) return undefined;
  return skipReasonNote(n.reason);
}

/** Why `side` skipped `rule`'s check, or `undefined` when it ran there. A
 *  skip recorded before skips carried a reason was a modal. */
function skipReasonOn(
  side: readonly SkippedCheck[],
  rule: string,
): SkipReason | undefined {
  const skip = side.find((s) => s.rule === rule);
  return skip ? (skip.reason ?? "modal") : undefined;
}

/**
 * `rule`'s check as one the two captures couldn't compare, or `undefined`
 * when there is nothing to say about it: both read the page at a root, so
 * neither could hold the finding and nothing was left out of either side.
 */
function notComparedFor(
  rule: string,
  base: readonly SkippedCheck[],
  pr: readonly SkippedCheck[],
): NotCompared | undefined {
  const onBase = skipReasonOn(base, rule);
  const onPr = skipReasonOn(pr, rule);
  if (onBase === "scoped" && onPr === "scoped") return undefined;
  const side = onBase && onPr ? "both" : onBase ? "base" : "pr";
  const reason =
    side === "both" && onBase !== onPr ? undefined : (onBase ?? onPr);
  return {
    rule,
    check: skippedCheckName(rule) ?? rule,
    side,
    ...(reason ? { reason } : {}),
  };
}

/**
 * The two pages' findings with every skipped check's finding taken out of
 * both, and which checks that was. A check skipped on one side has no answer
 * there, so its finding on the other side would otherwise read as fixed (a
 * base `Missing <h1>`, a PR captured with a modal open) or new.
 */
function acrossSkips(
  base: SnapshotPage,
  pr: SnapshotPage,
): {
  base: SnapshotPage["findings"];
  pr: SnapshotPage["findings"];
  notCompared: NotCompared[];
} {
  const b = base.skipped ?? [];
  const p = pr.skipped ?? [];
  if (b.length === 0 && p.length === 0) {
    return { base: base.findings, pr: pr.findings, notCompared: [] };
  }
  const both = [...b, ...p];
  const notCompared = [...new Set(both.map((s) => s.rule))]
    .map((rule) => notComparedFor(rule, b, p))
    .filter((n) => n !== undefined);
  return {
    base: withoutSkippedAbsences(base.findings, both),
    pr: withoutSkippedAbsences(pr.findings, both),
    notCompared,
  };
}

export interface DiffOptions {
  /** Drop view lines matching any pattern before diffing (--ignore-view-line)
   * — e.g. a generated "last updated" timestamp that differs on every build. */
  ignoreViewLine?: readonly RegExp[];
}

export interface DiffResult {
  pages: PageDiff[];
  summary: DiffSummary;
  /**
   * Views at least one side never measured, so the diff couldn't compare them
   * — reported as "not measured", never as "everything on this axis is gone".
   * The renderers surface it; the exit gate ignores it (views never gate).
   */
  skippedViews: SnapshotView[];
  /**
   * The views each side didn't measure; their union is `skippedViews`.
   *
   * What tells the two reasons for a skip apart. A view in both lists is one
   * neither capture took — `tabs` on every pair of current snapshots, since the
   * native tree carries no tab order — so re-capturing changes nothing. A view
   * in one list is a mismatched pair, such as a DOM-era base against a native
   * PR, and re-capturing both sides the same way is the fix.
   */
  unmeasured: { base: SnapshotView[]; pr: SnapshotView[] };
}

const EMPTY_VIEW: ViewDiff = { added: [], removed: [] };
const EMPTY_VIEWS = { tree: EMPTY_VIEW, outline: EMPTY_VIEW, tabs: EMPTY_VIEW };
const EMPTY_HUNKS: ViewHunks = { tree: [], outline: [], tabs: [] };

type Ignore = ((trimmedLine: string) => boolean) | undefined;

/**
 * A view neither side measured compares as nothing-versus-nothing.
 *
 * Not `""` versus the other side's content: that is the whole hazard this
 * guards. Feeding an unmeasured view into the differ would classify every line
 * on the measured side as removed — on a producer migration, "Keyboard tab stop
 * removed" once per focusable element, on every page, with no page having
 * changed. Blanking BOTH sides is what makes the axis read as unmeasured.
 *
 * Applied to EVERY view, not just `tabs`. Only `tabs` can go unmeasured today —
 * every producer emits a tree and an outline — but `meta.views` is a general
 * list, and a third-party or future artifact may declare a different subset.
 * Special-casing one view would let `skippedViews` name an axis the differ
 * quietly compared anyway: a report claiming "not compared" about something it
 * did compare is the same class of lie this whole mechanism exists to prevent.
 */
function comparable(page: SnapshotPage, compare: ReadonlySet<SnapshotView>) {
  const view = (name: SnapshotView, text: string | undefined) =>
    (compare.has(name) ? text : undefined) ?? "";
  return {
    tree: view("tree", page.tree),
    outline: view("outline", page.outline),
    tabs: view("tabs", page.tabs),
  };
}

function pageViews(
  base: SnapshotPage,
  pr: SnapshotPage,
  ignore: Ignore,
  compare: ReadonlySet<SnapshotView>,
) {
  const b = comparable(base, compare);
  const p = comparable(pr, compare);
  // `diffViews` strips the `[focused]` marker itself (before the ignore test),
  // so a pure focus move (same elements, only the focused one differs) produces
  // no structural churn — the transition is reported as a `focus-changed`
  // statement instead. The unified diff (pageHunks) keeps the marker; it's the
  // literal reviewable view.
  return {
    tree: diffViews(b.tree, p.tree, undefined, ignore),
    outline: diffViews(b.outline, p.outline, undefined, ignore),
    // Tabs are unnumbered now, but a legacy base (or third-party producer) may
    // still carry `NN.` numbers — strip them so the multiset compares stop
    // content, never the sequence counter.
    tabs: diffViews(b.tabs, p.tabs, stripTabIndex, ignore),
  };
}

/** Drop ignored lines (matched on the trimmed form, like diffViews) while
 * keeping indentation, so the unified diff never shows a volatile line. The
 * ignore test sees the focus-marker-stripped line (matching diffViews), so a
 * transient `[focused]` can't flip an ignore pattern and keep only one side. */
function stripIgnored(text: string, ignore: Ignore): string {
  if (!ignore) return text;
  return text
    .split("\n")
    .filter((line) => !ignore(stripFocusMarker(line.trim())))
    .join("\n");
}

/** Unified diff per view. Tabs are unnumbered now (the canonical form), so an
 * inserted stop is a single `+` line here — the renumber cascade that used to
 * make this hunk unreadable is gone. A legacy numbered base still diffs cleanly
 * in the multiset (stripTabIndex), but its tabs HUNK shows a one-time rewrite
 * until it is re-captured; advisory output only, never gates. */
function pageHunks(
  base: SnapshotPage,
  pr: SnapshotPage,
  ignore: Ignore,
  compare: ReadonlySet<SnapshotView>,
): ViewHunks {
  const b = comparable(base, compare);
  const p = comparable(pr, compare);
  return {
    tree: unifiedDiff(
      stripIgnored(b.tree, ignore),
      stripIgnored(p.tree, ignore),
    ),
    outline: unifiedDiff(
      stripIgnored(b.outline, ignore),
      stripIgnored(p.outline, ignore),
    ),
    tabs: unifiedDiff(
      stripIgnored(b.tabs, ignore),
      stripIgnored(p.tabs, ignore),
    ),
  };
}

/**
 * True when both sides have pages but no page of one joins a page of the
 * other (`joinPages`) — so every page classifies as added/removed and no
 * pair is ever structurally compared.
 *
 * Since ids derive from the URL's path, host/port differences no longer trip
 * this: prod-vs-preview joins by construction, which is what it used to warn
 * about. What remains is a genuine full rewrite, or two artifacts of entirely
 * different routes — hence still a warning rather than an error.
 */
export function noPagesMatched(
  base: SnapshotArtifact,
  pr: SnapshotArtifact,
): boolean {
  if (base.pages.length === 0 || pr.pages.length === 0) return false;
  return joinPages(base, pr).size === 0;
}

/** An outline line (`h2 Name`): heading text unquoted, never a block. */
const OUTLINE_LINE = /^h\d+(?: |$)/;

/** The diff of one page both sides captured cleanly. */
function pairedPage(
  basePage: SnapshotPage,
  prPage: SnapshotPage,
  {
    ignore,
    compare,
    values,
  }: {
    ignore: Ignore;
    compare: ReadonlySet<SnapshotView>;
    values: { base: boolean; pr: boolean };
  },
): PageDiff {
  const views = pageViews(basePage, prPage, ignore, compare);
  const across = acrossSkips(basePage, prPage);
  return {
    name: prPage.name,
    status: "ok",
    entries: diffFindings(across.base, across.pr),
    ...(across.notCompared.length > 0
      ? { notCompared: across.notCompared }
      : {}),
    views,
    structural: summarizeViews({
      views,
      base: comparable(basePage, compare),
      pr: comparable(prPage, compare),
      ignore,
      values,
    }),
    viewHunks: pageHunks(basePage, prPage, ignore, compare),
  };
}

/**
 * The `--ignore-view-line` test. A tree or tab line matches with or without
 * its `{…}` states block, so a pattern written before the line carried states
 * keeps matching once it does — the same reason the `[focused]` marker is
 * stripped before the test. A pattern that names the block matches only the
 * side that carries one. Outline lines are tested as they are: they print
 * heading text unquoted and never carry a block, so a heading that merely
 * ends in ` {word}` must not lose it. (No role starts with `h` and a digit,
 * so the shape tells an outline line from a tree or tab line.)
 */
function ignorePredicate(patterns: readonly RegExp[]): Ignore {
  if (patterns.length === 0) return undefined;
  return (line) => {
    const bare = OUTLINE_LINE.test(line) ? line : splitStatesBlock(line).line;
    return patterns.some(
      (re) => re.test(line) || (bare !== line && re.test(bare)),
    );
  };
}

export function diffArtifacts(
  base: SnapshotArtifact,
  pr: SnapshotArtifact,
  options: DiffOptions = {},
): DiffResult {
  const ignore = ignorePredicate(options.ignoreViewLine ?? []);
  // Each side's text is read the way it was printed: only a side captured
  // with values carries a ` = "…"` that isn't part of a name.
  const values = { base: carriesValues(base), pr: carriesValues(pr) };
  // An axis is comparable only when BOTH sides measured it. Across a producer
  // migration the base is the side that still carries tab order — comparing it
  // against a PR that never measured one is exactly the false "N → 0" this
  // avoids.
  const baseViews = measuredViews(base);
  const prViews = measuredViews(pr);
  const compare = new Set(
    SNAPSHOT_VIEWS.filter((v) => baseViews.has(v) && prViews.has(v)),
  );
  const skippedViews = SNAPSHOT_VIEWS.filter((v) => !compare.has(v));
  const unmeasured = {
    base: SNAPSHOT_VIEWS.filter((v) => !baseViews.has(v)),
    pr: SNAPSHOT_VIEWS.filter((v) => !prViews.has(v)),
  };
  const partners = joinPages(base, pr);
  const seen = new Set<string>();
  const pages: PageDiff[] = [];

  // PR order drives the output; base-only pages are appended after.
  for (const prPage of pr.pages) {
    seen.add(prPage.id);
    const basePage = partners.get(prPage);
    if (basePage) seen.add(basePage.id);
    if (!basePage) {
      pages.push({
        name: prPage.name,
        status: "added",
        entries: diffFindings([], prPage.findings),
        views: EMPTY_VIEWS,
        structural: [],
        viewHunks: EMPTY_HUNKS,
      });
      continue;
    }
    if (basePage.status === "error" || prPage.status === "error") {
      pages.push({
        name: prPage.name,
        status: "incomparable",
        entries: [],
        views: EMPTY_VIEWS,
        structural: [],
        viewHunks: EMPTY_HUNKS,
        note:
          prPage.status === "error"
            ? prPage.error
            : `base snapshot failed: ${basePage.error ?? "unknown"}`,
      });
      continue;
    }
    pages.push(pairedPage(basePage, prPage, { ignore, compare, values }));
  }

  for (const basePage of base.pages) {
    if (seen.has(basePage.id)) continue;
    pages.push({
      name: basePage.name,
      status: "removed",
      entries: diffFindings(basePage.findings, []),
      views: EMPTY_VIEWS,
      structural: [],
      viewHunks: EMPTY_HUNKS,
    });
  }

  const summary = summarize(pages.flatMap((p) => p.entries));
  return { pages, summary, skippedViews, unmeasured };
}
