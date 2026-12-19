// The timeline recorder's events and options: what a caller outside core
// reads, kept apart from the recorder that makes them.

import type { A11yInfo } from "../types.js";

import type { Level } from "./timeline-regions.js";

/**
 * Focus came to rest somewhere new for the timeline to name.
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export interface TimelineFocusEvent {
  kind: "focus";
  /**
   * The focused node as the tab order singles it out: its a11y facet, with a
   * sensitive field's choice withheld as `getTabSequence` withholds it
   * (ADR-0001), and without its value. Null when focus rests on `<body>` or
   * `<html>`, or outside the root: a `(none)` line.
   */
  stop: Omit<A11yInfo, "value"> | null;
  /** Assistive tech can't reach it: inside `aria-hidden`, `inert` or hidden
   *  content, or somewhere the tree doesn't walk at all. */
  hidden: boolean;
}

/**
 * A live region showed text it hadn't said.
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export interface TimelineAnnounceEvent {
  kind: "announce";
  /** The region's role. */
  role: string;
  /** All the text the region shows, on one line. */
  text: string;
  /** How the region announces. */
  live: Level;
  /**
   * The region arrived holding this text: it, or something around it, was
   * inserted in the block that showed it, so assistive tech met the region
   * and its text at once, with no live region already on the page around it
   * to announce the addition. Most screen readers announce only a change to
   * a region they already know. A fact, not a prediction: set for an `alert`
   * too, which is announced all the same. Absent otherwise, so an event
   * without it reads as it did before the field existed.
   */
  inserted?: true;
  /**
   * The region came into view holding this text: it was out of the
   * accessibility tree when last read (its own `hidden`, `display: none`,
   * `visibility: hidden`, `inert` or `aria-hidden`, or a container's), and
   * the block showed it, so assistive tech met the region and its text at
   * once, as with {@link inserted}, with no live region already shown around
   * it to announce the addition. Never set with `inserted`, which wins. A
   * fact, not a prediction: set for an `alert` too. Absent otherwise.
   */
  revealed?: true;
}

/**
 * A modifier held with a {@link TimelinePressEvent}'s key, in the order a
 * line prints them: `Ctrl+Alt+Shift+Meta+…`.
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export type TimelineModifier = "Ctrl" | "Alt" | "Shift" | "Meta";

/**
 * A key that types no text reached the page: a `keydown` whose key is one
 * the recorder names (`Tab`, `Escape`, an arrow, …), `Space` or `Enter`
 * where it types nothing, or a character held with `Ctrl` or `Meta` as a
 * shortcut.
 * Never a key that types a character (ADR-0001).
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export interface TimelinePressEvent {
  kind: "press";
  /** The key's name: `Tab`, `ArrowDown`, `Space`, or a shortcut's
   *  character, upper-cased (`A` for `Ctrl+A`). */
  key: string;
  /** The modifiers held with it, in {@link TimelineModifier}'s order. */
  modifiers: readonly TimelineModifier[];
}

/**
 * A `click` event reached the page, from a pointer, a key that activates
 * (`Enter` on a button) or script.
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export interface TimelineClickEvent {
  kind: "click";
  /**
   * What was clicked, named as a focus event names a stop: what the click
   * activates, the nearest element from the event's target up that takes
   * focus or is an item such as an option (a click on a button's icon names
   * the button), or else the target's own node, such as `generic` for an
   * empty `<i>`. No value, and a sensitive field's choice withheld.
   */
  target: Omit<A11yInfo, "value">;
  /** Assistive tech can't reach the element clicked. */
  hidden: boolean;
}

/**
 * Text was typed into a field: one or more `input` events on a text field
 * or an editor, with nothing else recorded between them. Names the field,
 * never the characters (ADR-0001): no `input` or `beforeinput` data, no key,
 * no clipboard content. A sensitive field (a password, a card number) gets
 * its role and name alone.
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export interface TimelineTypeEvent {
  kind: "type";
  /** The field, named as a focus event names a stop, without its value. */
  target: Omit<A11yInfo, "value">;
  /** Assistive tech can't reach the field. */
  hidden: boolean;
}

