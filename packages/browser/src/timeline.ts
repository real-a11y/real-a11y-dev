/**
 * Record the timeline view (ADR-0002) in a live Chromium page: focus moves,
 * live-region announcements and what the user did, in the order the page
 * made them.
 *
 * The recorder runs IN the page, the second DOM holdout after the tab order:
 * the order exists only there. It is a bundle of its own
 * (`timeline-bundle.ts`), injected only while a timeline records, never with
 * the page bundle. Each run of events leaves the page as its block settles,
 * through a CDP binding (`Runtime.addBinding`), so when a navigation replaces
 * the document, and the recorder with it, what came before is already out.
 *
 * One API for every CDP surface: the CLI's `timeline` command and the MCP
 * tools go through `BrowserSession.startTimeline`, and `testing`'s
 * Playwright adapter takes its `Page` straight to {@link startPageTimeline}.
 *
 * @internal Until the CLI and MCP surfaces that use it ship, as core's
 * timeline API is: not a stability promise.
 */

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { TimelineEvent, TimelineModifier } from "@real-a11y-dev/core";

import type { CDPSession, ElementHandle, Page } from "playwright";

import type { InPageTimelineOptions } from "./timeline-bundle.js";

/**
 * The injected timeline bundle, as SOURCE TEXT: lazily, and cached. Inlined
 * at build time like the page bundle (`pageBundleSource` explains why a path
 * won't do once this package is bundled into a consumer).
 */
declare const __REAL_A11Y_TIMELINE_BUNDLE__: string | undefined;

// The `define` appears twice, in the `typeof` guard and the assignment, and
// only one copy of the bundle survives: esbuild folds `typeof "<literal>"`
// to `"string"` and drops the guard. Restructure it so esbuild can't fold an
// occurrence, and the artifact carries the bundle twice.
let cachedSource: string | undefined;

export function timelineBundleSource(): string {
  if (cachedSource !== undefined) return cachedSource;
  if (typeof __REAL_A11Y_TIMELINE_BUNDLE__ === "string") {
    cachedSource = __REAL_A11Y_TIMELINE_BUNDLE__;
    return cachedSource;
  }
  // From SOURCE (vitest, `tsx`): no bundler applied the define.
  try {
    cachedSource = readFileSync(
      fileURLToPath(
        new URL("../dist/timeline-bundle.iife.global.js", import.meta.url),
      ),
      "utf8",
    );
  } catch {
    // Don't leak the absolute local path into tool output.
    throw new Error(
      "Real A11y timeline bundle is missing — run `pnpm build` in " +
        "@real-a11y-dev/browser (running from source requires the bundles " +
        "to have been built at least once).",
    );
  }
  return cachedSource;
}

/**
 * How {@link startPageTimeline} records.
 *
 * @internal Not a stability promise until the CLI and MCP surfaces ship.
 */
export interface PageTimelineOptions {
  /** CSS selector for the root; only what it holds is recorded. Default
   *  `"body"`. */
  root?: string;
  /** Record focus moves. Default `true`. */
  focus?: boolean;
  /** Record live-region announcements. Default `true`. */
  announcements?: boolean;
  /**
   * Record what the user did to the page: clicks, keys that type no text,
   * and typing into a field (never what was typed). Default `true`, as in
   * `startTimeline`. A click or type line names its target strictly either
   * way, so a name built from typed text never reaches one.
   */
  interactions?: boolean;
  /**
   * Strict mode (ADR-0001): a focused node's name that would carry what a
   * user typed reads `[redacted]` whole, and so does a live region's text
   * that comes from inside an editor. Any truthy value turns it on.
   */
  redactInput?: boolean;
  /**
   * Called in Node with each run of events as it leaves the page, in order:
   * where focus starts, then each block as it settles. For a surface that
   * streams; the CLI needs only {@link PageTimeline.stop}. A throw is
   * swallowed, so it can't stop the recording. The first run, where focus
   * starts, can arrive before `startPageTimeline` has returned the handle,
   * so a callback can't count on reading it then.
   */
  onEvents?: (events: readonly TimelineEvent[]) => void;
  /**
   * Have the page's recorder ask, as it starts and each time focus moves
   * anywhere on the page, whether the root holds part of a choice the reads
   * withhold, for {@link PageTimeline.sawPart}. For a surface whose selectors
   * come from a model (the MCP server): a root that is one option of a
   * sensitive field's list would say, by a focus line or by none, whether
   * that option is the chosen one. Default false.
   */
  watchPart?: boolean;
  /**
   * Keep at most this many events in Node; past it,
   * {@link PageTimelineResult.truncated}. A busy `log` region can announce
   * without end. The page's recorder still holds every event until `stop()`.
   * A whole number, 0 or more. Default 10 000.
   */
  maxEvents?: number;
}

