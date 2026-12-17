/**
 * `real-a11y diff <base.json> <pr.json>` — the findings-aware diff of two
 * snapshot artifacts. Pure: it reads two JSON files and never touches a
 * browser (so `--help`, `--version`, and this command all stay playwright-free
 * — guaranteed by the per-command lazy import in run.ts).
 *
 * Gate: exit 1 iff NEW findings at/above `--fail-on` (default error).
 * REMOVED/CHANGED never fail — pre-existing debt and drift don't block a PR.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  applyBaseline,
  belongsToUnreadPage,
  loadBaseline,
  diffArtifacts,
  noPagesMatched,
  assertFullArtifact,
  carriesStates,
  carriesValues,
  DEFAULT_ROOT,
  joinPages,
  parseSnapshotArtifact,
  sanitizeText,
  type SnapshotArtifact,
  type SnapshotPage,
  unscopedId,
} from "@real-a11y-dev/snapshot";

import {
  parseFailOn,
  parseFormat,
  parseOnly,
  type CommandFn,
  type FlagValue,
} from "../args.js";

import { shownSelector } from "../exclude.js";
import { CliError, EXIT, exceedsThreshold } from "../exit.js";

import { writeReport } from "../output.js";
import { colorEnabled } from "../render/color.js";
import {
  renderDiffJson,
  renderDiffMarkdown,
  renderDiffPretty,
} from "../render/diff.js";

import { outputOf } from "./common.js";

/** `--ignore-view-line` is repeatable; each value must be a valid RegExp.
 * Built without flags — `g` would make `.test` stateful across lines. */
function parseIgnoreViewLine(value: FlagValue): RegExp[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? [value]
      : [];
  return raw.map((pattern) => {
    try {
      return new RegExp(pattern);
    } catch {
      throw new CliError(
        `--ignore-view-line expects a valid regular expression — got "${pattern}"`,
      );
    }
  });
}

/** A positive-integer cap flag (--max-lines / --max-pages); undefined = off. */
function parsePositive(name: string, value: FlagValue): number | undefined {
  if (value === undefined) return undefined;
  const raw = String(value).trim();
  const n = Number(raw);
  if (raw === "" || !Number.isInteger(n) || n < 1) {
    throw new CliError(`${name} expects a positive integer — got "${raw}"`);
  }
  return n;
}

function readArtifact(path: string, label: string) {
  const abs = resolve(path);
  let json: string;
  try {
    json = readFileSync(abs, "utf8");
  } catch {
    throw new CliError(
      `${label} snapshot not found: ${abs}`,
      "generate it with: real-a11y snapshot --output <file>",
    );
  }
  return parseSnapshotArtifact(json, `${label} snapshot (${abs})`);
}

/**
 * Why a pair captured two different ways churns, one note per way (printed on
 * stderr and carried by the report itself):
 * field values (`snapshot --values`) and `{…}` states blocks (`--no-states`,
 * or a baseline from before the blocks existed). Either one makes a whole
 * class of tree lines read as changed while the page didn't. Findings are
 * unaffected by both.
 */
function mixedPairNotes(
  base: SnapshotArtifact,
  pr: SnapshotArtifact,
): string[] {
  const notes: string[] = [];
  // Field values are an opt-in per capture. Without this, a wall of `= "…"`
  // churn reads as a regression.
  if (carriesValues(base) !== carriesValues(pr)) {
    const which = carriesValues(base) ? "base" : "PR";
    notes.push(
      `Only the ${which} snapshot carries field values ` +
        "(captured with --values), so every filled field reads as a changed " +
        "tree line; capture both sides the same way for a like-for-like diff.",
    );
  }
  // The states block is on by default, so this mostly fires once: a baseline
  // captured before it existed against a capture with it. A generic kept for
  // its state (a <details> summary) is then a new line nesting its subtree.
  if (carriesStates(base) !== carriesStates(pr)) {
    const which = carriesStates(base) ? "base" : "PR";
    notes.push(
      `Only the ${which} snapshot carries {…} states ` +
        "blocks (one captured before they existed, or with --no-states, has " +
        "none), so every node with a state or description reads as a changed " +
        "tree line, and a generic kept for its state as a new line nesting its " +
        "subtree; capture both sides the same way for a like-for-like diff.",
    );
  }
  return notes;
}

