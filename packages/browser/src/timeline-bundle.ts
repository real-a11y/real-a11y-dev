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
  withheldChoicePart,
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
   * the recording's payloads to, as JSON: `{ token, started: true }` once
   * it runs, `{ token, events }` for each run, `{ token, ended:
   * "detached" }` if the page replaced the root, and `{ token, part: true }`
   * with {@link watchPart}. Omitted, events wait for {@link stop}.
   */
  binding?: string;
  /**
   * Ask, as the recording starts and each time focus moves anywhere on the
   * page, whether the root holds part of a choice the reads withhold
   * (`withheldChoicePart`), and say so through the binding, once. Asked
   * wherever focus went, in the root or not, so the answer says how the page
   * is built and not where its chosen option is. Asked in the page, as the
   * block settles: a navigation already on its way leaves no time to ask
   * from outside. Needs `binding`.
   */
  watchPart?: boolean;
  focus?: boolean;
  announcements?: boolean;
  /** Record clicks, keys that type no text, and typing. Default true. */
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

/** The one recording in this document, on the root it started on. */
interface Active {
  token: string;
  send: ((payload: string) => void) | undefined;
  recording: TimelineRecording;
  root: Element;
  /** How many of `recording`'s events have left through `send`. */
  sent: number;
  /** Watches for the root leaving the document. */
  watch: MutationObserver;
  /** Its events, once the root left the document and it stopped. */
  final?: readonly TimelineEvent[];
  /** With `watchPart`: has the root been found to hold part of a withheld
   *  choice, and the binding told? `undefined` when nothing watches. */
  part?: boolean;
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

/**
 * Ask whether the root holds part of a withheld choice now, and say so
 * through the binding the first time it does ({@link
 * InPageTimelineOptions.watchPart}). Reads how the page is built, never
 * which option is chosen or where focus is.
 */
function askPart(rec: Active, redactInput: boolean | undefined): void {
  if (rec.part !== false) return;
  try {
    if (!withheldChoicePart(rec.root, { redactInput })) return;
  } catch {
    // Nothing to say of a page that can't be read.
    return;
  }
  rec.part = true;
  deliver(rec, { token: rec.token, part: true });
}

/**
 * The page replaced the root without a navigation (Turbo swaps `<body>` on
 * each visit; a route change remounts `<main>`): the recorder bound to the
 * old element would hear nothing again, and a `stop()` would read as a
 * quiet page. So the recording ends here, says so through the binding with
 * what it hadn't sent, and keeps its events for `stop()`.
 */
function detached(rec: Active): void {
  if (rec.final || isConnected?.call(rec.root) !== false) return;
  rec.watch.disconnect();
  const all = rec.recording.stop();
  rec.final = all;
  const tail = all.slice(rec.sent);
  if (tail.length) deliver(rec, { token: rec.token, events: tail });
  deliver(rec, { token: rec.token, ended: "detached" });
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
  const { token } = options;
  const rec = { token, send, root, sent: 0 } as Active;
  rec.recording = startTimeline(root, {
    focus: options.focus,
    announcements: options.announcements,
    interactions: options.interactions,
    redactInput: options.redactInput,
    onFocusMove: () => askPart(rec, options.redactInput),
    ...(send
      ? {
          onEvents: (events: readonly TimelineEvent[]) => {
            rec.sent += events.length;
            deliver(rec, { token, events });
          },
        }
      : {}),
  });
  rec.watch = new MutationObserver(() => detached(rec));
  rec.watch.observe(document, { childList: true, subtree: true });
  addEventListener("pagehide", onPageHide);
  active = rec;
  // Says which document took the start, on the same CDP session as the
  // navigations Node sees, and ahead of every run: `onEvents` is first
  // called after `startTimeline` returns.
  deliver(rec, { token, started: true });
  if (options.watchPart && send) {
    rec.part = false;
    askPart(rec, options.redactInput);
  }
}

/**
 * The element the recording `token` names is bound to, or `null` when this
 * document holds no such recording, or the element has left it. What to ask
 * about where a recording's root is meant: the selector it started on can
 * come to name another element, or none, while it records.
 */
export function root(token: string): Element | null {
  if (!active || active.token !== token) return null;
  return isConnected?.call(active.root) === false ? null : active.root;
}

/**
 * Stop the recording `token` names and return every event it recorded, or
 * `null` when this document holds no such recording: a navigation replaced
 * the document it started in, or it was stopped already. A recording whose
 * root left the document returns what it recorded until then.
 */
export function stop(token: string): readonly TimelineEvent[] | null {
  if (!active || active.token !== token) return null;
  const rec = active;
  active = undefined;
  rec.watch.disconnect();
  removeEventListener("pagehide", onPageHide);
  return rec.final ?? rec.recording.stop();
}
