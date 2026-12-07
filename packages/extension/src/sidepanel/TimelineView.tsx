/**
 * The TIMELINE view (ADR-0002), in the tree's place: where focus went and what
 * live regions announced while the user used the page, one row each, in the
 * order the page made them. Recorded in the page's top frame by core's
 * recorder, as the TAB view's stops come from the page's own walk; App holds
 * the lines (`timeline-state.ts`).
 *
 * Each row is its line, styled: the parts `timeline-parts.ts` reads it into,
 * in order, so what a row says is what Copy pastes. The rail down the left
 * marks each row's kind with a shape as well as a colour.
 *
 * The list is not itself a live region: a line a second, each read out,
 * would talk over the page a screen-reader tester is listening to. The
 * status line says when recording starts and stops.
 */

import { Fragment } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

import { NativeViewToggle, type NativeView } from "./NativeTabView.js";
import { timelineParts, type TimelineParts } from "./timeline-parts.js";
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
            : "Record focus moves and announcements as you use the page"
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

/** What a row can be marked for: something a tester should not miss. In
 *  the order the key under the rows lists them. */
const MARKS = ["none", "hidden", "inserted", "assertive"] as const;
type Mark = (typeof MARKS)[number];

/** What each mark means: on hover, in its row's description, and in the
 *  key under the rows. */
const NOTES: Record<Mark, string> = {
  none: "Focus is on the page itself, or nowhere: a screen reader names nothing",
  hidden:
    "Assistive tech can't reach it, as when it is inside aria-hidden, inert or hidden content",
  inserted:
    "The region arrived holding this text. Most screen readers announce only a change to a region already on the page",
  assertive: "Assertive: a screen reader interrupts itself to say it",
};

/** A `{…}` token's class and note, for the ones a tester should see. */
function tokenLook(token: string): { mod?: string; note?: string } {
  if (token === "inserted") return { mod: "warn", note: NOTES.inserted };
  if (token === "live=assertive") {
    return { mod: "assertive", note: NOTES.assertive };
  }
  return {};
}

/** A line, read into the parts its row styles and the marks it carries. */
interface TimelineRowData {
  line: TimelineLine;
  parts: TimelineParts;
  /** An `alert`'s include `assertive`, though its line prints no
   *  `live=assertive`: that is the level its role implies. */
  marks: readonly Mark[];
}

/** Each line's reading, made once: a line doesn't change once it's in. */
const READ = new WeakMap<TimelineLine, TimelineRowData>();

function readLine(line: TimelineLine): TimelineRowData {
  const known = READ.get(line);
  if (known) return known;
  const { event } = line;
  const parts = timelineParts(event, line.text);
  const has: Record<Mark, boolean> = {
    none: event.kind === "focus" && event.stop === null,
    hidden: parts.hidden,
    inserted: parts.tokens.includes("inserted"),
    assertive: event.kind === "announce" && event.live === "assertive",
  };
  const row = { line, parts, marks: MARKS.filter((mark) => has[mark]) };
  READ.set(line, row);
  return row;
}

/** A line's text after its kind, as spans: the same characters, in order. */
function LineBody({ parts, none }: { parts: TimelineParts; none: boolean }) {
  if (parts.rest !== undefined) {
    return none ? (
      <span class="sn-timeline-none" title={NOTES.none}>
        {parts.rest}
      </span>
    ) : (
      <span class="sn-timeline-rest">{parts.rest}</span>
    );
  }
  return (
    <>
      <span class="sn-timeline-role">{parts.role}</span>
      {parts.name !== undefined && (
        <>
          {" "}
          <span class="sn-timeline-name">{`"${parts.name}"`}</span>
        </>
      )}
      {parts.tokens.length > 0 && (
        <>
          {" "}
          <span class="sn-timeline-block">
            {"{"}
            {parts.tokens.map((token, i) => {
              const { mod, note } = tokenLook(token);
              return (
                <Fragment key={i}>
                  {i > 0 && ", "}
                  <span
                    class={`sn-timeline-token${mod ? ` sn-timeline-token--${mod}` : ""}`}
                    title={note}
                  >
                    {token}
                  </span>
                </Fragment>
              );
            })}
            {"}"}
          </span>
        </>
      )}
      {parts.hidden && (
        <>
          {" "}
          <span class="sn-timeline-hidden" title={NOTES.hidden}>
            [hidden]
          </span>
        </>
      )}
    </>
  );
}

/** One line's row: its number, its mark on the rail, its kind, and the
 *  rest of the line. A button when it can show its node on the page. */
function TimelineRow({
  row: { line, parts, marks },
  index,
  linked,
  onHighlight,
}: {
  row: TimelineRowData;
  index: number;
  linked: boolean;
  onHighlight: (nodeId: string) => void;
}) {
  const { event } = line;
  const none = marks.includes("none");
  const content = (
    <>
      <span class="sn-timeline-num" aria-hidden="true">
        {index + 1}
      </span>
      <span class="sn-timeline-rail" aria-hidden="true" />
      <span class="sn-timeline-kind">{parts.kind}</span>
      <span class="sn-timeline-body">
        <LineBody parts={parts} none={none} />
      </span>
    </>
  );
  const { nodeId } = line;
  return (
    <li
      class="sn-timeline-item"
      data-kind={parts.kind}
      data-live={event.kind === "announce" ? event.live : undefined}
      data-flag={none ? "none" : parts.hidden ? "hidden" : undefined}
    >
      {/* Its marks' notes in its description, as the key says them for a
          row that is no button. */}
      {linked && nodeId !== undefined ? (
        <button
          class="sn-timeline-line"
          title={["Show on the page", ...marks.map((m) => NOTES[m])].join(". ")}
          onClick={() => onHighlight(nodeId)}
        >
          {content}
        </button>
      ) : (
        <span class="sn-timeline-line">{content}</span>
      )}
    </li>
  );
}

