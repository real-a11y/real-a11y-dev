/**
 * The Semantic Timeline panel: what a keyboard or screen-reader user met while
 * the story's play function ran — focus moves, live-region announcements and
 * the play function's own clicks, keys and typing — in the order the page
 * made them. The preview records it (`preview-timeline.ts`); this shows it.
 *
 * Plain React, without the tree's Preact panel or its stylesheet: a list of
 * lines needs neither. It adds only its own code to the manager bundle; the
 * recorder and the line format stay in the preview.
 */
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { addons } from "storybook/manager-api";

import {
  EVENTS,
  type TimelinePayload,
  type TimelineStatus,
} from "./constants.js";
import { useShown } from "./use-shown.js";

/** What the panel says of each status, above the lines. */
export const STATUS_TEXT: Record<TimelineStatus, string> = {
  idle: "No play function has run for this story. When one runs, the focus moves, announcements and interactions it causes are listed here.",
  recording: "Recording the play function…",
  played: "The play function finished.",
  errored: "The play function threw. The timeline runs up to the error.",
  aborted: "The play function was stopped before it finished.",
};

/** `line`'s kind (`focus`, `announce`, …) and the rest of it. */
function splitLine(line: string): [kind: string, text: string] {
  const kind = line.slice(0, 10).trim();
  return [kind, line.slice(10)];
}

const LIST_STYLE: React.CSSProperties = {
  margin: 0,
  padding: "0 12px 12px",
  listStyle: "none",
  fontFamily:
    'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
  fontSize: 12,
  lineHeight: 1.6,
};

const KIND_STYLE: React.CSSProperties = {
  display: "inline-block",
  minWidth: "9ch",
  fontWeight: 600,
};

export function TimelinePanel() {
  const containerRef = useRef<HTMLDivElement>(null);
  const shown = useShown(containerRef);
  const [payload, setPayload] = useState<TimelinePayload | null>(null);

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

  const status = payload?.status ?? "idle";
  const lines = payload?.lines ?? [];

  return (
    // Focusable and named, so a long timeline scrolls from the keyboard in
    // Safari, which doesn't make a scroll container focusable on its own.
    <div
      ref={containerRef}
      role="region"
      // Not the tab's own name ("Semantic Timeline"), which the tab panel
      // around it already carries.
      aria-label="Play function timeline"
      // A scroll container is what the rule calls non-interactive, but axe's
      // `scrollable-region-focusable` asks for exactly this: Safari won't
      // focus it otherwise, and its overflow can't be scrolled by keyboard.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      style={{ height: "100%", overflow: "auto", fontSize: 13 }}
    >
      <p role="status" style={{ margin: 0, padding: "10px 12px" }}>
        {STATUS_TEXT[status]}
      </p>
      {lines.length > 0 && (
        // Not redundant here: WebKit drops a list's semantics along with its
        // markers (`list-style: none`) unless the role is explicit.
        // eslint-disable-next-line jsx-a11y/no-redundant-roles
        <ol role="list" aria-label="Timeline" style={LIST_STYLE}>
          {lines.map((line, index) => {
            const [kind, text] = splitLine(line);
            return (
              // The lines of a run only ever grow, so an index names one line.
              <li key={index} data-kind={kind}>
                <span style={KIND_STYLE}>{kind}</span> {text}
              </li>
            );
          })}
        </ol>
      )}
      {status !== "idle" && status !== "recording" && lines.length === 0 && (
        <p style={{ margin: 0, padding: "0 12px 12px" }}>(nothing recorded)</p>
      )}
    </div>
  );
}