/**
 * Something the user did to the page, recorded unless
 * `{ interactions: false }`.
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export type TimelineInteractionEvent =
  TimelinePressEvent | TimelineClickEvent | TimelineTypeEvent;

/**
 * One thing a keyboard and screen-reader user met, or did, in order. The
 * field-value gates have run: no field's value, no sensitive field's chosen
 * option, and no typed character in a press, click or type event. A focus
 * event's name is read without strict mode unless `redactInput` asks for
 * it, so a name built from typed text can still hold it; a click or type
 * event's target is always read strictly. A user's `redact` patterns have not;
 * `serializeTimeline` applies them, and a caller that hands events on itself
 * must too.
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export type TimelineEvent =
  TimelineFocusEvent | TimelineAnnounceEvent | TimelineInteractionEvent;

/**
 * How `startTimeline` records.
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export interface TimelineOptions {
  /** Record focus moves. Default `true`. */
  focus?: boolean;
  /** Record live-region announcements. Default `true`. */
  announcements?: boolean;
  /**
   * Record what the user did to the page: clicks, keys that type no text,
   * and typing into a field (never what was typed). Default `true`: a line
   * the page wrote reads best beside the act that caused it.
   */
  interactions?: boolean;
  /**
   * Called with where focus starts once `startTimeline` has returned, and
   * with each run of events as the page's synchronous block settles, so a
   * caller outside the page can take them out before a navigation replaces
   * it (ADR-0002).
   */
  onEvents?: (events: readonly TimelineEvent[]) => void;
  /**
   * Called each time the recorder finds focus resting on another element
   * than at its last read, inside the root or outside it, as that block
   * settles and before a line for the move is handed to `onEvents`. For a
   * caller with something to ask of the page wherever focus goes: asked only
   * where a line is written, the asking would say that one was. It must not
   * throw: the recorder is in the middle of a block.
   */
  onFocusMove?: () => void;
  /**
   * Strict mode (ADR-0001's `redactInput`): no rich-text editor content in
   * any event, and no choice a strict tab order withholds.
   *
   * - A focused node is named as a strict tree names it, so a name that
   *   would carry what a user typed reads `[redacted]` whole. So does an
   *   option of any choice field, focused or clicked.
   * - A click or type event's target is read strictly either way, since its
   *   line sits one step from what was typed.
   * - A key that moves through a choice field, an option of one, a slider or
   *   a spinbutton prints no press line, held with `Ctrl` or not: how far it
   *   moved is the choice. For the same reason, focus moving between options
   *   of one choice field (a roving-tabindex listbox) prints one line, for
   *   the move in; the move out prints as ever. A spinbutton's `PageDown`
   *   that only scrolls the page is withheld too: strict mode errs that way.
   * - A live region's text reads `[redacted]` whole when any of it comes from
   *   inside an editor (a `contenteditable` region or a `designMode`
   *   document). Otherwise a region's own text is announced as it is, as a
   *   screen reader would speak it, even when a widget announces its active
   *   option there. Announced text never carries a field's value either way:
   *   only text nodes are read.
   *
   * Default false.
   */
  redactInput?: boolean;
}

/**
 * A running recorder, from `startTimeline`.
 *
 * @internal Read by the timeline view's surfaces (ADR-0002). Not a
 * stability promise.
 */
export interface TimelineRecording {
  /** Stop recording and return every event, in order. Later calls return
   *  the same events. */
  stop(): readonly TimelineEvent[];
}

/** `event`, and the node it names, made read-only: `stop()` and `onEvents`
 *  hand out the same events, which no reader can then change for another. */
export function freeze(event: TimelineEvent): TimelineEvent {
  const named =
    event.kind === "focus"
      ? event.stop
      : event.kind === "click" || event.kind === "type"
        ? event.target
        : null;
  if (named) {
    Object.freeze(named.states);
    Object.freeze(named.properties);
    Object.freeze(named);
  }
  if (event.kind === "press") Object.freeze(event.modifiers);
  return Object.freeze(event);
}

/** The stop of a focused element the tree doesn't walk at all: its role,
 *  and nothing assistive tech could say of it. */
export function unreached(role: string): Omit<A11yInfo, "value"> {
  return {
    role,
    name: "",
    description: "",
    states: {},
    properties: {},
    isExposedToAT: false,
  };
}

/**
 * Why `root` and `options` can't start a timeline, or null when they can.
 * A caller names itself in front of it, as `testing`'s `recordTimeline`
 * does, so the error says which call it came from.
 *
 * @internal For `startTimeline`'s callers. Not a stability promise.
 */
export function timelineProblem(
  root: unknown,
  options: Pick<
    TimelineOptions,
    "focus" | "announcements" | "interactions"
  > = {},
): string | null {
  if (typeof Element === "undefined" || !(root instanceof Element)) {
    return `expected a DOM Element, received ${root === null ? "null" : typeof root}`;
  }
  // A recorder that listens for nothing records nothing forever, whatever
  // the page does: a test that can't fail.
  // Off as the recorder reads it: any falsy value it was given, where only
  // a key left out takes its default.
  const off = (value: boolean | undefined) => value !== undefined && !value;
  if (
    off(options.focus) &&
    off(options.announcements) &&
    off(options.interactions)
  ) {
    return "{ focus: false, announcements: false, interactions: false } records nothing. Leave one of them on.";
  }
  // Its changes would never reach the document's observer. Through the
  // prototype: a `<form>`'s control named `isConnected` shadows its own.
  const isConnected = Object.getOwnPropertyDescriptor(
    Node.prototype,
    "isConnected",
  )!.get!;
  if (!isConnected.call(root)) {
    return "the root isn't in the document, so nothing it does would be seen. Attach it first.";
  }
  return null;
}
