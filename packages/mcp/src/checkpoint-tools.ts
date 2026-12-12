/**
 * The checkpoint tools: findings checkpoints (axis B), their export / import,
 * and the tree checkpoint behind `diff_tree` (axis A).
 *
 * Moved out of `server.ts`: the schemas and handler bodies are as they were;
 * only the wiring changed, so the per-instance state they used to close over
 * (`redactInput`, `liveValues`, the session helpers) arrives through
 * {@link CheckpointToolContext}. `server.test.ts` covers the tools, strict mode
 * included.
 *
 * Both kinds of checkpoint take `rootSelector` when they are captured, and
 * the diff against the live page re-reads at the checkpoint's root: one side
 * scoped and the other whole would report everything outside the root as a
 * change.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { A11yRule } from "@real-a11y-dev/audit";
import {
  captureNativeCheckpoint,
  diffNativeCheckpoint,
  documentWasReplaced,
  scopedTreeIsEmpty,
} from "@real-a11y-dev/browser";
import {
  assertFullArtifact,
  buildArtifact,
  buildSnapshotPage,
  carriesStates,
  carriesValues,
  parseSnapshotArtifact,
  projectNativeTree,
  serializeArtifact,
  SnapshotFormatError,
  viewsOfPage,
} from "@real-a11y-dev/snapshot";
import { z } from "zod";

import {
  findingsRootRefusal,
  readAtRoot,
  replacedText,
  treeRootGone,
} from "./checkpoint-root.js";
import {
  type CheckpointStore,
  differentUrl,
  diffCheckpointPages,
  diffLabeledCheckpoints,
  renderDiff,
  scopeMismatch,
  statesMismatch,
} from "./checkpoints.js";
import {
  nativeRootSelector,
  type ReadTree,
  rootOfTree,
  scopeLine,
  withScopeLine,
} from "./native-root.js";
import type { SessionRecord } from "./sessions.js";
import { notComparedNote } from "./skips.js";
import {
  errText,
  MAX_OUTPUT_CHARS,
  READ_ONLY,
  RULES_HINT,
  statesParam,
  text,
} from "./tool-output.js";

/** What the checkpoint tools borrow from `buildServer`'s closure. */
export interface CheckpointToolContext {
  server: McpServer;
  /** The `rules` enum source, built from the audit package's rule list. */
  rules: [A11yRule, ...A11yRule[]];
  /** This package's version, stamped into exported artifacts. */
  version: string;
  redactInput: boolean;
  liveValues: boolean;
  sessionParam: z.ZodDefault<z.ZodString>;
  withSession: <R>(
    name: string,
    fn: (rec: SessionRecord) => Promise<R>,
  ) => Promise<R | ReturnType<typeof errText>>;
  withCheckpoints: <R>(
    name: string,
    fn: (checkpoints: CheckpointStore) => Promise<R> | R,
  ) => Promise<R | ReturnType<typeof errText>>;
  readTree: ReadTree;
  pageUrl: (rec: SessionRecord) => string;
}

type CheckpointSchemas = {
  checkpointName: z.ZodString;
  checkpointValues: z.ZodDefault<z.ZodBoolean>;
};

function checkpointSchemas(redactInput: boolean): CheckpointSchemas {
  const checkpointName = z
    .string()
    .min(1)
    .max(64)
    .describe("Checkpoint label — the in-memory store key.");
  // Persisted outputs leave field values out unless asked (ADR-0001): a
  // checkpoint is exported as an artifact that gets committed and posted.
  const checkpointValues = z
    .boolean()
    .default(false)
    .describe(
      redactInput
        ? "Ignored: this server runs in strict mode (REAL_A11Y_REDACT_INPUT=1), so no field value is ever captured."
        : 'Capture each field\'s value in the checkpoint\'s tree view (`textbox "Email" = "jane@x.com"`, sensitive fields "[redacted]"). Default false — a checkpoint becomes an artifact that may be exported, committed and posted, so what users typed stays out unless you ask. A checkpoint captured with values can only be exported with values: true.',
    );
  return { checkpointName, checkpointValues };
}

