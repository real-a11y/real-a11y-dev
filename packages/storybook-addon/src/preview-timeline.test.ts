// The Semantic Timeline panel's preview half, against core's real recorder
// and Storybook's real channel: the phases below are the ones Storybook's
// `StoryRender` emits around a play function.
import { Channel } from "storybook/internal/channels";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real recorder, with a switch to make its `stop()` throw.
const recorder = vi.hoisted(() => ({ stopThrows: false }));
vi.mock("@real-a11y-dev/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@real-a11y-dev/core")>();
  return {
    ...core,
    startTimeline: (...args: Parameters<typeof core.startTimeline>) => {
      const recording = core.startTimeline(...args);
      return {
        stop() {
          if (recorder.stopThrows) throw new Error("stop failed");
          return recording.stop();
        },
      };
    },
  };
});

import {
  EVENTS,
  type LiveTimelinePayload,
  type TimelinePayload,
} from "./constants.js";
import { isTestEnvironment, wireTimeline } from "./preview-timeline.js";

/** Lets the recorder's block settle: it reads at the microtask checkpoint. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let channel: Channel;
let sent: TimelinePayload[];
/** What the manager was sent of what you did, payload by payload. */
let live: LiveTimelinePayload[];
let unwire: () => void;

/** What Storybook emits as a render enters `newPhase`. */
function phase(newPhase: string, renderId = 1, storyId = "form--default") {
  channel.emit("storyRenderPhaseChanged", { newPhase, renderId, storyId });
}

/** The last timeline the manager was sent: its story, status and lines.
 *  Their readings are checked on their own, below. */
const last = () => {
  const payload = sent.at(-1);
  return (
    payload && {
      storyId: payload.storyId,
      status: payload.status,
      lines: payload.lines,
    }
  );
};

beforeEach(() => {
  document.body.innerHTML = `
    <div id="storybook-root">
      <label>Name <input id="name"></label>
      <button id="save">Save</button>
      <div role="status" id="status"></div>
    </div>`;
  channel = new Channel({});
  sent = [];
  channel.on(EVENTS.TIMELINE_UPDATED, (payload: TimelinePayload) =>
    sent.push(payload),
  );
  live = [];
  channel.on(EVENTS.TIMELINE_LIVE_UPDATED, (payload: LiveTimelinePayload) =>
    live.push(payload),
  );
  unwire = wireTimeline(channel);
});