/** How many mismatched pages a note names before it counts the rest. */
const MISMATCH_NAMED = 3;

const rootOfPage = (page: SnapshotPage): string => page.root || DEFAULT_ROOT;

/** A page captured one way in the base and another in the PR. */
interface PageMove {
  page: SnapshotPage;
  from: string;
  to: string;
}

/** `Shop (body → main), …, and 2 more`, and the count the sentence opens on. */
function pageMoves(moves: readonly PageMove[]): {
  subject: string;
  list: string;
} {
  const clean = (text: string) => sanitizeText(text, { singleLine: true });
  const moved = moves.map(
    ({ page, from, to }) =>
      `${clean(page.name)} (${clean(from)} → ${clean(to)})`,
  );
  const rest = moved.length - MISMATCH_NAMED;
  return {
    subject: moved.length === 1 ? "A page was" : `${moved.length} pages were`,
    list: `${moved.slice(0, MISMATCH_NAMED).join(", ")}${rest > 0 ? `, and ${rest} more` : ""}`,
  };
}

function rootMoves(pairs: readonly [SnapshotPage, SnapshotPage][]) {
  return pageMoves(
    pairs.map(([before, page]) => ({
      page,
      from: rootOfPage(before),
      to: rootOfPage(page),
    })),
  );
}

/**
 * Notes for a page captured at one root in the base and another in the PR.
 *
 * A derived page id carries its root, so such a pair doesn't join: the diff
 * shows one page removed and one added, and every finding as fixed or new,
 * for a page that may not have changed at all. That is what adding
 * `defaults.root` or a `rootSelector` to a config does to the next diff, and
 * without a note the only explanation on screen is a list of unmatched
 * pages. With an explicit `id` on both sides the pair does join, and then
 * everything outside the smaller root reads as added or removed.
 *
 * A pair with a failed capture on either side gets neither note. The diff
 * compares nothing of it (it reads as incomparable, with the failure as its
 * note), and a failed capture's root is only the selector it was asked for.
 */
export function rootMismatchNotes(
  base: SnapshotArtifact,
  pr: SnapshotArtifact,
): string[] {
  const { joined, split } = rootMismatch(base, pr);
  return [joined, split].filter((note) => note !== undefined);
}

/** {@link rootMismatchNotes}, one note for each kind of pair. */
function rootMismatch(
  base: SnapshotArtifact,
  pr: SnapshotArtifact,
): { joined?: string; split?: string } {
  const partners = joinPages(base, pr);
  const paired = new Set(partners.values());
  const unjoinedBase = base.pages.filter((page) => !paired.has(page));
  const failed = (page: SnapshotPage) => page.status === "error";
  const joined: [SnapshotPage, SnapshotPage][] = [];
  const split: [SnapshotPage, SnapshotPage][] = [];
  for (const page of pr.pages) {
    const before = partners.get(page);
    if (before) {
      if (failed(before) || failed(page)) continue;
      if (rootOfPage(before) !== rootOfPage(page)) joined.push([before, page]);
      continue;
    }
    const twin = unjoinedBase.find(
      (candidate) =>
        unscopedId(candidate) === unscopedId(page) &&
        rootOfPage(candidate) !== rootOfPage(page),
    );
    if (twin) split.push([twin, page]);
  }
  const notes: { joined?: string; split?: string } = {};
  if (joined.length > 0) {
    const { subject, list } = rootMoves(joined);
    notes.joined =
      `${subject} captured at a different root on each side: ${list}. ` +
      "What is outside the smaller root reads as added or removed, findings " +
      "included; capture both sides at the same root for a like-for-like diff.";
  }
  if (split.length > 0) {
    const { subject, list } = rootMoves(split);
    notes.split =
      `${subject} captured at a different root on each side, so the two captures are compared as different pages: ${list}. ` +
      "The base's reads as removed and the PR's as added, with every finding fixed or new; " +
      "capture both sides at the same root for a like-for-like diff.";
  }
  return notes;
}

