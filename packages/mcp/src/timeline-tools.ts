/**
 * The timeline view (ADR-0002) for agents: where focus goes and what live
 * regions announce, in the order the page made them.
 *
 * Two ways in. Each act tool returns the timeline its own action caused,
 * from just before the dispatch to when it returned ({@link
 * startActionTimeline}); `start_timeline` / `stop_timeline` record across
 * calls, for a multi-step flow or an effect that comes later.
 *
 * The second DOM holdout after the tab order: that order exists only in the
 * page, so the recorder runs there, injected only while it records
 * (`BrowserSession.startTimeline`), never with the page bundle. No producer
 * header, since the ADR fixes the producer. Lines and JSON are printed and
 * cleaned as the CLI's `timeline stop` prints them (`cli/src/commands/
 * timeline.ts`); the MCP has no `redact` patterns of its own, so the one
 * mask applied here is what `type_text` typed.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  PageTimeline,
  PageTimelineResult,
  TimelineEnd,
} from "@real-a11y-dev/browser";
import type { TimelineEvent } from "@real-a11y-dev/core";
import { redactString, serializeTimeline } from "@real-a11y-dev/serialize";
import { redactUrl, sanitizeText } from "@real-a11y-dev/snapshot";
import { z } from "zod";

import {
  grammarRefusal,
  pageRootRefusal,
  rootRefusalText,
} from "./native-root.js";
import { SELECTOR_GRAMMAR } from "./selector-grammar.js";
import type { SessionRecord } from "./sessions.js";
import { errText, MAX_OUTPUT_CHARS, text } from "./tool-output.js";
import {
  droppedRecordingText,
  recordingHoldsPart,
  withheldChoiceRefusal,
} from "./withheld-choice.js";

/** What the timeline tools borrow from `buildServer`'s closure. */
export interface TimelineToolContext {
  server: McpServer;
  sessionParam: z.ZodDefault<z.ZodString>;
  withSession: <R>(
    name: string,
    fn: (rec: SessionRecord) => Promise<R>,
  ) => Promise<R | ReturnType<typeof errText>>;
  /** Strict mode (`REAL_A11Y_REDACT_INPUT=1`), handed to the recorder. */
  redactInput: boolean;
}

/** The recording's cap, stated so the note that reports it can name it. */
export const MAX_TIMELINE_EVENTS = 10_000;

/**
 * Typed text shorter than this is not masked: one or two characters occur
 * in nearly every line, so masking them would garble the timeline while
 * hiding almost nothing.
 */
const MIN_MASKED_LENGTH = 3;

/** How a recording that wasn't read yet ended, as a sentence ends. */
const ENDED: Record<Exclude<TimelineEnd, "stopped">, string> = {
  navigated: "navigated",
  closed: "closed or crashed",
  detached: "removed or replaced the recorded root",
};

