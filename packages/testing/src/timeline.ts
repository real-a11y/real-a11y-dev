// A timeline of what a keyboard and screen-reader user meets during an
// interaction: where focus goes, and what live regions announce, in order.
// `capture()` + `a11yDiff()` see the page at two moments; this records what
// happens between them. The recorder is core's and the lines serialize's,
// as on every surface (ADR-0002); this boxes them for a snapshot.

import {
  realmSingleton,
  startTimeline,
  timelineProblem,
} from "@real-a11y-dev/core";
import { serializeTimeline } from "@real-a11y-dev/serialize";

import { boxSnapshot, type A11ySnapshotBox } from "./snapshot-box.js";

export interface RecordTimelineOptions {
  /**
   * Redact matching substrings from the names lines print and from announced
   * text, as the other snapshots redact names.
   */
  redact?: RegExp[];
  /** Record focus moves. Default `true`. */
  focus?: boolean;
  /** Record live-region announcements. Default `true`. */
  announcements?: boolean;
  /**
   * Record what the user did, too: `press` for a key that types no text,
   * `click` for a click the page received, and `type` for typing into a
   * field, which names the field and never what was typed. Default `true`;
   * pass `false` for a timeline of what the page did alone, which doesn't
   * change when a test switches how it drives the page (a click for an
   * `Enter`).
   */
  interactions?: boolean;
}

/**
 * The recorders still running, each as the function that stops it, for
 * {@link stopAllTimelines}. One set per realm rather than per module: this
 * package ships an ESM and a CJS build, and an app can hold two versions,
 * each with its own copy of this file, and one `afterEach` has to reach the
 * recorders every copy started.
 */
type RunningTimelines = Set<() => void>;
const RUNNING_TIMELINES_SHAPE = "set-of-stop-functions@1";

function runningTimelines(): RunningTimelines {
  return realmSingleton<RunningTimelines>(
    "testing.running-timelines",
    RUNNING_TIMELINES_SHAPE,
    () => new Set(),
  );
}

/** A running recorder, from {@link recordTimeline}. */
export interface A11yTimeline {
  /**
   * Stop recording and box what was recorded, for
   * `expect(...).toMatchSnapshot()`. Later calls return the same box.
   */
  stop(): A11ySnapshotBox;
}

