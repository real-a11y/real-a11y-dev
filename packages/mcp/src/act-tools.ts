/**
 * The act tools: `click_element`, `type_text` and `focus_element`, the write
 * side of the native producer.
 *
 * Moved out of `server.ts`: the schemas and handler bodies are as they were;
 * only the wiring changed, so the per-instance state they used to close over
 * arrives through {@link ActToolContext}. `server.test.ts` covers the tools.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  actFailure,
  describeTarget,
  leftOutRefusal,
  refuseIfDisabled,
  resolveActTarget,
} from "./act-target.js";
import { actExclude, excludeOption } from "./exclude.js";
import { type ReadTree, withReadLines } from "./native-root.js";
import type { SessionRecord } from "./sessions.js";
import {
  type ActionTimeline,
  discardActionTimeline,
  finishActionTimeline,
  startActionTimeline,
} from "./timeline-tools.js";
import { actName, actNth, actRole, errText, text } from "./tool-output.js";

/**
 * Dispatch `request`, and stop the action's timeline if the dispatch throws
 * (the page crashed or closed under it): an orphaned recorder would keep
 * its CDP session and observer until the next recording.
 */
async function dispatch(
  rec: SessionRecord,
  timeline: ActionTimeline,
  request: Parameters<SessionRecord["session"]["act"]>[0],
  exclude: readonly string[] | undefined,
) {
  try {
    return await rec.session.act(request, excludeOption(exclude));
  } catch (err) {
    await discardActionTimeline(timeline, rec);
    throw err;
  }
}

/** What the act tools borrow from `buildServer`'s closure. */
export interface ActToolContext {
  server: McpServer;
  sessionParam: z.ZodDefault<z.ZodString>;
  withSession: <R>(
    name: string,
    fn: (rec: SessionRecord) => Promise<R>,
  ) => Promise<R | ReturnType<typeof errText>>;
  readTree: ReadTree;
  /** Strict mode (`REAL_A11Y_REDACT_INPUT=1`), handed to each action's
   *  timeline recorder. */
  redactInput: boolean;
}

/** How the timeline note ends, for all three act tools. */
const TIMELINE_NOTE_TAIL =
  " For an effect that comes later (a timer, a fetch), or a flow of several steps, use start_timeline / stop_timeline.";

/**
 * The sentence click_element's and type_text's descriptions end on: the
 * timeline each returns, led by the click or typing it sent.
 */
const TIMELINE_NOTE =
  ' The result also lists the timeline the action caused, after the first line: the click, key or typing the page received (`click     button "Save"`), then each focus move (`focus     (none)` when focus dropped to the page) and live-region announcement, in order, up to when the action returned.' +
  TIMELINE_NOTE_TAIL;

/**
 * focus_element's version: it sends no click, key or typing, so the note
 * mustn't promise an interaction line of its own. One can still appear: the
 * recorder hears the page's own events too (a focus handler that calls
 * click()), and the note says whose it is.
 */
const FOCUS_TIMELINE_NOTE =
  " The result also lists the timeline the action caused, after the first line: each focus move (`focus     (none)` when focus dropped to the page) and live-region announcement, in order, up to when the action returned. It sends no click, key or typing itself, so a click, key or typing line there is the page's own, from a handler that ran when focus moved." +
  TIMELINE_NOTE_TAIL;

/** The sentence on `exclude` in all three descriptions. */
const EXCLUDE_NOTE =
  " Pass the `exclude` your reads were given to find the target in the same tree: one inside what it leaves out is refused.";

/** What a call says of its target. */
interface ActQuery {
  role: string;
  name?: string;
  nth?: number;
  exclude?: readonly string[];
}

/**
 * Targets resolve against a FRESH native tree per dispatch (read here, so
 * strict mode and `exclude` apply and a target is aimed at by the name the
 * agent was shown). Node ids never cross the tool boundary, so staleness
 * shrinks to the instant between resolution and dispatch.
 */
const resolveTargetFresh =
  (readTree: ReadTree) =>
  async (rec: SessionRecord, { exclude, ...query }: ActQuery) => {
    const tree = await readTree(rec, { exclude });
    const leftOut = await leftOutRefusal(tree, query, () => readTree(rec));
    const target = leftOut
      ? { ok: false as const, res: leftOut }
      : resolveActTarget(tree, query);
    return { tree, target };
  };

// The diff loop is the payoff of acting at all — steer every success to it.
const diffSteer = (rec: SessionRecord) =>
  rec.treeCheckpoint !== undefined
    ? " Call diff_tree to see what this changed."
    : " Tip: call checkpoint_tree before acting, then diff_tree after, to see exactly what an action changed for a screen reader.";

