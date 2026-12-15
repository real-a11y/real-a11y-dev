import type { TimelineEvent } from "@real-a11y-dev/core";
import { describe, expect, it } from "vitest";

import {
  readTimelineLine,
  timelineParts,
  type TimelineParts,
} from "./timeline-parts.js";
import { serializeTimeline } from "./timeline.js";

/**
 * A view styles a timeline line's parts: each must be a slice of the line,
 * in order, so the row says what the line says. A line that can't be read
 * that way is shown whole.
 */

/** One event's line, as `serializeTimeline` writes it. */
const timelineLine = (event: TimelineEvent) => serializeTimeline([event]);

const stop = (role: string, name: string, states = {}) => ({
  role,
  name,
  description: "",
  states,
  properties: {},
  isExposedToAT: true,
});

/** The line the parts read as, set back in `serializeTimeline`'s columns:
 *  the text a row's spans hold. */
function rowText(parts: TimelineParts): string {
  const name = parts.name === undefined ? "" : ` "${parts.name}"`;
  const block = parts.tokens.length ? ` {${parts.tokens.join(", ")}}` : "";
  const body =
    parts.rest ??
    `${parts.role}${name}${block}${parts.hidden ? " [hidden]" : ""}`;
  return `${parts.kind.padEnd(10)}${body}`;
}

const parts = (event: TimelineEvent) =>
  timelineParts(event, timelineLine(event));

const EVENTS: Record<string, TimelineEvent> = {
  named: { kind: "focus", stop: stop("button", "Delete draft"), hidden: false },
  unnamed: { kind: "focus", stop: stop("generic", ""), hidden: false },
  states: {
    kind: "focus",
    stop: stop("checkbox", "Remember me", { checked: false }),
    hidden: false,
  },
  hidden: {
    kind: "focus",
    stop: stop("button", "Close", { expanded: true }),
    hidden: true,
  },
  none: { kind: "focus", stop: null, hidden: false },
  announce: {
    kind: "announce",
    role: "status",
    text: "Draft deleted.",
    live: "polite",
  },
  flags: {
    kind: "announce",
    role: "generic",
    text: "Suggestions updated",
    live: "assertive",
    inserted: true,
  },
  silent: { kind: "announce", role: "status", text: "", live: "polite" },
  braces: {
    kind: "focus",
    stop: stop("link", 'Say "hi" {now}'),
    hidden: false,
  },
  click: { kind: "click", target: stop("button", "Save"), hidden: false },
  press: { kind: "press", key: "Tab", modifiers: ["Shift"] },
};

describe("timelineParts", () => {
  it.each(Object.entries(EVENTS))(
    "reads the %s line as slices of itself",
    (_, event) => {
      expect(rowText(parts(event))).toBe(timelineLine(event));
    },
  );

  it("parts a focus line into role, name and states", () => {
    expect(parts(EVENTS.states!)).toEqual({
      kind: "focus",
      role: "checkbox",
      name: "Remember me",
      tokens: ["checked=false"],
      hidden: false,
    });
    // A node with no name prints none, not `""`.
    expect(parts(EVENTS.unnamed!)).toEqual({
      kind: "focus",
      role: "generic",
      tokens: [],
      hidden: false,
    });
  });

  it("keeps `[hidden]` apart from the states before it", () => {
    expect(parts(EVENTS.hidden!)).toMatchObject({
      role: "button",
      name: "Close",
      tokens: ["expanded"],
      hidden: true,
    });
  });

  it("parts an announce line into role, text and its flags", () => {
    expect(parts(EVENTS.flags!)).toEqual({
      kind: "announce",
      role: "generic",
      name: "Suggestions updated",
      tokens: ["live=assertive", "inserted"],
      hidden: false,
    });
    // An announcement's text is quoted even when empty.
    expect(parts(EVENTS.silent!)).toMatchObject({ name: "", tokens: [] });
  });

  it("reads a name's own braces and quotes as the name", () => {
    expect(parts(EVENTS.braces!)).toMatchObject({
      name: 'Say "hi" {now}',
      tokens: [],
    });
  });

  it("shows `(none)`, a key press, and a kind it doesn't know whole", () => {
    expect(parts(EVENTS.none!)).toEqual({
      kind: "focus",
      tokens: [],
      hidden: false,
      rest: "(none)",
    });
    expect(parts(EVENTS.press!)).toMatchObject({
      kind: "press",
      rest: "Shift+Tab",
    });
    // The extension's line for a kind its serializer can't write.
    const later = { kind: "scroll" } as unknown as TimelineEvent;
    expect(
      timelineParts(later, "scroll    (not shown in this version)"),
    ).toMatchObject({
      kind: "scroll",
      rest: "(not shown in this version)",
    });
  });

  it("shows a line whole when it isn't the one its event would print", () => {
    // Say a redaction ran over the name: the parts would no longer be
    // slices of what Copy pastes, so none is read.
    expect(
      timelineParts(EVENTS.named!, 'focus     button "[redacted]"'),
    ).toEqual({
      kind: "focus",
      tokens: [],
      hidden: false,
      rest: 'button "[redacted]"',
    });
  });
});

describe("readTimelineLine", () => {
  const marks = (event: TimelineEvent) =>
    readTimelineLine(event, timelineLine(event)).marks;

  it("marks what a tester should not miss, in the key's order", () => {
    expect(marks(EVENTS.none!)).toEqual(["none"]);
    expect(marks(EVENTS.hidden!)).toEqual(["hidden"]);
    expect(marks(EVENTS.flags!)).toEqual(["inserted", "assertive"]);
    expect(
      marks({
        kind: "announce",
        role: "status",
        text: "Saved.",
        live: "assertive",
        revealed: true,
      }),
    ).toEqual(["revealed", "assertive"]);
    expect(marks(EVENTS.named!)).toEqual([]);
    expect(marks(EVENTS.press!)).toEqual([]);
  });

  it("marks an alert assertive, though its line prints no live=assertive", () => {
    const alert: TimelineEvent = {
      kind: "announce",
      role: "alert",
      text: "Couldn't save",
      live: "assertive",
    };
    const reading = readTimelineLine(alert, timelineLine(alert));
    expect(reading.parts.tokens).toEqual([]);
    expect(reading.marks).toEqual(["assertive"]);
  });

  it("reads the parts timelineParts reads", () => {
    expect(
      readTimelineLine(EVENTS.states!, timelineLine(EVENTS.states!)).parts,
    ).toEqual(parts(EVENTS.states!));
  });
});