function registerSaveFindings(
  ctx: CheckpointToolContext,
  { checkpointName, checkpointValues }: CheckpointSchemas,
): void {
  const {
    server,
    rules,
    redactInput,
    sessionParam,
    withSession,
    readTree,
    pageUrl,
  } = ctx;
  server.registerTool(
    "checkpoint_findings",
    {
      title: "Save a11y checkpoint",
      description:
        "Snapshot the CURRENT page's accessibility findings and store them under `name`. Later call diff_findings to see which findings are new / changed / fixed — the same identity semantics (fingerprints) the CI a11y-diff uses. Checkpoints survive navigation AND the session idle timeout (the browser may close and relaunch between saving and diffing; checkpoints remain), so you can checkpoint one deploy and diff another: save 'prod', open the preview URL, then diff_findings('prod'). They are held in memory and do NOT survive close_browser — call export_checkpoint first if you need one to outlive the session. The stored tree view leaves field values out unless you pass values: true, and carries each node's `{…}` states block unless you pass states: false; diff_findings re-reads the page the same way. The whole page, or one element of it with `rootSelector`: the checkpoint records that root, diff_findings re-reads the page at it, and a checkpoint of one region is a different page from one of the whole page. Chromium only.",
      inputSchema: {
        name: checkpointName,
        rules: z
          .array(z.enum(rules))
          .optional()
          .describe("Subset of rules for the findings. Omit to run all."),
        values: checkpointValues,
        states: statesParam,
        rootSelector: nativeRootSelector,
        session: sessionParam,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ name, rules, values, states, rootSelector, session }) =>
      withSession(session, async (rec) => {
        // Native, like `real-a11y snapshot`. These two write the SAME artifact
        // shape through the same assembler so a checkpoint captured by one can be
        // diffed by the other — which only holds while both read the same
        // producer. `tabOrder: false` is the other half: a native page omits the
        // tabs view rather than storing an empty one.
        const captureValues = values === true && !redactInput;
        const tree = await readTree(rec, rootSelector);
        const snap = projectNativeTree(tree, {
          rules,
          values: captureValues,
          states,
        });
        // The page carries the checks its audit skipped (`page.skipped`), so a
        // diff, and an exported artifact, keep them. Its root is the one the
        // tree was cut at, and is part of its id, as in the CLI's artifact:
        // a checkpoint of one region never joins one of the whole page.
        const page = buildSnapshotPage(name, pageUrl(rec), snap, {
          root: rootOfTree(tree),
          tabOrder: false,
        });
        rec.checkpoints.save(name, {
          page,
          rules,
          ...(captureValues ? { values: true } : {}),
          // Remembered so diff_findings re-reads the same way and an export
          // records it (`meta.states`). Read from the snapshot, which says
          // how its tree was printed.
          ...(snap.states === true ? { states: true } : {}),
        });
        const treeKb = (page.tree.length / 1024).toFixed(1);
        return text(
          withScopeLine(
            tree,
            `"${name}" saved: ${page.findings.length} finding(s) (tree ${treeKb} KB). ${rec.checkpoints.size} checkpoint(s) stored.`,
          ),
        );
      }),
  );
}

