/**
 * The read-only inspection tools: `audit_page`, `inspect_page`,
 * `get_semantic_tree`, `get_heading_outline`, `get_tab_order` and
 * `list_elements`.
 *
 * Moved out of `server.ts`: the schemas and handler bodies are as they were;
 * only the wiring changed, so the per-instance state they used to close over
 * arrives through {@link InspectToolContext}. `server.test.ts` covers the tools.
 *
 * Every tool here but `get_tab_order` reads Chromium's tree and takes
 * `rootSelector` to cut it at one element (`native-root.ts`), and every tool
 * takes `exclude` (`exclude.ts`). A result of less than the whole page opens
 * with lines saying so.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { listByRole } from "@real-a11y-dev/audit";
import type { A11yRule, RoleFilter } from "@real-a11y-dev/audit";
import type { SnapshotOptions } from "@real-a11y-dev/browser";
import type { ExcludedSelector } from "@real-a11y-dev/core";
import { numberTabStops } from "@real-a11y-dev/serialize";
import {
  excludedCounts,
  excludedLines,
  projectNativeTree,
  projectSnapshot,
  sanitizeText,
} from "@real-a11y-dev/snapshot";
import { z } from "zod";

import {
  excludeGrammarRefusal,
  excludeOption,
  excludeRefusalText,
  excludeSelectors,
  pageExcludeRefusal,
} from "./exclude.js";
import {
  grammarRefusal,
  nativeRootSelector,
  pageRootRefusal,
  type ReadTree,
  rootRefusalText,
  withReadLines,
} from "./native-root.js";
import { renderAudit, renderSnapshot } from "./render.js";
import type { SessionRecord } from "./sessions.js";
import {
  errText,
  READ_ONLY,
  ROOT_HINT,
  rootSelector,
  RULES_HINT,
  SCOPE_HINT,
  SLICE_HINT,
  statesParam,
  text,
  underLines,
} from "./tool-output.js";
import { withheldChoiceRefusal } from "./withheld-choice.js";

/** What the inspection tools borrow from `buildServer`'s closure. */
export interface InspectToolContext {
  server: McpServer;
  /** The `rules` enum source, built from the audit package's rule list. */
  rules: [A11yRule, ...A11yRule[]];
  redactInput: boolean;
  liveValues: boolean;
  /** Describes what a field's value shows, appended to tree-reading tools. */
  valuesNote: string;
  sessionParam: z.ZodDefault<z.ZodString>;
  withSession: <R>(
    name: string,
    fn: (rec: SessionRecord) => Promise<R>,
  ) => Promise<R | ReturnType<typeof errText>>;
  readTree: ReadTree;
}

function registerAudit(ctx: InspectToolContext): void {
  const { server, rules: RULES, sessionParam, withSession, readTree } = ctx;
  server.registerTool(
    "audit_page",
    {
      title: "Audit accessibility",
      annotations: READ_ONLY,
      description:
        "Run accessibility audits against the current page and return every violation — unlabeled interactive controls (and unnamed tree items, tooltips, meters and progress bars), form controls labeled only by title or aria-describedby, skipped heading levels or missing/duplicate h1, unlabeled dialogs, broken landmark structure, and controls that share an accessible name. Empty-name findings are what assistive tech would announce as unnamed; label-title-only is the axe-core best-practice extra (title still is a name), and unique-interactive-names a best-practice warning (a screen-reader user hearing only the name can't tell two apart). This is the primary tool. Audits Chromium's own accessibility tree, so it reaches structure no in-page walk can (a `<video controls>`'s user-agent-shadow media controls); findings carry CSS locators, and one inside an <iframe> or a shadow root starts with the <iframe>'s or the host's locator, then ' >>> ' (#logo >>> a > img). The whole page, or one element of it with `rootSelector`. `exclude` leaves parts of it out, such as a dev-tools overlay. Chromium only.",
      inputSchema: {
        rules: z
          .array(z.enum(RULES))
          .optional()
          .describe("Subset of rules to run. Omit to run all rules."),
        rootSelector: nativeRootSelector,
        exclude: excludeSelectors,
        session: sessionParam,
      },
    },
    async ({ rules, rootSelector, exclude, session }) =>
      withSession(session, async (rec) => {
        // Findings are computed in Node over Chromium's own tree.
        const tree = await readTree(rec, { rootSelector, exclude });
        const snap = projectNativeTree(tree, { rules });
        return text(
          withReadLines(tree, renderAudit(snap.findings, snap.skipped)),
          `${RULES_HINT} ${ROOT_HINT}`,
        );
      }),
  );
}

