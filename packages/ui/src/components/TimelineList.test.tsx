import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  plainTimelineReading,
  TIMELINE_NOTES,
  TimelineLegend,
  TimelineList,
  type TimelineListProps,
  type TimelineRow,
} from "./TimelineList.js";

type Reading = TimelineRow["reading"];

/** A line, and the reading `serialize`'s `readTimelineLine` gives it. */
interface Line {
  text: string;
  reading: Reading;
}

function line(
  text: string,
  parts: Partial<Reading["parts"]>,
  marks: Reading["marks"] = [],
): Line {
  const kind = text.slice(0, 10).trim();
  return {
    text,
    reading: { parts: { kind, tokens: [], hidden: false, ...parts }, marks },
  };
}

const save = line('focus     button "Save"', { role: "button", name: "Save" });
const nowhere = line("focus     (none)", { rest: "(none)" }, ["none"]);
const closeHidden = line(
  'focus     button "Close" [hidden]',
  { role: "button", name: "Close", hidden: true },
  ["hidden"],
);
const saved = line(
  'announce  status "Saved" {inserted}',
  { role: "status", name: "Saved", tokens: ["inserted"] },
  ["inserted"],
);
const shown = line(
  'announce  status "Synced" {revealed}',
  { role: "status", name: "Synced", tokens: ["revealed"] },
  ["revealed"],
);
const alert = line(
  `announce  alert "Couldn't save"`,
  { role: "alert", name: "Couldn't save" },
  ["assertive"],
);
const press = line("press     Tab", { rest: "Tab" });

/** `lines`' rows, as a view hands them over. */
function rowsOf(lines: Line[], nodeIds: string[] = []): TimelineRow[] {
  return lines.map(({ reading }, index) => ({
    key: index,
    reading,
    ...(nodeIds[index] ? { nodeId: nodeIds[index] } : {}),
  }));
}

let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  render(null, container);
  container.remove();
});

function show(props: TimelineListProps) {
  act(() => render(<TimelineList {...props} />, container));
}

const items = () => [
  ...container.querySelectorAll<HTMLElement>("ol.sn-timeline-list > li"),
];
/** Each row's line as it says it: the kind's column, then the rest. */
const lines = () =>
  items().map(
    (li) =>
      `${li.querySelector(".sn-timeline-kind")!.textContent!.padEnd(10)}${
        li.querySelector(".sn-timeline-body")!.textContent
      }`,
  );