afterEach(() => {
  recorder.stopThrows = false;
  unwire();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

/** A play function: type a name, click Save, and the page says it saved. */
async function play() {
  const name = document.getElementById("name") as HTMLInputElement;
  const save = document.getElementById("save") as HTMLButtonElement;
  name.focus();
  name.value = "Ada Lovelace";
  name.dispatchEvent(new InputEvent("input", { bubbles: true }));
  await settle();
  save.focus();
  save.click();
  document.getElementById("status")!.textContent = "Saved";
  await settle();
}

describe("wireTimeline", () => {
  it("records a play function and sends its lines to a panel that asked", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    expect(last()).toEqual({ storyId: null, status: "idle", lines: [] });

    phase("playing");
    expect(last()?.status).toBe("recording");
    await play();
    phase("played");

    expect(last()).toEqual({
      storyId: "form--default",
      status: "played",
      lines: [
        'focus     textbox "Name"',
        'type      textbox "Name"',
        'focus     button "Save"',
        'click     button "Save"',
        'announce  status "Saved"',
      ],
    });
  });

  it("reads back each line it sends, for the panel to style its row", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    await play();
    phase("played");

    // Every payload, as each run settles and as the play function ends.
    for (const payload of sent) {
      expect(payload.readings).toHaveLength(payload.lines.length);
    }
    const { lines, readings } = sent.at(-1)!;
    expect(readings!.map(({ parts }) => parts)).toEqual([
      {
        kind: "focus",
        role: "textbox",
        name: "Name",
        tokens: [],
        hidden: false,
      },
      {
        kind: "type",
        role: "textbox",
        name: "Name",
        tokens: [],
        hidden: false,
      },
      {
        kind: "focus",
        role: "button",
        name: "Save",
        tokens: [],
        hidden: false,
      },
      {
        kind: "click",
        role: "button",
        name: "Save",
        tokens: [],
        hidden: false,
      },
      {
        kind: "announce",
        role: "status",
        name: "Saved",
        tokens: [],
        hidden: false,
      },
    ]);
    // A part is a slice of its line: the reading says nothing the line
    // doesn't.
    readings!.forEach(({ parts }, i) => {
      expect(lines[i]).toBe(
        `${parts.kind.padEnd(10)}${parts.role} "${parts.name}"`,
      );
    });
    expect(readings!.flatMap(({ marks }) => marks)).toEqual([]);
  });

  it("never sends what was typed", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    await play();
    phase("played");
    expect(JSON.stringify(sent)).not.toContain("Ada");
  });

  it("sends each run as it settles, while the play function still runs", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    expect(last()).toMatchObject({
      status: "recording",
      lines: ['focus     button "Save"'],
    });
  });

  it("records while the panel is hidden, and sends it when the panel asks", async () => {
    phase("playing");
    await play();
    phase("played");
    expect(sent).toEqual([]);

    channel.emit(EVENTS.REQUEST_TIMELINE);
    expect(last()?.status).toBe("played");
    expect(last()?.lines).toHaveLength(5);

    channel.emit(EVENTS.STOP_TIMELINE);
    phase("playing");
    expect(sent).toHaveLength(1);
  });

  it("keeps the lines up to the error when the play function throws", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    // Storybook reports the exception right after it enters `errored`.
    phase("errored");
    channel.emit("playFunctionThrewException", { message: "boom" });
    expect(last()).toMatchObject({
      status: "errored",
      lines: ['focus     button "Save"'],
    });
  });

  it("keeps the lines it sent when the recorder can't stop", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    recorder.stopThrows = true;
    phase("played");
    expect(last()).toMatchObject({
      status: "played",
      lines: ['focus     button "Save"'],
    });
  });

  it("names the story it rendered, play function or not", () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    // The first story the preview opens comes with no `storyChanged`.
    channel.emit("storyRendered", "button--primary");
    expect(last()).toEqual({
      storyId: "button--primary",
      status: "idle",
      lines: [],
    });
  });

  it("says a play function threw before it mounted the story", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    await play();
    phase("played");
    // A rerun of a play function that destructures `mount` and throws before
    // calling it: Storybook starts the render (`loading`), enters `errored`,
    // then reports the exception, with no `playing` before them.
    phase("loading");
    phase("errored");
    channel.emit("playFunctionThrewException", { message: "setup" });
    expect(last()).toEqual({
      storyId: "form--default",
      status: "errored",
      lines: [],
    });
  });

  it("leaves the timeline alone when the story's render fails", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    await play();
    phase("played");
    const before = last();
    // A Controls change that makes the story throw as it renders: Storybook
    // enters `errored` too, but reports no play function exception.
    phase("rendering");
    phase("errored");
    expect(last()).toEqual(before);
  });

  it("keeps the lines up to the error when Storybook reports it twice", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    // What Storybook sends when a play function throws while it plays, and
    // `throwPlayFunctionExceptions` rethrows it into a render exception.
    phase("errored");
    channel.emit("playFunctionThrewException", { message: "boom" });
    phase("errored");
    expect(last()).toMatchObject({
      status: "errored",
      lines: ['focus     button "Save"'],
    });
  });

  it("ends a run the page reported an error during as errored", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    // Unhandled errors while it played: `errored`, no exception, and
    // Storybook's report of the errors.
    phase("errored");
    channel.emit("unhandledErrorsWhilePlaying", [{ message: "late" }]);
    phase("completing");
    expect(last()).toMatchObject({
      status: "errored",
      lines: ['focus     button "Save"'],
    });
    // The next story's play function throws before `mount()`.
    channel.emit("storyChanged", "form--mount");
    phase("loading", 2, "form--mount");
    phase("errored", 2, "form--mount");
    channel.emit("playFunctionThrewException", { message: "setup" });
    expect(last()).toEqual({
      storyId: "form--mount",
      status: "errored",
      lines: [],
    });
  });

  it("keeps recording through a re-render while it plays", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    // A Controls change as the play function runs: Storybook re-renders the
    // same render at once, through to its last phases.
    for (const p of ["loading", "rendering", "completing", "completed"]) {
      phase(p);
    }
    phase("finished");
    expect(last()?.status).toBe("recording");
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    phase("played");
    expect(last()).toMatchObject({
      status: "played",
      lines: ['focus     button "Save"'],
    });
  });

  it("keeps recording through a re-render that fails while it plays", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    // The story throws as it re-renders: Storybook's render exception enters
    // `errored`, and the re-render finishes, with no play exception.
    phase("loading");
    phase("rendering");
    phase("errored");
    phase("finished");
    expect(last()?.status).toBe("recording");
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    phase("played");
    expect(last()).toMatchObject({
      status: "played",
      lines: ['focus     button "Save"'],
    });
  });

  it("isn't cleared by another story's play function throwing", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing", 1);
    // A docs page: another render's play function throws.
    phase("errored", 2, "form--other");
    channel.emit("playFunctionThrewException", { message: "other" });
    expect(last()).toMatchObject({
      storyId: "form--default",
      status: "recording",
    });
  });

  it("names the story a play function threw before mounting in", () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("loading", 1, "form--mount");
    phase("errored", 1, "form--mount");
    channel.emit("playFunctionThrewException", { message: "setup" });
    expect(last()).toEqual({
      storyId: "form--mount",
      status: "errored",
      lines: [],
    });
  });

  it("keeps a stopped run's lines when it throws late", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    phase("aborted");
    // The stopped play function goes on, and throws: the timeline still ends
    // where it was stopped, not at that error.
    phase("errored");
    channel.emit("playFunctionThrewException", { message: "late" });
    expect(last()).toMatchObject({
      status: "aborted",
      lines: ['focus     button "Save"'],
    });
  });

  it("isn't ended by another render's unhandled errors", () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing", 1);
    // A docs page: another story's play function raised unhandled errors.
    phase("errored", 2, "form--other");
    channel.emit("unhandledErrorsWhilePlaying", [{ message: "other" }]);
    expect(last()?.status).toBe("recording");
  });

  it("blames a throw before `mount()` on its own story, not the last run", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    // A docs page: story B starts rendering, story A plays and finishes,
    // then B's play function throws before `mount()`.
    phase("loading", 2, "form--b");
    phase("playing", 1);
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    phase("played", 1);
    phase("errored", 2, "form--b");
    channel.emit("playFunctionThrewException", { message: "setup" });
    expect(last()).toEqual({
      storyId: "form--b",
      status: "errored",
      lines: [],
    });
  });

  it("says a play function that was stopped was aborted", () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    phase("aborted");
    expect(last()?.status).toBe("aborted");
  });

  it("starts a fresh timeline when the play function runs again", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    await play();
    phase("played");

    // A rerun from the Interactions panel: the same render, remounted.
    (document.activeElement as HTMLElement).blur();
    phase("playing");
    expect(last()).toMatchObject({ status: "recording", lines: [] });
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    phase("played");
    expect(last()?.lines).toEqual(['focus     button "Save"']);
  });

  it("isn't ended by another render's phases", () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing", 1);
    phase("played", 2);
    expect(last()?.status).toBe("recording");
    phase("played", 1);
    expect(last()?.status).toBe("played");
  });

  it("starts over, with nothing, when the story changes", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    await play();
    channel.emit("storyChanged", "form--empty");
    expect(last()).toEqual({
      storyId: "form--empty",
      status: "idle",
      lines: [],
    });
    // The play function the change cut off ends nothing now.
    phase("played");
    expect(last()?.status).toBe("idle");
  });

  it("records nothing under a test runner", async () => {
    vi.stubGlobal("__vitest_browser__", true);
    expect(isTestEnvironment()).toBe(true);
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    await play();
    phase("played");
    expect(last()).toMatchObject({ status: "idle", lines: [] });
  });

  it("removes its listeners, and stops recording, on cleanup", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("playing");
    unwire();
    const count = sent.length;
    await play();
    phase("played");
    channel.emit(EVENTS.REQUEST_TIMELINE);
    expect(sent).toHaveLength(count);
    for (const event of [
      "storyRenderPhaseChanged",
      "storyChanged",
      EVENTS.REQUEST_TIMELINE,
      EVENTS.STOP_TIMELINE,
      EVENTS.CLEAR_TIMELINE,
    ]) {
      expect(channel.listeners(event) ?? []).toHaveLength(0);
    }
  });
});

