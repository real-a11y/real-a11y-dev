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
 * What you do to the story yourself is the panel's second section
 * (`LiveSection` below), recorded with the same recorder, and only while the
 * panel is shown and no play function plays: unlike a play function, it can
 * wait for someone to look. That costs the story the recorder's listeners
 * and observers for as long as the panel shows. It starts once the story's
 * render has finished (Storybook's `finished` phase, which follows a render
 * that threw too), so what the render does is no line of yours: a live
 * region the story mounts already holding text, an autofocus, a play
 * function, and the `afterEach` hooks that run after it, an addon's
 * included. A play function starting, or the story changing, starts it over
 * with nothing; hiding the panel stops it and keeps its lines for when the
 * panel shows again. A re-render in place, as a Controls change makes, does
 * not stop it: what the story announces for your change is yours.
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
  type LiveTimelinePayload,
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
 * Starts recording `doc`'s body, interactions included, and hands `onRun`
 * each run of events as it settles, for as long as `current()` is the
 * recording. Null under a test runner, or if the recorder can't start: it
 * never stands between a story and its play function, or its user.
 */
function record(
  doc: Document,
  current: () => TimelineRecording | undefined,
  onRun: (events: readonly TimelineEvent[]) => void,
): TimelineRecording | null {
  if (isTestEnvironment() || !doc.body) return null;
  let recording: TimelineRecording | undefined;
  try {
    recording = startTimeline(doc.body, {
      interactions: true,
      onEvents(events) {
        // A run handed over after it was stopped, or by a recorder a rerun
        // replaced, belongs to no timeline the panel shows.
        if (current() !== recording) return;
        onRun(events);
      },
    });
  } catch {
    return null;
  }
  return recording;
}

/** What a live payload says besides its story. */
type LiveRows = Omit<LiveTimelinePayload, "storyId">;

/**
 * What you do to the story yourself: the panel's second section. Recorded
 * between `start()` and `stop()`, and sent a run at a time, each send only
 * the lines since the last. Its lines outlast a stop, so a panel hidden and
 * shown again carries on below them; `reset()` drops them.
 */