function registerDiffFindings(
  ctx: CheckpointToolContext,
  { checkpointName }: CheckpointSchemas,
): void {
  const { server, redactInput, sessionParam, withSession, readTree, pageUrl } =
    ctx;

  server.registerTool(
    "diff_findings",
    {
      title: "Diff current page vs a checkpoint",
      annotations: READ_ONLY,
      description:
        "Re-snapshot the CURRENT page and diff it against the stored checkpoint `name`: which accessibility findings are NEW (these gate CI), CHANGED, or FIXED, plus an advisory structural summary. Use after a change (deploy, feature toggle, DOM edit) or after navigating to a different deploy of the same page. A checkpoint captured with a `rootSelector` is compared with the same element of the current page, and the diff is refused when no element matches it.",
      inputSchema: { name: checkpointName, session: sessionParam },
    },
    async ({ name, session }) =>
      withSession(session, async (rec) => {
        const base = rec.checkpoints.get(name);
        if (!base) {
          return errText(
            `No checkpoint named "${name}". Save one first with checkpoint_findings.`,
          );
        }
        // Re-read at the root the checkpoint was captured at, as with its
        // rules, values and states below. The page's id carries the root, so
        // a whole-page read of a scoped checkpoint would join nothing, and
        // with a shared id every finding outside the root would read as NEW.
        // That holds for an imported artifact too, the CLI's included.
        const read = await readAtRoot(readTree, rec, base.page.root);
        if ("refusal" in read) {
          return errText(findingsRootRefusal(name, read.refusal));
        }
        const { tree } = read;
        // Re-snapshot with the SAME rule set the checkpoint was captured with, so
        // findings from rules the base never ran don't read as spurious NEW.
        const snap = projectNativeTree(tree, {
          // Stored loosely as `string[]`; validated against the rule enum when
          // the checkpoint was saved.
          rules: base.rules as A11yRule[] | undefined,
          // …and with values iff the base has them, or every filled field
          // would read as a changed tree line.
          values: base.values === true && !redactInput,
          // …and with `{…}` blocks iff the base has them: an artifact
          // captured before they existed (or with states: false) then
          // compares like for like, instead of reading every stateful line
          // as a state change.
          states: base.states === true,
        });
        const head = buildSnapshotPage(name, pageUrl(rec), snap, {
          root: rootOfTree(tree),
          tabOrder: false,
        });
        // The two roots still differ in one case: the checkpoint's selector
        // now names the document's own <body> or <html>, which is read
        // whole. Say so — everything outside the old subtree then arrives as
        // NEW findings, the class that gates CI.
        const scopeNote = scopeMismatch(base.page, head);
        // Two different routes get no structural summary, so the notes below,
        // which explain tree lines, would describe nothing in the output.
        const otherPage = differentUrl(base.page, head);
        // A checkpoint captured (or imported) with values, diffed on a server
        // running with REAL_A11Y_REDACT_INPUT: this side can carry none, so
        // every filled field reads as a changed tree line. Say so rather than
        // let it pass for a regression — the same warning the CLI's `diff`
        // gives a one-sided pair. Findings carry no values and are unaffected.
        const valuesNote =
          base.values === true && redactInput && !otherPage
            ? `Note: checkpoint "${name}" carries field values, but this server runs with REAL_A11Y_REDACT_INPUT, so the current tree has none — every filled field reads as a changed tree line. Findings are unaffected.`
            : undefined;
        // A checkpoint without `{…}` blocks (captured with states: false, or
        // imported from an artifact from before them) is compared against a
        // re-read without them, so no state change shows up. Say so: the
        // summary otherwise looks like a full comparison.
        const statesNote =
          base.states !== true && !otherPage
            ? `Note: checkpoint "${name}" carries no {…} states blocks (captured with states: false, or imported from an artifact from before them), so the current page was read without them too, and the structural summary compares no states: a checkbox that flipped or a disclosure that collapsed does not show. A checkpoint captured with states on compares them.`
            : undefined;
        const result = diffCheckpointPages(base.page, head);
        // A check skipped on either side (a modal dialog open) was left out of
        // both by the diff, so its finding reads as neither fixed nor new.
        const skipNote = notComparedNote(result, {
          base: `checkpoint "${name}"`,
          head: "the current page",
        });
        const note = [
          scopeLine(tree),
          scopeNote,
          valuesNote,
          statesNote,
          skipNote,
        ]
          .filter(Boolean)
          .join("\n\n");
        // Checkpoints survive navigation by design, so the agent may well have
        // moved to another page between saving and diffing.
        const body = renderDiff(result, {
          source: { kind: "live", checkpoint: name },
          differentUrl: otherPage,
        });
        return text(note ? `${note}\n\n${body}` : body, RULES_HINT);
      }),
  );
}