/** Escape `s` for use as a literal in a RegExp. */
function literal(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Patterns that mask what `type_text` typed, wherever the page reads it back
 * (a live region saying "Checking jane@example.com…"). Applied as the CLI
 * applies a config's `redact` patterns, so a match reads `[REDACTED]`.
 *
 * Word by word, with any whitespace between, and in any case: an
 * announcement's text comes out collapsed onto one line, so a textarea's
 * newline reads as a space, and a page may change the case it echoes.
 */
export function typedPatterns(typed: readonly string[]): RegExp[] | undefined {
  const patterns = typed
    .map((value) => value.split(/\s+/).filter(Boolean))
    .filter((words) => words.join(" ").length >= MIN_MASKED_LENGTH)
    .map((words) => new RegExp(words.map(literal).join("\\s+"), "gi"));
  return patterns.length ? patterns : undefined;
}

/**
 * {@link typedPatterns} for a URL: each word as typed or percent-encoded,
 * with a space, `+` or `%20` between them, since a page that puts what was
 * typed in its address (`/search?q=jane%40example.com`) encodes it.
 */
export function typedUrlPatterns(
  typed: readonly string[],
): RegExp[] | undefined {
  const patterns = typed
    .map((value) => value.split(/\s+/).filter(Boolean))
    .filter((words) => words.join(" ").length >= MIN_MASKED_LENGTH)
    .map(
      (words) =>
        new RegExp(
          words
            .map((w) => `(?:${literal(w)}|${literal(encodeURIComponent(w))})`)
            .join("(?:\\s|\\+|%20)+"),
          "gi",
        ),
    );
  return patterns.length ? patterns : undefined;
}

/**
 * The events as lines, one per event, each made safe to print on its own:
 * a line is page text, and sanitizing them one by one is what keeps a
 * newline in an announcement from starting a line of its own.
 */
export function timelineLines(
  events: readonly TimelineEvent[],
  redact: RegExp[] | undefined,
): string {
  if (!events.length) return serializeTimeline([]);
  return events
    .map((event) =>
      sanitizeText(serializeTimeline([event], { redact }), {
        singleLine: true,
      }),
    )
    .join("\n");
}

/** `value` with `redact` applied, made safe to print on one line. */
function clean(value: string, redact: RegExp[] | undefined): string {
  return sanitizeText(redactString(value, redact), { singleLine: true });
}

/** `record` with each key made safe to print and each string value
 *  cleaned; other values as they are. */
function cleanValues<T extends object>(
  record: T,
  redact: RegExp[] | undefined,
): T {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      // The key too: what crosses from the page is the page's to write.
      clean(key, undefined),
      typeof value === "string" ? clean(value, redact) : value,
    ]),
  ) as T;
}

type FocusStop = NonNullable<Extract<TimelineEvent, { kind: "focus" }>["stop"]>;

/** A named node, as a line would print it. */
function cleanStop<T extends FocusStop>(
  stop: T,
  redact: RegExp[] | undefined,
): T {
  return {
    ...stop,
    role: clean(stop.role, undefined),
    name: clean(stop.name, redact),
    description: clean(stop.description, redact),
    states: cleanValues(stop.states, redact),
    properties: cleanValues(stop.properties, redact),
  };
}

/**
 * `event` as `stop_timeline` hands it out with `events: true`: the mask
 * applied to the text a line would carry, and every string made safe to
 * print, as the CLI's `timeline stop --format json` does. A role or a key
 * name is vocabulary, not page text, and is never masked.
 */
export function cleanEvent(
  event: TimelineEvent,
  redact: RegExp[] | undefined,
): TimelineEvent {
  switch (event.kind) {
    case "announce":
      return {
        ...event,
        role: clean(event.role, undefined),
        text: clean(event.text, redact),
      };
    case "focus":
      return event.stop
        ? { ...event, stop: cleanStop(event.stop, redact) }
        : event;
    // A click or type line names its target as a focus line names a stop,
    // so the same redaction applies.
    case "click":
    case "type":
      return { ...event, target: cleanStop(event.target, redact) };
    case "press":
      return { ...event, key: clean(event.key, undefined) };
  }
}

/** The notes that follow the lines: how the page ended the recording
 *  first, and whether the cap dropped events. */
function endNotes(
  result: PageTimelineResult,
  root: string,
  url: string | undefined,
  typed: readonly string[],
): string[] {
  const notes: string[] = [];
  if (result.end === "navigated") {
    // What `type_text` typed is masked here too: a search form puts it in
    // the address it navigates to.
    const where = clean(redactUrl(url ?? ""), typedUrlPatterns(typed));
    notes.push(
      `(a navigation ended the recording: the page moved to ${where}, and the lines above came before it)`,
    );
  }
  if (result.end === "closed") {
    notes.push("(the page closed or crashed, which ended the recording)");
  }
  if (result.end === "detached") {
    notes.push(
      `(the page removed or replaced the recorded root (${clean(root, undefined)}) without a navigation, which ended the recording; the lines above came before it)`,
    );
  }
  if (result.truncated) {
    notes.push(
      `(the recording kept its first ${MAX_TIMELINE_EVENTS} events and dropped the rest)`,
    );
  }
  return notes;
}

