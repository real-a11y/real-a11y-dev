/**
 * Node-side tree checkpoints against the native producer.
 *
 * The in-page checkpoint (`tree-checkpoint.ts`) holds the captured tree INSIDE
 * the page, keyed by realm-bound WeakMap ids. That works, but it ties the
 * checkpoint to the page instance and — more importantly — it diffs the DOM
 * producer's tree while the act path targets Chromium's native one. A user
 * clicks `button "Attach"` (native) and reads a diff written in a vocabulary
 * where that node is `textbox "Attach"` (DOM). One producer end to end removes
 * that seam.
 *
 * This module is the native counterpart: the captured tree lives in Node, so it
 * outlives the page, and native node ids (`ax-dom-<backendDOMNodeId>`) are
 * stable per DOM node for as long as the document is.
 *
 * ## Detecting that the document was replaced
 *
 * "For as long as the document is" is the whole problem. A click can navigate,
 * and then the ids on both sides are drawn from different documents — every id
 * differs, so a diff would report the entire page removed and an entirely new
 * page added. That is noise, not a finding.
 *
 * The obvious detector is the URL, and it is wrong. Measured across five real
 * scenarios in Chromium:
 *
 * | scenario            | shared ids | url changed |
 * | ------------------- | ---------- | ----------- |
 * | same-doc mutation   | 100%       | no          |
 * | SPA `pushState`     | 14%        | **yes**     |
 * | hash change         | 100%       | **yes**     |
 * | reload (same url)   | **0%**     | no          |
 * | real navigation     | 0%         | yes         |
 *
 * A URL comparison calls three of those five wrong: it suppresses the diff for
 * a hash change and an SPA route change (where the document — and most of the
 * tree — survived, and the diff is exactly what the user asked for), and it
 * emits a garbage diff for a reload.
 *
 * Shared node ids get all five right, and not as a tuned threshold: a replaced
 * document means Chromium allocates every `backendDOMNodeId` afresh, so the
 * overlap is *exactly* zero. The URL is used only to report where the page
 * ended up.
 *
 * ## The document's own id comes first
 *
 * Shared element ids assume a same-document change keeps at least one element
 * in the tree, and inertness breaks that. While a `showModal()` dialog is open
 * the rest of the document is inert, and inert nodes aren't exposed (WHATWG
 * HTML, "inert subtrees"), so Chromium's tree holds only the dialog; closing
 * it brings the page back and removes every dialog node. A checkpoint on one
 * side of that shares no element with a tree on the other — in one document.
 * An `inert` wrapper around everything but a new region does the same.
 *
 * So the detector asks the document first. A native tree carries the top
 * document's own node id (`source.document`, the `#document`'s
 * `backendDOMNodeId`), which a navigation or a reload reallocates like every
 * other id and nothing short of one changes. When both sides carry it, it
 * decides alone. When either lacks it, the shared-id test above still
 * answers, as it did before trees carried one.
 *
 * ## Only backend-derived ids count
 *
 * "Every id is reallocated" is true of `ax-dom-<backendDOMNodeId>` and of
 * nothing else. `buildNativeTree` also mints ids Chromium never issued:
 * `ax-root` for the synthesized root it adds whenever a page has more than one
 * top-level node — which is the *ordinary* case, since a
 * `<header>`/`<main>`/`<footer>` layout produces exactly that. That id is a
 * constant, so two entirely unrelated documents both contain it, and counting
 * it would make every navigation between two normal pages look like an
 * in-place change with a whole-page remove/add diff. `ax-<axNodeId>`, minted
 * for AX nodes with no backing DOM node, is per-document numbering and can
 * collide across documents for the same reason.
 *
 * So the comparison is restricted to ids that came from a backend DOM node —
 * the only ones whose freshness Chromium actually guarantees. Verified in real
 * Chromium that those keep counting up across a navigation rather than
 * restarting, including a cross-origin one that swaps renderer process.
 */

import { diffTrees, type ExtractionResult } from "@real-a11y-dev/core";
import { serializeTreeDiff } from "@real-a11y-dev/serialize";

import { backendNodeIdFrom } from "./cdp-action-backend.js";

/** What `serializeTreeDiff` renders when nothing differs. */
const EMPTY_DIFF = "(no changes)";