function registerInspect(ctx: InspectToolContext): void {
  const {
    server,
    rules: RULES,
    liveValues,
    valuesNote,
    sessionParam,
    withSession,
    readTree,
  } = ctx;
  server.registerTool(
    "inspect_page",
    {
      title: "Inspect page (single snapshot)",
      annotations: READ_ONLY,
      description:
        "Return the audit findings AND the semantic tree and heading outline — all derived from ONE read of Chromium's accessibility tree, so they are guaranteed internally consistent. Each tree node's states and description follow its name in a `{…}` block (`checkbox \"Subscribe\" {checked=false}`). The element focused at capture time is marked `[focused]`." +
        valuesNote +
        " Prefer this over separate audit_page + get_* calls on dynamic pages (SPAs, pages with consent dialogs) where separate calls could catch different states. That tree carries no tab order, so there is no tab-order section here — call get_tab_order for the keyboard sequence. The whole page, or one element of it with `rootSelector`. `exclude` leaves parts of it out, such as a dev-tools overlay. Chromium only.",
      inputSchema: {
        rules: z
          .array(z.enum(RULES))
          .optional()
          .describe("Subset of rules for the findings. Omit to run all."),
        includeGeneric: z
          .boolean()
          .default(false)
          .describe(
            "Include generic container nodes in the tree, among them a block of text, named from its own text.",
          ),
        states: statesParam,
        rootSelector: nativeRootSelector,
        exclude: excludeSelectors,
        session: sessionParam,
      },
    },
    async ({ rules, includeGeneric, states, rootSelector, exclude, session }) =>
      withSession(session, async (rec) => {
        const tree = await readTree(rec, { rootSelector, exclude });
        const snap = projectNativeTree(tree, {
          rules,
          includeGeneric,
          values: liveValues,
          states,
        });
        return text(
          withReadLines(tree, renderSnapshot(snap)),
          `${RULES_HINT} ${SLICE_HINT}`,
        );
      }),
  );

  // ── Inspect (perception primitives) ───────────────────────────────────────
}

function registerSemanticTree(ctx: InspectToolContext): void {
  const {
    server,
    liveValues,
    valuesNote,
    sessionParam,
    withSession,
    readTree,
  } = ctx;
  server.registerTool(
    "get_semantic_tree",
    {
      title: "Get semantic tree",
      annotations: READ_ONLY,
      description:
        'Return the page\'s accessibility tree as a deterministic, indented role + accessible-name outline (what a screen reader would traverse) — read from Chromium\'s own accessibility tree over CDP, so it reaches user-agent-shadow media controls an in-page walk never sees. Each node\'s states, description and announced properties follow its name in a `{…}` block (`checkbox "Subscribe" {checked=false}`, `button "Menu" {expanded=false, haspopup=menu}`). The element focused at capture time is marked `[focused]`.' +
        valuesNote +
        " Token-efficient and stable across runs. This is the vocabulary the act tools target in. The whole page, or one element of it with `rootSelector` (the act tools still find their target on the whole page). `exclude` leaves parts of it out, such as a dev-tools overlay. Chromium only.",
      inputSchema: {
        includeGeneric: z
          .boolean()
          .default(false)
          .describe(
            "Include generic container nodes (role=generic), among them a block of text, named from its own text.",
          ),
        states: statesParam,
        rootSelector: nativeRootSelector,
        exclude: excludeSelectors,
        session: sessionParam,
      },
    },
    async ({ includeGeneric, states, rootSelector, exclude, session }) =>
      withSession(session, async (rec) => {
        const tree = await readTree(rec, { rootSelector, exclude });
        const snap = projectNativeTree(tree, {
          includeGeneric,
          values: liveValues,
          states,
        });
        return text(
          withReadLines(tree, snap.tree || "(empty tree)"),
          SLICE_HINT,
        );
      }),
  );
}

function registerHeadingOutline(ctx: InspectToolContext): void {
  const { server, sessionParam, withSession, readTree } = ctx;
  server.registerTool(
    "get_heading_outline",
    {
      title: "Get heading outline",
      annotations: READ_ONLY,
      description:
        "Return the page's heading outline (h1..h6 in document order) as an indented list, derived from Chromium's own accessibility tree. The whole page, or one element of it with `rootSelector`. `exclude` leaves parts of it out, such as a dev-tools overlay. Chromium only.",
      inputSchema: {
        rootSelector: nativeRootSelector,
        exclude: excludeSelectors,
        session: sessionParam,
      },
    },
    async ({ rootSelector, exclude, session }) =>
      withSession(session, async (rec) => {
        const tree = await readTree(rec, { rootSelector, exclude });
        const snap = projectNativeTree(tree);
        return text(withReadLines(tree, snap.outline), ROOT_HINT);
      }),
  );
}

/**
 * The tab sequence, and what was left out of it. A walk that leaves something
 * out goes through `snapshot()`, the in-page read that reports how many
 * elements each selector matched; any other is the call it always was. Both
 * are cleaned here: the page wrote the names.
 */
async function tabOrder(
  rec: SessionRecord,
  root: string,
  options: SnapshotOptions,
): Promise<{ seq: string; excluded: ExcludedSelector[] }> {
  const { exclude, ...printed } = options;
  if (!exclude) {
    const seq = await rec.session.call<string>("tabSequenceSnapshot", root, [
      printed,
    ]);
    return { seq: sanitizeText(seq), excluded: [] };
  }
  const snapshot = await rec.session.snapshot(root, options);
  return {
    seq: projectSnapshot(snapshot).tabOrder,
    excluded: excludedCounts(exclude, snapshot.exclude),
  };
}

