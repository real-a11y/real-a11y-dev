import type { TimelineEvent } from "@real-a11y-dev/core";
import { TIMELINE_NOTES } from "@real-a11y-dev/semantic-navigator-ui";
import {
  readTimelineLine,
  serializeTimeline,
  TIMELINE_MARKS,
} from "@real-a11y-dev/serialize";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EVENTS, type TimelinePayload } from "./constants.js";

// The manager channel, and the ResizeObserver the panel reads its own
// visibility from, as in-memory stand-ins.
const sb = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;
  const listeners = new Map<string, Set<Listener>>();
  return {
    /** Every event put on the channel, from either side, in order. */
    emitted: [] as string[],
    listenerCount: (event: string) => listeners.get(event)?.size ?? 0,
    channel: {
      on(event: string, cb: Listener) {
        const set = listeners.get(event) ?? new Set();
        set.add(cb);
        listeners.set(event, set);
      },
      off(event: string, cb: Listener) {
        listeners.get(event)?.delete(cb);
      },
      emit(event: string, ...args: unknown[]) {
        sb.emitted.push(event);
        for (const cb of listeners.get(event) ?? []) cb(...args);
      },
    },
  };
});

vi.mock("storybook/manager-api", () => ({
  addons: { getChannel: () => sb.channel },
}));

const { TimelinePanel, STATUS_TEXT, timelineRows } =
  await import("./timeline-panel.js");

const observers = new Set<{ cb: ResizeObserverCallback }>();
class FakeResizeObserver {
  constructor(public cb: ResizeObserverCallback) {}
  observe() {
    observers.add(this);
  }
  disconnect() {
    observers.delete(this);
  }
}

/** Storybook laying the panel out at `width` × `height` (0 when it hides it). */
async function resize(width: number, height: number) {
  await act(async () => {
    for (const o of [...observers]) {
      o.cb(
        [{ contentRect: { width, height } } as ResizeObserverEntry],
        o as unknown as ResizeObserver,
      );
    }
  });
}

async function fromPreview(payload: TimelinePayload) {
  await act(async () => sb.channel.emit(EVENTS.TIMELINE_UPDATED, payload));
}

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  sb.emitted.length = 0;
  observers.clear();
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  // The stylesheet the build inlines.
  vi.stubGlobal("__SN_STYLES__", ".sn-timeline{}");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<TimelinePanel />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** The panel's shadow root, where it renders. */
const shadow = () => host.firstElementChild!.shadowRoot!;
const status = () => shadow().querySelector('[role="status"]')?.textContent;
const rows = () => [
  ...shadow().querySelectorAll<HTMLElement>(
    "ol[aria-label='Timeline'] > li.sn-timeline-item",
  ),
];
/** Each row's kind, and its line as the row says it: the kind's column,
 *  then the rest. */
const items = () =>
  rows().map((li) => [
    li.dataset.kind,
    `${li.querySelector(".sn-timeline-kind")!.textContent!.padEnd(10)}${
      li.querySelector(".sn-timeline-body")!.textContent
    }`,
  ]);

/** What the preview sends for `events`: each line, and its reading. */
function recorded(
  events: TimelineEvent[],
): Pick<TimelinePayload, "lines" | "readings"> {
  const lines = events.map((event) => serializeTimeline([event]));
  return {
    lines,
    readings: lines.map((line, i) => readTimelineLine(events[i]!, line)),
  };
}

const save: TimelineEvent = {
  kind: "focus",
  stop: {
    role: "button",
    name: "Save",
    description: "",
    states: {},
    properties: {},
    isExposedToAT: true,
  },
  hidden: false,
};
const failed: TimelineEvent = {
  kind: "announce",
  role: "status",
  text: "Couldn't save",
  live: "assertive",
};

