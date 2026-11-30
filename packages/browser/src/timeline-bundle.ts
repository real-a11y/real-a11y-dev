/**
 * IIFE timeline-bundle entry, compiled to `dist/timeline-bundle.iife.global.js`
 * and set as `window.__realA11yTimeline__`.
 *
 * The timeline view's recorder (ADR-0002), packaged to be injected into a
 * page only while a timeline records. It is NOT in the page bundle: there it
 * would add about 6.4 kB gzipped to every audited page for a view most calls
 * never use. It carries its own copy of `core`, so a page that has both
 * bundles holds two copies of it, which `realmSingleton` allows.
 *
 * Node never calls this directly: `startPageTimeline` in `timeline.ts`
 * injects it, starts it on a root, and takes each run of events out through
 * a CDP binding as its block settles, so a navigation keeps what came
 * before.
 *
 * Every export is a **published surface**, as the page bundle's are: a
 * caller can evaluate the IIFE and call `__realA11yTimeline__.start` itself.
 * `timeline-bundle.test.ts` pins the list against its consumers.
 */

import {
  startTimeline,
  type TimelineEvent,
  type TimelineRecording,
} from "@real-a11y-dev/core";

/** How {@link start} records. Plain data, so it crosses `page.evaluate`. */
export interface InPageTimelineOptions {
  /** CSS selector for the root. `"body"` falls back to `document.body`. */
  selector: string;
  /** Names the recording, so {@link stop} and each payload can be told apart
   *  from another caller's. */
  token: string;
  /**
   * A global function, such as one `Runtime.addBinding` installs, to hand
   * each run of events to, as the JSON of `{ token, events }`. Omitted,
   * events wait for {@link stop}.
   */
  binding?: string;
  focus?: boolean;
  announcements?: boolean;
  /** Record clicks, keys that type no text, and typing. Default false. */
  interactions?: boolean;
  /** Strict mode (ADR-0001), for focus names and editor text. */
  redactInput?: boolean;
}

// Captured as the bundle loads, so a page that later patches them can't
// reach a payload through them (`toJSON` is never asked for at all).
const stringify = JSON.stringify;
const keysOf = Object.keys;
const isArray = Array.isArray;
const isConnected = Object.getOwnPropertyDescriptor(
  Node.prototype,
  "isConnected",
)?.get as ((this: Node) => boolean) | undefined;

/**
 * `value` as JSON, written out by hand. `JSON.stringify` asks every object
 * and array for a `toJSON`, and a page's own `Array.prototype.toJSON` (old
 * Prototype.js returns a string) would turn every run into a string, or
 * throw out of the recorder. An event holds only primitives, plain objects
 * and arrays; a primitive is never asked for `toJSON`.
 */