/** `#a, #b` in one order, or `nothing`: the selectors of a page's `exclude`. */
function selectorsOf(page: SnapshotPage): string {
  const selectors = (page.exclude ?? []).map((e) => shownSelector(e.selector));
  return [...new Set(selectors)].sort().join(", ") || "nothing";
}

/**
 * The note for pages whose two captures left out different things: what only
 * one side left out reads as added or removed, findings included, for a page
 * that may not have changed at all. Adding an `exclude` to a config does that
 * to the next diff.
 *
 * By selector, not by count: a page that now holds two of what it excludes is
 * still captured the same way. What a page leaves out is no part of its id,
 * so such a pair always joins. One with a failed capture compares nothing and
 * gets no note, as for roots.
 */
export function excludeMismatchNote(
  base: SnapshotArtifact,
  pr: SnapshotArtifact,
): string | undefined {
  const moved: PageMove[] = [];
  for (const [page, before] of joinPages(base, pr)) {
    if (before.status === "error" || page.status === "error") continue;
    const [from, to] = [selectorsOf(before), selectorsOf(page)];
    if (from !== to) moved.push({ page, from, to });
  }
  if (moved.length === 0) return undefined;
  const { subject, list } = pageMoves(moved);
  return (
    `${subject} captured with different content excluded on each side: ${list}. ` +
    "What only one side left out reads as added or removed, findings included; " +
    "capture both sides with the same exclude for a like-for-like diff."
  );
}

/**
 * Warn that a diff joined no page at all. It still renders (every page added
 * or removed) and still exits on its NEW findings; it just never compares
 * structure, so --explain has nothing to say.
 *
 * The old advice here was "give both sides the same page NAMES", which is now
 * actively wrong: pages join on identity, so names have no bearing and a user
 * following it would rename everything and match exactly as little. Host and
 * port no longer trip this either. What's left is genuinely two different sets
 * of routes, so the remedy is to check the addresses, not the labels.
 *
 * Unless a root change is what split them (`rootSplit`): then the routes are
 * the same ones, the root note says so, and "different routes" would send
 * the reader to the wrong field.
 */
function warnNoPagesMatched(
  base: SnapshotArtifact,
  pr: SnapshotArtifact,
  rootSplit: boolean,
): void {
  if (rootSplit || !noPagesMatched(base, pr)) return;
  process.stderr.write(
    "real-a11y: warning: no pages matched between the two snapshots — " +
      "pages join on the URL's path (host and port are ignored), so this means " +
      "the two runs captured different routes; check the `url` of each entry on " +
      "both sides, or set a matching `id` if one side deliberately moved\n",
  );
}

/**
 * `--baseline`: mark the PR's accepted findings as suppressed, in place, and
 * warn about the entries that match nothing any more.
 *
 * Each page goes in with its skipped checks, as `snapshot --baseline` passes
 * them: an entry for a check a modal dialog hid on the PR is not stale. Nor
 * is an entry of a page the PR run could not read, which matched nothing
 * because nothing was read there.
 */
function markAccepted(pr: SnapshotArtifact, baselinePath: string): void {
  const { stale } = applyBaseline(
    pr.pages.map((p) => ({
      id: p.id,
      name: p.name,
      findings: p.findings,
      ...(p.skipped ? { skipped: p.skipped } : {}),
    })),
    loadBaseline(baselinePath),
  );
  const fixed = stale.filter(
    (entry) => !belongsToUnreadPage(entry.pageId, pr.pages),
  );
  if (fixed.length === 0) return;
  process.stderr.write(
    `real-a11y: warning: ${fixed.length} baseline entr${
      fixed.length === 1 ? "y no longer matches" : "ies no longer match"
    } — run snapshot --update-baseline to prune\n`,
  );
}