class LiveSection {
  private lines: string[] = [];
  private readings: TimelineReading[] = [];
  /** The recording, and how many of its events are in `lines` already. */
  private run: { recording: TimelineRecording; taken: number } | null = null;
  /** A line of focus moving to nothing, until it is known whether it left
   *  the story ({@link release}). */
  private held: {
    event: TimelineEvent;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  constructor(
    private readonly doc: Document,
    private readonly send: (rows: LiveRows) => void,
  ) {}

  /** Starts recording, unless it is already, or can't. */
  start() {
    if (this.run) return;
    const recording = record(
      this.doc,
      () => this.run?.recording,
      (events) => {
        this.run!.taken += events.length;
        this.add(events);
      },
    );
    if (!recording) return;
    this.run = { recording, taken: 0 };
    this.sendFrom(this.lines.length);
  }

  /** Stops recording, keeping every line: a block that hadn't settled yet
   *  comes back from `stop()`, past those already taken. */
  stop() {
    const run = this.run;
    if (!run) return;
    this.run = null;
    this.add(stopQuietly(run.recording)?.slice(run.taken) ?? []);
  }

  /** Stops recording, and drops every line. */
  reset() {
    const run = this.run;
    this.run = null;
    if (run) stopQuietly(run.recording);
    this.clear();
  }

  /** Drops every line; a recording carries on. */
  clear() {
    if (this.held) clearTimeout(this.held.timer);
    this.held = null;
    this.lines = [];
    this.readings = [];
    this.sendFrom(0);
  }

  /** Sends every line, for a panel that has none of them. */
  resend() {
    this.sendFrom(0);
  }

  /**
   * Adds a run's lines, but holds back a last one that is focus moving to
   * nothing until the task it came in has ended ({@link release}).
   */
  private add(events: readonly TimelineEvent[]) {
    this.release();
    const last = events.at(-1);
    if (last?.kind === "focus" && !last.stop) {
      const timer = setTimeout(() => this.release(), 0);
      this.held = { event: last, timer };
      events = events.slice(0, -1);
    }
    this.append(events);
  }

  /**
   * Adds the line held back, unless the story's frame has lost focus: focus
   * left the story for Storybook's own UI. Chromium clears an iframe's
   * focused element when focus moves to the page around it, so a click on a
   * tab, a control or Clear would otherwise print `focus     (none)`,
   * flagged as focus lost, between every two things you do to the story.
   * The frame's own `blur` comes after its element's, and the run has
   * settled between the two, so this waits for the task to end. Focus that
   * goes nowhere while the story keeps it (its focused element removed,
   * say) still prints.
   */
  private release() {
    const held = this.held;
    if (!held) return;
    this.held = null;
    clearTimeout(held.timer);
    let kept = true;
    try {
      kept = this.doc.hasFocus();
    } catch {
      // Kept: a line too many beats one missing.
    }
    if (kept) this.append([held.event]);
  }

  private append(events: readonly TimelineEvent[]) {
    const from = this.lines.length;
    const rows = rowsOf(events);
    this.lines.push(...rows.lines);
    this.readings.push(...rows.readings);
    this.sendFrom(from);
  }

  private sendFrom(start: number) {
    this.send({
      recording: this.run !== null,
      start,
      lines: this.lines.slice(start),
      readings: this.readings.slice(start),
    });
  }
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
  /**
   * The story's render hasn't finished: what you do isn't recorded until it
   * has (Storybook's `finished` phase), so what the render does is no line
   * of yours. That includes its play function and the `afterEach` hooks
   * that run after `storyRendered`. `finished` follows a render that threw
   * as well. True from the start: the first story comes with no
   * `storyChanged`, and Storybook runs the `beforeAll` that wires this
   * before it renders one.
   */
  rendering = true;
  /** What you do to the story yourself. */
  readonly live: LiveSection;

  constructor(
    private readonly channel: TimelineChannel,
    private readonly doc: Document,
  ) {
    this.live = new LiveSection(doc, (rows) => {
      if (!this.wanted) return;
      this.channel.emit(EVENTS.TIMELINE_LIVE_UPDATED, {
        storyId: this.payload.storyId,
        ...rows,
      } satisfies LiveTimelinePayload);
    });
  }

  update(next: Partial<TimelinePayload>) {
    this.payload = { ...this.payload, ...next };
    if (this.wanted) this.channel.emit(EVENTS.TIMELINE_UPDATED, this.payload);
  }

  /** Records what you do while the panel is shown, the story has rendered
   *  and no play function plays; otherwise stops, keeping the lines. */
  follow() {
    if (this.wanted && !this.run && !this.rendering) this.live.start();
    else this.live.stop();
  }

  /** The panel is shown: send it both sections whole, then record. */
  show() {
    this.wanted = true;
    this.update({});
    this.live.resend();
    this.follow();
  }

  /** The panel is hidden: stop sending, and stop recording what you do. */
  hide() {
    this.wanted = false;
    this.live.stop();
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
    // The story starts over, and what you did to it before goes with it.
    // What you do waits for this render to finish: past its play function,
    // its `afterEach` hooks.
    this.rendering = true;
    this.live.reset();
    const lines: string[] = [];
    const readings: TimelineReading[] = [];
    const recording = record(
      this.doc,
      () => this.run?.recording,
      (events) => {
        const run = rowsOf(events);
        lines.push(...run.lines);
        readings.push(...run.readings);
        this.update({ lines: [...lines], readings: [...readings] });
      },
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
    if (phase === "finished") return this.rendered(change);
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

  /** The story's render finished: record what you do from here. Not a
   *  render of the last story, which can still finish after the change. */
  rendered(change: PhaseChange) {
    const story = this.payload.storyId;
    if (change.storyId && story && change.storyId !== story) return;
    this.rendering = false;
    this.follow();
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
    this.rendering = true;
    this.update({ storyId: storyId ?? null, status: "idle", ...rowsOf([]) });
    this.live.reset();
  }

  /** The first story the preview opens comes with no `storyChanged`. */
  onStoryRendered(storyId: string) {
    if (this.payload.storyId === null && storyId) this.update({ storyId });
  }

  /** Stops both recordings, for good. */
  close() {
    this.wanted = false;
    this.stopRun();
    this.live.reset();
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
    [EVENTS.REQUEST_TIMELINE, () => timeline.show()],
    [EVENTS.STOP_TIMELINE, () => timeline.hide()],
    [EVENTS.CLEAR_TIMELINE, () => timeline.live.clear()],
  ];
  for (const [event, listener] of listeners) channel.on(event, listener);

  return () => {
    for (const [event, listener] of listeners) channel.off(event, listener);
    timeline.close();
  };
}
