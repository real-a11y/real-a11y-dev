/**
 * The rules that describe the page's own document as a whole:
 * `heading-order` (one `<h1>`, no skipped levels) and `landmark-structure`
 * (one `<main>`, at most one top-level banner and contentinfo). Split out of
 * `index.ts`, with what they share: which nodes belong to an embedded frame,
 * and whether the tree can say the page lacks something. It can't when it
 * holds one element and not the page, or when a modal dialog hides the rest
 * of the page, and either turns their absence checks into
 * {@link SkippedCheck}s.
 */

import {
  findAllByRole,
  isNativeIframeRole,
  linearize,
  type ExtractionResult,
  type SemanticNode,
} from "@real-a11y-dev/core";

import type { A11yRule, Finding } from "./index.js";

/**
 * A check {@link collectFindings} could not run on this tree, returned by
 * {@link skippedChecks}. It is not a {@link Finding}: it has no severity,
 * never counts as an issue and never trips a gate. It says the tool couldn't
 * answer, so a reader doesn't take silence for a pass.
 */
export interface SkippedCheck {
  /** The rule whose check was skipped. */
  rule: A11yRule;
  /** Self-contained: what wasn't checked, why, and what to do about it. */
  message: string;
  /**
   * Why, for a reader that is not a person. Absent on a skip recorded before
   * there were two reasons, which was a `modal`.
   */
  reason?: SkipReason;
}

/**
 * Why a check could not run. Either way the tree doesn't hold the page, so
 * what is missing from it proves nothing about the page.
 *
 * - `modal`: a modal dialog is open, and the rest of the page is out of the
 *   accessibility tree until it closes.
 * - `scoped`: the tree was read from one element (`rootSelector`, `--root`,
 *   an element passed to an assertion), so the rest of the page was never in
 *   it.
 */
export type SkipReason = "modal" | "scoped";

/** The second half of a skip's message: why, and what to do about it. */
const SKIP_REASONS: Readonly<Record<SkipReason, string>> = {
  modal:
    "a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.",
  scoped:
    "the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.",
};

/**
 * {@link SkipReason} in a few words, for a line that names a skipped check
 * without its whole message (`skipped on the PR (a modal dialog was open)`).
 * A skip with no recorded reason was a modal.
 *
 * @internal Shared with the CLI and MCP diffs.
 */
export function skipReasonNote(reason: SkipReason | undefined): string {
  return reason === "scoped"
    ? "the read was scoped to one element"
    : "a modal dialog was open";
}

const MISSING_H1 =
  "Missing <h1>: every document should have exactly one top-level heading.";
const MISSING_MAIN = "Missing <main>: a page should have one main landmark.";

/**
 * `findings` without the absence findings of the checks in `skipped`. For a
 * comparison between two audits where one side skipped a check: its
 * `Missing <h1>` on the other side can then read as neither fixed nor new,
 * since one side never looked. Every other finding of the same rule stays.
 *
 * An absence finding is matched by its rule and the check's name at the
 * start of its message (`Missing <main>`), the same discriminator the
 * fingerprint uses, not by the whole message: a baseline or artifact from
 * an older release carries that release's wording (`Missing <main>: every
 * page needs a main landmark.`), and is still the same finding.
 *
 * @internal Shared with the snapshot diff and baselines.
 */
export function withoutSkippedAbsences<
  F extends { rule: string; message: string },
>(findings: readonly F[], skipped: readonly SkippedCheck[]): F[] {
  const prefixes = new Map<string, string>();
  for (const s of skipped) {
    const name = CHECK_NAMES[s.rule];
    if (name) prefixes.set(s.rule, name);
  }
  return findings.filter((f) => {
    const prefix = prefixes.get(f.rule);
    return prefix === undefined || !f.message.startsWith(prefix);
  });
}

/**
 * The short name of the check a skip stands for (`Missing <h1>`), for a
 * line that has to name it without the whole skip message. `undefined` for
 * a rule with no skippable check.
 *
 * @internal Shared with the CLI and MCP diffs.
 */
export function skippedCheckName(rule: string): string | undefined {
  return CHECK_NAMES[rule as A11yRule];
}

const CHECK_NAMES: Readonly<Partial<Record<A11yRule, string>>> = {
  "heading-order": "Missing <h1>",
  "landmark-structure": "Missing <main>",
};

function skip(rule: A11yRule, reason: SkipReason): SkippedCheck {
  return {
    rule,
    message: `Not checked: ${CHECK_NAMES[rule] ?? rule} — ${SKIP_REASONS[reason]}`,
    reason,
  };
}

/**
 * The nodes of a frame's document: everything under a native tree's `html-iframe`
 * row. A frame is a document of its own — an embedded widget's `<h1>` or
 * `<main>` is not a second one of the page's — so the rules that describe
 * the page's document (`heading-order`, `landmark-structure`) leave these
 * out. The rules about one node apply inside a frame as anywhere. A DOM tree
 * never enters a frame, so it has none.
 */
