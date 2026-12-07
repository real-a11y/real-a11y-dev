/**
 * A TIMELINE line in the parts its row styles: the kind, then the role, the
 * quoted name or announced text, the `{…}` block's tokens and the `[hidden]`
 * marker, each there only when the line has it. Every part is a slice of the
 * line's own text, in order, so a row says exactly what Copy pastes, only
 * styled; a line this can't read that way is shown whole, as `rest`.
 */

import type { A11yInfo, TimelineEvent } from "@real-a11y-dev/core";
import { splitStatesBlock, statesTokens } from "@real-a11y-dev/serialize";

/** @internal Extension-only. Not a stability promise. */
export interface TimelineParts {
  /** The event's kind, which the line starts with. */
  kind: string;
  /** The role of the node the line names, or of the region that spoke. */
  role?: string;
  /** The node's name, or the region's text, without its quotes. Absent when
   *  the line prints none: a node with no name. */
  name?: string;
  /** The `{…}` block's tokens: a stop's states, an announcement's
   *  `live=…` and `inserted`. */
  tokens: readonly string[];
  /** The line ends in `[hidden]`: assistive tech can't reach the node. */
  hidden: boolean;
  /** What follows the kind, for a line read no further: `(none)`, a key
   *  press, a kind this panel doesn't know. */
  rest?: string;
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
 * `timelineLine` wrote it for `event`.
 *
 * @internal Extension-only. Not a stability promise.
 */
export function timelineParts(
  event: TimelineEvent,
  text: string,
): TimelineParts {
  const kind = String((event as { kind: unknown }).kind);
  const prefix = kind.padEnd(KIND_WIDTH);
  // Every line `timelineLine` writes starts with its kind's column.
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
