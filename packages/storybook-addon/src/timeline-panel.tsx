/**
 * The Semantic Timeline panel: what a keyboard or screen-reader user met while
 * the story's play function ran — focus moves, live-region announcements and
 * the play function's own clicks, keys and typing — in the order the page
 * made them. The preview records it (`preview-timeline.ts`); this shows it.
 * Below that run, in a section of its own, what you then do to the story
 * yourself, recorded while the panel is shown.
 *
 * Its rows are the extension's TIMELINE view's (`TimelineList`, and the
 * stylesheet the build inlines), rendered with Preact in a shadow root as
 * the tree panel is: a mark on a rail for each line, its shape the line's
 * kind, then the line, styled from the reading the preview sends with it.
 * The recorder and the line format stay in the preview.
 */
import {
  plainTimelineReading,
  TimelineLegend,
  TimelineList,
  type TimelineRow,
} from "@real-a11y-dev/semantic-navigator-ui";
import type { TimelineReading } from "@real-a11y-dev/serialize";
import { h, render } from "preact";
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { addons } from "storybook/manager-api";

import {
  EVENTS,
  type LiveTimelinePayload,
  type TimelinePayload,
  type TimelineStatus,
} from "./constants.js";
import { shadowHost } from "./shadow-host.js";
import { useShown } from "./use-shown.js";

/** What the panel says of each status, above the lines. */
export const STATUS_TEXT: Record<TimelineStatus, string> = {
  idle: "No play function has run for this story. When one runs, the focus moves, announcements and interactions it causes are listed here.",
  recording: "Recording the play function…",
  played: "The play function finished.",
  errored: "The play function threw. The timeline runs up to the error.",
  aborted: "The play function was stopped before it finished.",
};

/** What the status says while it records what you do. */
export const LIVE_TEXT = "Recording what you do on the story…";

/** How a play function's run ended, beside its section's heading. */
const PLAY_NOTE: Record<TimelineStatus, string> = {
  idle: "",
  recording: "recording",
  played: "finished",
  errored: "threw: the lines run up to the error",
  aborted: "stopped before it finished",
};

/** Each kind of line, before there is one. */
const LEGEND = [
  { kind: "focus", meaning: "focus came to rest on something" },
  { kind: "announce", meaning: "a live region said something new" },
  { kind: "click", meaning: "the play function clicked something" },
  { kind: "type", meaning: "the play function typed into a field" },
  { kind: "press", meaning: "the play function pressed a key" },
];

/** Each kind of line, before you have done anything. */
const LIVE_LEGEND = [
  { kind: "focus", meaning: "focus came to rest on something" },
  { kind: "announce", meaning: "a live region said something new" },
  { kind: "click", meaning: "you clicked something" },
  { kind: "type", meaning: "you typed into a field, never what" },
  { kind: "press", meaning: "you pressed a key that types nothing" },
];

/**
 * The two sections, stacked: the play function's run takes the room its
 * lines need, up to two fifths of the panel, and what you did the rest. Each
 * scrolls on its own. The addon's own: the shared stylesheet lays out one
 * list.
 */
const SECTION_CSS = `
.sn-sb-section { display: flex; flex-direction: column; min-height: 0; }
.sn-sb-section--play { flex: 0 1 auto; max-height: 40%; }
.sn-sb-section--play .sn-timeline-lines { flex: 0 1 auto; }
.sn-sb-section--live { flex: 1 1 0; }
.sn-sb-section + .sn-sb-section { border-top: 1px solid var(--sn-border); }
.sn-sb-section-head {
  display: flex; gap: 6px; align-items: baseline; margin: 0;
  padding: 6px 12px 2px; font: 600 11px/16px var(--sn-font);
  color: var(--sn-text);
}
.sn-sb-section-note { font-weight: 400; color: var(--sn-text-muted); }
.sn-sb-section-note[data-note] { color: var(--sn-tl-warn); }
`;

/** What you did, as the panel holds it: the lines so far, and each one's
 *  reading where the preview sent one. */
export interface LiveTimeline {
  storyId: string | null;
  recording: boolean;
  lines: string[];
  readings: (TimelineReading | undefined)[];
}

/**
 * `live` with `payload` taken in: its first `payload.start` lines kept and
 * the payload's appended. Null when the payload starts past what `live` has,
 * or continues another story's lines: something was missed, and the panel
 * asks for them all again.
 */
