// The Playwright adapter's `recordTimeline`: the timeline view (ADR-0002) of
// a live Chromium page. The recorder is the one jsdom's `recordTimeline`
// runs, core's `startTimeline`, injected into the page only while a timeline
// records (`@real-a11y-dev/browser`'s `startPageTimeline`, the same call the
// CLI's `timeline` command makes). It records in the page whichever tree the
// handle reads: the order of focus moves and announcements exists only
// there, so `{ tree: "native" }` records with it too. The lines are
// serialize's, and `stop()` boxes them as jsdom's `stop()` does.

import { startPageTimeline, type TimelineEnd } from "@real-a11y-dev/browser";
import { serializeTimeline } from "@real-a11y-dev/serialize";

import { boxSnapshot, type A11ySnapshotBox } from "./snapshot-box.js";
import type { RecordTimelineOptions } from "./timeline.js";

const PREFIX = "@real-a11y-dev/testing/playwright: recordTimeline:";

/** How many events a recording keeps (`startPageTimeline`'s default). */
const MAX_EVENTS = 10_000;

/** A running recorder, from the Playwright handle's `recordTimeline`. */
export interface PlaywrightTimeline {
  /**
   * Stop recording and box what was recorded, for
   * `expect(...).toMatchSnapshot()`: the same box jsdom's `stop()` returns.
   * When the page ended the recording first, by navigating, closing or
   * replacing the root, the lines it recorded until then are followed by a
   * note saying so. Later calls return the same box, or the same
   * rejection. Call it even when the test fails first (in a `finally` or
   * `afterEach`): until then the page holds the recording, and another
   * `recordTimeline` on it rejects.
   */
  stop(): Promise<A11ySnapshotBox>;
}

/** The note a box's text ends with when the page ended the recording, or
 *  `null` when `stop()` did. Without the URL a navigation went to: a
 *  committed snapshot would churn with a test server's port. */
function endNote(end: TimelineEnd, root: string): string | null {
  switch (end) {
    case "stopped":
      return null;
    case "navigated":
      return "(a navigation ended the recording; the lines above came before it)";
    case "closed":
      return "(the page closed or crashed, which ended the recording)";
    case "detached":
      return `(the page removed or replaced the recorded root (${root}) without a navigation, which ended the recording; the lines above came before it)`;
  }
}

/** The page a timeline records on: a Playwright `Page`, which a CDP session
 *  is opened on. A `Frame` has no `context()`. */
type TimelinePage = Parameters<typeof startPageTimeline>[0];

function isPage(target: unknown): target is TimelinePage {
  return (
    typeof target === "object" &&
    target !== null &&
    typeof (target as { context?: unknown }).context === "function"
  );
}

/** An error from the page or the protocol, named as this method's, with
 *  only the `page.evaluate: Error: ` Playwright puts in front taken off.
 *  Its first line; the whole error, call log included, is the `cause`. */
function failure(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  const own = message
    .replace(
      /^(?:page|frame|browserContext|cDPSession|CDPSession)\.\w+: (?:Error: )?/,
      "",
    )
    .split("\n")[0]!;
  return new Error(`${PREFIX} ${own}`, { cause: err });
}

/**
 * Start recording on `root`, a CSS selector, in `target`'s main frame.
 * Rejects, having recorded nothing, on a `Frame`, a browser with no CDP, a
 * root that matches nothing, options that record nothing, or a page that is
 * recording a timeline already.
 */
export async function recordPageTimeline(
  target: unknown,
  root: string,
  options: RecordTimelineOptions,
  redactInput: boolean,
): Promise<PlaywrightTimeline> {
  const { focus, announcements, interactions, redact } = options;
  if (typeof root !== "string") {
    throw new TypeError(
      `${PREFIX} the root must be a CSS selector string, such as "main" (received ${root === null ? "null" : typeof root}).`,
    );
  }
  // Off as the page's recorder reads it: any falsy value, where only a key
  // left out takes its default.
  const off = (value: boolean | undefined) => value !== undefined && !value;
  if (off(focus) && off(announcements) && off(interactions)) {
    throw new TypeError(
      `${PREFIX} { focus: false, announcements: false, interactions: false } records nothing. Leave one of them on.`,
    );
  }
  if (!isPage(target)) {
    throw new TypeError(
      `${PREFIX} it records a Page's main frame, and this handle was attached to a Frame. Attach to the page instead, and pass the root as a selector.`,
    );
  }
  let timeline: Awaited<ReturnType<typeof startPageTimeline>>;
  try {
    timeline = await startPageTimeline(target, {
      root,
      focus,
      announcements,
      interactions,
      redactInput,
      maxEvents: MAX_EVENTS,
    });
  } catch (err) {
    throw failure(err);
  }
  let box: Promise<A11ySnapshotBox> | undefined;
  return {
    stop: () =>
      (box ??= timeline.stop().then(
        ({ events, end, truncated }) => {
          const notes = [
            endNote(end, root),
            truncated
              ? `(the recording kept its first ${MAX_EVENTS} events and dropped the rest)`
              : null,
          ].filter((note): note is string => note !== null);
          return boxSnapshot(
            [serializeTimeline(events, { redact }), ...notes].join("\n"),
          );
        },
        (err: unknown) => {
          throw failure(err);
        },
      )),
  };
}