function frameContent(tree: ExtractionResult): Set<string> {
  const out = new Set<string>();
  const stack: string[] = [];
  for (const node of tree.nodes.values()) {
    if (isNativeIframeRole(node.a11y.role)) stack.push(...node.childIds);
  }
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(tree.nodes.get(id)?.childIds ?? []));
  }
  return out;
}

/**
 * Whether an open modal dialog has taken the rest of the page out of the
 * tree, so the tree can't say whether the page has an `<h1>` or a `<main>`.
 *
 * Three things have to hold.
 *
 * - **A modal is open:** an exposed `dialog` or `alertdialog` with the `modal`
 *   state, which Chromium sets for a `showModal()` dialog and an
 *   `aria-modal="true"` one, and the DOM producer sets the same way. A dialog
 *   inside an embedded frame is that frame's, not the page's. "Exposed" is
 *   `linearize`'s reading, the one the rules use, so a dialog inside an
 *   `aria-hidden` subtree doesn't count.
 * - **The page really is gone:** every exposed node is such a dialog, inside
 *   one, or one of its ancestors. `aria-modal` alone hides nothing (Chromium
 *   keeps the page beside a cookie bar marked `aria-modal="true"`), so a page
 *   still in the tree is audited as usual.
 * - **The tree is the whole page, not a caller's scope.** A native tree is
 *   unless it was scoped to one element, which its `source.root` records. A
 *   DOM tree is when its root is `<body>` or `<html>`, or a modal
 *   `<dialog>`, which is where the DOM producer roots its read while a
 *   `showModal()` dialog is open. An audit scoped to one component (an
 *   `aria-modal` banner, say) never saw the rest of the page, so the tree
 *   can't tell whether it is hidden.
 *
 * A read that was asked to leave the dialog out (`exclude`) has no node to
 * tell by, and says so itself (`source.behindModal`). Anything else left out
 * changes nothing here: the tree is still the page's, without it.
 */
function modalOpen(
  tree: ExtractionResult,
  inFrame: ReadonlySet<string>,
): boolean {
  if (tree.source?.behindModal) return true;
  const exposed = linearize(tree, { includeNotExposed: false });
  const modals = exposed.filter(
    (node) =>
      (node.a11y.role === "dialog" || node.a11y.role === "alertdialog") &&
      node.a11y.states["modal"] === true &&
      !inFrame.has(node.id),
  );
  if (modals.length === 0 || !wholePage(tree)) return false;
  // The modal dialogs, everything under them, and the chain above them.
  const covered = new Set<string>();
  const stack = modals.map((node) => node.id);
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (covered.has(id)) continue;
    covered.add(id);
    stack.push(...(tree.nodes.get(id)?.childIds ?? []));
  }
  for (const modal of modals) {
    let up = modal.parentId;
    while (up !== null && !covered.has(up)) {
      covered.add(up);
      up = tree.nodes.get(up)?.parentId ?? null;
    }
  }
  return exposed.every((node) => covered.has(node.id));
}

/** Whether `tree` was read from the whole page (see {@link modalOpen}). */
function wholePage(tree: ExtractionResult): boolean {
  if (tree.source?.producer === "native") {
    return tree.source.root === undefined;
  }
  const root = tree.nodes.get(tree.rootId);
  const tag = root?.dom?.tagName;
  if (tag === "body" || tag === "html") return true;
  return tag === "dialog" && root?.a11y.states["modal"] === true;
}

/**
 * Whether `tree` is known to hold one element and not the page: a native
 * tree cut at a selector, which its `source.root` records, or a DOM tree
 * rooted at an element other than those {@link wholePage} names. The DOM
 * producer widens a root to `<body>` for an overlay mounted outside it, and
 * that tree is the page's again.
 *
 * Not the opposite of `wholePage`: a DOM tree with no element on its root
 * (built by hand, or carried without its `dom` facet) says nothing about
 * where it was read. It is neither, and its absence checks run as they
 * always have.
 */
function scopedToAnElement(tree: ExtractionResult): boolean {
  if (tree.source?.producer === "native") {
    return tree.source.root !== undefined;
  }
  return (
    tree.nodes.get(tree.rootId)?.dom?.tagName !== undefined && !wholePage(tree)
  );
}

/**
 * The level `heading-order` compares a heading with no usable level at. It is
 * the level Chromium computes, and the implicit default WAI-ARIA 1.1 gave the
 * heading role. ARIA 1.2 has none, and the DOM producer deliberately emits no
 * `level` there (see `getHeadingLevel` in core's `role-map.ts`). The missing
 * attribute itself is `toBeValidA11yTree`'s to report, not this rule's.
 */
const UNLEVELLED_HEADING_LEVEL = 2;

/**
 * The page's headings in document order, each with a level. Not `getOutline`:
 * it leaves out a heading with no finite level, and the DOM producer emits
 * none for a `role="heading"` without a usable `aria-level`. AT still reaches
 * that heading, so the rule keeps it and compares it at
 * `UNLEVELLED_HEADING_LEVEL`. A native tree carries Chromium's own level; a
 * heading it gives none (an SVG `role="heading"`) stays out, as it did under
 * `getOutline` — the fallback fills the DOM producer's gap, not Chromium's.
 */
