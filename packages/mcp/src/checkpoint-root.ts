/**
 * What the checkpoint diffs do with a checkpoint that was captured at a root
 * (`checkpoint_findings` or `checkpoint_tree` with a `rootSelector`, or an
 * imported artifact that carries one): read the live page at the same root,
 * and word the answer when that root names no element any more.
 *
 * The selector is the checkpoint's, not the call's, so neither diff answers
 * "pass another selector": that would name a parameter they don't take.
 */

import { DEFAULT_ROOT, redactUrl } from "@real-a11y-dev/snapshot";

import {
  GRAMMAR_REMEDY,
  type NativeTree,
  type ReadTree,
  rootLabel,
  type RootRefusal,
  rootRefusalFact,
  rootRefusalOf,
  type RootRefusalReason,
} from "./native-root.js";
import type { SessionRecord } from "./sessions.js";
import { errText, text } from "./tool-output.js";

/**
 * A checkpoint's recorded root as the selector to read at, or `undefined`
 * for the whole document: `body`, no root, and a root that is no selector at
 * all. `import_checkpoint` takes a page's `root` as its artifact wrote it,
 * so a hand-made one can hold a blank or a number there; that page was read
 * whole before a diff read at its checkpoint's root, and still is.
 */
function selectorOf(root: unknown): string | undefined {
  return typeof root === "string" && root.trim() !== "" && root !== DEFAULT_ROOT
    ? root
    : undefined;
}

/**
 * The live page, read at the root a checkpoint was captured at, or the
 * refusal when that root names no element now.
 */
export async function readAtRoot(
  readTree: ReadTree,
  rec: SessionRecord,
  root: unknown,
): Promise<{ tree: NativeTree } | { refusal: RootRefusal }> {
  try {
    return { tree: await readTree(rec, selectorOf(root)) };
  } catch (err) {
    const refusal = rootRefusalOf(err);
    if (!refusal) throw err;
    return { refusal };
  }
}

/** What to do when `diff_findings` can't read its checkpoint's root. */
const FINDINGS_REMEDY: Record<RootRefusalReason, string> = {
  "no-match":
    "There is nothing on the current page to compare the checkpoint with: open the page that has that element, or save a new checkpoint.",
  invalid:
    "No page can be read at that root: save a new checkpoint, with a valid rootSelector or none.",
  changed: "Let the page settle, then call diff_findings again.",
  grammar: `This server reads no page at a root like that. ${GRAMMAR_REMEDY} Save a new checkpoint, with a rootSelector that keeps to that or none.`,
};

/**
 * `diff_findings`' error when its checkpoint's root names no element. An
 * error, not an empty diff: with nothing to compare, "0 new" would read as
 * a pass.
 */
export function findingsRootRefusal(
  name: string,
  refusal: RootRefusal,
): string {
  return `Checkpoint "${name}" is scoped to one element, and diff_findings reads the current page at the same root: ${rootRefusalFact(refusal)} ${FINDINGS_REMEDY[refusal.reason]}`;
}

/** What `diff_tree` says when a step replaced the checkpoint's document. */
export function replacedText(from: string, to: string): string {
  // Redacted like every other URL this server prints. A click can land on a
  // one-time token or a userinfo URL, and this goes into an agent's context.
  return (
    `The page navigated (or reloaded), so the checkpoint describes a document that no longer exists — no diff available.\n` +
    `Checkpoint captured on: ${redactUrl(from)}\n` +
    `The page is now: ${redactUrl(to)}\n` +
    `Call checkpoint_tree again to start a new comparison.`
  );
}

/**
 * `diff_tree`'s answer when its checkpoint's root names no element now.
 *
 * Like a navigation, that is a real outcome of a real click (a dialog that
 * closed and left the DOM), not a failure, and the checkpoint is not
 * consumed: a retry gets the same answer. A navigation removes the element
 * too, so the caller tells the two apart by the document (`replaced`), and
 * a navigation gets the answer it always had. Only a selector the page kept
 * re-matching to new elements is an error: there the read can be made again.
 */
export function treeRootGone(
  checkpoint: { url: string },
  refusal: RootRefusal,
  now: { replaced: boolean; url: string },
) {
  if (now.replaced) return text(replacedText(checkpoint.url, now.url));
  if (refusal.reason !== "no-match") {
    // Only `changed` is the page's: a tree checkpoint's root is the selector
    // `checkpoint_tree` read at, so the other two can't come back here.
    return errText(
      `The checkpoint is scoped to one element, and diff_tree reads the page at the same root: ${rootRefusalFact(refusal)} ${
        refusal.reason === "changed"
          ? "Let the page settle, then call diff_tree again."
          : "Call checkpoint_tree again to start a new comparison."
      }`,
    );
  }
  return text(
    `The element the checkpoint is scoped to (${rootLabel(refusal.selector)}) is no longer on the page, so everything the checkpoint holds was removed — there is no tree left to diff it with.\n` +
      `Call checkpoint_tree again to start a new comparison.`,
  );
}
