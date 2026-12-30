/**
 * A11y snapshot **checkpoints** — the Axis-B (findings) diff, inside the MCP
 * server. An agent saves a named checkpoint of the live page, then asks what
 * findings are new / changed / fixed after a change — with the *same* identity
 * semantics (`v1:` fingerprints) the CI a11y-diff bot uses, guaranteed by the
 * shared `buildSnapshotPage` in `@real-a11y-dev/snapshot`.
 *
 * This module is the pure, testable core: the in-memory store and the diff
 * rendering. The tool wiring lives in `server.ts`.
 */

import {
  buildArtifact,
  diffArtifacts,
  excludedList,
  fingerprintFindings,
  pageIdOf,
  sanitizeText,
  viewsOfPage,
  type DiffClass,
  type DiffEntry,
  type DiffResult,
  type FingerprintedFinding,
  type SnapshotArtifact,
  type SnapshotPage,
} from "@real-a11y-dev/snapshot";

/** Default number of checkpoints retained before the oldest is evicted. */
export const MAX_CHECKPOINTS = 20;

/**
 * A stored checkpoint: the snapshotted page plus the rule subset it was
 * captured with. The rules are remembered so a later `diff_findings`
 * re-snapshots with the SAME rules — otherwise a checkpoint saved with a subset
 * would diff against an all-rules re-snapshot and report the omitted rules'
 * findings as spurious NEW (or FIXED). `undefined` means "all rules".
 */
export interface Checkpoint {
  page: SnapshotPage;
  rules?: string[];
  /**
   * The page's tree view carries field values (`checkpoint_findings` with
   * `values: true`, or an imported artifact that did). Remembered for the same
   * reason as `rules` — `diff_findings` re-snapshots the same way, or every
   * filled field reads as a changed line — and so `export_checkpoint` can
   * refuse to write values into an artifact nobody asked to carry them.
   */
  values?: boolean;
  /**
   * The page's tree view carries `{…}` states blocks: a capture made with
   * `states` on (the default), or an imported artifact whose `meta.states`
   * says so. Remembered so `diff_findings` re-snapshots the same way — an
   * artifact captured before blocks existed then compares without them — and
   * so an export records it.
   */
  states?: boolean;
}

/**
 * A bounded, insertion-ordered store of named checkpoints. Re-saving a name
 * moves it to newest; once full, the least-recently-saved checkpoint is
 * evicted, so a runaway agent can't grow the map without bound.
 */
export class CheckpointStore<T = Checkpoint> {
  private readonly map = new Map<string, T>();

  constructor(private readonly cap: number = MAX_CHECKPOINTS) {}

  save(name: string, value: T): void {
    this.map.delete(name); // re-save ⇒ move to newest
    this.map.set(name, value);
    while (this.map.size > this.cap) {
      const oldest = this.map.keys().next().value as string;
      this.map.delete(oldest);
    }
  }

  get(name: string): T | undefined {
    return this.map.get(name);
  }

  has(name: string): boolean {
    return this.map.has(name);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }

  entries(): Array<[string, T]> {
    return [...this.map];
  }
}

// The artifact metadata is irrelevant to the findings diff (diffArtifacts joins
// pages by name and matches findings by fingerprint) — a placeholder is fine.
const DIFF_META = { toolName: "@real-a11y-dev/mcp", toolVersion: "0" } as const;

/**
 * Wrap a stored page so `diffArtifacts` can consume it — declaring the views
 * THIS page actually carries, not a blanket "all three".
 *
 * It matters because the two sides can disagree: `import_checkpoint` accepts an
 * externally-held artifact, so a DOM-era base (with a tabs view) can meet a
 * native head (without one). Claiming both measured tab order would diff N stops
 * against nothing and report every one as removed — the loudest possible false
 * alarm, on a page where nothing changed. The page is the source of truth here.
 */
function asArtifact(page: SnapshotPage, values = false): SnapshotArtifact {
  return buildArtifact([page], {
    ...DIFF_META,
    views: viewsOfPage(page),
    // Whether the tree prints field values: the structural summary reads a
    // trailing ` = "…"` as a value only on a side that does.
    ...(values ? { values: true } : {}),
  });
}

/** Whether each side's tree view prints field values. */
export interface CheckpointValues {
  base?: boolean;
  head?: boolean;
}