function pageHeadings(
  tree: ExtractionResult,
  inFrame: ReadonlySet<string>,
): { id: string; level: number; name: string }[] {
  const out: { id: string; level: number; name: string }[] = [];
  const isNative = tree.source?.producer === "native";
  for (const node of linearize(tree, { includeNotExposed: false })) {
    if (node.a11y.role !== "heading" || inFrame.has(node.id)) continue;
    const raw = node.a11y.properties?.level;
    const parsed = raw !== undefined ? Number(raw) : NaN;
    const usable = Number.isInteger(parsed) && parsed >= 1;
    if (!usable && isNative) continue;
    out.push({
      id: node.id,
      level: usable ? parsed : UNLEVELLED_HEADING_LEVEL,
      name: node.a11y.name,
    });
  }
  return out;
}

/** `heading-order`: exactly one `<h1>`, and no skipped heading levels, in the
 *  page's own document. Appends to `findings`, and to `skipped` the missing-
 *  `<h1>` check when the tree doesn't hold the page (`absent`): a duplicate
 *  or a skipped level is in the tree and so is real, but an absence can't be
 *  told from hidden, or from outside the root. */
export function headingOrderFindings({
  tree,
  findings,
  inFrame,
  skipped,
  absent,
}: PageScope): void {
  const outline = pageHeadings(tree, inFrame);
  const h1s = outline.filter((e) => e.level === 1);
  if (h1s.length === 0 && absent) {
    skipped.push(skip("heading-order", absent));
  } else if (h1s.length === 0) {
    findings.push({
      rule: "heading-order",
      severity: "warning",
      message: MISSING_H1,
    });
  } else if (h1s.length > 1) {
    findings.push({
      rule: "heading-order",
      severity: "warning",
      message: `Expected exactly one <h1>, found ${h1s.length}: ${h1s
        .map((h) => `"${h.name}"`)
        .join(", ")}`,
    });
  }

  let prev = 0;
  for (const entry of outline) {
    if (entry.level > prev + 1 && prev !== 0) {
      findings.push({
        rule: "heading-order",
        severity: "warning",
        name: entry.name,
        message: `Heading level skipped: "${entry.name}" is h${entry.level} but the previous heading was h${prev}.`,
      });
    }
    prev = entry.level;
  }
}

/** `landmark-structure`: one `main`, and at most one top-level banner /
 *  contentinfo, in the page's own document. Appends to `findings`, and to
 *  `skipped` the missing-`<main>` check when the tree doesn't hold the page
 *  (`absent`). */
export function landmarkStructureFindings({
  tree,
  findings,
  inFrame,
  skipped,
  absent,
}: PageScope): void {
  const landmarks = (role: string): SemanticNode[] =>
    findAllByRole(tree, role).filter((n) => !inFrame.has(n.id));
  const mains = landmarks("main");
  if (mains.length === 0 && absent) {
    skipped.push(skip("landmark-structure", absent));
  } else if (mains.length === 0) {
    findings.push({
      rule: "landmark-structure",
      severity: "warning",
      message: MISSING_MAIN,
    });
  } else if (mains.length > 1) {
    findings.push({
      rule: "landmark-structure",
      severity: "warning",
      message: `Expected exactly one <main> landmark, found ${mains.length}.`,
    });
  }

  const banners = landmarks("banner");
  if (banners.length > 1) {
    findings.push({
      rule: "landmark-structure",
      severity: "warning",
      message: `More than one top-level <header> (banner landmark): found ${banners.length}.`,
    });
  }

  const footers = landmarks("contentinfo");
  if (footers.length > 1) {
    findings.push({
      rule: "landmark-structure",
      severity: "warning",
      message: `More than one top-level <footer> (contentinfo landmark): found ${footers.length}.`,
    });
  }
}

/** What the two page rules read and write, gathered so each takes one. */
export interface PageScope {
  tree: ExtractionResult;
  findings: Finding[];
  skipped: SkippedCheck[];
  /** The nodes inside an embedded frame's document. */
  inFrame: ReadonlySet<string>;
  /**
   * Why the tree can't say the page lacks something, or `null` when it can:
   * it holds one element (`scoped`), or the whole page behind an open modal
   * dialog (`modal`).
   */
  absent: SkipReason | null;
}

/**
 * What `heading-order` and `landmark-structure` read, or `null` when `want`
 * asks for neither: which nodes are in an embedded frame, and whether the
 * tree holds the page. Built once, so both rules agree on the page they
 * describe.
 */
export function pageScope(
  tree: ExtractionResult,
  want: ReadonlySet<A11yRule>,
  findings: Finding[],
  skipped: SkippedCheck[],
): PageScope | null {
  if (!want.has("heading-order") && !want.has("landmark-structure"))
    return null;
  const inFrame = frameContent(tree);
  const absent = scopedToAnElement(tree)
    ? "scoped"
    : modalOpen(tree, inFrame)
      ? "modal"
      : null;
  return { tree, findings, skipped, inFrame, absent };
}
