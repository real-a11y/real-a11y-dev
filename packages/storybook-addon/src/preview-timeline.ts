/**
 * The Semantic Timeline panel's preview half: records a timeline around each
 * play function a story runs, with core's in-page recorder (ADR-0002), and
 * hands it to the manager over the channel.
 *
 * A play function runs as the story renders, before anyone has opened the
 * panel, so this records every run, whether the panel is shown or not, and
 * only sends while it is (REQUEST_TIMELINE … STOP_TIMELINE). What it costs a
 * story, for as long as the play function runs: the recorder's read of the
 * page's live regions as it starts, its capture-phase listeners and two
 * document-wide MutationObservers. Nothing for a story without one.
 *
 * A run starts at Storybook's `playing` render phase
 * (`storyRenderPhaseChanged`, which the preview emits on its channel), as the
 * play function is called, and ends only on what the play function itself
 * signals: `played` once it resolves, `aborted` when it is stopped, its
 * exception (`playFunctionThrewException`, which Storybook sends right after
 * entering `errored`) and `unhandledErrorsWhilePlaying`. No other phase ends
 * it. A Controls change while a play function runs re-renders the same
 * render at once, through `loading` to `finished`, and the play function
 * plays on; a re-render that throws enters `errored` too, with no play
 * exception. A rerun from the Interactions panel remounts the story and
 * enters `playing` again, which starts a fresh timeline.
 *
 * Listening rather than adding a `beforeEach` keeps the preview annotations a
 * CSF Next project hands Storybook (`realA11y()`) as they were. The cost: a
 * play function that destructures `mount` enters `playing` only once the
 * story has mounted, so its setup before `mount()` isn't recorded. No
 * earlier phase can stand in — `loading` and `rendering` come with every
 * re-render a Controls change makes, which replays no play function. One that
 * throws before `mount()` reports its exception with no run recording: it
 * shows as having thrown, with nothing recorded, in the story its `errored`
 * named. The one exception to that is the render of the run that ended last,
 * before it starts again (`loading`): its exception was thrown late, after
 * the run was stopped, and the timeline stays as the run left it.
 *
 * Not under a test runner (`isTestEnvironment` below): there is no panel to
 * show a timeline to, and a test that wants one records it itself with
 * `testing`'s `recordTimeline`.
 */
import {
  startTimeline,
  type TimelineEvent,
  type TimelineRecording,
} from "@real-a11y-dev/core";
import {
  readTimelineLine,
  serializeTimeline,
  type TimelineReading,
} from "@real-a11y-dev/serialize";
import type { Channel } from "storybook/internal/channels";

import {
  EVENTS,
  type TimelinePayload,
  type TimelineStatus,
} from "./constants.js";

/** The part of Storybook's channel the timeline uses. */
export type TimelineChannel = Pick<Channel, "on" | "off" | "emit">;
type Listener = Parameters<Channel["on"]>[1];

/** What Storybook sends with `storyRenderPhaseChanged`. */
interface PhaseChange {
  newPhase?: string;
  renderId?: unknown;
  storyId?: string;
}

/**
 * Whether the preview runs under a test runner: Vitest browser mode or the
 * Storybook test runner. Storybook's own `isTestEnvironment` test, which it
 * doesn't export.
 */
export function isTestEnvironment(): boolean {
  try {
    return (
      !!(globalThis as { __vitest_browser__?: unknown }).__vitest_browser__ ||
      /StorybookTestRunner/.test(globalThis.navigator?.userAgent ?? "")
    );
  } catch {
    return false;
  }
}

/** What a payload says of `events`: a line each, and each line read back
 *  for its row. */
type Rows = Required<Pick<TimelinePayload, "lines" | "readings">>;

/** `events` as the timeline's lines and their readings, none for no events. */
function rowsOf(events: readonly TimelineEvent[]): Rows {
  const lines = events.map((event) => serializeTimeline([event]));
  return {
    lines,
    readings: lines.map((line, i) => readTimelineLine(events[i]!, line)),
  };
}

/** Stops `recording`; its events, or null if stopping it threw. */
function stopQuietly(
  recording: TimelineRecording,
): readonly TimelineEvent[] | null {
  try {
    return recording.stop();
  } catch {
    return null;
  }
}

/**
 * Starts recording `doc`'s body, interactions included, and hands `onRows`
 * every line so far, with its reading, each time a run of events settles,
 * for as long as `current()` is the recording. Null under a test runner, or
 * if the recorder can't start: it never stands between a story and its play
 * function.
 */
function record(
  doc: Document,
  current: () => TimelineRecording | undefined,
  onRows: (rows: Rows) => void,
): TimelineRecording | null {
  if (isTestEnvironment() || !doc.body) return null;
  const lines: string[] = [];
  const readings: TimelineReading[] = [];
  let recording: TimelineRecording | undefined;
  try {
    recording = startTimeline(doc.body, {
      interactions: true,
      onEvents(events) {
        // A run handed over after it was stopped, or by a recorder a rerun
        // replaced, belongs to no timeline the panel shows.
        if (current() !== recording) return;
        const run = rowsOf(events);
        lines.push(...run.lines);
        readings.push(...run.readings);
        onRows({ lines: [...lines], readings: [...readings] });
      },
    });
  } catch {
    return null;
  }
  return recording;
}

/**
 * One wired timeline: the payload the panel is sent, and the run being
 * recorded. All of its state lives in the instance, never in the module: two
 * `beforeAll`s would each get their own.
 */