/**
 * Warn when the two sides were captured at different scopes.
 *
 * A checkpoint records the root it was taken at: `checkpoint_findings`'
 * `rootSelector`, or the root of an artifact `import_checkpoint` was given.
 * `diff_findings` re-reads the page at its checkpoint's root, so its two
 * sides differ only when the selector has come to name the document itself;
 * `diff_checkpoints` compares whatever two checkpoints it is handed. Where
 * the two pages still join (a shared explicit id, or two labels with no
 * route), the old findings match by fingerprint (nothing reads as fixed)
 * while every finding OUTSIDE the smaller root arrives as NEW — the one class
 * that gates CI.
 *
 * The comparison is still worth showing; it just isn't like-for-like, and an
 * agent has no way to notice on its own. The CLI's `diff` says the same of two
 * artifacts (`rootMismatchNotes`); this is the MCP half of it.
 */
export function scopeMismatch(
  base: SnapshotPage,
  head: SnapshotPage,
): string | undefined {
  const from = base.root || "body";
  const to = head.root || "body";
  if (from === to) return undefined;
  // One printable line each: a root is a caller's selector, or whatever an
  // imported artifact holds in that field.
  const shown = (root: unknown) =>
    sanitizeText(String(root), { singleLine: true });
  return (
    `NOTE: scope changed — the base was captured at \`${shown(from)}\`, this side at \`${shown(to)}\`. ` +
    `Findings from outside \`${shown(from)}\` will appear as NEW even though nothing changed. ` +
    `Re-capture the base at the same scope for a like-for-like diff.`
  );
}

/**
 * A note when two stored checkpoints left different things out of their
 * pages: what only one of them left out reads as added or removed, findings
 * included, for a page that may not have changed at all. The CLI's `diff`
 * says the same of two artifacts (`excludeMismatchNote`).
 *
 * `diff_findings` needs none: it leaves out of the current page what its
 * checkpoint left out.
 */
export function excludeMismatch(
  base: SnapshotPage,
  head: SnapshotPage,
): string | undefined {
  const from = excludedList(base.exclude);
  const to = excludedList(head.exclude);
  if (from === to) return undefined;
  return (
    `NOTE: different content excluded on each side — the base excluded ${from}, this side ${to}. ` +
    `What only one side left out reads as added or removed, findings included, even though nothing changed. ` +
    `Capture both with the same exclude for a like-for-like diff.`
  );
}

/**
 * A note when exactly one of two stored checkpoints carries `{…}` states
 * blocks — one captured with `states: false`, or imported from an artifact
 * captured before blocks existed. Every node with a state or a description
 * then reads as a changed tree line; findings are unaffected.
 */
export function statesMismatch(
  base: Pick<Checkpoint, "states">,
  head: Pick<Checkpoint, "states">,
): string | undefined {
  if ((base.states === true) === (head.states === true)) return undefined;
  const which = base.states === true ? "base" : "head";
  return (
    `NOTE: only the ${which} checkpoint's tree carries {…} states blocks, so every node with a state or description reads as a changed tree line, and a generic kept for its state as a new line nesting its subtree. ` +
    `Findings are unaffected. Capture both the same way (checkpoint_findings' states) for a like-for-like structural diff.`
  );
}

/**
 * Are these two sides *different pages*, rather than the same page twice?
 *
 * Deliberately compares only what follows the origin. A checkpoint diff across
 * two deploys of one page — `staging.example.com/pricing` vs
 * `example.com/pricing`, or `localhost:3000` vs `localhost:3001` — is the
 * documented workflow for both diff tools, and there the structural summary is
 * the whole point. `SnapshotPage.name` says the same thing from the other
 * direction: it is the join key *"never the URL (host/port legitimately
 * differ)"*.
 *
 * What the origin can't tell apart is `/pricing` vs `/careers`. That is the case
 * worth catching, and the path is what catches it.
 *
 * Returns the two addresses when they differ, `undefined` otherwise —
 * INCLUDING when either side is unparseable or empty. Never claim a mismatch
 * that can't be shown: silently dropping a section on a guess is worse than
 * printing a noisy one.
 */
export function differentUrl(
  base: SnapshotPage,
  head: SnapshotPage,
): { from: string; to: string } | undefined {
  const from = pageIdOf(base.url);
  const to = pageIdOf(head.url);
  if (from === undefined || to === undefined || from === to) return undefined;
  return { from: base.url, to: head.url };
}

/**
 * Diff two checkpoint pages that were fingerprinted under the **same** page
 * name (the `checkpoint_findings`/`diff_findings` pair, or a re-snapshot vs its
 * stored base). Their fingerprints are directly comparable.
 */
