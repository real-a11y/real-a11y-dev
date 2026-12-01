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
 * `playing` as the play function is called, then `played` once it resolves,
 * `errored` when it throws (or the page reports an error while it plays) and
 * `aborted` when it is stopped. A rerun from the Interactions panel remounts
 * the story and enters `playing` again, which starts a fresh timeline.
 * Listening rather than adding a `beforeEach` keeps the preview annotations a
 * CSF Next project hands Storybook (`realA11y()`) as they were. The cost: a
 * play function that destructures `mount` enters `playing` only once the
 * story has mounted, so its setup before `mount()` isn't recorded. No
 * earlier phase can stand in — `loading` and `rendering` come with every
 * re-render a Controls change makes, which replays no play function.
 *
 * One that throws before `mount()` never enters `playing`, so it ends no
 * run: the panel learns of it from `playFunctionThrewException`, which only
 * a play function reports, after it enters `errored`. A render that fails
 * enters `errored` too and reports none, so `errored` alone can't tell them
 * apart. Such a play function shows as having thrown, with nothing recorded.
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

/** The phases that end a play function, and the status each leaves. */
const PLAY_ENDS: Record<string, TimelineStatus> = {
  played: "played",
  errored: "errored",
  aborted: "aborted",
  // After the others, on every path through a render: only reached while
  // recording if Storybook ever ends a play function without one of them.
  finished: "played",
};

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
 * Wires the timeline to `channel`; returns the cleanup, which removes every
 * listener and drops a recording still running. All of its state lives in
 * this call: two `beforeAll`s would each get their own.
 */
export function wireTimeline(
  channel: TimelineChannel,
  doc: Document = document,
): () => void {
  let wanted = false;
  let payload: TimelinePayload = { storyId: null, status: "idle", lines: [] };
  /** The run being recorded, and the render it is the play function of. */
  let run: { recording: TimelineRecording; renderId: unknown } | null = null;
  /** The run just ended `errored`, and its exception is still to come. */
  let reported = false;

  function update(next: Partial<TimelinePayload>) {
    payload = { ...payload, ...next };
    if (wanted) channel.emit(EVENTS.TIMELINE_UPDATED, payload);
  }

  /** Stops the run being recorded; its events, or null if it can't say. */
  function stopRun(): readonly TimelineEvent[] | null {
    const current = run;
    run = null;
    return current ? stopQuietly(current.recording) : [];
  }

  function onPhase(change: PhaseChange) {
    const phase = change?.newPhase ?? "";
    if (phase === "playing") {
      stopRun();
      reported = false;
      const storyId = change.storyId ?? payload.storyId;
      payload = { storyId, status: "idle", lines: [] };
      const recording = record(
        doc,
        () => run?.recording,
        (lines) => update({ lines }),
      );
      if (recording) run = { recording, renderId: change.renderId };
      update({ status: recording ? "recording" : "idle" });
    } else if (
      run &&
      phase in PLAY_ENDS &&
      // Only an end phase is checked against the render, for a docs page
      // that renders several stories. A rerun keeps its render's id, so a
      // stopped play function that ends late ends its rerun's timeline, as
      // it sets the phase the Interactions panel shows for the rerun.
      change.renderId === run.renderId
    ) {
      // `stop()` returns every event, including any in a block that hadn't
      // settled yet, so the lines are rebuilt from it; if it throws, the
      // lines already sent stay.
      const events = stopRun();
      const lines = events ? linesOf(events) : payload.lines;
      update({ status: PLAY_ENDS[phase]!, lines });
      // Its exception, which Storybook reports next, is this run's.
      reported = phase === "errored";
    }
  }

  // One that ended no run threw before `mount()` (see the module comment).
  function onPlayThrew() {
    if (reported) reported = false;
    else update({ status: "errored", lines: [] });
  }

  const listeners: [string, Listener][] = [
    ["storyRenderPhaseChanged", onPhase],
    ["playFunctionThrewException", onPlayThrew],
    [
      "storyChanged",
      (storyId: string) => {
        stopRun();
        update({ storyId: storyId ?? null, status: "idle", lines: [] });
      },
    ],
    [
      // The first story the preview opens comes with no `storyChanged`.
      "storyRendered",
      (storyId: string) => {
        if (payload.storyId === null && storyId) update({ storyId });
      },
    ],
    [
      EVENTS.REQUEST_TIMELINE,
      () => {
        wanted = true;
        update({});
      },
    ],
    [EVENTS.STOP_TIMELINE, () => (wanted = false)],
  ];
  for (const [event, listener] of listeners) channel.on(event, listener);

  return () => {
    for (const [event, listener] of listeners) channel.off(event, listener);
    stopRun();
    wanted = false;
  };
}