class PlayTimeline {
  wanted = false;
  payload: TimelinePayload = { storyId: null, status: "idle", ...rowsOf([]) };
  /** The run being recorded, and the render it plays in. */
  run: { recording: TimelineRecording; renderId: unknown } | null = null;
  /** The render of the run that ended last, until that render starts again
   *  (`loading`): a play exception from it is that run's, thrown late. */
  ended: unknown = undefined;
  hasEnded = false;
  /** The `errored` just entered: a play function's exception, reported
   *  next, is that render's. Any other phase clears it. */
  errored: PhaseChange | null = null;

  constructor(
    private readonly channel: TimelineChannel,
    private readonly doc: Document,
  ) {}

  update(next: Partial<TimelinePayload>) {
    this.payload = { ...this.payload, ...next };
    if (this.wanted) this.channel.emit(EVENTS.TIMELINE_UPDATED, this.payload);
  }

  /** Stops the run being recorded; its events, or null if it can't say. */
  stopRun(): readonly TimelineEvent[] | null {
    const current = this.run;
    this.run = null;
    return current ? stopQuietly(current.recording) : [];
  }

  /** Ends the run as `status`, keeping its lines. */
  end(status: TimelineStatus) {
    // `stop()` returns every event, including any in a block that hadn't
    // settled yet, so the lines are rebuilt from it; if it throws, the
    // lines already sent stay.
    const events = this.stopRun();
    this.update(events ? { status, ...rowsOf(events) } : { status });
  }

  begin(change: PhaseChange) {
    this.stopRun();
    const storyId = change.storyId ?? this.payload.storyId;
    this.payload = { storyId, status: "idle", ...rowsOf([]) };
    const recording = record(
      this.doc,
      () => this.run?.recording,
      (rows) => this.update(rows),
    );
    if (recording) this.run = { recording, renderId: change.renderId };
    this.update({ status: recording ? "recording" : "idle" });
  }

  onPhase(change: PhaseChange) {
    const phase = change?.newPhase ?? "";
    this.errored = phase === "errored" ? change : null;
    if (phase === "loading" && change.renderId === this.ended) {
      this.hasEnded = false;
    }
    if (phase === "playing") return this.begin(change);
    // Only the play function's own end, in the run's render: a docs page
    // renders several stories. A rerun keeps its render's id, so a stopped
    // play function that ends late ends its rerun's timeline, as it sets the
    // phase the Interactions panel shows for the rerun.
    const ends = phase === "played" || phase === "aborted";
    if (ends && change.renderId === this.run?.renderId) this.finish(phase);
  }

  /** Ends the run as `status`, and notes its render: a play exception from
   *  it before that render starts again was thrown late. */
  finish(status: TimelineStatus) {
    this.ended = this.run?.renderId;
    this.hasEnded = true;
    this.end(status);
  }

  onPlayThrew() {
    const cause = this.errored;
    this.errored = null;
    if (!cause) return;
    if (this.run) {
      // Another render's, on a docs page, is not this timeline's to show.
      if (cause.renderId === this.run.renderId) this.finish("errored");
      return;
    }
    // The last run's, thrown after it ended (stopped, say): the timeline
    // still ends where the run did, so it stays as it is.
    if (this.hasEnded && cause.renderId === this.ended) return;
    // Threw before `mount()`: nothing recorded, and whatever the panel
    // shows, maybe the last run's lines, is no longer this story's.
    const storyId = cause.storyId ?? this.payload.storyId;
    this.update({ storyId, status: "errored", ...rowsOf([]) });
  }

  /** Errors the page raised while a play function played end its run, when
   *  the `errored` Storybook entered just before is the run's render's. */
  onUnhandledErrors() {
    const cause = this.errored;
    this.errored = null;
    if (cause && this.run && cause.renderId === this.run.renderId) {
      this.finish("errored");
    }
  }

  onStoryChanged(storyId: string) {
    this.stopRun();
    this.errored = null;
    this.hasEnded = false;
    this.update({ storyId: storyId ?? null, status: "idle", ...rowsOf([]) });
  }

  /** The first story the preview opens comes with no `storyChanged`. */
  onStoryRendered(storyId: string) {
    if (this.payload.storyId === null && storyId) this.update({ storyId });
  }
}

/**
 * Wires the timeline to `channel`; returns the cleanup, which removes every
 * listener and drops a recording still running.
 */
export function wireTimeline(
  channel: TimelineChannel,
  doc: Document = document,
): () => void {
  const timeline = new PlayTimeline(channel, doc);
  const listeners: [string, Listener][] = [
    ["storyRenderPhaseChanged", (c: PhaseChange) => timeline.onPhase(c)],
    ["playFunctionThrewException", () => timeline.onPlayThrew()],
    ["unhandledErrorsWhilePlaying", () => timeline.onUnhandledErrors()],
    ["storyChanged", (id: string) => timeline.onStoryChanged(id)],
    ["storyRendered", (id: string) => timeline.onStoryRendered(id)],
    [
      EVENTS.REQUEST_TIMELINE,
      () => {
        timeline.wanted = true;
        timeline.update({});
      },
    ],
    [EVENTS.STOP_TIMELINE, () => (timeline.wanted = false)],
  ];
  for (const [event, listener] of listeners) channel.on(event, listener);

  return () => {
    for (const [event, listener] of listeners) channel.off(event, listener);
    timeline.stopRun();
    timeline.wanted = false;
  };
}