/**
 * How a recording came to end.
 *
 * @internal Not a stability promise until the CLI and MCP surfaces ship.
 */
export type TimelineEnd =
  /** `stop()` ended it, on the document it started in. */
  | "stopped"
  /** A navigation replaced the document, and the recorder with it. */
  | "navigated"
  /** The page closed, or its renderer crashed. */
  | "closed"
  /**
   * The page replaced the root element without a navigation (Turbo
   * swapping `<body>`, a route change remounting `<main>`): the recorder on
   * the old element would hear nothing again. What came before is kept.
   */
  | "detached";

/**
 * What {@link PageTimeline.stop} returns.
 *
 * @internal Not a stability promise until the CLI and MCP surfaces ship.
 */
export interface PageTimelineResult {
  /**
   * Every event, in order. The field-value gates ran in the page; a user's
   * `redact` patterns have NOT: `serializeTimeline` applies them to lines, and
   * a caller that hands events on applies them itself.
   */
  events: readonly TimelineEvent[];
  end: TimelineEnd;
  /** With `end: "navigated"`: where the navigation that ended it went, the
   *  first document the main frame committed after the start. Where the
   *  page is when `stop()` runs, if Chromium never said. */
  url?: string;
  /** Events past `maxEvents` were dropped. */
  truncated: boolean;
}

/**
 * A running recording, from {@link startPageTimeline}.
 *
 * @internal Not a stability promise until the CLI and MCP surfaces ship.
 */
export interface PageTimeline {
  /** The events out of the page so far. When the start has just returned,
   *  where focus starts, if anything holds it. */
  events(): readonly TimelineEvent[];
  /** What ended it already, or `null` while it records. */
  ended(): Exclude<TimelineEnd, "stopped"> | null;
  /**
   * Stop recording and return every event. On the document it started in,
   * the page's own list, which also holds a block that hadn't settled yet;
   * after a navigation, what was streamed before it. Later calls return the
   * same result.
   */
  stop(): Promise<PageTimelineResult>;
  /**
   * The element the recording is bound to, or `null` when the page's
   * document holds no such recording any more (it ended, or was stopped), or
   * the element has left the document. What to ask the page about where a
   * recording's root is meant: the selector it started on can come to name
   * another element, or none, while it records. The caller disposes of the
   * handle. Never rejects. On what {@link startPageTimeline} returns; a
   * session's handle has {@link PageTimeline.callAtRoot} for it.
   */
  root?(): Promise<ElementHandle<Element> | null>;
  /**
   * With {@link PageTimelineOptions.watchPart}: has the page said the root
   * holds part of a withheld choice? Once true it stays true, whatever the
   * page does next and however the recording ends. Asked in the page as
   * each block settles, so it also covers what a navigation already on its
   * way left no time to ask about from Node.
   */
  sawPart?(): boolean;
  /**
   * Run a named export of the page bundle on that element, as
   * `A11ySession.call` runs one on what a selector names: `undefined` where
   * {@link PageTimeline.root} is `null`. Only on a handle from
   * `BrowserSession.startTimeline`, which has the page bundle to call.
   */
  callAtRoot?<T>(fn: string, args?: unknown[]): Promise<T | undefined>;
}

/** The global the recorder sends its runs through: random per recording, so
 *  a page can't count on its name. */
function bindingName(): string {
  return `__realA11yTimeline_${randomBytes(8).toString("hex")}`;
}

const DEFAULT_MAX_EVENTS = 10_000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