/**
 * Record what a keyboard and screen-reader user meets from now on, in order:
 * where focus goes, and what live regions announce. Start it before the
 * interaction, wait for the page's last change, then box the result with
 * `stop()`:
 *
 * ```ts
 * const timeline = recordTimeline(document.body);
 * await user.click(screen.getByRole("button", { name: "Delete draft" }));
 * await screen.findByText("Draft deleted.");
 * expect(timeline.stop()).toMatchInlineSnapshot(`
 *   focus     button "Delete draft"
 *   announce  status "Deleting…"
 *   focus     (none)
 *   focus     button "New draft"
 *   announce  status "Draft deleted."
 * `);
 * ```
 *
 * - A **focus** line names the focused node as a tab stop prints it,
 *   `role "name" {states}`, with `[hidden]` when assistive tech can't reach
 *   it. `(none)` means focus rests on `<body>` or `<html>`, or outside the
 *   root. The first line is where focus starts, unless it starts on nothing.
 *   (In the example, React renders the status after the handler's `focus()`
 *   has run, so focus lands first.)
 * - An **announce** line is the text a live region gains: an element with
 *   `aria-live="polite"` or `"assertive"`, or a `status` (an `<output>` too),
 *   `alert` or `log`. It names the region's role, and `{live=…}` when
 *   `aria-live` sets a politeness the role doesn't imply. It ends in
 *   `{inserted}` when the region arrived holding its text, inserted with it
 *   in one synchronous run (`{live=polite, inserted}` with both): most
 *   screen readers don't announce such a region, so write the message into
 *   one already on the page. An `alert`, announced on arrival with what it
 *   holds, prints no flag, nor does a region inside one, nor a region added
 *   to a live container already on the page, which announces it. It ends
 *   in `{revealed}` instead when the region came into view holding its
 *   text, shown in that run from `hidden`, `display: none`,
 *   `visibility: hidden`, `inert` or `aria-hidden`, its own or a
 *   container's, by the same rules: keep the empty region in the
 *   accessibility tree, and write into it. Only text nodes are
 *   read: an image's `alt` or an `aria-label` inside the region isn't. A
 *   region emptied prints nothing, and so does the same text set again;
 *   emptied, removed or hidden first, by itself or a container, it prints
 *   again. One hidden by `aria-hidden` or `inert` above it keeps its text,
 *   and one switched to `aria-live="off"` takes in what it shows silently.
 * - Unless `{ interactions: false }`, a **press** line is a key that types no
 *   text (`press     Shift+Tab`), a **click** line a `click` event the page
 *   received, named as a focus line names its node, and a **type** line
 *   typing into a field (`type      textbox "Email"`): one line however many
 *   keystrokes, naming the field and never the characters.
 * - Lines follow the order the page made its changes. What one synchronous
 *   run of the page's code does is read once: text set and cleared in it, or
 *   focus passing through an element, prints nothing. Anything an `await`
 *   separates is read separately, even an `await` of a resolved promise.
 *
 * Only what the root holds is recorded, so pass `document.body` to hear the
 * whole page; a root not in the document throws. Changes inside a shadow
 * root aren't seen as they happen: a `MutationObserver` doesn't reach them.
 * Call `stop()` even when a test fails first, or the recorder keeps
 * listening: in a `finally`, or with {@link stopAllTimelines} in an
 * `afterEach`.
 */
export function recordTimeline(
  root: Element,
  options: RecordTimelineOptions = {},
): A11yTimeline {
  const { focus, announcements, interactions, redact } = options;
  const problem = timelineProblem(root, { focus, announcements, interactions });
  if (problem) throw new TypeError(`recordTimeline: ${problem}`);
  const recording = startTimeline(root, { focus, announcements, interactions });
  const running = runningTimelines();
  const halt = (): void => {
    running.delete(halt);
    recording.stop();
  };
  running.add(halt);
  let box: A11ySnapshotBox | undefined;
  return {
    stop: () => {
      running.delete(halt);
      return (box ??= boxSnapshot(
        serializeTimeline(recording.stop(), { redact }),
      ));
    },
  };
}

/**
 * Stop every {@link recordTimeline} recorder still running, and return how
 * many there were. For an `afterEach`, so a test that throws before its own
 * `stop()` doesn't leave a recorder listening to the document:
 *
 * ```ts
 * afterEach(() => {
 *   stopAllTimelines();
 * });
 * ```
 *
 * A recorder stopped this way keeps what it recorded until then: its own
 * `stop()` still returns that box. The count lets a suite check that every
 * test stopped its own: `expect(stopAllTimelines()).toBe(0)`.
 *
 * It reaches every recorder `recordTimeline` started in this realm, through
 * either build of the package (ESM or CJS), and through another copy of a
 * version that has `stopAllTimelines` too. An older copy's recorders aren't
 * registered, and the Playwright adapter's `recordTimeline` runs in the page
 * and ends with it. Under concurrent tests (`test.concurrent`) it also stops
 * the recorders of tests still running beside the one that calls it: stop
 * those in a `finally` instead. When a recorder throws as it stops, possibly
 * one an earlier test left running, the rest are still stopped and every
 * one is detached, and the first error is thrown after them.
 */
export function stopAllTimelines(): number {
  const running = runningTimelines();
  const halts = [...running];
  let failed = false;
  let error: unknown;
  for (const halt of halts) {
    try {
      halt();
    } catch (thrown) {
      if (!failed) error = thrown;
      failed = true;
    }
  }
  if (failed) throw error;
  return halts.length;
}