/** A mark as the rows show it, for the key. */
function MarkSample({ mark }: { mark: Mark }) {
  switch (mark) {
    case "none":
      return <span class="sn-timeline-none">(none)</span>;
    case "hidden":
      return <span class="sn-timeline-hidden">[hidden]</span>;
    case "inserted":
      return (
        <span class="sn-timeline-token sn-timeline-token--warn">inserted</span>
      );
    case "assertive":
      // Its note starts with the word: the diamond is its picture.
      return <span class="sn-timeline-key-diamond" aria-hidden="true" />;
  }
}

/** Under the rows, what each mark the recording has means: on screen and
 *  in reach of a keyboard and a screen reader, as a hover's title isn't, and
 *  for a row that is no button, as a focus drop never is. */
function TimelineKey({ marks }: { marks: readonly Mark[] }) {
  if (marks.length === 0) return null;
  return (
    <ul class="sn-timeline-key" aria-label="What the marks mean">
      {marks.map((mark) => (
        <li key={mark} data-mark={mark}>
          <span class="sn-timeline-key-mark">
            <MarkSample mark={mark} />
          </span>{" "}
          <span>{NOTES[mark]}</span>
        </li>
      ))}
    </ul>
  );
}

/** What shows before there is a line: what a line is, and its two kinds. */
function TimelineEmpty() {
  return (
    <div class="sn-timeline-empty">
      <p>
        Where focus goes and what live regions say as you use the page, in the
        order it happens.
      </p>
      <ul class="sn-timeline-legend">
        <li data-kind="focus">
          <span class="sn-timeline-legend-mark" aria-hidden="true" />
          <span class="sn-timeline-legend-kind">focus</span>
          <span>focus came to rest on something</span>
        </li>
        <li data-kind="announce">
          <span class="sn-timeline-legend-mark" aria-hidden="true" />
          <span class="sn-timeline-legend-kind">announce</span>
          <span>a live region said something new</span>
        </li>
      </ul>
      <p>Click a line to outline its element on the page.</p>
    </div>
  );
}

/** How near the end, in pixels, still counts as reading the newest line. */
const AT_END_PX = 24;

/** Room left under the newest line when following it. */
const FOLLOW_GAP_PX = 8;

/** Where `run` (the rows, and the tail while it records) ends, in `list`'s
 *  scrolled content: what following keeps in view. The key under the rows
 *  lies past it, so a long key never pushes the newest line out of view. */
function runEnd(list: HTMLElement, run: HTMLElement): number {
  return (
    run.getBoundingClientRect().bottom -
    list.getBoundingClientRect().top -
    list.clientTop +
    list.scrollTop
  );
}

/** The recording (`useTimeline`): its state, and what each control does.
 *  `highlight` shows a line's node on the page.
 *
 * @internal Extension-only. Not a stability promise.
 */
export function TimelineView(props: TimelineViewProps) {
  const { state, highlight: onHighlight } = props;
  const running = isRecording(state);
  const count = state.lines.length;
  const rows = state.lines.map(readLine);
  const marks = MARKS.filter((mark) =>
    rows.some((row) => row.marks.includes(mark)),
  );
  const scroller = useRef<HTMLDivElement>(null);
  const run = useRef<HTMLDivElement>(null);
  // Reading the newest line: a new one scrolls into view, with the key
  // below it out of the way. Scrolled up to an earlier one, the list stays
  // put; scrolled on down into the key, it still follows. Only a new line
  // moves the list: Stop, which takes the tail away and adds nothing,
  // leaves it where the reader has it, the key included.
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    const list = scroller.current;
    if (count === 0) atEnd.current = true;
    else if (list && run.current && atEnd.current) {
      list.scrollTop = Math.max(
        0,
        runEnd(list, run.current) - list.clientHeight + FOLLOW_GAP_PX,
      );
    }
  }, [count]);
  return (
    <div class={`sn-timeline${running ? " sn-timeline--recording" : ""}`}>
      <TimelineControls {...props} />
      <TimelineStatusBar {...props} />
      <div
        ref={scroller}
        class="sn-timeline-lines"
        onScroll={(e) => {
          const list = e.currentTarget;
          if (!run.current) return;
          atEnd.current =
            list.scrollTop + list.clientHeight >=
            runEnd(list, run.current) - AT_END_PX;
        }}
      >
        {count > 0 && (
          <div ref={run} class="sn-timeline-run">
            <ol class="sn-timeline-list" aria-label="Timeline">
              {rows.map((row, index) => (
                <TimelineRow
                  key={row.line.id}
                  row={row}
                  index={index}
                  linked={state.linked}
                  onHighlight={onHighlight}
                />
              ))}
            </ol>
            {/* Where the next line lands, while one can. */}
            {running && (
              <div class="sn-timeline-tail" aria-hidden="true">
                <span />
                <span class="sn-timeline-rail" />
              </div>
            )}
          </div>
        )}
        <TimelineKey marks={marks} />
        {count === 0 && <TimelineEmpty />}
      </div>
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