/**
 * What the manager holds of what you did, put together from every payload
 * as the panel does: each keeps the first `start` lines and appends its own.
 * Fails when one starts past the lines the manager has.
 */
function liveSection() {
  let lines: string[] = [];
  let recording = false;
  for (const payload of live) {
    expect(payload.start).toBeLessThanOrEqual(lines.length);
    expect(payload.readings).toHaveLength(payload.lines.length);
    lines = [...lines.slice(0, payload.start), ...payload.lines];
    recording = payload.recording;
  }
  return { recording, lines, storyId: live.at(-1)?.storyId };
}

/** Focus the field, press Tab, and click Save: what you might do by hand. */
async function useByHand() {
  const name = document.getElementById("name") as HTMLInputElement;
  const save = document.getElementById("save") as HTMLButtonElement;
  name.focus();
  await settle();
  name.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
  );
  save.focus();
  save.click();
  await settle();
}

describe("wireTimeline, before the first story has rendered", () => {
  it("records nothing by hand until its render finishes: that is no line of yours", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    expect(liveSection()).toMatchObject({ recording: false, lines: [] });
    // The first story's render, say an autofocus.
    (document.getElementById("name") as HTMLInputElement).focus();
    await settle();
    expect(liveSection().lines).toEqual([]);

    // The first story comes with no `storyChanged`. Storybook runs the
    // `afterEach` hooks after `storyRendered`, an addon's included.
    channel.emit("storyRendered", "form--default");
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    expect(liveSection()).toMatchObject({ recording: false, lines: [] });

    phase("finished");
    (document.getElementById("save") as HTMLButtonElement).click();
    await settle();
    expect(liveSection()).toMatchObject({
      recording: true,
      lines: ['focus     button "Save"', 'click     button "Save"'],
    });
  });
});

