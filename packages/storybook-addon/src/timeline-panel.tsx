/**
 * The Semantic Timeline panel: what a keyboard or screen-reader user met while
 * the story's play function ran — focus moves, live-region announcements and
 * the play function's own clicks, keys and typing — in the order the page
 * made them. The preview records it (`preview-timeline.ts`); this shows it.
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
import { h, render } from "preact";
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { addons } from "storybook/manager-api";

import {
  EVENTS,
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

/** Each kind of line, before there is one. */
const LEGEND = [
  { kind: "focus", meaning: "focus came to rest on something" },
  { kind: "announce", meaning: "a live region said something new" },
  { kind: "click", meaning: "the play function clicked something" },
  { kind: "type", meaning: "the play function typed into a field" },
  { kind: "press", meaning: "the play function pressed a key" },
];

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

/** What the panel's shadow root shows: the status, then the rows. Preact. */
function TimelineBody({ payload }: { payload: TimelinePayload | null }) {
  const status = payload?.status ?? "idle";
  const ended = status !== "idle" && status !== "recording";
  return h(
    "div",
    { class: "sn-root sn-theme-auto sn-timeline" },
    h(
      "div",
      {
        class: "sn-timeline-bar",
        "data-status": status,
        // Ended by something other than its own end.
        "data-note": status === "errored" || status === "aborted" ? "" : null,
      },
      h("span", { class: "sn-timeline-light", "aria-hidden": "true" }),
      h(
        "p",
        { class: "sn-timeline-status", role: "status" },
        STATUS_TEXT[status],
      ),
    ),
    h(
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
          : h(TimelineLegend, { entries: LEGEND }),
      ),
    ),
  );
}

export function TimelinePanel() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const shown = useShown(containerRef);
  const [payload, setPayload] = useState<TimelinePayload | null>(null);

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
    channel.on(EVENTS.TIMELINE_UPDATED, setPayload);
    // A reloaded preview has forgotten that this panel asked.
    channel.on(EVENTS.PREVIEW_READY, request);
    request();
    return () => {
      channel.off(EVENTS.TIMELINE_UPDATED, setPayload);
      channel.off(EVENTS.PREVIEW_READY, request);
      channel.emit(EVENTS.STOP_TIMELINE);
    };
  }, [shown]);

  useEffect(() => {
    if (host) render(h(TimelineBody, { payload }), host);
  }, [host, payload]);

  // In flow, not `position: absolute`, as the tree panel's: from Storybook
  // 10.1 the tab panel has no positioning of its own.
  return (
    <div
      ref={containerRef}
      style={{ position: "relative", height: "100%", overflow: "hidden" }}
    />
  );
}