/** A captured native tree plus where the page was when it was captured. */
export interface NativeCheckpoint {
  readonly tree: ExtractionResult;
  /** The page's URL at capture time — reported, never used to detect anything. */
  readonly url: string;
  readonly nodeCount: number;
}

export type NativeCheckpointDiff =
  /** The document survived: `rendered` is the tree diff. */
  | { kind: "diff"; rendered: string; changed: boolean }
  /** The document was replaced; the checkpoint no longer describes anything. */
  | { kind: "replaced"; from: string; to: string };

export function captureNativeCheckpoint(
  tree: ExtractionResult,
  url: string,
): NativeCheckpoint {
  return { tree, url, nodeCount: tree.nodes.size };
}

/** The ids Chromium actually issued — see "Only backend-derived ids count". */
function backendIds(tree: ExtractionResult): Set<string> {
  const out = new Set<string>();
  for (const id of tree.nodes.keys()) {
    if (backendNodeIdFrom(id) !== null) out.add(id);
  }
  return out;
}

/**
 * True when `after` came from a different document than `before`: their
 * documents' own ids differ or, where either tree lacks one, every
 * backend-derived node id was reallocated. See the module docstring for why
 * this beats a URL check, why the document's id comes first, and why
 * synthesized ids are excluded.
 *
 * A side with no backend-derived ids at all can't answer the question, so it
 * reports `false` rather than guessing. That is the conservative direction:
 * wrongly claiming a replacement silently swallows the diff the user asked
 * for, while wrongly diffing shows them something visibly odd they can judge.
 * It is also right for the case that actually produces it — stepping off
 * `about:blank`, where "everything was added" IS the honest report.
 */
export function documentWasReplaced(
  before: ExtractionResult,
  after: ExtractionResult,
): boolean {
  const beforeDocument = before.source?.document;
  const afterDocument = after.source?.document;
  if (beforeDocument && afterDocument) return beforeDocument !== afterDocument;

  const beforeIds = backendIds(before);
  if (beforeIds.size === 0) return false;
  const afterIds = backendIds(after);
  if (afterIds.size === 0) return false;

  // Iterate the smaller set; membership costs the same either way.
  const [small, large] =
    beforeIds.size <= afterIds.size
      ? [beforeIds, afterIds]
      : [afterIds, beforeIds];
  for (const id of small) if (large.has(id)) return false;
  return true;
}

/** The node focused in `tree` — the serializer renders the focus move from it. */
function focusNode(tree: ExtractionResult) {
  return tree.focusedId ? (tree.nodes.get(tree.focusedId) ?? null) : null;
}

/** How {@link diffNativeCheckpoint} renders. */
export interface NativeCheckpointDiffOptions {
  /**
   * Report what fields hold (ADR-0001): a value change renders as
   * `~ textbox "Email": a11y.value (unset) → "hello"`, and an added or removed
   * node carries its value. Default false — a change only to what a field
   * holds then renders nothing, as it did before values were modelled. Live
   * surfaces (the CLI's `interact`, MCP's `diff_tree`) turn it on.
   */
  values?: boolean;
}

/**
 * Diff a live native tree against a checkpoint. Pure — the caller supplies both
 * trees and the current URL, so this is unit-testable with no browser.
 */
export function diffNativeCheckpoint(
  checkpoint: NativeCheckpoint,
  after: ExtractionResult,
  afterUrl: string,
  options: NativeCheckpointDiffOptions = {},
): NativeCheckpointDiff {
  if (documentWasReplaced(checkpoint.tree, after)) {
    return { kind: "replaced", from: checkpoint.url, to: afterUrl };
  }
  const rendered = serializeTreeDiff(diffTrees(checkpoint.tree, after), {
    focusBefore: focusNode(checkpoint.tree),
    focusAfter: focusNode(after),
    values: options.values === true,
  });
  // Match the serializer's literal sentinel rather than re-deriving "did
  // anything change" from the diff object. If the sentinel ever changes, the
  // terse text shows through instead of this wrongly reporting no changes — and
  // a focus-only move renders a line while `diffTrees` reports nothing added,
  // removed, or changed, so re-deriving would call that "no changes" today.
  return { kind: "diff", rendered, changed: rendered !== EMPTY_DIFF };
}