// ── Each action's own timeline ─────────────────────────────────────────────

/** What an act tool holds between starting its timeline and reading it. */
export type ActionTimeline =
  /**
   * Recording around this action; `skip` events are where focus started.
   * `replaced`: the page had already ended the agent's `start_timeline`
   * recording, so this one records instead, and the result says so.
   */
  | {
      kind: "recording";
      timeline: PageTimeline;
      skip: number;
      replaced: Exclude<TimelineEnd, "stopped"> | null;
    }
  /** `start_timeline` is recording on this session: the lines go there. */
  | { kind: "held"; redactInput: boolean }
  /** The session can't record (an embedder's session without it). */
  | { kind: "unsupported" }
  /** The recorder couldn't start on this page. */
  | { kind: "failed" };

/**
 * Ask again whether the root of the session's `start_timeline` recording
 * holds part of a withheld choice, and mark the recording if it does.
 * `start_timeline` asked before it began, and a page can mount a popup, or
 * link one to its field, afterwards: an act tool is how an agent makes it. So
 * this runs after each one, before `open_page` leaves the page, and before
 * `stop_timeline` reads. It asks how the page is built, so the mark doesn't
 * hang on the choice either, and a mark stays whatever the page does next.
 * Never throws.
 */
export async function markIfWithheld(
  rec: SessionRecord,
  redactInput: boolean,
): Promise<void> {
  const held = rec.timeline;
  if (!held || held.withheld) return;
  const scope = { rootSelector: held.root, redactInput };
  if (await recordingHoldsPart(rec.session, held.timeline, scope)) {
    held.withheld = true;
  }
}

/**
 * Start recording just before an act tool dispatches. Never throws: an
 * action runs whether or not its timeline can be recorded.
 */
export async function startActionTimeline(
  rec: SessionRecord,
  redactInput: boolean,
): Promise<ActionTimeline> {
  // One recording per document, and the session's `startTimeline` stops one
  // it already holds: starting here would end the agent's own. Once the page
  // has ended that one (a navigation), it records nothing more, so this
  // action records its own; the agent's keeps its result for stop_timeline.
  const replaced = rec.timeline?.timeline.ended() ?? null;
  if (rec.timeline && replaced === null) return { kind: "held", redactInput };
  const start = rec.session.startTimeline?.bind(rec.session);
  if (!start) return { kind: "unsupported" };
  try {
    const timeline = await start({
      redactInput,
      maxEvents: MAX_TIMELINE_EVENTS,
    });
    // The recorder's first run says where focus STARTS, and it is out by the
    // time the start returns. It isn't something the action did, and printed
    // it reads as a focus move: leave it out.
    return {
      kind: "recording",
      timeline,
      skip: timeline.events().length,
      replaced,
    };
  } catch {
    return { kind: "failed" };
  }
}

/** Stop an action's timeline without reading it: the action failed. */
export async function discardActionTimeline(
  t: ActionTimeline,
  rec: SessionRecord,
): Promise<void> {
  if (t.kind === "recording") await t.timeline.stop().catch(() => {});
  // A failed action may still have changed the page.
  if (t.kind === "held") await markIfWithheld(rec, t.redactInput);
}

/**
 * Stop an action's timeline and render the section an act tool appends to
 * its result, after a blank line. `""` when the session can't record one,
 * so an embedder's session reads as it always did. `typed` is what
 * `type_text` typed: masked here, and in a `start_timeline` recording's
 * lines when one is running.
 */