export function takeLive(
  live: LiveTimeline | null,
  payload: LiveTimelinePayload,
): LiveTimeline | null {
  const kept =
    payload.start === 0
      ? null
      : live &&
          live.storyId === payload.storyId &&
          live.lines.length >= payload.start
        ? live
        : undefined;
  if (kept === undefined) return null;
  const readings =
    payload.readings?.length === payload.lines.length
      ? payload.readings
      : payload.lines.map(() => undefined);
  return {
    storyId: payload.storyId,
    recording: payload.recording,
    lines: [...(kept?.lines.slice(0, payload.start) ?? []), ...payload.lines],
    readings: [...(kept?.readings.slice(0, payload.start) ?? []), ...readings],
  };
}

/** What you did as rows: each styled from its reading, or shown whole. */
function liveRows({ lines, readings }: LiveTimeline): TimelineRow[] {
  return lines.map((line, index) => ({
    key: index,
    reading: readings[index] ?? plainTimelineReading(line),
  }));
}

/**
 * The payload's lines as rows: each styled from its reading, or shown whole
 * when the preview sent none to match (one older than this manager).
 */
export function timelineRows({
  lines,
  readings,
}: Pick<TimelinePayload, "lines" | "readings">): TimelineRow[] {
  const read = readings?.length === lines.length ? readings : undefined;
  return lines.map((line, index) => ({
    // The lines of a run only ever grow, so an index names one line.
    key: index,
    reading: read?.[index] ?? plainTimelineReading(line),
  }));
}

/**
 * The status line: the play function while it plays, then what you do while
 * that is recorded, else how the play function's run ended. Says when
 * recording starts and stops, never per line.
 */
function statusOf(
  payload: TimelinePayload | null,
  live: LiveTimeline | null,
): { status: TimelineStatus; text: string; note: boolean } {
  const status = payload?.status ?? "idle";
  if (status !== "recording" && live?.recording) {
    return { status: "recording", text: LIVE_TEXT, note: false };
  }
  return {
    status,
    text: STATUS_TEXT[status],
    note: status === "errored" || status === "aborted",
  };
}

/** A section's heading, and a note on how it stands. */
function SectionHead({
  title,
  note,
  warn = false,
}: {
  title: string;
  note: string;
  warn?: boolean;
}) {
  return h(
    "h2",
    { class: "sn-sb-section-head" },
    title,
    note &&
      h(
        "span",
        { class: "sn-sb-section-note", "data-note": warn ? "" : null },
        `· ${note}`,
      ),
  );
}

/** The bar over the lines: a light for whether it records, the status line,
 *  and Clear, for a preview that records what you do. */
function StatusBar({
  payload,
  live,
  onClear,
}: {
  payload: TimelinePayload | null;
  live: LiveTimeline | null;
  onClear: () => void;
}) {
  const bar = statusOf(payload, live);
  const empty = !live || live.lines.length === 0;
  return h(
    "div",
    {
      class: "sn-timeline-bar",
      "data-status": bar.status,
      // Ended by something other than its own end.
      "data-note": bar.note ? "" : null,
    },
    h("span", { class: "sn-timeline-light", "aria-hidden": "true" }),
    h("p", { class: "sn-timeline-status", role: "status" }, bar.text),
    live &&
      h(
        "button",
        {
          class: "sn-toolbar-btn sn-timeline-clear",
          // `aria-disabled`, not `disabled`: a disabled button loses focus,
          // and Clear is pressed with focus on it.
          "aria-disabled": empty ? "true" : "false",
          title: "Clear the lines of what you did. The play function's stay",
          onClick: () => !empty && onClear(),
        },
        "Clear",
      ),
  );
}

/** The play function's run: its rows, or what shows before there are any.
 *  Under a heading of its own when what you did shows below it. */
function PlaySection({
  payload,
  headed,
}: {
  payload: TimelinePayload | null;
  headed: boolean;
}) {
  const status = payload?.status ?? "idle";
  const ended = status !== "idle" && status !== "recording";
  const list = h(
    TimelineList,
    {
      // A list of its own for each story. While the tab is hidden the
      // preview sends nothing, so a story chosen meanwhile comes in
      // without the empty timeline between it and the last story's.
      key: payload?.storyId ?? "",
      rows: payload ? timelineRows(payload) : [],
      recording: status === "recording",
      // A run that ended before the panel showed it, as on opening the
      // tab after the play function, reads from its first step.
      finished: ended,
      // Not the tab's own name ("Semantic Timeline"), which the tab panel
      // around it already carries. Focusable, so a long timeline scrolls
      // from the keyboard in Safari, which doesn't make a scroll container
      // focusable on its own.
      regionLabel: "Play function timeline",
    },
    h(
      "div",
      { class: "sn-timeline-empty" },
      ended
        ? h("p", null, "(nothing recorded)")
        : // The legend goes with what you did, when that shows.
          !headed && h(TimelineLegend, { entries: LEGEND }),
    ),
  );
  if (!headed) return list;
  return h(
    "div",
    { class: "sn-sb-section sn-sb-section--play" },
    h(SectionHead, {
      title: "Play function",
      note: PLAY_NOTE[status],
      warn: status === "errored" || status === "aborted",
    }),
    list,
  );
}