describe("wireTimeline, what you do by hand", () => {
  beforeEach(() => {
    channel.emit("storyRendered", "form--default");
    phase("finished");
  });

  it("records what you do while the panel is shown", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    expect(liveSection()).toMatchObject({ recording: true, lines: [] });
    await useByHand();
    expect(liveSection()).toEqual({
      recording: true,
      storyId: "form--default",
      lines: [
        'focus     textbox "Name"',
        "press     Tab",
        'focus     button "Save"',
        'click     button "Save"',
      ],
    });
    // Nothing of it in the play function's timeline.
    expect(last()).toMatchObject({ status: "idle", lines: [] });
  });

  it("sends only the lines since the last", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    const name = document.getElementById("name") as HTMLInputElement;
    name.focus();
    await settle();
    const before = live.length;
    (document.getElementById("save") as HTMLButtonElement).focus();
    await settle();
    expect(live.slice(before)).toEqual([
      expect.objectContaining({
        start: 1,
        lines: ['focus     button "Save"'],
      }),
    ]);
  });

  it("never sends what was typed", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    const name = document.getElementById("name") as HTMLInputElement;
    name.focus();
    name.value = "Ada Lovelace";
    name.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await settle();
    expect(liveSection().lines).toContain('type      textbox "Name"');
    expect(JSON.stringify(live)).not.toContain("Ada");
  });

  it("records nothing while the panel is hidden, and keeps what it had", async () => {
    // Never shown: nothing recorded, nothing sent.
    await useByHand();
    expect(live).toEqual([]);
    (document.activeElement as HTMLElement).blur();

    channel.emit(EVENTS.REQUEST_TIMELINE);
    (document.getElementById("name") as HTMLInputElement).focus();
    await settle();
    channel.emit(EVENTS.STOP_TIMELINE);
    const count = live.length;
    (document.getElementById("save") as HTMLButtonElement).click();
    await settle();
    expect(live).toHaveLength(count);

    // Shown again: the lines so far, whole, then on below them.
    channel.emit(EVENTS.REQUEST_TIMELINE);
    expect(live.at(-2)).toMatchObject({
      start: 0,
      recording: false,
      lines: ['focus     textbox "Name"'],
    });
    (document.getElementById("save") as HTMLButtonElement).click();
    await settle();
    expect(liveSection()).toMatchObject({
      recording: true,
      lines: [
        'focus     textbox "Name"',
        // Where focus was as it started again.
        'focus     textbox "Name"',
        'click     button "Save"',
      ],
    });
  });

  it("keeps a block that hadn't settled when the panel is hidden", () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    (document.getElementById("save") as HTMLButtonElement).click();
    channel.emit(EVENTS.STOP_TIMELINE);
    channel.emit(EVENTS.REQUEST_TIMELINE);
    expect(liveSection().lines).toEqual(['click     button "Save"']);
  });

  it("hands over to a play function, and starts a section of its own after it", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    (document.getElementById("save") as HTMLButtonElement).click();
    await settle();

    phase("playing");
    expect(liveSection()).toEqual({
      recording: false,
      storyId: "form--default",
      lines: [],
    });
    await play();
    phase("played");
    expect(last()?.lines).toHaveLength(5);

    // Not yet: the render goes on to its `afterEach` hooks.
    expect(liveSection().recording).toBe(false);
    phase("completing");
    phase("completed");
    phase("afterEach");
    phase("finished");
    expect(liveSection().recording).toBe(true);
    (document.getElementById("name") as HTMLInputElement).focus();
    await settle();
    expect(liveSection().lines).toEqual([
      // Where the play function left focus.
      'focus     button "Save"',
      'focus     textbox "Name"',
    ]);
    // The play function's lines stay its own.
    expect(last()?.lines).toHaveLength(5);
  });

  it("waits for a changed story to render", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    (document.getElementById("save") as HTMLButtonElement).click();
    await settle();

    channel.emit("storyChanged", "form--other");
    expect(liveSection()).toEqual({
      recording: false,
      storyId: "form--other",
      lines: [],
    });
    // The story's own render, say an autofocus: not yours.
    (document.getElementById("name") as HTMLInputElement).focus();
    await settle();
    expect(liveSection().lines).toEqual([]);
    // The last story's render finishing is not this one's.
    phase("finished", 1, "form--default");
    expect(liveSection().recording).toBe(false);

    channel.emit("storyRendered", "form--other");
    phase("finished", 2, "form--other");
    (document.getElementById("save") as HTMLButtonElement).click();
    await settle();
    expect(liveSection()).toMatchObject({
      recording: true,
      lines: ['focus     textbox "Name"', 'click     button "Save"'],
    });
  });

  it("starts after a play function that threw, which comes with no storyRendered", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    channel.emit("storyChanged", "form--fails");
    phase("playing", 1, "form--fails");
    phase("errored", 1, "form--fails");
    channel.emit("playFunctionThrewException", { message: "boom" });
    expect(last()?.status).toBe("errored");
    // Its `afterEach` hooks still run.
    expect(liveSection().recording).toBe(false);
    phase("afterEach", 1, "form--fails");
    phase("finished", 1, "form--fails");
    expect(liveSection().recording).toBe(true);
  });

  it("leaves out focus leaving the story for Storybook's own UI, not focus the story loses", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    const name = document.getElementById("name") as HTMLInputElement;
    name.focus();
    await settle();
    // A click on a manager tab: the story's frame loses focus, and Chromium
    // clears its focused element.
    // The frame's own blur comes after its element's, once the run has
    // settled: the frame still has focus as the run is handed over.
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    name.blur();
    setTimeout(() => hasFocus.mockReturnValue(false), 0);
    await settle();
    await settle();
    expect(liveSection().lines).toEqual(['focus     textbox "Name"']);

    hasFocus.mockReturnValue(true);
    name.focus();
    await settle();
    // The story drops focus itself, the frame keeping it.
    name.blur();
    await settle();
    await settle();
    expect(liveSection().lines).toEqual([
      'focus     textbox "Name"',
      'focus     textbox "Name"',
      "focus     (none)",
    ]);
    hasFocus.mockRestore();
  });

  it("starts after a story that threw before any play function played", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    channel.emit("storyChanged", "form--mount");
    // A play function that throws before `mount()`: no `playing`, no
    // `storyRendered`.
    phase("errored", 2, "form--mount");
    channel.emit("playFunctionThrewException", { message: "setup" });
    expect(last()?.status).toBe("errored");
    expect(liveSection().recording).toBe(false);
    phase("finished", 2, "form--mount");
    expect(liveSection().recording).toBe(true);
  });

  it("goes on recording through a re-render in place, as a Controls change makes", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    phase("loading");
    phase("rendering");
    // What the story announces for your change is yours.
    (document.getElementById("name") as HTMLInputElement).focus();
    await settle();
    phase("completed");
    phase("finished");
    expect(liveSection()).toMatchObject({
      recording: true,
      lines: ['focus     textbox "Name"'],
    });
  });

  it("clears what you did, and goes on recording", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    await useByHand();
    channel.emit(EVENTS.CLEAR_TIMELINE);
    expect(live.at(-1)).toMatchObject({ start: 0, recording: true, lines: [] });
    (document.getElementById("name") as HTMLInputElement).focus();
    await settle();
    expect(liveSection().lines).toEqual(['focus     textbox "Name"']);
  });

  it("records nothing by hand under a test runner", async () => {
    vi.stubGlobal("__vitest_browser__", true);
    channel.emit(EVENTS.REQUEST_TIMELINE);
    await useByHand();
    expect(liveSection()).toMatchObject({ recording: false, lines: [] });
  });

  it("stops recording what you do on cleanup", async () => {
    channel.emit(EVENTS.REQUEST_TIMELINE);
    unwire();
    const count = live.length;
    await useByHand();
    expect(live).toHaveLength(count);
  });
});