export async function finishActionTimeline(
  t: ActionTimeline,
  rec: SessionRecord,
  action: string,
  typed?: string,
): Promise<string> {
  switch (t.kind) {
    case "unsupported":
      return "";
    case "held":
      if (typed !== undefined) rec.timeline?.typed.push(typed);
      await markIfWithheld(rec, t.redactInput);
      return `\n\nTimeline: start_timeline is recording on this session, so what this ${action} did comes with stop_timeline.`;
    case "failed":
      return `\n\nTimeline: not recorded — the recorder couldn't start on this page.`;
    case "recording":
      break;
  }
  let result: PageTimelineResult;
  try {
    result = await t.timeline.stop();
  } catch {
    return `\n\nTimeline: not recorded — the page didn't answer the recorder's stop.`;
  }
  const events = result.events.slice(t.skip);
  const notes = endNotes(
    result,
    "body",
    result.url ?? rec.session.currentUrl(),
    typed === undefined ? [] : [typed],
  );
  if (t.replaced) {
    notes.push(
      `(the start_timeline recording on this session ended when the page ${ENDED[t.replaced]}; stop_timeline returns what it recorded before that.)`,
    );
  }
  if (!events.length) {
    return [
      `\n\nTimeline: nothing recorded — no click, key or typing reached the page, and no focus move or live-region announcement, before the ${action} returned.` +
        " What a timer or a fetch does later isn't here: start_timeline before the action and stop_timeline after it catches that.",
      ...notes,
    ].join("\n");
  }
  const redact = typedPatterns(typed === undefined ? [] : [typed]);
  return [
    "",
    "",
    `Timeline — what a keyboard and screen-reader user met during this ${action}, in order (up to when it returned):`,
    timelineLines(events, redact),
    ...notes,
  ].join("\n");
}

// ── start_timeline / stop_timeline ─────────────────────────────────────────

/** Cap hint for a `stop_timeline` that outgrew the tool output. */
const TIMELINE_HINT =
  "Start the next recording with a narrower `rootSelector`, or stop it sooner.";

const JSON_LEFT_OUT = `(the events JSON was left out: with it the result would pass the ${MAX_OUTPUT_CHARS}-character output cap.`;

/**
 * Add `data` to `body` as a fenced JSON block, whole or not at all: the tool
 * output cap cuts what passes it, and cut JSON doesn't parse. A recording is
 * read once, so it says what was left out rather than fail.
 */
function withEventsJson(body: string[], data: object): void {
  const lines = body.join("\n");
  const block = ["", "```json", JSON.stringify(data, null, 2), "```"].join(
    "\n",
  );
  if (lines.length + 1 + block.length <= MAX_OUTPUT_CHARS) {
    body.push(block);
    return;
  }
  const whole = `${JSON_LEFT_OUT} The lines above are whole.)`;
  if (lines.length + 1 + whole.length <= MAX_OUTPUT_CHARS) body.push(whole);
  else body.unshift(`${JSON_LEFT_OUT} The lines below are cut at it too.)`);
}