export function diffCheckpointPages(
  base: SnapshotPage,
  head: SnapshotPage,
  values: CheckpointValues = {},
): DiffResult {
  return diffArtifacts(
    asArtifact(base, values.base === true),
    asArtifact(head, values.head === true),
  );
}

/**
 * The id a page falls back to when its address has no route to derive from —
 * `data:`, `about:blank`, anything `pageIdOf` refuses. `buildSnapshotPage` uses
 * the display name there, which for a checkpoint is its *label*.
 */
function idIsLabelFallback(page: SnapshotPage): boolean {
  return pageIdOf(page.url) === undefined;
}

/** The literal both sides are re-keyed to when neither has a real route. */
const NEUTRAL_PAGE_ID = "checkpoint";

/**
 * Diff two independently-labeled checkpoints (`diff_checkpoints`).
 *
 * For a page with a real route this is just the ordinary diff: both sides carry
 * an `id` derived from the URL, so the label is only a label and they join on
 * their own. That is what page identity bought, and it is the common case.
 *
 * **But when NEITHER side has a route, the label is still the identity.**
 * `pageIdOf` returns `undefined` for `data:`, `about:blank` and friends —
 * correctly, since their path is content rather than a location — so
 * `buildSnapshotPage` falls back to the name, and two checkpoints of one such
 * page saved as `before-fix` and `after-fix` get two different ids and never
 * pair. Every finding then reads as removed + re-added, and `differentUrl`
 * cannot even explain it: it also returns `undefined` for an unparseable side,
 * so the note never prints. That is the primary before/after checkpoint
 * workflow silently reporting total turnover on an unchanged page.
 *
 * So the neutral re-fingerprint survives, narrowed to exactly the case that
 * still needs it. I removed it wholesale when ids landed and claimed the
 * workaround had deleted itself; it had not — it had one job left, for the
 * addresses identity can't describe.
 *
 * Only when BOTH sides fall back: one routed side and one not is a genuine
 * mismatch, and forcing those together would join two unrelated pages.
 */
export function diffLabeledCheckpoints(
  base: SnapshotPage,
  head: SnapshotPage,
  values: CheckpointValues = {},
): DiffResult {
  if (idIsLabelFallback(base) && idIsLabelFallback(head)) {
    // Re-key AND re-fingerprint. The id is what `diffArtifacts` joins pages on,
    // but every finding's fingerprint embeds the page component too — so an id
    // swap alone would pair the pages and then fail to pair a single finding
    // inside them. The identity components (rule, role, locator, …) are
    // untouched, so matching findings collapse correctly once both sides hash
    // under one literal.
    const neutral = (p: SnapshotPage): SnapshotPage => ({
      ...p,
      id: NEUTRAL_PAGE_ID,
      findings: fingerprintFindings(NEUTRAL_PAGE_ID, p.findings),
    });
    return diffCheckpointPages(neutral(base), neutral(head), values);
  }
  return diffCheckpointPages(base, head, values);
}

// ── rendering ────────────────────────────────────────────────────────────

/** Cap per-section entries so a massively-changed page produces a bounded,
 *  readable delta rather than thousands of lines. A pathological diff (hundreds
 *  of long messages) can still brush the server's outer `bounded()` cap — that
 *  mid-line truncation is acceptable for human-readable text, unlike the JSON
 *  export, which errors rather than emit invalid JSON. */
const MAX_ENTRIES = 200;
const MAX_STRUCTURAL = 50;

function fmtFinding(f: FingerprintedFinding): string {
  const where = f.locator ? `  ${f.locator}` : "";
  return `[${f.severity}] ${f.rule}: ${f.message}${where}`;
}

/**
 * Which operation produced this diff — and what it was against.
 *
 * Required, not optional, because the header's job is to say which of the two
 * ran. `diff_findings` re-reads the live page; `diff_checkpoints` compares two
 * stored snapshots and touches no browser. The old headers ("Checkpoint diff
 * (vs. saved)" / "Checkpoint diff base → head") did technically differ, but
 * neither named the operation, and the first never said WHICH checkpoint — with
 * several stored, the output couldn't be traced back to its input. An optional
 * field would let a caller quietly go back to that.
 */
export type RenderDiffSource =
  | { kind: "live"; checkpoint: string }
  | { kind: "stored"; base: string; head: string };

