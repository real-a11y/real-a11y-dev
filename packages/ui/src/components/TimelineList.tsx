/**
 * A timeline's lines as rows (ADR-0002), for every view that shows them: the
 * extension's TIMELINE view and the Storybook addon's Semantic Timeline
 * panel. Each row is its line, styled: a number, a mark on a rail whose shape
 * says the line's kind, the kind, then the parts `serialize`'s
 * `readTimelineLine` read it into, in order, so a row says what the line
 * says. Under the rows, a key says what each mark the lines have means.
 *
 * Stylesheet: `styles/timeline.css`, inside an element with `.sn-timeline`.
 *
 * The list is not itself a live region: a line a second, each read out,
 * would talk over the page a screen-reader tester is listening to. A view
 * says when recording starts and stops in its own status line.
 */

import type { ComponentChildren } from "preact";
import { Fragment } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

// What a row is drawn from: a line read back, as `serialize`'s
// `readTimelineLine` reads it (its `TimelineReading`). Restated here rather
// than imported, so this package depends on nothing but core: a dependency
// on `serialize` would count every bundle of this one as a carrier of it.
// The views hand `readTimelineLine`'s readings straight in, so the two
// shapes are checked against each other wherever one is built: a mark
// `serialize` adds, or a part this needs that it drops, fails to compile
// there.

/** What a row can be marked for, in the order the key lists them
 *  (`serialize`'s `TIMELINE_MARKS`). */
type TimelineMark = "none" | "hidden" | "inserted" | "revealed" | "assertive";

/** A line's parts, each a slice of its text (`serialize`'s
 *  `TimelineParts`). */
interface TimelineParts {
  /** The kind the line starts with. */
  kind: string;
  role?: string;
  /** The name or announced text, without its quotes. */
  name?: string;
  /** The `{…}` block's tokens. */
  tokens: readonly string[];
  /** The line ends in `[hidden]`. */
  hidden: boolean;
  /** What follows the kind, for a line read no further. */
  rest?: string;
}

/** A line read back: its parts, and its marks in the key's order. */
export interface TimelineReading {
  parts: TimelineParts;
  marks: readonly TimelineMark[];
}

/** One line's row. */
export interface TimelineRow {
  /** Unique among the rows, for rendering. */
  key: string | number;
  /** The line read back (`readTimelineLine`), or `plainTimelineReading`'s
   *  for a line with no event to read it by. */
  reading: TimelineReading;
  /** The node a click on the row shows on the page, when it can. */
  nodeId?: string;
}

export interface TimelineListProps {
  rows: readonly TimelineRow[];
  /** More lines can come: the rail runs on to a mark where the next lands. */
  recording: boolean;
  /** The run is over, and nothing more will be added to it. Rows that come
   *  in already finished, where there were none, open at the first line, to
   *  be read from the start, rather than at the newest. Rows added to a run
   *  being watched are still followed, the last ones too. A view whose rows
   *  can grow at any time, such as a live log, leaves this unset. */
  finished?: boolean;
  /** Shows a row's node. A row with a `nodeId` is a button only with this. */
  onHighlight?: (nodeId: string) => void;
  /** Names the scroll area as a region the keyboard can focus, for a view
   *  whose list must scroll from the keyboard where a scroll container takes
   *  no focus of its own (Safari). */
  regionLabel?: string;
  /** What shows while there is no row. */
  children?: ComponentChildren;
}

/**
 * What each mark means: on hover, in a row button's description, and in the
 * key under the rows. Also the key's order, which is `TIMELINE_MARKS`'s.
 */
export const TIMELINE_NOTES: Record<TimelineMark, string> = {
  none: "Focus is on the page itself, or nowhere: a screen reader names nothing",
  hidden:
    "Assistive tech can't reach it, as when it is inside aria-hidden, inert or hidden content",
  inserted:
    "The region arrived holding this text. Most screen readers announce only a change to a region already on the page",
  revealed:
    "The region came into view holding this text, shown from hidden. Most screen readers announce only a change to a region they already know",
  assertive: "Assertive: a screen reader interrupts itself to say it",
};

const KEY_ORDER = Object.keys(TIMELINE_NOTES) as TimelineMark[];

/** A line's kind column: `serializeTimeline` pads the kind to ten. */
const KIND_WIDTH = 10;

/**
 * A line read no further than its kind: for a line with no event to read it
 * by, shown whole, unmarked.
 */
export function plainTimelineReading(text: string): TimelineReading {
  return {
    parts: {
      kind: text.slice(0, KIND_WIDTH).trim(),
      tokens: [],
      hidden: false,
      rest: text.slice(KIND_WIDTH),
    },
    marks: [],
  };
}

/** A `{…}` token's class and note, for the ones a tester should see. */
function tokenLook(token: string): { mod?: string; note?: string } {
  if (token === "inserted" || token === "revealed") {
    return { mod: "warn", note: TIMELINE_NOTES[token] };
  }
  if (token === "live=assertive") {
    return { mod: "assertive", note: TIMELINE_NOTES.assertive };
  }
  return {};
}

/** A line's text after its kind, as spans: the same characters, in order. */
function LineBody({ parts, none }: { parts: TimelineParts; none: boolean }) {
  if (parts.rest !== undefined) {
    return none ? (
      <span class="sn-timeline-none" title={TIMELINE_NOTES.none}>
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
          <span class="sn-timeline-hidden" title={TIMELINE_NOTES.hidden}>
            [hidden]
          </span>
        </>
      )}
    </>
  );
}

/** One line's row: its number, its mark on the rail, its kind, and the
 *  rest of the line. A button when it can show its node on the page. */