type FocusStop = NonNullable<Extract<TimelineEvent, { kind: "focus" }>["stop"]>;

function asAnnounce(value: Record<string, unknown>): TimelineEvent | null {
  const { role, text, live } = value;
  if (typeof role !== "string" || typeof text !== "string") return null;
  if (live !== "polite" && live !== "assertive") return null;
  // Only a literal `true`: a page can't put text of its own in the flag.
  const inserted = value.inserted === true ? { inserted: true as const } : {};
  const revealed = value.revealed === true ? { revealed: true as const } : {};
  return { kind: "announce", role, text, live, ...inserted, ...revealed };
}

function asStop(stop: unknown): FocusStop | null {
  if (
    !isRecord(stop) ||
    typeof stop.role !== "string" ||
    typeof stop.name !== "string" ||
    typeof stop.description !== "string" ||
    !isRecord(stop.states) ||
    !isRecord(stop.properties) ||
    typeof stop.isExposedToAT !== "boolean"
  ) {
    return null;
  }
  // Only the fields a stop has, with values of the types they take: what
  // the page sent is the page's to write. Never a `value`, whatever it sent:
  // the recorder strips it, and a focus line has no place for one.
  return {
    role: stop.role,
    name: stop.name,
    description: stop.description,
    ...(stop.choiceWithheld === true ? { choiceWithheld: true as const } : {}),
    states: entriesOf(
      stop.states,
      (v): v is string | boolean =>
        typeof v === "string" || typeof v === "boolean",
    ),
    properties: entriesOf(
      stop.properties,
      (v): v is string => typeof v === "string",
    ),
    isExposedToAT: stop.isExposedToAT,
  };
}

/** The own entries of `record` whose values pass `keep`, in a fresh
 *  object. Not `__proto__`, which `JSON.parse` makes an own key and an
 *  assignment would turn into the object's prototype. */
function entriesOf<V>(
  record: Record<string, unknown>,
  keep: (value: unknown) => value is V,
): Record<string, V> {
  const out: Record<string, V> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key !== "__proto__" && keep(value)) out[key] = value;
  }
  return out;
}

function asFocus(value: Record<string, unknown>): TimelineEvent | null {
  if (typeof value.hidden !== "boolean") return null;
  if (value.stop === null) {
    return { kind: "focus", stop: null, hidden: value.hidden };
  }
  const stop = asStop(value.stop);
  return stop ? { kind: "focus", stop, hidden: value.hidden } : null;
}

/** The modifiers a press line prints, in its order. */
const MODIFIERS: readonly TimelineModifier[] = ["Ctrl", "Alt", "Shift", "Meta"];

function asPress(value: Record<string, unknown>): TimelineEvent | null {
  const { key, modifiers } = value;
  if (typeof key !== "string" || !Array.isArray(modifiers)) return null;
  // Each a known modifier, once, in the line's order: a page can't put text
  // of its own on a press line through them.
  const held = MODIFIERS.filter((m) => modifiers.includes(m));
  if (held.length !== modifiers.length) return null;
  return { kind: "press", key, modifiers: held };
}

function asTargeted(
  kind: "click" | "type",
  value: Record<string, unknown>,
): TimelineEvent | null {
  if (typeof value.hidden !== "boolean") return null;
  const target = asStop(value.target);
  return target ? { kind, target, hidden: value.hidden } : null;
}

/**
 * `value` if it has the shape of a timeline event, else `null`. What leaves
 * the page is the page's to write, so nothing is trusted into Node that a
 * serializer would trip on.
 */
export function asTimelineEvent(value: unknown): TimelineEvent | null {
  if (!isRecord(value)) return null;
  switch (value.kind) {
    case "announce":
      return asAnnounce(value);
    case "focus":
      return asFocus(value);
    case "press":
      return asPress(value);
    case "click":
    case "type":
      return asTargeted(value.kind, value);
    default:
      return null;
  }
}

/** The events of `raw` that are events, in order. */
function eventsIn(raw: readonly unknown[]): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  for (const item of raw) {
    const event = asTimelineEvent(item);
    if (event) events.push(event);
  }
  return events;
}