function registerStart(ctx: TimelineToolContext): void {
  const { server, sessionParam, withSession, redactInput } = ctx;
  server.registerTool(
    "start_timeline",
    {
      title: "Start recording the timeline view",
      description:
        "Start recording the session's page: every focus move and live-region announcement, and every key, click and typing that caused them, in the order the page met them, until stop_timeline returns them as lines. Use it across a multi-step flow, or around an action whose effect comes later (a timer, a fetch): click_element, focus_element and type_text each return only what happened before they returned. This is how you catch what a before/after diff_tree can't: focus dropping to the page and coming back, or a status shown and cleared on the way. The recorder runs inside the page, injected only while it records, because that order exists only there. One recording per session; while it runs, the act tools put their lines into it. A navigation ends it, keeping the lines from before. Records the main frame only, not iframes. Chromium only.",
      inputSchema: {
        rootSelector: z
          .string()
          .default("body")
          .describe(
            `CSS selector for what to record: only what happens inside it. Defaults to 'body'. ${SELECTOR_GRAMMAR}`,
          ),
        session: sessionParam,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ rootSelector, session }) => {
      // Before the session: the recorder would answer by whether it found
      // the element.
      const refused = grammarRefusal(rootSelector, redactInput);
      if (refused) return errText(rootRefusalText(refused));
      return withSession(session, async (rec) => {
        if (rec.timeline) {
          const ended = rec.timeline.timeline.ended();
          return errText(
            ended === null
              ? "A timeline is already recording on this session. Call stop_timeline to read it first."
              : `The last timeline on this session ended when the page ${ENDED[ended]}, and hasn't been read yet. Call stop_timeline to read it first.`,
          );
        }
        const start = rec.session.startTimeline?.bind(rec.session);
        if (!start) {
          return errText(
            "This session can't record a timeline: the A11ySession it was built with has no startTimeline.",
          );
        }
        let timeline: PageTimeline;
        try {
          const part = await withheldChoiceRefusal(rec.session, {
            rootSelector,
            redactInput,
          });
          if (part) return part;
          timeline = await start({
            root: rootSelector,
            redactInput,
            maxEvents: MAX_TIMELINE_EVENTS,
            // The whole page is part of no choice.
            watchPart: rootSelector !== "body",
          });
        } catch (err) {
          const refused = pageRootRefusal(err, rootSelector);
          if (refused) return errText(rootRefusalText(refused));
          throw err;
        }
        rec.timeline = { timeline, root: rootSelector, typed: [] };
        return text(
          `Recording a timeline on ${redactUrl(rec.session.currentUrl() ?? "")} (root: ${clean(rootSelector, undefined)}). Act on the page, then call stop_timeline to read what happened, in order.`,
        );
      });
    },
  );
}

function registerStop(ctx: TimelineToolContext): void {
  const { server, sessionParam, withSession, redactInput } = ctx;
  server.registerTool(
    "stop_timeline",
    {
      title: "Stop the timeline and read it",
      description:
        'Stop the recording start_timeline began and return it, one line per event in the order the page made them: `focus     button "New draft"` (focus moved there), `focus     (none)` (focus dropped to the page), `announce  status "Draft deleted."` (a live region spoke), `click     button "Delete draft"` (a click landed there), `press     Escape` (a key that types no text), `type      textbox "Search"` (typing went into that field, never what was typed), with `[hidden]` on a focused node assistive tech can\'t reach. Says so when a navigation, a closed page or a replaced root ended the recording first; the lines before that are kept. A recording whose root came to hold part of a withheld choice while it ran is dropped, as a tool error. Text type_text typed meanwhile reads [REDACTED]. Pass events=true for the same events as JSON too.',
      inputSchema: {
        events: z
          .boolean()
          .default(false)
          .describe(
            "Also return the events as a JSON block, for parsing. Default false: the lines alone.",
          ),
        session: sessionParam,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ events: withEvents, session }) =>
      withSession(session, async (rec) => {
        const held = rec.timeline;
        if (!held) {
          return errText(
            "No timeline is recording on this session. Call start_timeline first.",
          );
        }
        await markIfWithheld(rec, redactInput);
        // Let go whether or not the stop answers: a timeline holds its
        // result, so a failed stop keeps failing, and holding it would block
        // every later start_timeline.
        rec.timeline = undefined;
        const result = await held.timeline.stop();
        // Read again after the stop: it settles the page's last block, and
        // the recorder asks there too.
        if (held.withheld || held.timeline.sawPart?.()) {
          return errText(droppedRecordingText(held.root));
        }
        const redact = typedPatterns(held.typed);
        const url = result.url ?? rec.session.currentUrl();
        const body = [
          timelineLines(result.events, redact),
          ...endNotes(result, held.root, url, held.typed),
        ];
        if (withEvents) {
          withEventsJson(body, {
            end: result.end,
            ...(result.truncated ? { truncated: true } : {}),
            events: result.events.map((e) => cleanEvent(e, redact)),
          });
        }
        return text(body.join("\n"), TIMELINE_HINT);
      }),
  );
}

export function registerTimelineTools(ctx: TimelineToolContext): void {
  registerStart(ctx);
  registerStop(ctx);
}