function encode(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return stringify(value) ?? "null";
  }
  let out = "";
  if (isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      out += (i ? "," : "") + encode(value[i]);
    }
    return `[${out}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = keysOf(record);
  for (let i = 0; i < keys.length; i++) {
    const item = record[keys[i]!];
    if (item === undefined || typeof item === "function") continue;
    out += `${out ? "," : ""}${stringify(keys[i])}:${encode(item)}`;
  }
  return `{${out}}`;
}

/** One recording in this document: what its earlier roots recorded, and
 *  the recorder on the root the selector matches now. */
interface Active {
  token: string;
  options: InPageTimelineOptions;
  send: ((payload: string) => void) | undefined;
  /** Events of the roots the page replaced. */
  earlier: TimelineEvent[];
  root: Element | null;
  recording: TimelineRecording | null;
  /** How many of `recording`'s events have left through `send`. */
  sent: number;
  watch: MutationObserver;
}

/** The one recording in this document. */
let active: Active | undefined;

/**
 * The root `selector` names. Through `Document.prototype`, not `document`:
 * `Document` has [LegacyOverrideBuiltIns], so `<img name="querySelector">`
 * would be `document.querySelector` (as `BrowserSession.call` explains).
 */
function resolveRoot(selector: string): Element {
  const root = findRoot(selector);
  if (root) return root;
  throw new Error(
    `root selector "${selector}" matched no element on the page.`,
  );
}

/** The root `selector` names now, or null; throws on an invalid one. */
function findRoot(selector: string): Element | null {
  const docProto = Document.prototype;
  let root: Element | null;
  try {
    root = docProto.querySelector.call(document, selector);
  } catch {
    throw new Error(`Invalid root selector: "${selector}".`);
  }
  if (root) return root;
  const body = Object.getOwnPropertyDescriptor(docProto, "body")?.get?.call(
    document,
  ) as HTMLElement | null | undefined;
  return selector === "body" && body ? body : null;
}

/** Hand `payload` to the binding. Never throws into the page. */
function deliver(rec: Active, payload: unknown): void {
  try {
    rec.send?.(encode(payload));
  } catch {
    // The page's to break; the recording goes on.
  }
}

/** Start a recorder on `root` for `rec`. */
function record(rec: Active, root: Element): void {
  rec.root = root;
  rec.sent = 0;
  const { options, token } = rec;
  rec.recording = startTimeline(root, {
    focus: options.focus,
    announcements: options.announcements,
    interactions: options.interactions,
    redactInput: options.redactInput,
    ...(rec.send
      ? {
          onEvents: (events: readonly TimelineEvent[]) => {
            rec.sent += events.length;
            deliver(rec, { token, events });
          },
        }
      : {}),
  });
}

/** Stop `rec`'s recorder, sending what it hadn't sent, and keep its events. */
function retire(rec: Active): void {
  const all = rec.recording?.stop() ?? [];
  const tail = all.slice(rec.sent);
  if (tail.length) deliver(rec, { token: rec.token, events: tail });
  for (let i = 0; i < all.length; i++) rec.earlier.push(all[i]!);
  rec.recording = null;
  rec.root = null;
}

/**
 * The page replaced the root without a navigation (Turbo swaps `<body>` on
 * each visit; a route change remounts `<main>`): the recorder bound to the
 * old element would hear nothing again. So the recording follows the
 * selector to whatever it matches now, and waits while it matches nothing.
 */
function follow(rec: Active): void {
  if (rec.root && isConnected?.call(rec.root) !== false) return;
  if (rec.recording) retire(rec);
  const root = findRoot(rec.options.selector);
  if (root) record(rec, root);
}

/** Leaving the document stops the recording, so one restored from the
 *  back/forward cache is not left running with no owner. */
function onPageHide(): void {
  if (active) stop(active.token);
}

/**
 * Start recording on the root `options.selector` names. One recording per
 * document: starting a second throws until the first is stopped.
 */
export function start(options: InPageTimelineOptions): void {
  if (active) {
    throw new Error(
      "A timeline is already recording on this page. Stop it first.",
    );
  }
  const root = resolveRoot(options.selector);
  // Read once, now: a page that replaces or deletes the global later can't
  // take the events' way out from under a running recording.
  const send = options.binding
    ? ((globalThis as Record<string, unknown>)[options.binding] as
        ((payload: string) => void) | undefined)
    : undefined;
  if (options.binding && typeof send !== "function") {
    throw new Error(
      `The timeline's binding "${options.binding}" is not on the page.`,
    );
  }
  const rec: Active = {
    token: options.token,
    options,
    send,
    earlier: [],
    root: null,
    recording: null,
    sent: 0,
    watch: new MutationObserver(() => follow(rec)),
  };
  record(rec, root);
  rec.watch.observe(document, { childList: true, subtree: true });
  addEventListener("pagehide", onPageHide);
  active = rec;
  // Says which document took the start, on the same CDP session as the
  // navigations Node sees, and ahead of every run: `onEvents` is first
  // called after `startTimeline` returns.
  deliver(rec, { token: rec.token, started: true });
}

/**
 * Stop the recording `token` names and return every event it recorded,
 * across every root the page put in place, or `null` when this document
 * holds no such recording: a navigation replaced the document it started
 * in, or it was stopped already.
 */
export function stop(token: string): readonly TimelineEvent[] | null {
  if (!active || active.token !== token) return null;
  const rec = active;
  active = undefined;
  rec.watch.disconnect();
  removeEventListener("pagehide", onPageHide);
  const last = rec.recording?.stop() ?? [];
  const all = rec.earlier;
  for (let i = 0; i < last.length; i++) all.push(last[i]!);
  return all;
}