/** One binding payload for `token`: a run of events, or the recorder
 *  saying it started, that its root left the page, or that the root holds
 *  part of a withheld choice; `null` for another's, or for nothing either. */
function payloadOf(
  payload: string,
  token: string,
): { events: TimelineEvent[] } | "started" | "detached" | "part" | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.token !== token) return null;
  if (parsed.started === true) return "started";
  if (parsed.ended === "detached") return "detached";
  if (parsed.part === true) return "part";
  return Array.isArray(parsed.events)
    ? { events: eventsIn(parsed.events) }
    : null;
}

/** How long `start()` waits for the recorder to say it started, which in
 *  practice it has before the start's own evaluate returns. */
const STARTED_WAIT_MS = 1_000;

/** How long cleanup waits for a CDP call before it gives up on the page. */
const CLEANUP_WAIT_MS = 2_000;

/** An error from a page whose document went away under the call. */
function isContextGone(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  // Not a bare "navigat": Playwright puts the page's own stack text in the
  // message, so a script named navigation-menu.js would read as one. It
  // already words every protocol failure of an evaluate as the first.
  return /Execution context was destroyed|Target (page, context or browser )?(has been )?closed/i.test(
    message,
  );
}

/** Marks a start that found no bundle in the page: a navigation brought a
 *  new document in after the check. */
const NO_BUNDLE = "__realA11yTimeline_absent__";

/** One expression that injects the bundle if the page lacks it and starts
 *  the recording, so no navigation can come between the two. Evaluated
 *  over CDP, so the page's CSP and Trusted Types can't block it. */
function injectAndStartExpression(start: InPageTimelineOptions): string {
  return `(function(){var g=globalThis;var api=g.__realA11yTimeline__;if(!api||typeof api.start!=="function"){\n${timelineBundleSource()}\n;g.__realA11yTimeline__=__realA11yTimeline__;api=g.__realA11yTimeline__;}if(!api||typeof api.start!=="function"){throw new Error("The Real A11y timeline bundle did not initialize on this page.");}api.start(${JSON.stringify(start)});})()`;
}

/** Start the injected recorder in the page; throws what the page threw. */
async function startInPage(
  page: Page,
  start: InPageTimelineOptions,
): Promise<void> {
  // A function, not just an object: a page's `<form name="__realA11yTimeline__">`
  // is an object on `window` too. Re-evaluating an injected bundle would
  // orphan a recording it holds, so it is injected only when it isn't there.
  const present = await page.evaluate(
    () =>
      typeof (
        (globalThis as Record<string, unknown>).__realA11yTimeline__ as
          { start?: unknown } | undefined
      )?.start === "function",
  );
  if (present) {
    const started = await page.evaluate(
      ({ opts, absent }) => {
        const api = (globalThis as Record<string, unknown>)
          .__realA11yTimeline__ as { start?: (o: unknown) => void } | undefined;
        if (!api || typeof api.start !== "function") return absent;
        api.start(opts);
        return null;
      },
      { opts: start, absent: NO_BUNDLE },
    );
    // A navigation came between the check and the start: start again in
    // the document it brought in, injecting as it goes.
    if (started !== NO_BUNDLE) return;
  }
  await page.evaluate(injectAndStartExpression(start));
}

/** Stop the recording `token` names in the page: its events, or `null`
 *  when the page's document holds no such recording. */
function stopInPage(
  page: Page,
  token: string,
  binding: string,
): Promise<unknown> {
  return page.evaluate(
    ({ token, binding }) => {
      const g = globalThis as Record<string, unknown>;
      const api = g.__realA11yTimeline__ as
        { stop?: (t: string) => unknown } | undefined;
      delete g[binding];
      return api && typeof api.stop === "function" ? api.stop(token) : null;
    },
    { token, binding },
  );
}

/** A handle on the element the recording `token` names is bound to in the
 *  page's document, or on `null`. */
function rootInPage(page: Page, token: string) {
  return page.evaluateHandle((token) => {
    const api = (globalThis as Record<string, unknown>).__realA11yTimeline__ as
      { root?: (t: string) => Element | null } | undefined;
    return api && typeof api.root === "function" ? api.root(token) : null;
  }, token);
}

