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
 * Where a run starts and ends comes from Storybook's own render phases
 * (`storyRenderPhaseChanged`), which the preview emits on its channel:
 * `playing` as the play function is called, then `played` once it resolves
 * and `aborted` when it is stopped. `errored` is not enough on its own: a
 * story whose render fails enters it too, even while a play function plays
 * on. So a run in `errored` ends errored when Storybook reports the play
 * function's exception (`playFunctionThrewException`, which it sends right
 * after), or when it moves on to `completing` without `played` (errors the
 * page raised while it played); a later `played` means it played on.
 * A rerun from the Interactions panel remounts
 * the story and enters `playing` again, which starts a fresh timeline.
 * Listening rather than adding a `beforeEach` keeps the preview annotations a
 * CSF Next project hands Storybook (`realA11y()`) as they were. The cost: a
 * play function that destructures `mount` enters `playing` only once the
 * story has mounted, so its setup before `mount()` isn't recorded. No
 * earlier phase can stand in — `loading` and `rendering` come with every
 * re-render a Controls change makes, which replays no play function.
 *
 * One that throws before `mount()` never enters `playing`, so no run is
 * recording when its exception is reported: it shows as having thrown, with
 * nothing recorded, in the story its `errored` named.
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
import { serializeTimeline } from "@real-a11y-dev/serialize";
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
 * The status a run ends with at `phase`, or null if the phase doesn't end it.
 * `erred` says whether the run entered `errored` on the way.
 */
function endedAs(phase: string, erred: boolean): TimelineStatus | null {
  if (phase === "played" || phase === "aborted") return phase;
  // A render's last phases: reached while still recording when the page
  // raised errors while it played (an `errored` with no exception after
  // it), or if Storybook ever ends a play function some other way.
  if (phase === "completing" || phase === "finished") {
    return erred ? "errored" : "played";
  }
  return null;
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

/** `events` as the timeline's lines, none for no events. */
function linesOf(events: readonly TimelineEvent[]): string[] {
  return events.length ? serializeTimeline(events).split("\n") : [];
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
 * Starts recording `doc`'s body, interactions included, and hands `onLines`
 * every line so far each time a run of events settles, for as long as
 * `current()` is the recording. Null under a test runner, or if the recorder
 * can't start: it never stands between a story and its play function.
 */
function record(
  doc: Document,
  current: () => TimelineRecording | undefined,
  onLines: (lines: string[]) => void,
): TimelineRecording | null {
  if (isTestEnvironment() || !doc.body) return null;
  const lines: string[] = [];
  let recording: TimelineRecording | undefined;
  try {
    recording = startTimeline(doc.body, {
      interactions: true,
      onEvents(events) {
        // A run handed over after it was stopped, or by a recorder a rerun
        // replaced, belongs to no timeline the panel shows.
        if (current() !== recording) return;
        lines.push(...linesOf(events));
        onLines([...lines]);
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
  payload: TimelinePayload = { storyId: null, status: "idle", lines: [] };
  /** The run being recorded, the render it plays in, and if it entered
   *  `errored`. */
  run: {
    recording: TimelineRecording;
    renderId: unknown;
    erred: boolean;
  } | null = null;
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
    this.update({
      status,
      lines: events ? linesOf(events) : this.payload.lines,
    });
  }

  begin(change: PhaseChange) {
    this.stopRun();
    const storyId = change.storyId ?? this.payload.storyId;
    this.payload = { storyId, status: "idle", lines: [] };
    const recording = record(
      this.doc,
      () => this.run?.recording,
      (lines) => this.update({ lines }),
    );
    if (recording) {
      this.run = { recording, renderId: change.renderId, erred: false };
    }
    this.update({ status: recording ? "recording" : "idle" });
  }

  onPhase(change: PhaseChange) {
    const phase = change?.newPhase ?? "";
    this.errored = phase === "errored" ? change : null;
    if (phase === "playing") return this.begin(change);
    const { run } = this;
    // Only another phase of the run's own render touches it, for a docs
    // page that renders several stories. A rerun keeps its render's id, so
    // a stopped play function that ends late ends its rerun's timeline, as
    // it sets the phase the Interactions panel shows for the rerun.
    if (!run || change.renderId !== run.renderId) return;
    if (phase === "errored") run.erred = true;
    const status = endedAs(phase, run.erred);
    if (status) this.end(status);
  }

  onPlayThrew() {
    const cause = this.errored;
    this.errored = null;
    if (!cause) return;
    if (this.run) {
      if (cause.renderId === this.run.renderId) this.end("errored");
      return;
    }
    // Threw before `mount()`: nothing recorded, and whatever the panel
    // shows, maybe the last run's lines, is no longer this story's.
    const storyId = cause.storyId ?? this.payload.storyId;
    this.update({ storyId, status: "errored", lines: [] });
  }

  onStoryChanged(storyId: string) {
    this.stopRun();
    this.errored = null;
    this.update({ storyId: storyId ?? null, status: "idle", lines: [] });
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