function registerCheckpointDiffs(
  ctx: CheckpointToolContext,
  { checkpointName }: CheckpointSchemas,
): void {
  const { server, sessionParam, withCheckpoints } = ctx;
  server.registerTool(
    "diff_checkpoints",
    {
      title: "Diff two stored checkpoints",
      annotations: READ_ONLY,
      description:
        "Diff two already-stored checkpoints against each other (no re-snapshot): which findings are new / changed / fixed going from `base` to `head`.",
      inputSchema: {
        base: checkpointName,
        head: checkpointName,
        session: sessionParam,
      },
    },
    async ({ base, head, session }) =>
      withCheckpoints(session, (checkpoints) => {
        const b = checkpoints.get(base);
        if (!b) return errText(`No checkpoint named "${base}".`);
        const h = checkpoints.get(head);
        if (!h) return errText(`No checkpoint named "${head}".`);
        // Two stored checkpoints can disagree on scope just as easily: one
        // captured with a `rootSelector` and one without, or either imported
        // from an artifact captured at another root.
        // Two different routes get no structural summary, so the states note,
        // which explains tree lines, would describe nothing in the output.
        const otherPage = differentUrl(b.page, h.page);
        const result = diffLabeledCheckpoints(b.page, h.page);
        const note = [
          scopeMismatch(b.page, h.page),
          otherPage ? undefined : statesMismatch(b, h),
          notComparedNote(result, { base: `"${base}"`, head: `"${head}"` }),
        ]
          .filter(Boolean)
          .join("\n\n");
        const rendered = renderDiff(result, {
          source: { kind: "stored", base, head },
          differentUrl: otherPage,
        });
        return text(note ? `${note}\n\n${rendered}` : rendered, RULES_HINT);
      }),
  );

  server.registerTool(
    "list_checkpoints",
    {
      title: "List checkpoints",
      annotations: READ_ONLY,
      description:
        "List the stored checkpoint labels with their finding counts and approximate tree sizes.",
      inputSchema: { session: sessionParam },
    },
    async ({ session }) =>
      withCheckpoints(session, (checkpoints) => {
        if (checkpoints.size === 0) {
          return text("No checkpoints saved. Use checkpoint_findings first.");
        }
        const lines = checkpoints
          .entries()
          .map(
            ([name, cp]) =>
              `  ${name}: ${cp.page.findings.length} finding(s), tree ${(cp.page.tree.length / 1024).toFixed(1)} KB${cp.values ? " (with field values)" : ""}${cp.states ? "" : " (no {…} states blocks)"}`,
          );
        return text(`${checkpoints.size} checkpoint(s):\n${lines.join("\n")}`);
      }),
  );
}