function registerClick(ctx: ActToolContext): void {
  const { server, sessionParam, withSession, readTree, redactInput } = ctx;
  server.registerTool(
    "click_element",
    {
      title: "Click an element (by role + name)",
      description:
        "Dispatch a REAL click against the element matched by role + accessible name in Chromium's accessibility tree — the same view get_semantic_tree prints. Targeting is deliberately role+name only: if a control can't be reached that way, assistive technology can't reach it either, and that is itself an accessibility finding. For the full story call checkpoint_tree FIRST, then this, then diff_tree — the diff answers 'what did that click change for a screen reader?'. THE CLICK IS REAL: it can submit forms, toggle state, and NAVIGATE — if it navigates, diff_tree reports the document was replaced rather than a diff, and you re-checkpoint. If several nodes match, the error lists them; pass nth to pick one. Chromium only. See also type_text and focus_element." +
        EXCLUDE_NOTE +
        TIMELINE_NOTE +
        " This click is a synthesized pointer sequence that moves focus as a mouse click does: to the element, or its nearest focusable ancestor, before the click event, and off whatever had focus when nothing there can take it. So the timeline's first focus line is the click's own; any after it are the page moving focus.",
      inputSchema: {
        role: actRole,
        name: actName,
        nth: actNth,
        exclude: actExclude,
        session: sessionParam,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ role, name, nth, exclude, session }) =>
      withSession(session, async (rec) => {
        const { tree, target: found } = await resolveTargetFresh(readTree)(
          rec,
          { role, name, nth, exclude },
        );
        const target = refuseIfDisabled(found, "click");
        if (!target.ok) return target.res;
        const timeline = await startActionTimeline(rec, redactInput);
        const result = await dispatch(
          rec,
          timeline,
          {
            nodeId: target.nodeId,
            action: "click",
          },
          exclude,
        );
        if (!result.success) {
          await discardActionTimeline(timeline, rec);
          return actFailure("click_element", result.error);
        }
        return text(
          withReadLines(
            tree,
            `Clicked ${describeTarget(target.candidate)}.` +
              diffSteer(rec) +
              (await finishActionTimeline(timeline, rec, "click")),
          ),
        );
      }),
  );
}

function registerTypeText(ctx: ActToolContext): void {
  const { server, sessionParam, withSession, readTree, redactInput } = ctx;
  server.registerTool(
    "type_text",
    {
      title: "Type into a text field (by role + name)",
      description:
        "Set the value of the text field matched by role + accessible name in the native accessibility tree (role is usually 'textbox', 'searchbox', or 'combobox'). REPLACES the field's current value — via the prototype value setter plus input/change events, so framework-controlled inputs (React et al.) register it. The result NEVER echoes the typed text or any field content; diff_tree afterwards shows what the field holds the way a screen reader announces it (a sensitive field as \"[redacted]\"; nothing at all when the server runs with REAL_A11Y_REDACT_INPUT=1). There is deliberately NO credential parameter and this tool must NOT be used to log in — a password or token typed here would enter the agent's context; for pages behind auth the user starts the server with REAL_A11Y_MCP_STORAGE_STATE or REAL_A11Y_MCP_CDP instead. Pair with checkpoint_tree / diff_tree to see what the input changed (a combobox popping options, an inline error appearing). Chromium only." +
        EXCLUDE_NOTE +
        TIMELINE_NOTE +
        " Text you typed reads [REDACTED] there if the page reads it back (3 characters or more: anything shorter occurs in nearly every line).",
      inputSchema: {
        role: actRole,
        name: actName,
        nth: actNth,
        text: z
          .string()
          .describe(
            "The text to enter. Replaces the field's current value. Never echoed back in the result.",
          ),
        exclude: actExclude,
        session: sessionParam,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ role, name, nth, text: value, exclude, session }) =>
      withSession(session, async (rec) => {
        const { tree, target: found } = await resolveTargetFresh(readTree)(
          rec,
          { role, name, nth, exclude },
        );
        const target = refuseIfDisabled(found, "input");
        if (!target.ok) return target.res;
        const timeline = await startActionTimeline(rec, redactInput);
        const result = await dispatch(
          rec,
          timeline,
          {
            nodeId: target.nodeId,
            action: "type",
            payload: { value },
          },
          exclude,
        );
        if (!result.success) {
          await discardActionTimeline(timeline, rec);
          return actFailure("type_text", result.error);
        }
        return text(
          withReadLines(
            tree,
            `Typed into ${describeTarget(target.candidate)} — the field's previous value was replaced.` +
              diffSteer(rec) +
              // `value` masks the typed text wherever the page reads it back.
              (await finishActionTimeline(timeline, rec, "typing", value)),
          ),
        );
      }),
  );
}

function registerFocus(ctx: ActToolContext): void {
  const { server, sessionParam, withSession, readTree, redactInput } = ctx;
  server.registerTool(
    "focus_element",
    {
      title: "Focus an element (by role + name)",
      description:
        "Move REAL keyboard focus to the element matched by role + accessible name in the native accessibility tree. The result says whether the target is a text field, so a type_text can follow. Useful alongside get_tab_order for focus-order work, and for checking what a keyboard user would land on. Chromium only. See also click_element and type_text." +
        EXCLUDE_NOTE +
        FOCUS_TIMELINE_NOTE,
      inputSchema: {
        role: actRole,
        name: actName,
        nth: actNth,
        exclude: actExclude,
        session: sessionParam,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ role, name, nth, exclude, session }) =>
      withSession(session, async (rec) => {
        const { tree, target: found } = await resolveTargetFresh(readTree)(
          rec,
          { role, name, nth, exclude },
        );
        const target = refuseIfDisabled(found, "focus");
        if (!target.ok) return target.res;
        const timeline = await startActionTimeline(rec, redactInput);
        const result = await dispatch(
          rec,
          timeline,
          {
            nodeId: target.nodeId,
            action: "focus",
          },
          exclude,
        );
        if (!result.success) {
          await discardActionTimeline(timeline, rec);
          return actFailure("focus_element", result.error);
        }
        const inputNote = result.requiresInput
          ? ` It is a text field (${result.inputType ?? "text"}) — follow with type_text to enter a value.`
          : "";
        return text(
          withReadLines(
            tree,
            `Focused ${describeTarget(target.candidate)}.` +
              inputNote +
              diffSteer(rec) +
              (await finishActionTimeline(timeline, rec, "focus")),
          ),
        );
      }),
  );
}

export function registerActTools(ctx: ActToolContext): void {
  registerClick(ctx);
  registerTypeText(ctx);
  registerFocus(ctx);
}