export const diffCommand: CommandFn = async (positionals, flags) => {
  if (positionals.length !== 2) {
    throw new CliError(
      `diff takes two snapshot files: <base.json> <pr.json> (got ${positionals.length})`,
      "usage: real-a11y diff base.json pr.json",
    );
  }
  const failOn = parseFailOn(flags["fail-on"], "error");
  const format = parseFormat(flags.format, ["pretty", "json", "md"] as const);
  const output = outputOf(flags);
  const ignoreViewLine = parseIgnoreViewLine(flags["ignore-view-line"]);
  const maxLines = parsePositive("--max-lines", flags["max-lines"]);
  const maxPages = parsePositive("--max-pages", flags["max-pages"]);

  // --only filters what's REPORTED, never what gates: the exit code is
  // computed from the full result either way, so `--only views` in a CI job
  // can't silently disable enforcement. Under `--only findings` the view-axis
  // modifiers (--explain, --max-lines, --ignore-view-line) have nothing left
  // to modify and are uniformly inert — deliberate, so a config default like
  // `defaults: { explain: true }` can't wedge the command.
  const only = parseOnly(flags.only);

  const base = readArtifact(positionals[0], "base");
  const pr = readArtifact(positionals[1], "PR");
  // A snapshot captured with --only carries one axis — diffing it would read
  // the missing axis as everything-new / all-removed. Refuse loudly instead.
  assertFullArtifact(base, `base snapshot (${positionals[0]})`);
  assertFullArtifact(pr, `PR snapshot (${positionals[1]})`);

  const rootNotes = rootMismatch(base, pr);
  warnNoPagesMatched(base, pr, rootNotes.split !== undefined);

  // --baseline: mark accepted findings on the PR side BEFORE diffing — the
  // suppressed flag rides the finding object into the entries, so a NEW
  // finding the baseline accepts is reported (truth) but never gates (policy).
  if (typeof flags.baseline === "string") markAccepted(pr, flags.baseline);

  const result = diffArtifacts(base, pr, { ignoreViewLine });

  // The mixed-pair notes explain tree lines, so they're for a report that
  // compares some: not under `--only findings`, and not when no page pair was
  // compared (no page in common, or every common page failed on one side).
  // They go to stderr for the job log and into the report itself, which is
  // what a PR comment or a json consumer reads.
  const notes =
    only !== "findings" && result.pages.some((p) => p.status === "ok")
      ? mixedPairNotes(base, pr)
      : [];
  // A root or an exclude mismatch moves findings as well as tree lines, so it
  // is said under every `--only`.
  for (const note of [
    rootNotes.joined,
    rootNotes.split,
    excludeMismatchNote(base, pr),
  ]) {
    if (note) notes.push(note);
  }
  for (const note of notes) {
    process.stderr.write(
      `real-a11y: warning: ${note.charAt(0).toLowerCase()}${note.slice(1)}\n`,
    );
  }

  const explain = flags.explain === true;
  const content =
    format === "json"
      ? renderDiffJson(result, only, notes)
      : format === "md"
        ? renderDiffMarkdown(result, {
            explain,
            maxLines,
            maxPages,
            notes,
            only,
          })
        : renderDiffPretty(result, {
            color: output === undefined && colorEnabled(),
            explain,
            maxLines,
            maxPages,
            notes,
            only,
          });
  writeReport(output, content);

  // Only NEW findings gate — drift, fixes, and baselined findings never fail.
  const newFindings = result.pages.flatMap((p) =>
    p.entries
      .filter((e) => e.kind === "new" && !e.finding.suppressed)
      .map((e) => e.finding),
  );
  return exceedsThreshold(newFindings, failOn) ? EXIT.FINDINGS : EXIT.OK;
};