export interface RenderDiffOptions {
  /** The operation behind this diff. Titles the output. */
  source: RenderDiffSource;
  /**
   * The two addresses when the sides are different pages — pass
   * {@link differentUrl}'s result straight through.
   *
   * Supplying it does two things at once: prints the note, and drops the
   * structural summary. One input driving both is the point — a diff can then
   * never suppress the section without saying why, nor say why while still
   * printing it.
   */
  differentUrl?: { from: string; to: string };
}

/**
 * Render a {@link DiffResult} as a compact, agent-readable delta: NEW (the only
 * class that gates CI) → CHANGED → FIXED, plus an advisory structural summary.
 */
export function renderDiff(
  diff: DiffResult,
  options: RenderDiffOptions,
): string {
  const { source, differentUrl: differing } = options;
  const s = diff.summary;
  const title =
    source.kind === "live"
      ? `Live page vs. saved checkpoint "${source.checkpoint}"`
      : `Saved checkpoints: "${source.base}" → "${source.head}" (no re-snapshot)`;
  const header = `${title}: ${s.new} new, ${s.removed} fixed, ${s.changed} changed, ${s.unchanged} unchanged.`;

  // Two different pages' trees differ almost everywhere, so the summary would
  // describe a rewrite rather than a regression — pages, headings and tab stops
  // reported wholesale as added and removed.
  //
  // This used to add "Findings are still matched by fingerprint", which was
  // true while a checkpoint's LABEL was its identity and both sides were
  // fingerprinted under it. Pages carry a URL-derived identity now, and
  // `differentUrl` is non-undefined in exactly the case where the two ids
  // differ — so the note would have promised a like-for-like comparison in
  // precisely the situation where not one finding can pair. The counts say
  // "everything gone, everything new"; the note now says why.
  const note = differing
    ? `NOTE: different page — the base was captured at \`${differing.from}\`, this side at \`${differing.to}\`. ` +
      `The structural summary is suppressed: two different pages differ almost everywhere, so it would describe a rewrite, not a regression. ` +
      `The findings are NOT compared either — these are two pages, so the base's are reported fixed and this side's new.`
    : undefined;
  const lead = note ? [header, note] : [header];

  const findingsChanged = s.new + s.removed + s.changed > 0;
  // Suppressed counts as "no structural change to show" everywhere below —
  // otherwise a URL-mismatched diff with no findings change would announce
  // "the structure did" and then print nothing under it.
  const structuralChanged =
    !differing && diff.pages.some((p) => p.structural.length > 0);

  // Only short-circuit when NOTHING moved. A deploy can leave every finding
  // identical while reshuffling the page — suppressing the advisory structural
  // summary there would silently drop the most useful signal in the
  // cross-deploy workflow (and both tools promise that summary).
  if (!findingsChanged && !structuralChanged) {
    return [...lead, "No accessibility findings changed."].join("\n");
  }

  const out: string[] = [...lead];
  if (!findingsChanged) {
    out.push("", "No accessibility findings changed — but the structure did:");
  }
  const pick = (entries: DiffEntry[], kind: DiffClass) =>
    entries.filter((e) => e.kind === kind);

  const section = (
    heading: string,
    entries: DiffEntry[],
    mark: string,
    withChanges = false,
  ) => {
    if (entries.length === 0) return;
    out.push("", `${heading} (${entries.length}):`);
    for (const e of entries.slice(0, MAX_ENTRIES)) {
      const delta =
        withChanges && e.changes?.length ? `  — ${e.changes.join("; ")}` : "";
      out.push(`  ${mark} ${fmtFinding(e.finding)}${delta}`);
    }
    if (entries.length > MAX_ENTRIES) {
      out.push(`  … +${entries.length - MAX_ENTRIES} more`);
    }
  };

  for (const page of diff.pages) {
    section("NEW — gates CI", pick(page.entries, "new"), "✖");
    section("CHANGED", pick(page.entries, "changed"), "~", true);
    section("FIXED", pick(page.entries, "removed"), "✓");

    if (!differing && page.structural.length > 0) {
      out.push("", "Structural changes (advisory):");
      for (const c of page.structural.slice(0, MAX_STRUCTURAL)) {
        out.push(`  • ${c.message}`);
      }
      if (page.structural.length > MAX_STRUCTURAL) {
        out.push(`  … +${page.structural.length - MAX_STRUCTURAL} more`);
      }
    }
  }

  return out.join("\n");
}