/** One recording's Node side: the CDP session its runs arrive on, and what
 *  has arrived. */
class Recording {
  readonly token = randomBytes(16).toString("hex");
  readonly binding = bindingName();
  readonly streamed: TimelineEvent[] = [];
  truncated = false;
  ended: Exclude<TimelineEnd, "stopped"> | null = null;
  /** Where the first main-frame document after the start came from: the
   *  navigation that ended the recording, not wherever the page went on to
   *  by the time `stop()` reads `page.url()`. */
  navigatedTo: string | undefined;
  result: Promise<PageTimelineResult> | undefined;
  /** The page has answered `stop()`: no run arrives after this. */
  private answered = false;
  /** {@link PageTimeline.sawPart}. */
  part = false;
  /** The page answered the start's first question: until then nothing is
   *  installed, and a page that doesn't answer needs no cleanup asked. */
  private answers = false;
  private readonly maxEvents: number;
  private onStarted: (() => void) | undefined;
  private readonly started = new Promise<void>((resolve) => {
    this.onStarted = resolve;
  });
  /** The renderer crashed. A crashed page isn't closed, and CDP calls on
   *  it never get an answer, so nothing may wait on one after this. */
  private crashed = false;
  private onCrashed: ((err: Error) => void) | undefined;
  private readonly crash = new Promise<never>((_, reject) => {
    this.onCrashed = reject;
  });

  constructor(
    private readonly page: Page,
    private readonly client: CDPSession,
    private readonly options: PageTimelineOptions,
  ) {
    this.maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
    client.on("Runtime.bindingCalled", this.onBinding);
    client.on("Runtime.executionContextsCleared", this.onCleared);
    client.on("Page.frameNavigated", this.onFrameNavigated);
    page.on("close", this.onClose);
    page.on("crash", this.onCrash);
    this.crash.catch(() => {});
  }

  async start(): Promise<void> {
    // Fails at once on a page that crashed before the recording was asked
    // for, where the CDP calls below would wait for ever.
    await Promise.race([this.page.evaluate("0"), this.crash]);
    this.answers = true;
    await Promise.race([this.starting(), this.crash]);
  }

  private async starting(): Promise<void> {
    // `frameNavigated` (a document replaced, never a same-document move) is
    // reported only to a session with Page enabled.
    await this.client.send("Page.enable");
    // `bindingCalled` is reported only to a session with Runtime enabled.
    await this.client.send("Runtime.enable");
    await this.client.send("Runtime.addBinding", { name: this.binding });
    await startInPage(this.page, {
      selector: this.options.root ?? "body",
      token: this.token,
      binding: this.binding,
      focus: this.options.focus,
      announcements: this.options.announcements,
      interactions: this.options.interactions,
      redactInput: Boolean(this.options.redactInput),
      watchPart: Boolean(this.options.watchPart),
    });
    // Settle which document holds the recorder before handing it over
    // ({@link onBinding}). Bounded: a start that resolved has sent it.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.started,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, STARTED_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    // The page sends `started` first and where focus starts from a promise
    // job after it, both before the start's evaluate answers. A round trip
    // on this session is answered after every event it already reported, so
    // once it returns `events()` holds where focus starts: a caller can tell
    // that from what its own action did.
    await this.client.send("Runtime.evaluate", { expression: "0" });
  }

  private readonly onBinding = (event: { name: string; payload: string }) => {
    // Taken until the page has answered the stop, not only until `stop()`
    // is called: a run on the wire then may have left a document the stop
    // finds gone, and is in no list but this one. On the same document the
    // page's list replaces what streamed, so nothing is counted twice.
    if (this.answered || event.name !== this.binding) return;
    const read = payloadOf(event.payload, this.token);
    if (typeof read === "string") return this.said(read);
    if (this.ended || !read?.events.length) return;
    const kept = this.capped(read.events, this.streamed.length);
    for (const event of kept) this.streamed.push(event);
    if (!kept.length || !this.options.onEvents) return;
    try {
      this.options.onEvents(kept);
    } catch {
      // The caller's to handle; the recording goes on.
    }
  };

