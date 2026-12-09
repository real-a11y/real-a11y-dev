/**
 * The TIMELINE view (ADR-0002), in the tree's place: where focus went and what
 * live regions announced while the user used the page, one row each, in the
 * order the page made them. Recorded in the page's top frame by core's
 * recorder, as the TAB view's stops come from the page's own walk; App holds
 * the lines (`timeline-state.ts`).
 *
 * The rows are the shared `TimelineList`'s, which the Storybook addon's
 * Semantic Timeline panel shows too: each line read back by `serialize`'s
 * `readTimelineLine`, so what a row says is what Copy pastes. This view adds
 * what only it has: Record and Stop, the status bar, and a row a click shows
 * on the page.
 *
 * The list is not itself a live region: a line a second, each read out,
 * would talk over the page a screen-reader tester is listening to. The
 * status line says when recording starts and stops.
 */

import {
  TimelineLegend,
  TimelineList,
  type TimelineRow,
} from "@real-a11y-dev/semantic-navigator-ui";
import { readTimelineLine } from "@real-a11y-dev/serialize";
import { useLayoutEffect, useRef } from "preact/hooks";

import { NativeViewToggle, type NativeView } from "./NativeTabView.js";
import {
  isRecording,
  timelineStatus,
  type TimelineLine,
} from "./timeline-state.js";
import { useTimeline, type Timeline } from "./use-timeline.js";

/** Is focus on the tree's toolbar, which has just hidden with the tree:
 *  the TIMELINE toggle the user pressed there. Not on the panel's body, as
 *  after the view comes back when a page connects: focus isn't moved then. */
function focusHidden(): boolean {
  return document.activeElement?.closest(".sn-view--hidden") != null;
}

type TimelineViewProps = Timeline & {
  onViewChange: (view: NativeView) => void;
};

/** The view's toolbar: the view toggle, and Record or Stop. */
function TimelineControls({
  state,
  record: onRecord,
  stop: onStop,
  onViewChange,
}: TimelineViewProps) {
  const running = isRecording(state);
  const toolbar = useRef<HTMLDivElement>(null);
  // Chosen from the tree's toolbar, whose toggle hides with the tree: focus
  // goes on to this view's own.
  // A layout effect: before Chrome takes focus off the hidden toggle.
  useLayoutEffect(() => {
    if (!focusHidden()) return;
    toolbar.current
      ?.querySelector<HTMLElement>('.sn-toggle-btn[aria-pressed="true"]')
      ?.focus();
  }, []);
  return (
    <div
      ref={toolbar}
      class="sn-toolbar sn-toolbar--wrap"
      role="toolbar"
      aria-label="Timeline controls"
    >
      <NativeViewToggle view="timeline" onViewChange={onViewChange} />
      {/* One button, so focus stays on it as it turns from one to the
          other. The glyph is the label's picture, not a word of it. */}
      <button
        class={`sn-toolbar-btn sn-timeline-record${running ? " sn-timeline-record--on" : ""}`}
        onClick={running ? onStop : onRecord}
        title={
          running
            ? "Stop recording"
            : "Record focus moves, announcements and what you do as you use the page"
        }
      >
        <span class="sn-timeline-glyph" aria-hidden="true">
          {running ? "■" : "●"}
        </span>{" "}
        {running ? "Stop" : "Record"}
      </button>
    </div>
  );
}

/** The bar under the toolbar: a light for whether it records, the status
 *  line, and what can be done with the lines: Clear and Copy. */
function TimelineStatusBar({
  state,
  clear: onClear,
  copy: onCopy,
}: Pick<Timeline, "state" | "clear" | "copy">) {
  const empty = state.lines.length === 0;
  return (
    <div
      class="sn-timeline-bar"
      data-status={state.status}
      data-note={state.note === undefined ? undefined : ""}
    >
      <span class="sn-timeline-light" aria-hidden="true" />
      {/* Mounted before it has anything to say: a live region that arrives
          holding text is not announced. It changes as recording starts and
          stops, never per line. */}
      <span class="sn-timeline-status" role="status">
        {timelineStatus(state)}
      </span>
      {/* `aria-disabled`, not `disabled`: a disabled button loses focus,
          and Clear is pressed with focus on it. */}
      <button
        class="sn-toolbar-btn sn-timeline-clear"
        aria-disabled={empty}
        onClick={() => !empty && onClear()}
      >
        Clear
      </button>
      <button
        class="sn-toolbar-btn sn-timeline-copy"
        aria-disabled={empty}
        onClick={() => !empty && onCopy()}
        title="Copy the lines as text — the lines recordTimeline prints"
      >
        Copy
      </button>
    </div>
  );
}

/** Each line's row, made once: a line doesn't change once it's in. Without
 *  its node, which can be shown only while the lines are the page's own
 *  (`state.linked`). */
const ROWS = new WeakMap<TimelineLine, TimelineRow>();

function rowOf(line: TimelineLine): TimelineRow {
  let row = ROWS.get(line);
  if (!row) {
    row = { key: line.id, reading: readTimelineLine(line.event, line.text) };
    ROWS.set(line, row);
  }
  return row;
}

/** A row that shows its node on the page when clicked. */
function linkedRow(line: TimelineLine): TimelineRow {
  const row = rowOf(line);
  return line.nodeId === undefined ? row : { ...row, nodeId: line.nodeId };
}

/** What shows before there is a line: what a line is, and its kinds. */
function TimelineEmpty() {
  return (
    <div class="sn-timeline-empty">
      <p>
        Where focus goes and what live regions say as you use the page, beside
        what you did, in the order it happens.
      </p>
      <TimelineLegend
        entries={[
          { kind: "focus", meaning: "focus came to rest on something" },
          { kind: "announce", meaning: "a live region said something new" },
          { kind: "click", meaning: "you clicked something" },
          { kind: "type", meaning: "you typed into a field, never what" },
          { kind: "press", meaning: "you pressed a key that types nothing" },
        ]}
      />
      <p>Click a line to outline its element on the page.</p>
    </div>
  );
}

/** The recording (`useTimeline`): its state, and what each control does.
 *  `highlight` shows a line's node on the page.
 *
 * @internal Extension-only. Not a stability promise.
 */
export function TimelineView(props: TimelineViewProps) {
  const { state, highlight } = props;
  const rows = state.lines.map(state.linked ? linkedRow : rowOf);
  return (
    <div class="sn-timeline">
      <TimelineControls {...props} />
      <TimelineStatusBar {...props} />
      <TimelineList
        rows={rows}
        recording={isRecording(state)}
        onHighlight={highlight}
      >
        <TimelineEmpty />
      </TimelineList>
    </div>
  );
}

/**
 * The recording (`useTimeline`) and its view, for App to show while TIMELINE
 * is chosen: in the tree's place, and on the screen the panel shows while no
 * page is connected, after a navigation to one no content script can run on
 * (a PDF, say), where the finished recording can still be read and copied.
 *
 * @internal Extension-only. Not a stability promise.
 */
export function useTimelineView(
  ...[myTabId, send, announce, onViewChange]: [
    ...Parameters<typeof useTimeline>,
    (view: NativeView) => void,
  ]
) {
  const timeline = useTimeline(myTabId, send, announce);
  return <TimelineView {...timeline} onViewChange={onViewChange} />;
}