function Row({
  row: {
    reading: { parts, marks },
    nodeId,
  },
  index,
  onHighlight,
}: {
  row: TimelineRow;
  index: number;
  onHighlight?: (nodeId: string) => void;
}) {
  const content = (
    <>
      <span class="sn-timeline-num" aria-hidden="true">
        {index + 1}
      </span>
      <span class="sn-timeline-rail" aria-hidden="true" />
      <span class="sn-timeline-kind">{parts.kind}</span>
      <span class="sn-timeline-body">
        <LineBody parts={parts} none={marks.includes("none")} />
      </span>
    </>
  );
  return (
    <li
      class="sn-timeline-item"
      data-kind={parts.kind}
      data-marks={marks.length ? marks.join(" ") : undefined}
    >
      {/* Its marks' notes in its description, as the key says them for a
          row that is no button. */}
      {onHighlight && nodeId !== undefined ? (
        <button
          class="sn-timeline-line"
          title={[
            "Show on the page",
            ...marks.map((m) => TIMELINE_NOTES[m]),
          ].join(". ")}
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
function MarkSample({ mark }: { mark: TimelineMark }) {
  switch (mark) {
    case "none":
      return <span class="sn-timeline-none">(none)</span>;
    case "hidden":
      return <span class="sn-timeline-hidden">[hidden]</span>;
    case "inserted":
    case "revealed":
      return (
        <span class="sn-timeline-token sn-timeline-token--warn">{mark}</span>
      );
    case "assertive":
      // Its note starts with the word: the diamond is its picture.
      return <span class="sn-timeline-key-diamond" aria-hidden="true" />;
  }
}

/** Under the rows, what each mark the lines have means: on screen and in
 *  reach of a keyboard and a screen reader, as a hover's title isn't, and
 *  for a row that is no button, as a focus drop never is. */
function TimelineKey({ marks }: { marks: readonly TimelineMark[] }) {
  if (marks.length === 0) return null;
  return (
    <ul class="sn-timeline-key" aria-label="What the marks mean">
      {marks.map((mark) => (
        <li key={mark} data-mark={mark}>
          <span class="sn-timeline-key-mark">
            <MarkSample mark={mark} />
          </span>{" "}
          <span>{TIMELINE_NOTES[mark]}</span>
        </li>
      ))}
    </ul>
  );
}

/** A legend entry: a kind's mark, the kind, and what a line of it says. */
export interface TimelineLegendEntry {
  /** The kind a line starts with, which its mark takes its shape from. */
  kind: string;
  meaning: string;
}

/** Each kind's mark and what a line of it says, for what shows before the
 *  first line. */
export function TimelineLegend({
  entries,
}: {
  entries: readonly TimelineLegendEntry[];
}) {
  return (
    <ul class="sn-timeline-legend">
      {entries.map(({ kind, meaning }) => (
        <li key={kind} data-kind={kind}>
          <span class="sn-timeline-legend-mark" aria-hidden="true" />
          <span class="sn-timeline-legend-kind">{kind}</span>
          <span>{meaning}</span>
        </li>
      ))}
    </ul>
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

/** Whether `list` shows the end of `run`, or near enough to be reading it. */
function atRunEnd(list: HTMLElement, run: HTMLElement): boolean {
  return list.scrollTop + list.clientHeight >= runEnd(list, run) - AT_END_PX;
}

/**
 * The rows, scrolling, with the key under them, or `children` while there
 * are none. It follows the newest line: a new one scrolls into view, with
 * the key below it out of the way. Scrolled up to an earlier one, the list
 * stays put; scrolled on down into the key, it still follows. Only a new
 * line moves the list: a recording that stops, which takes the tail away
 * and adds nothing, leaves it where the reader has it. A `finished` run
 * shown where there were no rows opens at its first line instead.
 */
export function TimelineList({
  rows,
  recording,
  finished = false,
  onHighlight,
  regionLabel,
  children,
}: TimelineListProps) {
  const count = rows.length;
  const marks = KEY_ORDER.filter((mark) =>
    rows.some((row) => row.reading.marks.includes(mark)),
  );
  const scroller = useRef<HTMLDivElement>(null);
  const run = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  /** How many rows the list showed before this change in their number. */
  const shown = useRef(0);
  useLayoutEffect(() => {
    const list = scroller.current;
    const opening = shown.current === 0;
    shown.current = count;
    if (count === 0) {
      atEnd.current = true;
      return;
    }
    if (!list || !run.current) return;
    if (opening && finished) {
      list.scrollTop = 0;
      atEnd.current = atRunEnd(list, run.current);
    } else if (atEnd.current) {
      list.scrollTop = Math.max(
        0,
        runEnd(list, run.current) - list.clientHeight + FOLLOW_GAP_PX,
      );
    }
  }, [count]);
  return (
    <div
      ref={scroller}
      class="sn-timeline-lines"
      {...(regionLabel === undefined
        ? {}
        : { role: "region", "aria-label": regionLabel, tabIndex: 0 })}
      onScroll={(e) => {
        if (run.current) atEnd.current = atRunEnd(e.currentTarget, run.current);
      }}
    >
      {count > 0 && (
        <div
          ref={run}
          class="sn-timeline-run"
          data-recording={recording ? "" : undefined}
        >
          {/* An explicit role: WebKit drops a markerless list's semantics
              without one. */}
          {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
          <ol class="sn-timeline-list" role="list" aria-label="Timeline">
            {rows.map((row, index) => (
              <Row
                key={row.key}
                row={row}
                index={index}
                onHighlight={onHighlight}
              />
            ))}
          </ol>
          {/* Where the next line lands, while one can. */}
          {recording && (
            <div class="sn-timeline-tail" aria-hidden="true">
              <span />
              <span class="sn-timeline-rail" />
            </div>
          )}
        </div>
      )}
      <TimelineKey marks={marks} />
      {count === 0 && children}
    </div>
  );
}