  /** The recorder said something that is no run of events. */
  private said(what: "started" | "detached" | "part"): void {
    if (what === "part") {
      this.part = true;
    } else if (what === "detached") {
      // After the runs it hadn't sent: the end comes last.
      this.ended ??= "detached";
    } else {
      // CDP reports a session's events in order: a navigation seen before
      // this came before the start, so the start landed in the document
      // that navigation brought in, and that document holds the recorder.
      if (this.ended === "navigated") {
        this.ended = null;
        this.navigatedTo = undefined;
      }
      this.onStarted?.();
    }
  }

  /** Every context of the page is gone: the main frame committed a new
   *  document, and the recorder went with the old one. */
  private readonly onCleared = () => {
    if (!this.result) this.ended ??= "navigated";
  };

  /** The main frame committed a new document: keep the first one's URL. */
  private readonly onFrameNavigated = (event: {
    frame?: { parentId?: string; url?: string; urlFragment?: string };
  }) => {
    const frame = event.frame;
    if (this.result || !frame || frame.parentId || this.navigatedTo) return;
    if (typeof frame.url !== "string") return;
    this.navigatedTo = frame.url + (frame.urlFragment ?? "");
  };

  private readonly onClose = () => {
    if (!this.result) this.ended ??= "closed";
  };

  private readonly onCrash = () => {
    this.crashed = true;
    if (!this.result) this.ended ??= "closed";
    this.onCrashed?.(new Error("The page crashed while the timeline started."));
  };

  /** `call`, settled either way, or given up on: at once when the page has
   *  crashed, and after {@link CLEANUP_WAIT_MS} when it doesn't answer (one
   *  that crashed before the recording could see it). Cleanup never waits
   *  on a target that can't answer. */
  private async settled(call: () => Promise<unknown>): Promise<void> {
    if (this.crashed) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      call().catch(() => {}),
      this.crash.catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, CLEANUP_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
  }

  /** `events`, cut to what fits after `held` events already kept. */
  private capped(events: readonly TimelineEvent[], held: number) {
    const room = Math.max(0, this.maxEvents - held);
    if (events.length > room) this.truncated = true;
    return events.slice(0, room);
  }

  async release(): Promise<void> {
    this.client.off("Runtime.bindingCalled", this.onBinding);
    this.client.off("Runtime.executionContextsCleared", this.onCleared);
    this.client.off("Page.frameNavigated", this.onFrameNavigated);
    this.page.off("close", this.onClose);
    try {
      // The crash listener stays until the cleanup is done: a renderer that
      // dies during it ends the wait at once.
      if (this.answers) {
        await this.settled(() =>
          this.client.send("Runtime.removeBinding", { name: this.binding }),
        );
      }
      if (this.crashed || !this.answers) {
        // Still asked for, not waited on: a crashed tab answers it only once
        // it is closed or reloaded, and until then the session stays
        // attached.
        void this.client.detach().catch(() => {});
        return;
      }
      await this.settled(() => this.client.detach());
    } finally {
      this.page.off("crash", this.onCrash);
    }
  }

  /**
   * The page's own list, if its document is the one the recording started
   * in, or how it ended. Asked even when a navigation was seen: the token
   * says which document holds the recorder, and asking stops it wherever it
   * is, so none is left listening, and deletes the binding's global from
   * the main frame's main world. `Runtime.addBinding` also puts one in each
   * child frame and isolated world, which keep it for their document's life:
   * calling it there is dropped, since no payload from there has the token.
   */
  private async fromPage(): Promise<
    { events: TimelineEvent[] } | { end: Exclude<TimelineEnd, "stopped"> }
  > {
    if (this.page.isClosed() || this.crashed) return { end: "closed" };
    try {
      // Raced against a crash, whatever a Playwright version does with an
      // evaluate in flight when the renderer dies.
      const own = await Promise.race([
        stopInPage(this.page, this.token, this.binding),
        this.crash,
      ]);
      // No recording on this document: it was replaced, even if no event
      // said so before the stop.
      return Array.isArray(own)
        ? { events: this.capped(eventsIn(own), 0) }
        : { end: this.ended ?? "navigated" };
    } catch (err) {
      // Closed first: a page closed with a reason rejects with that reason,
      // which reads as nothing else.
      if (this.page.isClosed() || this.crashed) return { end: "closed" };
      if (!isContextGone(err)) throw err;
      return { end: "navigated" };
    }
  }