/** What you did: its rows, or what to do and what each kind of line is. */
function LiveSection({
  live,
  headed,
}: {
  live: LiveTimeline;
  headed: boolean;
}) {
  return h(
    "div",
    { class: "sn-sb-section sn-sb-section--live" },
    headed &&
      h(SectionHead, {
        title: "What you did",
        note: live.recording ? "recording" : "",
      }),
    h(
      TimelineList,
      {
        key: live.storyId ?? "",
        rows: liveRows(live),
        recording: live.recording,
        regionLabel: "Timeline of what you did",
      },
      h(
        "div",
        { class: "sn-timeline-empty" },
        h(
          "p",
          null,
          "Use the story: Tab through it, click, type. Where focus goes and what live regions say are listed here, beside what you did, in order.",
        ),
        h(TimelineLegend, { entries: LIVE_LEGEND }),
      ),
    ),
  );
}

/** What the panel's shadow root shows: the status, then the play function's
 *  run and what you did, each that has something to show. Preact. */
function TimelineBody({
  payload,
  live,
  onClear,
}: {
  payload: TimelinePayload | null;
  /** What you did; null from a preview that records none (an older one). */
  live: LiveTimeline | null;
  onClear: () => void;
}) {
  const showLive = !!live && (live.recording || live.lines.length > 0);
  // Before anything has run, and from an older preview, the play function's
  // list alone, as it always was.
  const showPlay = !showLive || (payload?.status ?? "idle") !== "idle";
  const headed = showPlay && showLive;
  return h(
    "div",
    { class: "sn-root sn-theme-auto sn-timeline" },
    h("style", null, SECTION_CSS),
    h(StatusBar, { payload, live, onClear }),
    showPlay && h(PlaySection, { payload, headed }),
    showLive && h(LiveSection, { live, headed }),
  );
}

export function TimelinePanel() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const shown = useShown(containerRef);
  const [payload, setPayload] = useState<TimelinePayload | null>(null);
  const [live, setLive] = useState<LiveTimeline | null>(null);
  /** What `live` holds, for the next payload to append to. */
  const liveNow = useRef<LiveTimeline | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const next = shadowHost(container);
    setHost(next);
    return () => render(null, next);
  }, []);

  // While the panel can be seen: the preview records every play function
  // either way, and sends only to a panel that asked.
  useEffect(() => {
    if (!shown) return;
    const channel = addons.getChannel();
    const request = () => channel.emit(EVENTS.REQUEST_TIMELINE);
    const onLive = (next: LiveTimelinePayload) => {
      const taken = takeLive(liveNow.current, next);
      // Something was missed: the preview sends every line again.
      if (!taken) return request();
      liveNow.current = taken;
      setLive(taken);
    };
    channel.on(EVENTS.TIMELINE_UPDATED, setPayload);
    channel.on(EVENTS.TIMELINE_LIVE_UPDATED, onLive);
    // A reloaded preview has forgotten that this panel asked.
    channel.on(EVENTS.PREVIEW_READY, request);
    request();
    return () => {
      channel.off(EVENTS.TIMELINE_UPDATED, setPayload);
      channel.off(EVENTS.TIMELINE_LIVE_UPDATED, onLive);
      channel.off(EVENTS.PREVIEW_READY, request);
      channel.emit(EVENTS.STOP_TIMELINE);
    };
  }, [shown]);

  useEffect(() => {
    if (!host) return;
    const onClear = () => addons.getChannel().emit(EVENTS.CLEAR_TIMELINE);
    render(h(TimelineBody, { payload, live, onClear }), host);
  }, [host, payload, live]);

  // In flow, not `position: absolute`, as the tree panel's: from Storybook
  // 10.1 the tab panel has no positioning of its own.
  return (
    <div
      ref={containerRef}
      style={{ position: "relative", height: "100%", overflow: "hidden" }}
    />
  );
}