function registerExportCheckpoint(
  ctx: CheckpointToolContext,
  { checkpointName }: CheckpointSchemas,
): void {
  const { server, version, sessionParam, withCheckpoints } = ctx;
  server.registerTool(
    "export_checkpoint",
    {
      title: "Export a checkpoint as JSON",
      annotations: READ_ONLY,
      description:
        "Return a stored checkpoint as a Real A11y snapshot artifact — the same a11y-snapshot.json the CLI writes (same schemaVersion, same fingerprints). Persist it to your own file to diff across sessions, or feed it to the CI a11y-diff. An artifact carries no field values unless the checkpoint was captured with values: true AND you export it with values: true. Checkpoints are whole-document, and the artifact has to come back as one valid JSON string, so a large page can exceed the output cap and fail — use the CLI's `real-a11y snapshot --output` for those.",
      inputSchema: {
        name: checkpointName,
        values: z
          .boolean()
          .default(false)
          .describe(
            "Export a checkpoint that was captured with field values. Default false, which refuses one rather than write what users typed into an artifact that may be committed and posted. A checkpoint captured without values exports the same either way.",
          ),
        session: sessionParam,
      },
    },
    async ({ name, values, session }) =>
      withCheckpoints(session, (checkpoints) => {
        const cp = checkpoints.get(name);
        if (!cp) return errText(`No checkpoint named "${name}".`);
        // A persisted output needs its own opt-in (ADR-0001): the capture's
        // `values: true` was for diffing in-session, not a decision to write
        // the values into a file. Refuse rather than strip, because a tree
        // view can't be un-valued after the fact.
        if (cp.values === true && values !== true) {
          return errText(
            `Checkpoint "${name}" was captured with field values, so its artifact would carry what users typed. Pass values: true to export it anyway, or re-capture it with checkpoint_findings (values: false) for an artifact without them.`,
          );
        }
        const artifact = buildArtifact([cp.page], {
          toolName: "@real-a11y-dev/mcp",
          toolVersion: version,
          // Declare what was measured, reading it off the PAGE rather than
          // assuming. A checkpoint captured here is native and has no tabs view —
          // but one loaded by import_checkpoint may be a DOM-era artifact that
          // does. Hardcoding "no tabs" would silently drop that page's tab data
          // on re-export; hardcoding "tabs" would tell the next reader every stop
          // vanished. The page is the only honest source.
          views: viewsOfPage(cp.page),
          ...(cp.rules ? { rules: cp.rules } : {}),
          ...(cp.values ? { values: true } : {}),
          ...(cp.states ? { states: true } : {}),
        });
        const json = serializeArtifact(artifact);
        // Never truncate a JSON artifact into invalid JSON — the outer bounded()
        // cap would corrupt it. Fail cleanly so the agent gets no artifact rather
        // than an unparseable one.
        //
        // What the failure SAYS is the harder half: the levers are worth naming
        // precisely. `rules` shrinks the findings and NOT the tree, so it only
        // helps when findings are the bulk, which is why the sizes are broken
        // out rather than summed. A `rootSelector` shrinks both, but it makes
        // a checkpoint of one region, which is a different page from the whole
        // one. And the honest answer for a genuinely large page is that this
        // tool is the wrong one: the CLI writes the identical artifact to a
        // file, with no inline cap.
        if (json.length > MAX_OUTPUT_CHARS) {
          const kb = (n: number) => Math.round(n / 1024);
          return errText(
            `Checkpoint "${name}" is too large to export inline (${kb(json.length)} KB > ${kb(MAX_OUTPUT_CHARS)} KB cap; the tree alone is ${kb(cp.page.tree.length)} KB, ${cp.page.findings.length} finding(s)). ` +
              `A \`rules\` subset shrinks the findings but never the tree; saving the checkpoint with a \`rootSelector\` captures one region of the page instead of all of it. ` +
              `To compare it, diff in-session (diff_findings / diff_checkpoints need no export). ` +
              `To keep it, capture the page with the CLI instead: \`real-a11y snapshot <url> --output a11y-snapshot.json\` writes the same artifact to a file, uncapped.`,
          );
        }
        return text(json);
      }),
  );
}

