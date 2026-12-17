/**
 * `checkpoint_tree` and `diff_tree`: the tree checkpoint (axis A), what one
 * step changed for a screen reader. One per session, held in the session's
 * record, unlike the named findings checkpoints (`checkpoint-tools.ts`).
 */

import {
  captureNativeCheckpoint,
  diffNativeCheckpoint,
  documentWasReplaced,
  scopedTreeIsEmpty,
} from "@real-a11y-dev/browser";
import { excludedAcross } from "@real-a11y-dev/snapshot";

import {
  readAsCaptured,
  replacedText,
  treeRootGone,
} from "./checkpoint-root.js";
import type { CheckpointToolContext } from "./checkpoint-tools.js";
import { excludeSelectors } from "./exclude.js";
import { nativeRootSelector, withReadLines } from "./native-root.js";
import { errText, READ_ONLY, text } from "./tool-output.js";

function registerCheckpointTree(ctx: CheckpointToolContext): void {
  const { server, sessionParam, withSession, readTree, pageUrl } = ctx;
  server.registerTool(
    "checkpoint_tree",
    {
      title: "Checkpoint the tree (for an interaction diff)",
      description:
        "Capture the CURRENT accessibility tree as a comparison point. Then interact — click, type, open a dialog — and call diff_tree to see exactly which nodes were added, removed, or changed, and where focus moved. Reads the whole page, or one element of it with `rootSelector` (diff_tree then compares that same element), without what `exclude` names (diff_tree leaves the same out), with the same native producer the act tools target, so the diff speaks one vocabulary. If a step navigates, diff_tree says the document was replaced rather than reporting the entire page as changed.",
      inputSchema: {
        rootSelector: nativeRootSelector,
        exclude: excludeSelectors,
        session: sessionParam,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ rootSelector, exclude, session }) =>
      withSession(session, async (rec) => {
        // A tree records its root and what it left out (`source`), which is
        // where diff_tree finds both again: the checkpoint needs no field of
        // its own.
        const tree = await readTree(rec, { rootSelector, exclude });
        rec.treeCheckpoint = captureNativeCheckpoint(tree, pageUrl(rec));
        // An empty root's tree is its one unnamed row, and "1 node(s)" under
        // a line saying nothing was read would contradict it.
        const held = scopedTreeIsEmpty(tree)
          ? "an empty tree"
          : `${tree.nodes.size} node(s)`;
        return text(
          withReadLines(
            tree,
            `Tree checkpoint captured — ${held}. Interact, then call diff_tree.`,
          ),
        );
      }),
  );
}

function registerDiffTree(ctx: CheckpointToolContext): void {
  const {
    server,
    redactInput,
    liveValues,
    sessionParam,
    withSession,
    readTree,
    pageUrl,
  } = ctx;
  server.registerTool(
    "diff_tree",
    {
      title: "Diff the tree since the checkpoint",
      annotations: READ_ONLY,
      description:
        "Diff the CURRENT accessibility tree against the one captured by checkpoint_tree: nodes added, removed, or changed, plus a focus move. This is the interaction diff — the precise answer to 'what did that click actually change for a screen reader?'." +
        (redactInput
          ? " This server runs in strict mode (REAL_A11Y_REDACT_INPUT=1), so what a field holds never appears here."
          : ' After type_text it shows what the field now holds — `~ textbox "Email": a11y.value (unset) → "jane@x.com"`, a sensitive field as "[redacted]".'),
      inputSchema: { session: sessionParam },
    },
    async ({ session }) =>
      withSession(session, async (rec) => {
        const checkpoint = rec.treeCheckpoint;
        if (!checkpoint) {
          return errText(
            "No tree checkpoint in this session — call checkpoint_tree first, then interact, then diff_tree.",
          );
        }
        // Read what the checkpoint read: the same element, or the whole page,
        // without what it left out.
        const captured = checkpoint.tree.source;
        const read = await readAsCaptured(readTree, rec, captured ?? {});
        if ("refusal" in read) {
          return treeRootGone(checkpoint, read.refusal, {
            // The whole page says which it was: a navigation mints a new
            // document, and a page that only removed the element keeps its own.
            replaced: documentWasReplaced(checkpoint.tree, await readTree(rec)),
            url: pageUrl(rec),
          });
        }
        const outcome = diffNativeCheckpoint(
          checkpoint,
          read.tree,
          pageUrl(rec),
          { values: liveValues },
        );
        // A navigation is a real outcome of a real click, not a failure. The
        // checkpoint itself survived — it lives here, not in the page — but the
        // node identity it was written in did not, so there is nothing left to
        // compare against. Saying so beats reporting the whole page added.
        if (outcome.kind === "replaced") {
          // The checkpoint is NOT consumed here. `diff_tree` is annotated
          // read-only and idempotent, and a client that retries it — after a
          // transport hiccup, or simply twice — must get the same answer
          // rather than "call checkpoint_tree first", which would drop the
          // one piece of information the retry was after.
          //
          // That obliges wording that stays true on the second call as much as
          // the first: the checkpoint's own address never moves, and "the page
          // is now" is read fresh each time, so a further navigation reads as
          // the new address rather than as a second event being announced.
          //
          // Redact like every other URL this server prints. A click can land
          // on a one-time token or a userinfo URL, and this string goes
          // straight into an agent's context.
          return text(replacedText(outcome.from, outcome.to));
        }
        return text(
          withReadLines(
            read.tree,
            outcome.changed
              ? outcome.rendered
              : "No tree changes since the checkpoint.",
            excludedAcross(captured?.exclude, read.tree.source?.exclude),
          ),
        );
      }),
  );
}

/** Register the two tree checkpoint tools on the server. */
export function registerTreeCheckpointTools(ctx: CheckpointToolContext): void {
  registerCheckpointTree(ctx);
  registerDiffTree(ctx);
}
