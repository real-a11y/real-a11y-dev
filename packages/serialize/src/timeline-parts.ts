/**
 * A timeline line read back for a view to style: the parts its row shows,
 * and the marks it carries. The reader of `serializeTimeline`'s lines, as
 * `states-block.ts` is of the `{…}` block, so every view that styles a line
 * (the extension's TIMELINE view, the Storybook addon's Semantic Timeline
 * panel) reads it one way.
 *
 * The parts are the kind, then the role, the quoted name or announced text,
 * the `{…}` block's tokens and the `[hidden]` marker, each there only when
 * the line has it. Every part is a slice of the line's own text, in order,
 * checked against the event it was written from, so a row says exactly what
 * the line says, only styled; a line this can't read that way is shown
 * whole, as `rest`.
 */

import type { A11yInfo, TimelineEvent } from "@real-a11y-dev/core";

import { splitStatesBlock, statesTokens } from "./states-block.js";

/** @internal For the views that show timeline lines. Not a stability promise. */
export interface TimelineParts {
  /** The event's kind, which the line starts with. */
  kind: string;
  /** The role of the node the line names, or of the region that spoke. */
  role?: string;
  /** The node's name, or the region's text, without its quotes. Absent when
   *  the line prints none: a node with no name. */
  name?: string;
  /** The `{…}` block's tokens: a stop's states, an announcement's
   *  `live=…`, `inserted` and `revealed`. */
  tokens: readonly string[];
  /** The line ends in `[hidden]`: assistive tech can't reach the node. */
  hidden: boolean;
  /** What follows the kind, for a line read no further: `(none)`, a key
   *  press, a kind this reader doesn't know. */
  rest?: string;
}

/**
 * What a line can be marked for: something a tester should not miss. In the
 * order a view's key lists them.
 *
 * - `none`: focus went to the page itself, or nowhere: a screen reader names
 *   nothing.
 * - `hidden`: focus went somewhere assistive tech can't reach.
 * - `inserted`: a region arrived holding its text, which most screen readers
 *   don't announce.
 * - `revealed`: a region came into view holding its text, shown from
 *   hidden, which most screen readers don't announce either.
 * - `assertive`: an announcement interrupts. An `alert`'s line prints no
 *   `live=assertive`, the level its role implies, but it is marked.
 *
 * @internal For the views that show timeline lines. Not a stability promise.
 */
export const TIMELINE_MARKS = [
  "none",
  "hidden",
  "inserted",
  "revealed",
  "assertive",
] as const;

/** @internal For the views that show timeline lines. Not a stability promise. */
export type TimelineMark = (typeof TIMELINE_MARKS)[number];

/** A line read back: its parts, and its marks in `TIMELINE_MARKS` order.
 *  Every field is plain data, safe to send over a channel; none says more
 *  than the line prints.
 *
 * @internal For the views that show timeline lines. Not a stability promise.
 */
export interface TimelineReading {
  parts: TimelineParts;
  marks: readonly TimelineMark[];
}

/** A line's kind column: `serializeTimeline` pads the kind to ten. */
const KIND_WIDTH = 10;
const HIDDEN = " [hidden]";

/** What a line names: a node, or the region that spoke. `quoted` for an
 *  announcement, whose text is quoted even when empty. */
type Named = Pick<A11yInfo, "role" | "name"> & {
  hidden: boolean;
  quoted?: boolean;
};

/**
 * `body` read as `role "name" {tokens}`, with `[hidden]` after it when
 * `hidden`, or null when it isn't exactly that.
 */
function namedParts(
  kind: string,
  { role, name, hidden, quoted = false }: Named,
  body: string,
): TimelineParts | null {
  let rest = body;
  if (hidden) {
    if (!rest.endsWith(HIDDEN)) return null;
    rest = rest.slice(0, -HIDDEN.length);
  }
  const { line, block } = splitStatesBlock(rest);
  const withName = quoted || name !== "";
  if (line !== (withName ? `${role} "${name}"` : role)) return null;
  return {
    kind,
    role,
    ...(withName ? { name } : {}),
    tokens: block === undefined ? [] : statesTokens(block),
    hidden,
  };
}

/** The parts `body` reads as for `event`, or null when it reads as none. */
function partsOf(
  kind: string,
  event: TimelineEvent,
  body: string,
): TimelineParts | null {
  switch (event.kind) {
    case "focus":
      return event.stop
        ? namedParts(kind, { ...event.stop, hidden: event.hidden }, body)
        : null;
    case "click":
    case "type":
      return namedParts(kind, { ...event.target, hidden: event.hidden }, body);
    case "announce": {
      const { role, text: name } = event;
      return namedParts(
        kind,
        { role, name, hidden: false, quoted: true },
        body,
      );
    }
    default:
      return null;
  }
}

/**
 * A line's parts, for its row to style. `text` is the line as
 * `serializeTimeline` wrote it for `event`.
 *
 * @internal For the views that show timeline lines. Not a stability promise.
 */
export function timelineParts(
  event: TimelineEvent,
  text: string,
): TimelineParts {
  const kind = String((event as { kind: unknown }).kind);
  const prefix = kind.padEnd(KIND_WIDTH);
  // Every line `serializeTimeline` writes starts with its kind's column.
  const body = text.startsWith(prefix) ? text.slice(prefix.length) : text;
  return (
    partsOf(kind, event, body) ?? {
      kind,
      tokens: [],
      hidden: false,
      rest: body,
    }
  );
}

/**
 * A line read back: the parts its row styles, and what it is marked for.
 * `text` is the line as `serializeTimeline` wrote it for `event`.
 *
 * @internal For the views that show timeline lines. Not a stability promise.
 */
export function readTimelineLine(
  event: TimelineEvent,
  text: string,
): TimelineReading {
  const parts = timelineParts(event, text);
  const has: Record<TimelineMark, boolean> = {
    none: event.kind === "focus" && event.stop === null,
    hidden: parts.hidden,
    inserted: parts.tokens.includes("inserted"),
    revealed: parts.tokens.includes("revealed"),
    assertive: event.kind === "announce" && event.live === "assertive",
  };
  return { parts, marks: TIMELINE_MARKS.filter((mark) => has[mark]) };
}