  /** Hand `onEvents` `tail`: what it hasn't had, the block `stop()`
   *  settled, which the page sent as the stream was closing. */
  private deliverTail(tail: readonly TimelineEvent[]): void {
    if (!tail.length || !this.options.onEvents) return;
    try {
      this.options.onEvents(tail);
    } catch {
      // As in `onBinding`: the caller's to handle.
    }
  }

  async finish(): Promise<PageTimelineResult> {
    let events: readonly TimelineEvent[] = this.streamed;
    let end: TimelineEnd;
    try {
      const read = await this.fromPage();
      this.answered = true;
      if ("events" in read) {
        events = read.events;
        // The page's list, up to where the root left the document.
        end = this.ended === "detached" ? "detached" : "stopped";
        const tail = events.slice(this.streamed.length);
        // `events()` reads what `stop()` returned, the tail included, before
        // `onEvents` hears of the tail, as on the streaming path. Not
        // `splice(…, ...events)`: a spread passes each event as an argument,
        // and a recording with a raised `maxEvents` can pass the engine's
        // argument limit.
        this.streamed.length = 0;
        for (const event of events) this.streamed.push(event);
        this.deliverTail(tail);
      } else {
        // The first end seen wins, as `ended()` reports it: a page that
        // navigated and then closed ended at the navigation.
        end = this.ended ?? read.end;
        this.ended = end;
      }
    } finally {
      await this.release();
    }
    return {
      events: [...events],
      end,
      ...(end === "navigated"
        ? { url: this.navigatedTo ?? this.page.url() }
        : {}),
      truncated: this.truncated,
    };
  }

  /** {@link PageTimeline.root}. */
  async root(): Promise<ElementHandle<Element> | null> {
    if (this.ended !== null || this.answered) return null;
    if (this.page.isClosed() || this.crashed) return null;
    try {
      const handle = await Promise.race([
        rootInPage(this.page, this.token),
        this.crash,
      ]);
      const element = handle.asElement();
      if (!element) await handle.dispose();
      return element;
    } catch {
      // The document went as it was asked: it holds no recording now.
      return null;
    }
  }

  /** After a failed start: stop whatever did start, and take the binding's
   *  global back off the main frame, as far as the page still answers. */
  async abandon(): Promise<void> {
    if (this.answers && !this.page.isClosed() && !this.crashed) {
      await Promise.race([
        stopInPage(this.page, this.token, this.binding),
        this.crash,
      ]).catch(() => {});
    }
    await this.release();
  }
}

/**
 * Inject the timeline recorder into `page`'s main frame and start it on
 * `options.root`. Each run of events leaves the page as its block settles,
 * so a navigation ends the recording without losing what came before it.
 *
 * Chromium only (it needs a CDP session). One recording per document: a
 * second start before `stop()` throws. Rejects, having cleaned up, if the
 * root matches nothing or the options record nothing.
 *
 * @internal Not a stability promise until the CLI and MCP surfaces ship.
 */
export async function startPageTimeline(
  page: Page,
  options: PageTimelineOptions = {},
): Promise<PageTimeline> {
  const { maxEvents } = options;
  if (
    maxEvents !== undefined &&
    !(Number.isSafeInteger(maxEvents) && maxEvents >= 0)
  ) {
    throw new TypeError(
      `startPageTimeline: maxEvents must be a whole number of events, 0 or more (received ${String(maxEvents)}).`,
    );
  }
  const client = await page.context().newCDPSession(page);
  const recording = new Recording(page, client, options);
  try {
    await recording.start();
  } catch (err) {
    await recording.abandon();
    throw err;
  }
  return {
    events: () => [...recording.streamed],
    ended: () => recording.ended,
    stop: () => (recording.result ??= recording.finish()),
    root: () => recording.root(),
    sawPart: () => recording.part,
  };
}