describe("TimelinePanel", () => {
  it("asks for the timeline only while it can be seen", async () => {
    expect(sb.emitted).toEqual([]);
    await resize(600, 300);
    expect(sb.emitted).toEqual([EVENTS.REQUEST_TIMELINE]);
    await resize(0, 0);
    expect(sb.emitted).toEqual([EVENTS.REQUEST_TIMELINE, EVENTS.STOP_TIMELINE]);
    expect(sb.listenerCount(EVENTS.TIMELINE_UPDATED)).toBe(0);
  });

  it("asks again when the preview reloads", async () => {
    await resize(600, 300);
    await act(async () => sb.channel.emit(EVENTS.PREVIEW_READY));
    expect(
      sb.emitted.filter((e) => e === EVENTS.REQUEST_TIMELINE),
    ).toHaveLength(2);
  });

  it("renders in a shadow root holding the inlined stylesheet", async () => {
    expect(shadow().querySelector("style")?.textContent).toBe(".sn-timeline{}");
    expect(
      shadow().querySelector(".sn-sb-host > .sn-root.sn-timeline"),
    ).not.toBeNull();
  });

  it("is a named region the keyboard can scroll, holding a list", async () => {
    await resize(600, 300);
    await fromPreview({ storyId: "a", status: "played", ...recorded([save]) });
    const region = shadow().querySelector('[role="region"]');
    expect(region?.getAttribute("aria-label")).toBe("Play function timeline");
    expect(region?.getAttribute("tabindex")).toBe("0");
    // WebKit drops a markerless list's semantics without the role.
    expect(region?.querySelector("ol")?.getAttribute("role")).toBe("list");
  });

  it("says no play function has run before one has, and what each kind of line is", async () => {
    await resize(600, 300);
    expect(status()).toBe(STATUS_TEXT.idle);
    expect(items()).toEqual([]);
    expect(
      [...shadow().querySelectorAll(".sn-timeline-legend > li")].map((li) =>
        li.getAttribute("data-kind"),
      ),
    ).toEqual(["focus", "announce", "click", "type", "press"]);
  });

  it("lists the lines, one row each, styled from what the preview read", async () => {
    await resize(600, 300);
    await fromPreview({
      storyId: "form--default",
      status: "played",
      ...recorded([save, failed]),
    });
    expect(status()).toBe(STATUS_TEXT.played);
    // Each row says its line.
    expect(items()).toEqual([
      ["focus", 'focus     button "Save"'],
      ["announce", 'announce  status "Couldn\'t save" {live=assertive}'],
    ]);
    const [, assertive] = rows();
    expect(assertive!.dataset.marks).toBe("assertive");
    expect(
      assertive!.querySelector(".sn-timeline-token--assertive")?.textContent,
    ).toBe("live=assertive");
    // No row is a button: the panel can't show a line's node.
    expect(shadow().querySelector("ol button")).toBeNull();
    // What the mark means, in reach of a screen reader.
    expect(
      shadow().querySelector('[aria-label="What the marks mean"]')?.textContent,
    ).toBe(" Assertive: a screen reader interrupts itself to say it");
  });

  it("shows each line whole from a preview that sends no readings", async () => {
    await resize(600, 300);
    await fromPreview({
      storyId: "a",
      status: "played",
      lines: ['focus     button "Save"', "press     Tab"],
    });
    expect(items()).toEqual([
      ["focus", 'focus     button "Save"'],
      ["press", "press     Tab"],
    ]);
    expect(rows().map((li) => li.dataset.marks)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("says how a play function ended", async () => {
    await resize(600, 300);
    await fromPreview({ storyId: "a", status: "errored", lines: [] });
    expect(status()).toBe(STATUS_TEXT.errored);
    expect(
      shadow().querySelector(".sn-timeline-bar[data-note]"),
    ).not.toBeNull();
    expect(shadow().textContent).toContain("(nothing recorded)");
    await fromPreview({ storyId: "a", status: "recording", lines: [] });
    expect(status()).toBe(STATUS_TEXT.recording);
    expect(shadow().querySelector(".sn-timeline-bar[data-note]")).toBeNull();
    expect(shadow().textContent).not.toContain("(nothing recorded)");
  });

  it("marks where the next line lands only while recording", async () => {
    await resize(600, 300);
    await fromPreview({
      storyId: "a",
      status: "recording",
      ...recorded([save]),
    });
    expect(shadow().querySelector(".sn-timeline-tail")).not.toBeNull();
    await fromPreview({ storyId: "a", status: "played", ...recorded([save]) });
    expect(shadow().querySelector(".sn-timeline-tail")).toBeNull();
  });

  describe("scrolling", () => {
    /** Where the panel's list is scrolled to, as `layOut` lays it out. */
    let top: number;
    const isList = (el: Element) => el.classList.contains("sn-timeline-lines");
    const saves = (count: number) =>
      recorded(Array.from({ length: count }, () => save));

    // jsdom lays nothing out: each row is 30px of a list 100px tall. On the
    // prototype, so a list the panel mounts afresh is laid out too.
    beforeEach(() => {
      top = 0;
      vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(
        function (this: Element) {
          return isList(this) ? 100 : 0;
        },
      );
      vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(
        function (this: Element) {
          return isList(this) ? top : 0;
        },
      );
      vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(
        function (this: Element, value: number) {
          if (isList(this)) top = value;
        },
      );
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        function (this: Element) {
          // Where the rows end, on screen: below the list's top by as much
          // as they reach, less what has scrolled out of view.
          const y = this.classList.contains("sn-timeline-run")
            ? rows().length * 30 - top
            : 0;
          return { top: y, bottom: y } as DOMRect;
        },
      );
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("opens a run that ended before it showed at the first step, and follows one it watches", async () => {
      await resize(600, 300);
      // The tab opened after the play function ran: its first step in view.
      await fromPreview({ storyId: "a", status: "played", ...saves(10) });
      expect(top).toBe(0);

      // A rerun, watched: each new row followed, the last ones too.
      await fromPreview({ storyId: "a", status: "recording", ...saves(0) });
      await fromPreview({ storyId: "a", status: "recording", ...saves(6) });
      expect(top).toBe(180 - 100 + 8);
      await fromPreview({ storyId: "a", status: "played", ...saves(8) });
      expect(top).toBe(240 - 100 + 8);
    });

    it("opens another story's run, played while the tab was hidden, at its first step", async () => {
      await resize(600, 300);
      // Three rows fit: the list is at their end.
      await fromPreview({ storyId: "a", status: "played", ...saves(3) });
      // Hidden, the panel hears nothing of the story changing, or of the
      // new story's play function; shown again, it gets where that ended.
      await resize(0, 0);
      await resize(600, 300);
      await fromPreview({ storyId: "b", status: "played", ...saves(10) });
      expect(top).toBe(0);
    });
  });

  it("unmounts what it rendered in its shadow root when it unmounts", async () => {
    await resize(600, 300);
    const rendered = shadow();
    await act(async () => root.unmount());
    expect(rendered.querySelector(".sn-timeline")).toBeNull();
    // For afterEach's own unmount.
    root = createRoot(document.createElement("div"));
  });
});

describe("timelineRows", () => {
  it("has a note in the key for each mark the reader gives, in its order", () => {
    // The UI package restates the reader's marks rather than depending on
    // `serialize`: a mark added there fails to compile where a reading is
    // handed to the rows, and one reordered fails here.
    expect(Object.keys(TIMELINE_NOTES)).toEqual([...TIMELINE_MARKS]);
  });

  it("reads each line whole when the readings don't match the lines", () => {
    const { readings } = recorded([save]);
    const rows = timelineRows({
      lines: ['focus     button "Save"', "press     Tab"],
      readings,
    });
    expect(rows.map((row) => row.reading.parts)).toEqual([
      { kind: "focus", tokens: [], hidden: false, rest: 'button "Save"' },
      { kind: "press", tokens: [], hidden: false, rest: "Tab" },
    ]);
  });
});
