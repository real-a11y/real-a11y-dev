/**
 * What the checkpoint diffs do with a checkpoint of less than the whole page
 * (`checkpoint_findings` or `checkpoint_tree` with a `rootSelector` or an
 * `exclude`, or an imported artifact that carries either): read the live page
 * the same way, and word the answer when that root names no element any more,
 * or when this server won't use one of the selectors.
 *
 * The selectors are the checkpoint's, not the call's, so neither diff answers
 * "pass another selector": that would name a parameter they don't take.
 */

import type { ExcludedSelector } from "@real-a11y-dev/core";
import {
  DEFAULT_ROOT,
  redactUrl,
  type SnapshotPage,
} from "@real-a11y-dev/snapshot";

import {
  EXCLUDE_GRAMMAR_REMEDY,
  type ExcludeRefusal,
  excludeRefusalFact,
  excludeRefusalOf,
  selectorsOf,
} from "./exclude.js";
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

/** What a checkpoint was captured at: its root, and what it left out. */
interface Captured {
  root?: unknown;
  exclude?: readonly ExcludedSelector[];
}

/**
 * The live page, read as a checkpoint was captured: at the same root, with
 * the same selectors left out. Or the refusal when that root names no element
 * now.
 */
export async function readAsCaptured(
  readTree: ReadTree,
  rec: SessionRecord,
  { root, exclude }: Captured,
): Promise<{ tree: NativeTree } | { refusal: RootRefusal }> {
  try {
    const rootSelector = selectorOf(root);
    return {
      tree: await readTree(rec, {
        ...(rootSelector === undefined ? {} : { rootSelector }),
        exclude: selectorsOf(exclude),
      }),
    };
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
  excluded:
    "There is nothing on the current page to compare the checkpoint with: save a new checkpoint, whose exclude doesn't hold its rootSelector.",
  grammar: `This server reads no page at a root like that. ${GRAMMAR_REMEDY} Save a new checkpoint, with a rootSelector that keeps to that or none.`,
};

/**
 * `diff_findings`' error when its checkpoint's root names no element. An
 * error, not an empty diff: with nothing to compare, "0 new" would read as
 * a pass.
 */
function findingsRootRefusal(name: string, refusal: RootRefusal): string {
  return `Checkpoint "${name}" is scoped to one element, and diff_findings reads the current page at the same root: ${rootRefusalFact(refusal)} ${FINDINGS_REMEDY[refusal.reason]}`;
}

/**
 * `diff_findings`' error when this server won't use a selector its checkpoint
 * left out by. Only an imported checkpoint has one: `checkpoint_findings` was
 * refused it at capture. An error, as for a root: read without it, what it
 * left out would arrive as NEW findings.
 */
function findingsExcludeRefusal(name: string, refusal: ExcludeRefusal): string {
  const remedy =
    refusal.reason === "grammar"
      ? `This server leaves nothing out by a selector like that. ${EXCLUDE_GRAMMAR_REMEDY} Save a new checkpoint, with an exclude that keeps to that or none.`
      : "Nothing can be left out by it: save a new checkpoint, with valid exclude selectors or none.";
  return `Checkpoint "${name}" leaves part of its page out, and diff_findings leaves the same out of the current page: ${excludeRefusalFact(refusal)} ${remedy}`;
}

/** The live page read as checkpoint `name`'s `page` was, for `diff_findings`,
 *  or its error when the page can't be. */
export async function readForFindings(
  readTree: ReadTree,
  rec: SessionRecord,
  name: string,
  page: SnapshotPage,
): Promise<{ tree: NativeTree } | { error: string }> {
  try {
    const read = await readAsCaptured(readTree, rec, page);
    return "refusal" in read
      ? { error: findingsRootRefusal(name, read.refusal) }
      : read;
  } catch (err) {
    const refusal = excludeRefusalOf(err);
    if (!refusal) throw err;
    return { error: findingsExcludeRefusal(name, refusal) };
  }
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

/** What became of a root a step took out of the read, by why it can't be read. */
const GONE: Partial<Record<RootRefusalReason, string>> = {
  "no-match":
    "is no longer on the page, so everything the checkpoint holds was removed",
  excluded:
    "is now inside what its exclude leaves out, so everything the checkpoint holds left the read",
};

/**
 * `diff_tree`'s answer when its checkpoint's root can't be read now: it names
 * no element, or one inside what the checkpoint leaves out.
 *
 * Like a navigation, that is a real outcome of a real click (a dialog that
 * closed and left the DOM, a toast moved to an archive), not a failure, and
 * the checkpoint is not consumed: a retry gets the same answer. A navigation
 * removes the element too, so the caller tells the two apart by the document
 * (`replaced`), and a navigation gets the answer it always had. Only a
 * selector the page kept re-matching to new elements is an error: there the
 * read can be made again.
 */
export function treeRootGone(
  checkpoint: { url: string },
  refusal: RootRefusal,
  now: { replaced: boolean; url: string },
) {
  if (now.replaced) return text(replacedText(checkpoint.url, now.url));
  const gone = GONE[refusal.reason];
  if (gone === undefined) {
    // `changed`: a tree checkpoint's root is the selector `checkpoint_tree`
    // read at, so the ones that refuse a selector can't come back.
    return errText(
      `The checkpoint is scoped to one element, and diff_tree reads the page at the same root: ${rootRefusalFact(refusal)} ${
        refusal.reason === "changed"
          ? "Let the page settle, then call diff_tree again."
          : "Call checkpoint_tree again to start a new comparison."
      }`,
    );
  }
  return text(
    `The element the checkpoint is scoped to (${rootLabel(refusal.selector)}) ${gone} — there is no tree left to diff it with.\n` +
      `Call checkpoint_tree again to start a new comparison.`,
  );
}