function registerImportCheckpoint(
  ctx: CheckpointToolContext,
  { checkpointName }: CheckpointSchemas,
): void {
  const { server, sessionParam, withCheckpoints } = ctx;

  server.registerTool(
    "import_checkpoint",
    {
      title: "Import a checkpoint from JSON",
      description:
        "Load an externally-held Real A11y snapshot artifact (e.g. a CLI-generated baseline) into the store under `name`, so a live page can be diffed against it. Input is validated strictly; the artifact's first page is stored.",
      inputSchema: {
        name: checkpointName,
        artifact: z
          .string()
          .describe("A serialized Real A11y snapshot artifact (JSON)."),
        session: sessionParam,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ name, artifact, session }) =>
      withCheckpoints(session, (checkpoints) => {
        try {
          const parsed = parseSnapshotArtifact(artifact);
          // Refuse a partial (`--only`) capture, exactly as `real-a11y diff` does:
          // an imported checkpoint becomes the diff BASE, and a filtered-away axis
          // would read as everything-new — reported as findings that "gate CI".
          assertFullArtifact(parsed, `artifact for "${name}"`);
          const src = parsed.pages[0];
          if (!src) return errText(`Artifact for "${name}" has no pages.`);
          // Stored exactly as it arrived. This used to rename the page to the
          // store label and re-fingerprint under it, because the label WAS the
          // identity and an artifact's own page name would never equal it — so
          // without the rewrite every finding read as both NEW and FIXED.
          //
          // Pages carry an `id` derived from their URL now, so the artifact
          // already agrees with a live re-snapshot of the same route, and
          // rewriting would break the very join it once repaired. The store key
          // and the page's own name are free to differ, which is what they are.
          checkpoints.save(name, {
            page: src,
            rules: parsed.meta?.rules ?? undefined,
            // Carried over so a diff re-snapshots the same way, and a
            // re-export keeps asking before it writes them out again.
            ...(carriesValues(parsed) ? { values: true } : {}),
            // Likewise whether its tree carries `{…}` blocks, so a live diff
            // against an artifact from before they existed compares without.
            ...(carriesStates(parsed) ? { states: true } : {}),
          });
          const extra =
            parsed.pages.length > 1
              ? ` (first of ${parsed.pages.length} pages)`
              : "";
          return text(
            `Imported "${name}": ${src.findings.length} finding(s)${extra}. ${checkpoints.size} checkpoint(s) stored.`,
          );
        } catch (err) {
          const msg =
            err instanceof SnapshotFormatError
              ? err.message
              : "invalid artifact";
          return errText(`Could not import "${name}": ${msg}`);
        }
      }),
  );
}

function registerCheckpointTree(ctx: CheckpointToolContext): void {
  const { server, sessionParam, withSession, readTree, pageUrl } = ctx;
  server.registerTool(
    "checkpoint_tree",
    {
      title: "Checkpoint the tree (for an interaction diff)",
      description:
        "Capture the CURRENT accessibility tree as a comparison point. Then interact — click, type, open a dialog — and call diff_tree to see exactly which nodes were added, removed, or changed, and where focus moved. Reads the whole page, or one element of it with `rootSelector` (diff_tree then compares that same element), with the same native producer the act tools target, so the diff speaks one vocabulary. If a step navigates, diff_tree says the document was replaced rather than reporting the entire page as changed.",
      inputSchema: { rootSelector: nativeRootSelector, session: sessionParam },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ rootSelector, session }) =>
      withSession(session, async (rec) => {
        // A scoped tree records its root (`source.root`), which is where
        // diff_tree finds it again: the checkpoint needs no field of its own.
        const tree = await readTree(rec, rootSelector);
        rec.treeCheckpoint = captureNativeCheckpoint(tree, pageUrl(rec));
        // An empty root's tree is its one unnamed row, and "1 node(s)" under
        // a line saying nothing was read would contradict it.
        const held = scopedTreeIsEmpty(tree)
          ? "an empty tree"
          : `${tree.nodes.size} node(s)`;
        return text(
          withScopeLine(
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
        // Read what the checkpoint read: the same element, or the whole page.
        const root = checkpoint.tree.source?.root;
        const read = await readAtRoot(readTree, rec, root);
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
          withScopeLine(
            read.tree,
            outcome.changed
              ? outcome.rendered
              : "No tree changes since the checkpoint.",
          ),
        );
      }),
  );
}

/** Register every checkpoint tool on the server. */
export function registerCheckpointTools(ctx: CheckpointToolContext): void {
  const schemas = checkpointSchemas(ctx.redactInput);
  registerSaveFindings(ctx, schemas);
  registerDiffFindings(ctx, schemas);
  registerCheckpointDiffs(ctx, schemas);
  registerExportCheckpoint(ctx, schemas);
  registerImportCheckpoint(ctx, schemas);
  registerCheckpointTree(ctx);
  registerDiffTree(ctx);
}