describe("TimelineList", () => {
  it("shows each line as a row that says it, with its kind and marks", () => {
    const shown = [save, nowhere, closeHidden, saved, alert, press];
    show({ rows: rowsOf(shown), recording: false });
    expect(lines()).toEqual(shown.map(({ text }) => text));
    expect(items().map((li) => li.dataset.kind)).toEqual([
      "focus",
      "focus",
      "focus",
      "announce",
      "announce",
      "press",
    ]);
    expect(items().map((li) => li.dataset.marks)).toEqual([
      undefined,
      "none",
      "hidden",
      "inserted",
      "assertive",
      undefined,
    ]);
    // The number is the view's, not the line's.
    expect(
      items()[0]!
        .querySelector(".sn-timeline-num")!
        .getAttribute("aria-hidden"),
    ).toBe("true");
  });

  it("makes a row a button only when it can show its node", () => {
    const onHighlight = vi.fn();
    show({
      rows: rowsOf([save, closeHidden, nowhere], ["sn-1", "sn-2"]),
      recording: false,
      onHighlight,
    });
    const buttons = container.querySelectorAll<HTMLButtonElement>(
      "button.sn-timeline-line",
    );
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.title).toBe("Show on the page");
    // A mark's note in its row's description, where a keyboard finds it.
    expect(buttons[1]!.title).toBe(
      `Show on the page. ${TIMELINE_NOTES.hidden}`,
    );
    act(() => buttons[1]!.click());
    expect(onHighlight).toHaveBeenCalledWith("sn-2");

    // With nothing to show a node with, no row is a button.
    show({ rows: rowsOf([save], ["sn-1"]), recording: false });
    expect(container.querySelector("button")).toBeNull();
  });

  it("says what each mark the rows have means, once each, in order", () => {
    const key = () =>
      container.querySelector(
        'ul.sn-timeline-key[aria-label="What the marks mean"]',
      );
    show({ rows: rowsOf([save, press]), recording: false });
    expect(key()).toBeNull();

    show({
      rows: rowsOf([alert, shown, nowhere, alert, saved]),
      recording: false,
    });
    expect(
      [...key()!.querySelectorAll("li")].map((li) => li.dataset.mark),
    ).toEqual(["none", "inserted", "revealed", "assertive"]);
    expect(key()!.textContent).toContain(TIMELINE_NOTES.inserted);
    expect(key()!.textContent).toContain(TIMELINE_NOTES.revealed);
  });

  it("marks where the next line lands only while recording", () => {
    show({ rows: rowsOf([save]), recording: true });
    expect(
      container.querySelector(".sn-timeline-run[data-recording]"),
    ).not.toBeNull();
    expect(container.querySelector(".sn-timeline-tail")).not.toBeNull();
    show({ rows: rowsOf([save]), recording: false });
    expect(
      container.querySelector(".sn-timeline-run[data-recording]"),
    ).toBeNull();
    expect(container.querySelector(".sn-timeline-tail")).toBeNull();
  });

  describe("scrolling", () => {
    /** Lays the list out, as jsdom doesn't: each row 30px, in a list 100px
     *  tall. Returns where the list is scrolled to. */
    function layOut() {
      const list = container.querySelector<HTMLElement>(".sn-timeline-lines")!;
      let top = 0;
      Object.defineProperties(list, {
        clientHeight: { get: () => 100 },
        scrollTop: {
          get: () => top,
          set: (value: number) => {
            top = value;
          },
        },
      });
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        function (this: Element) {
          // Where the rows end, on screen: below the list's top by as much
          // as they reach, less what has scrolled out of view.
          const y = this.classList.contains("sn-timeline-run")
            ? items().length * 30 - top
            : 0;
          return { top: y, bottom: y } as DOMRect;
        },
      );
      return () => top;
    }
    const saves = (count: number) =>
      rowsOf(Array.from({ length: count }, () => save));

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("follows the newest of rows that can go on", () => {
      show({ rows: [], recording: false });
      const top = layOut();
      show({ rows: saves(10), recording: false });
      // The tenth row's end at the list's foot, with room under it.
      expect(top()).toBe(300 - 100 + 8);
    });

    it("opens a finished run at its first line, and follows one being watched", () => {
      show({ rows: [], recording: false });
      const top = layOut();

      // A run that ended before the list showed it: read from the start.
      show({ rows: saves(10), recording: false, finished: true });
      expect(top()).toBe(0);
      // The same rows again: the list stays where it is.
      show({ rows: saves(10), recording: false, finished: true });
      expect(top()).toBe(0);

      // A new run, watched as it records: each new row followed, the ones
      // that come with its end too.
      show({ rows: [], recording: true });
      show({ rows: saves(6), recording: true });
      expect(top()).toBe(180 - 100 + 8);
      show({ rows: saves(8), recording: false, finished: true });
      expect(top()).toBe(240 - 100 + 8);
    });
  });

  it("shows its children only while there is no row, and no empty list", () => {
    show({
      rows: [],
      recording: true,
      children: <p id="empty">Nothing yet</p>,
    });
    expect(container.querySelector("#empty")).not.toBeNull();
    expect(container.querySelector("ol")).toBeNull();
    expect(container.querySelector(".sn-timeline-tail")).toBeNull();

    show({
      rows: rowsOf([save]),
      recording: true,
      children: <p id="empty">Nothing yet</p>,
    });
    expect(container.querySelector("#empty")).toBeNull();
  });

  it("is a named region the keyboard can focus only when given a label", () => {
    const lines = () => container.querySelector(".sn-timeline-lines")!;
    show({ rows: rowsOf([save]), recording: false });
    expect(lines().getAttribute("role")).toBeNull();
    expect(lines().getAttribute("tabindex")).toBeNull();

    show({ rows: rowsOf([save]), recording: false, regionLabel: "Play" });
    expect(lines().getAttribute("role")).toBe("region");
    expect(lines().getAttribute("aria-label")).toBe("Play");
    expect(lines().getAttribute("tabindex")).toBe("0");
    // WebKit drops a markerless list's semantics without the role.
    expect(lines().querySelector("ol")!.getAttribute("role")).toBe("list");
  });
});

describe("plainTimelineReading", () => {
  it("reads a line no further than its kind, unmarked", () => {
    expect(plainTimelineReading('focus     button "Save"')).toEqual({
      parts: {
        kind: "focus",
        tokens: [],
        hidden: false,
        rest: 'button "Save"',
      },
      marks: [],
    });
  });

  it("shows such a line whole", () => {
    const text = 'announce  status "Saved" {inserted}';
    show({
      rows: [{ key: 0, reading: plainTimelineReading(text) }],
      recording: false,
    });
    expect(lines()).toEqual([text]);
    expect(items()[0]!.dataset.marks).toBeUndefined();
  });
});

describe("TimelineLegend", () => {
  it("lists each kind with its mark and what a line of it says", () => {
    act(() =>
      render(
        <TimelineLegend
          entries={[
            { kind: "focus", meaning: "focus came to rest" },
            { kind: "click", meaning: "the play function clicked" },
          ]}
        />,
        container,
      ),
    );
    const entries = [
      ...container.querySelectorAll("ul.sn-timeline-legend > li"),
    ];
    expect(entries.map((li) => li.getAttribute("data-kind"))).toEqual([
      "focus",
      "click",
    ]);
    expect(entries[1]!.textContent).toBe("clickthe play function clicked");
    expect(
      entries[1]!
        .querySelector(".sn-timeline-legend-mark")!
        .getAttribute("aria-hidden"),
    ).toBe("true");
  });
});