function registerTabOrder(ctx: InspectToolContext): void {
  const { server, redactInput, liveValues, sessionParam, withSession } = ctx;
  server.registerTool(
    "get_tab_order",
    {
      title: "Get tab order",
      annotations: READ_ONLY,
      description:
        'Return the focusable elements in the order a keyboard user encounters them when pressing Tab, numbered, with role + accessible name, and each stop\'s states and description in a `{…}` block (`checkbox "Subscribe" {checked=false}`). The stop focused at capture time is marked `[focused]`.' +
        (redactInput
          ? " In this server's strict mode no stop shows a field value, and a name that would carry one, or a rich-text editor's text, reads \"[redacted]\"."
          : ' A field shows what it holds (`textbox "Email" = "jane@x.com"`; a sensitive field "[redacted]").') +
        " Built from the in-page DOM walk — Chromium's accessibility tree knows whether a node is focusable but not the SEQUENCE (tabindex never reaches it), so this is the only source for tab order. Its `rootSelector` is where that walk starts, and defaults to the whole page. `exclude` leaves parts of the page out, such as a dev-tools overlay, and the stops that remain are numbered without gaps.",
      inputSchema: {
        rootSelector,
        exclude: excludeSelectors,
        states: statesParam,
        session: sessionParam,
      },
    },
    async ({ rootSelector, exclude, states, session }) => {
      // Before the session, as every read refuses one: the walk would
      // answer by whether it found the element.
      const refused = grammarRefusal(rootSelector, redactInput);
      if (refused) return errText(rootRefusalText(refused));
      const refusedEntry = excludeGrammarRefusal(exclude, redactInput);
      if (refusedEntry) return errText(excludeRefusalText(refusedEntry));
      return withSession(session, async (rec) => {
        try {
          const part = await withheldChoiceRefusal(rec.session, {
            rootSelector,
            exclude,
            redactInput,
          });
          if (part) return part;
          const { seq, excluded } = await tabOrder(rec, rootSelector, {
            values: liveValues,
            redactInput,
            states,
            ...excludeOption(exclude),
          });
          // Number at render — the page bundle produces the canonical unnumbered
          // form; the ordinals help an agent reference "stop 7" and are never stored.
          return text(
            underLines(excludedLines(excluded), numberTabStops(seq)),
            SCOPE_HINT,
          );
        } catch (err) {
          // The walk runs in the page, so a selector it can't use arrives as
          // Playwright's error, stack frames and all: answer it as the reads
          // of Chromium's tree answer theirs.
          const root = pageRootRefusal(err, rootSelector);
          if (root) return errText(rootRefusalText(root));
          const entry = pageExcludeRefusal(err, exclude ?? []);
          if (entry) return errText(excludeRefusalText(entry));
          throw err;
        }
      });
    },
  );
}

function registerListElements(ctx: InspectToolContext): void {
  const {
    server,
    redactInput,
    liveValues,
    sessionParam,
    withSession,
    readTree,
  } = ctx;
  server.registerTool(
    "list_elements",
    {
      title: "List elements by category",
      annotations: READ_ONLY,
      description:
        "List every element of one category — links, buttons, form controls, landmarks, images, or headings — as role + accessible name + a CSS locator" +
        (redactInput
          ? ""
          : ', and for a form field what it holds (a sensitive one "[redacted]")') +
        ". A token-efficient way to review one kind of element (e.g. 'images' pairs with the image-alt rule, 'form' with labeling). Listed from Chromium's own accessibility tree, so it agrees node for node with get_semantic_tree and audit_page. The whole page, or one element of it with `rootSelector`. `exclude` leaves parts of it out, such as a dev-tools overlay. Chromium only.",
      inputSchema: {
        filter: z
          .enum(["heading", "link", "button", "form", "landmark", "image"])
          .describe("Which category of element to list."),
        rootSelector: nativeRootSelector,
        exclude: excludeSelectors,
        session: sessionParam,
      },
    },
    async ({ filter, rootSelector, exclude, session }) =>
      withSession(session, async (rec) => {
        const tree = await readTree(rec, { rootSelector, exclude });
        // Node-side listing over the native tree — the same category engine the
        // page bundle runs.
        // `listByRole` never returns "" — an empty category comes back as a line
        // saying why (0 of N nodes matched, and which roles it looked for), so
        // there is no sentinel for this caller to supply.
        return text(
          withReadLines(
            tree,
            listByRole(tree, filter as RoleFilter, { values: liveValues }),
          ),
          ROOT_HINT,
        );
      }),
  );
}

export function registerInspectTools(ctx: InspectToolContext): void {
  registerAudit(ctx);
  registerInspect(ctx);
  registerSemanticTree(ctx);
  registerHeadingOutline(ctx);
  registerTabOrder(ctx);
  registerListElements(ctx);
}
