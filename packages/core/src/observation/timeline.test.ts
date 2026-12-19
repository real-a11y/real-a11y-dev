import { afterEach, describe, expect, it } from "vitest";

import {
  startTimeline,
  timelineProblem,
  type TimelineEvent,
} from "../index.js";

import { heardAt } from "./timeline-regions.js";

// The recorder's events. What they record, and in what order, is pinned line
// by line in `testing`'s timeline suite through `serializeTimeline`; these
// pin the shape a caller outside the page reads, and the gates on it.

/** Let the page's microtasks and the observer's callback run. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function byId(id: string): HTMLElement {
  return document.getElementById(id)!;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("startTimeline", () => {
  it("records focus as the tab order's stop, and an announcement as its parts", async () => {
    document.body.innerHTML = `<main><button id="b" aria-expanded="false">Save</button><p role="status" id="s"></p></main>`;
    const recording = startTimeline(document.querySelector("main")!);
    byId("b").focus();
    byId("s").textContent = "Saved.";
    await tick();
    const events = recording.stop();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      kind: "focus",
      hidden: false,
      stop: { role: "button", name: "Save", states: { expanded: false } },
    });
    expect(events[1]).toEqual({
      kind: "announce",
      role: "status",
      text: "Saved.",
      live: "polite",
    });
  });

  it("carries the region's own politeness, whatever its role implies", async () => {
    document.body.innerHTML = `<main><div aria-live="assertive" id="p"></div></main>`;
    const recording = startTimeline(document.querySelector("main")!);
    byId("p").textContent = "Offline.";
    await tick();
    expect(recording.stop()).toEqual([
      {
        kind: "announce",
        role: "generic",
        text: "Offline.",
        live: "assertive",
      },
    ]);
  });

  it("marks a region that arrived holding its text inserted, an alert too, and leaves the field off otherwise", async () => {
    document.body.innerHTML = `<main><p role="status" id="s"></p></main>`;
    await tick();
    const main = document.querySelector("main")!;
    const recording = startTimeline(main);
    main.insertAdjacentHTML(
      "beforeend",
      `<div><p role="alert">Session expired.</p></div>`,
    );
    await tick();
    byId("s").textContent = "Saved.";
    await tick();
    const events = recording.stop();
    expect(events).toEqual([
      {
        kind: "announce",
        role: "alert",
        text: "Session expired.",
        live: "assertive",
        inserted: true,
      },
      { kind: "announce", role: "status", text: "Saved.", live: "polite" },
    ]);
    expect(events[1]).not.toHaveProperty("inserted");
  });

  it("marks a region revealed holding its text revealed, and leaves the field off one written into while shown", async () => {
    document.body.innerHTML = `<main>
      <p role="status" id="s" hidden></p>
      <p role="alert" id="a" aria-hidden="true"></p>
    </main>`;
    await tick();
    const recording = startTimeline(document.querySelector("main")!);
    byId("s").textContent = "Saved.";
    byId("s").hidden = false;
    byId("a").textContent = "Card declined.";
    byId("a").removeAttribute("aria-hidden");
    await tick();
    byId("s").textContent = "Synced.";
    await tick();
    const events = recording.stop();
    expect(events).toEqual([
      {
        kind: "announce",
        role: "status",
        text: "Saved.",
        live: "polite",
        revealed: true,
      },
      {
        kind: "announce",
        role: "alert",
        text: "Card declined.",
        live: "assertive",
        revealed: true,
      },
      { kind: "announce", role: "status", text: "Synced.", live: "polite" },
    ]);
    expect(events[2]).not.toHaveProperty("revealed");
    expect(events[0]).not.toHaveProperty("inserted");
  });

  it("leaves inserted off an alert added to a live container already on the page", async () => {
    document.body.innerHTML = `<main><div role="log" id="log"></div></main>`;
    await tick();
    const recording = startTimeline(document.querySelector("main")!);
    byId("log").insertAdjacentHTML(
      "beforeend",
      `<p role="alert">Session expired.</p>`,
    );
    await tick();
    const [event] = recording.stop();
    expect(event).toMatchObject({ kind: "announce", role: "alert" });
    expect(event).not.toHaveProperty("inserted");
  });

  it("records focus resting on nothing as a stop of null", async () => {
    document.body.innerHTML = `<main><button id="b">Save</button></main>`;
    byId("b").focus();
    const recording = startTimeline(document.querySelector("main")!);
    byId("b").blur();
    await tick();
    expect(recording.stop().map((e) => e.kind === "focus" && e.stop)).toEqual([
      expect.objectContaining({ name: "Save" }),
      null,
    ]);
  });

  it("marks a stop assistive tech can't reach hidden, and names one the tree never walked by its role", () => {
    document.body.innerHTML = `<main><div aria-hidden="true"><button id="a">A</button></div><button id="h" hidden>H</button></main>`;
    const recording = startTimeline(document.querySelector("main")!);
    byId("a").focus();
    byId("h").focus();
    const events = recording.stop();
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      kind: "focus",
      hidden: true,
      stop: {
        role: "button",
        name: "",
        description: "",
        states: {},
        properties: {},
        isExposedToAT: false,
      },
    });
  });

  it("never carries a focused field's value, nor a sensitive field's chosen option", () => {
    // Which option of a card-expiry popup holds focus says which month is
    // chosen (ADR-0001).
    document.body.innerHTML = `<main>
      <label>Note <input id="note" value="call Sam back"></label>
      <input role="combobox" aria-label="Month" aria-expanded="true" aria-controls="lb" autocomplete="cc-exp-month">
      <ul role="listbox" id="lb" aria-label="Months">
        <li role="option" tabindex="-1">01</li>
        <li role="option" tabindex="0" id="chosen" aria-selected="true">03</li>
      </ul>
    </main>`;
    const main = document.querySelector("main")!;
    const recording = startTimeline(main);
    byId("note").focus();
    const note = recording.stop();
    expect(JSON.stringify(note)).not.toContain("call Sam back");
    expect(note[0]).toMatchObject({ stop: { role: "textbox", name: "Note" } });

    const chosen = startTimeline(main);
    byId("chosen").focus();
    const events = chosen.stop();
    expect(JSON.stringify(events)).not.toContain("03");
    expect(events.at(-1)).toMatchObject({
      stop: { role: "option", name: "[redacted]" },
    });
  });

  it("says each time focus comes to rest somewhere else, in the root or outside it", async () => {
    document.body.innerHTML = `<button id="a">A</button><main><button id="b">B</button></main><button id="c">C</button>`;
    let moves = 0;
    const lines: TimelineEvent[] = [];
    const recording = startTimeline(document.querySelector("main")!, {
      onFocusMove: () => moves++,
      onEvents: (events) => lines.push(...events),
    });
    // Between two elements outside the root: no line, and still a move.
    byId("a").focus();
    await tick();
    byId("c").focus();
    await tick();
    expect([moves, lines.length]).toEqual([2, 0]);
    byId("b").focus();
    await tick();
    expect([moves, lines.length]).toEqual([3, 1]);
    // Focus that stays put is no move.
    byId("b").focus();
    await tick();
    expect(moves).toBe(3);
    recording.stop();
  });

  it("hands onEvents where focus starts, then each run of events as its block settles", async () => {
    document.body.innerHTML = `<main><button id="a">A</button><button id="b">B</button><p role="status" id="s"></p></main>`;
    byId("a").focus();
    await tick();
    const runs: (readonly TimelineEvent[])[] = [];
    const recording = startTimeline(document.querySelector("main")!, {
      onEvents: (events) => runs.push(events),
    });
    byId("s").textContent = "Ready.";
    await tick();
    byId("b").focus();
    await tick();
    const events = recording.stop();
    expect(runs.map((run) => run.map((e) => e.kind))).toEqual([
      ["focus"],
      ["announce"],
      ["focus"],
    ]);
    expect(runs.flat()).toEqual(events);
  });

  it.each([
    ["without onEvents", undefined],
    ["with onEvents", () => {}],
  ])(
    "reads the page's first block whole when focus starts in the root, %s",
    async (_, onEvents) => {
      // A status the page clears in a microtask it queued before setting it
      // never reached a screen reader: the block settles with it empty.
      document.body.innerHTML = `<main><button id="a">A</button><p role="status" id="s"></p></main>`;
      byId("a").focus();
      // A block of its own: the markup's mutations queued the observers'
      // delivery, which would otherwise come before the cleanup.
      await tick();
      const recording = startTimeline(document.querySelector("main")!, {
        onEvents,
      });
      queueMicrotask(() => {
        byId("s").textContent = "";
      });
      byId("s").textContent = "Saving…";
      await tick();
      expect(recording.stop().map((e) => e.kind)).toEqual(["focus"]);
    },
  );

  it("never calls onEvents from inside itself, though it stops with a change unread", async () => {
    document.body.innerHTML = `<main><button id="a">A</button><p role="status" id="s"></p></main>`;
    byId("a").focus();
    await tick();
    const runs: string[][] = [];
    let depth = 0;
    let deepest = 0;
    const recording = startTimeline(document.querySelector("main")!, {
      onEvents: (events) => {
        deepest = Math.max(deepest, ++depth);
        try {
          // Reads the status below before the observer delivers it.
          recording.stop();
          runs.push(events.map((e) => e.kind));
        } finally {
          depth--;
        }
      },
    });
    byId("s").textContent = "Saved.";
    await tick();
    expect(deepest).toBe(1);
    expect(runs).toEqual([["focus"], ["announce"]]);
  });

  it("hands onEvents every run though a call throws after stopping with a change unread", () => {
    document.body.innerHTML = `<main><p role="status" id="s"></p><p role="alert" id="t"></p></main>`;
    const runs: string[][] = [];
    let inner: readonly TimelineEvent[] | undefined;
    const recording = startTimeline(document.querySelector("main")!, {
      onEvents: (events) => {
        runs.push(events.map((e) => (e.kind === "announce" ? e.text : "")));
        if (runs.length > 1) return;
        byId("t").textContent = "Offline.";
        inner = recording.stop();
        throw new Error("the bridge is gone");
      },
    });
    byId("s").textContent = "Saved.";
    expect(() => recording.stop()).toThrow("the bridge is gone");
    expect(runs).toEqual([["Saved."], ["Offline."]]);
    expect(recording.stop()).toBe(inner);
    expect(inner).toHaveLength(2);
  });

  it("never calls onEvents before startTimeline returns", async () => {
    document.body.innerHTML = `<main><button id="a">A</button></main>`;
    byId("a").focus();
    let stopped: readonly TimelineEvent[] | undefined;
    // Called from inside startTimeline, this would read `recording` before
    // it is initialized, and throw.
    const recording = startTimeline(document.querySelector("main")!, {
      onEvents: () => {
        stopped = recording.stop();
      },
    });
    expect(stopped).toBeUndefined();
    await tick();
    expect(stopped).toHaveLength(1);
  });

  it("detaches at stop though onEvents throws there", async () => {
    document.body.innerHTML = `<main><p role="status" id="s"></p></main>`;
    let calls = 0;
    const recording = startTimeline(document.querySelector("main")!, {
      onEvents: () => {
        calls++;
        throw new Error("the bridge is gone");
      },
    });
    byId("s").textContent = "Saved.";
    expect(() => recording.stop()).toThrow("the bridge is gone");
    expect(calls).toBe(1);
    // Detached: the page's next change reaches nobody.
    byId("s").textContent = "Later.";
    await tick();
    expect(calls).toBe(1);
    expect(
      recording.stop().map((e) => e.kind === "announce" && e.text),
    ).toEqual(["Saved."]);
  });

  it("returns the same events from a second stop, and records nothing after the first", async () => {
    document.body.innerHTML = `<main><p role="status" id="s"></p></main>`;
    const recording = startTimeline(document.querySelector("main")!);
    const events = recording.stop();
    byId("s").textContent = "Later.";
    await tick();
    expect(recording.stop()).toBe(events);
    expect(events).toEqual([]);
    expect(Object.isFrozen(events)).toBe(true);
  });

  it("hands out events no reader can change for another", async () => {
    document.body.innerHTML = `<main><button id="b" aria-expanded="false">Menu</button><p role="status" id="s"></p></main>`;
    const recording = startTimeline(document.querySelector("main")!);
    byId("b").focus();
    byId("s").textContent = "Saved.";
    await tick();
    const [focus, announce] = recording.stop();
    expect(Object.isFrozen(announce)).toBe(true);
    expect(Object.isFrozen(focus)).toBe(true);
    if (focus?.kind !== "focus" || !focus.stop) throw new Error("no stop");
    expect(Object.isFrozen(focus.stop)).toBe(true);
    expect(Object.isFrozen(focus.stop.states)).toBe(true);
    expect(Object.isFrozen(focus.stop.properties)).toBe(true);
  });

  it("throws, naming itself, on a root or options that can record nothing", () => {
    const detached = document.createElement("main");
    expect(() => startTimeline(detached)).toThrow(
      /^startTimeline: the root isn't in the document/,
    );
    expect(() =>
      startTimeline(document.body, {
        focus: false,
        announcements: false,
        interactions: false,
      }),
    ).toThrow(/^startTimeline: .* records nothing/);
    // Interactions are on by default, so turning the other two off still
    // records something.
    expect(
      timelineProblem(document.body, { focus: false, announcements: false }),
    ).toBeNull();
    // A falsy value turns a kind off as the recorder reads it, so it can't
    // slip past the check.
    expect(
      timelineProblem(document.body, {
        focus: 0,
        announcements: null,
        interactions: "",
      } as never),
    ).toMatch(/records nothing/);
    expect(timelineProblem(null)).toBe("expected a DOM Element, received null");
    expect(timelineProblem(document.body)).toBeNull();
  });

  it("records interactions by default, and none when told not to", async () => {
    document.body.innerHTML = `<main><button id="b">Save</button></main>`;
    await tick();
    const act = async (): Promise<void> => {
      byId("b").click();
      byId("b").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await tick();
    };
    const main = document.querySelector("main")!;
    const byDefault = startTimeline(main);
    await act();
    expect(byDefault.stop().map((e) => e.kind)).toEqual(["click", "press"]);
    const without = startTimeline(main, { interactions: false });
    await act();
    expect(without.stop()).toEqual([]);
  });

  it("records a press, a click and typing as events, placed among focus and announcements", async () => {
    document.body.innerHTML = `<main><button id="b">Save</button><label>Email <input id="e"></label><p role="status" id="s"></p></main>`;
    await tick();
    const recording = startTimeline(document.querySelector("main")!, {
      interactions: true,
    });
    byId("b").addEventListener("click", () => {
      byId("s").textContent = "Saved.";
    });
    byId("b").focus();
    byId("b").click();
    await tick();
    byId("b").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        bubbles: true,
      }),
    );
    byId("e").focus();
    await tick();
    for (const ch of "ab") {
      byId("e").dispatchEvent(
        new InputEvent("input", { bubbles: true, data: ch }),
      );
      await tick();
    }
    const events = recording.stop();
    expect(events.map((e) => e.kind)).toEqual([
      "focus",
      "click",
      "announce",
      "press",
      "focus",
      "type",
    ]);
    expect(events[1]).toEqual({
      kind: "click",
      hidden: false,
      target: expect.objectContaining({ role: "button", name: "Save" }),
    });
    expect(events[3]).toEqual({
      kind: "press",
      key: "Tab",
      modifiers: ["Shift"],
    });
    expect(events[5]).toMatchObject({
      kind: "type",
      hidden: false,
      target: { role: "textbox", name: "Email" },
    });
    for (const event of events.slice(1)) {
      expect(Object.isFrozen(event)).toBe(true);
    }
    const press = events[3];
    if (press?.kind !== "press") throw new Error("no press");
    expect(Object.isFrozen(press.modifiers)).toBe(true);
    const click = events[1];
    if (click?.kind !== "click") throw new Error("no click");
    expect(Object.isFrozen(click.target)).toBe(true);
    expect(Object.isFrozen(click.target.states)).toBe(true);
  });

  it("never carries a typed character, a password, or input data in an event", async () => {
    // ADR-0001: the field, never the characters.
    document.body.innerHTML = `<main>
      <label>Note <input id="note"></label>
      <label>Card <input id="cc" autocomplete="cc-number" aria-describedby="h" required></label>
      <p id="h">16 digits</p>
      <label>Password <input type="password" id="pw"></label>
    </main>`;
    await tick();
    const recording = startTimeline(document.querySelector("main")!, {
      interactions: true,
    });
    for (const [id, text] of [
      ["note", "zqx"],
      ["cc", "4111"],
      ["pw", "hunter2"],
    ] as const) {
      const field = byId(id) as HTMLInputElement;
      field.focus();
      for (const ch of text) {
        field.dispatchEvent(
          new KeyboardEvent("keydown", { key: ch, bubbles: true }),
        );
        field.dispatchEvent(
          new InputEvent("beforeinput", { bubbles: true, data: ch }),
        );
        field.value += ch;
        field.dispatchEvent(
          new InputEvent("input", { bubbles: true, data: ch }),
        );
        await tick();
      }
    }
    const events = recording.stop();
    const json = JSON.stringify(events);
    for (const secret of ["zqx", "4111", "hunter2"]) {
      expect(json).not.toContain(secret);
    }
    expect(events.filter((e) => e.kind === "press")).toEqual([]);
    // A sensitive field's type event says its role and name alone.
    expect(events.filter((e) => e.kind === "type")).toEqual([
      expect.objectContaining({
        target: expect.objectContaining({ name: "Note" }),
      }),
      {
        kind: "type",
        hidden: false,
        target: {
          role: "textbox",
          name: "Card",
          description: "",
          states: {},
          properties: {},
          isExposedToAT: true,
        },
      },
      expect.objectContaining({
        target: expect.objectContaining({ name: "Password", states: {} }),
      }),
    ]);
  });

  it("records interactions alone, with focus and announcements off", async () => {
    document.body.innerHTML = `<main><button id="b">Save</button></main>`;
    await tick();
    expect(
      timelineProblem(document.body, {
        focus: false,
        announcements: false,
        interactions: true,
      }),
    ).toBeNull();
    const recording = startTimeline(document.querySelector("main")!, {
      focus: false,
      announcements: false,
      interactions: true,
    });
    byId("b").click();
    await tick();
    expect(recording.stop().map((e) => e.kind)).toEqual(["click"]);
  });
});

describe("startTimeline({ redactInput })", () => {
  // Strict mode (ADR-0001) names the focused node as a strict tree does, so
  // a name built from what a user typed never leaves the page.
  const html = `<main><div contenteditable="true"><a href="#" id="a">my secret draft</a></div></main>`;

  it("withholds a focused name that carries typed text", async () => {
    document.body.innerHTML = html;
    const recording = startTimeline(document.querySelector("main")!, {
      redactInput: true,
    });
    byId("a").focus();
    await tick();
    const [event] = recording.stop();
    expect(event).toMatchObject({ kind: "focus" });
    expect(JSON.stringify(event)).not.toMatch(/secret|draft/);
  });

  it("withholds an inserted editor region's text, and still marks it inserted", async () => {
    document.body.innerHTML = `<main></main>`;
    await tick();
    const main = document.querySelector("main")!;
    const recording = startTimeline(main, { redactInput: true });
    main.insertAdjacentHTML(
      "beforeend",
      `<div contenteditable="true" aria-live="polite">token 1234 typed</div>`,
    );
    await tick();
    const events = recording.stop();
    expect(events).toEqual([
      {
        kind: "announce",
        role: "generic",
        text: "[redacted]",
        live: "polite",
        inserted: true,
      },
    ]);
    expect(JSON.stringify(events)).not.toMatch(/1234|token|typed/);
  });

  it("names it from its text without strict mode", async () => {
    document.body.innerHTML = html;
    const recording = startTimeline(document.querySelector("main")!);
    byId("a").focus();
    await tick();
    expect(recording.stop()[0]).toMatchObject({
      kind: "focus",
      stop: { name: "my secret draft" },
    });
  });
});

describe("startTimeline({ redactInput, interactions })", () => {
  // With interactions on, a focus move that an interaction follows in the
  // same block is named when the interaction is read, not after: that read
  // has to be strict too. A click's target is read strictly either way.
  const html = `<main><div contenteditable="true"><a href="#" id="a">my secret draft</a></div></main>`;

  it("withholds typed text from a focus line read at an interaction, and from a click", async () => {
    document.body.innerHTML = html;
    const recording = startTimeline(document.querySelector("main")!, {
      interactions: true,
      redactInput: true,
    });
    const a = byId("a");
    a.focus();
    a.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    a.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await tick();
    const events = recording.stop();
    expect(events.map((e) => e.kind)).toEqual(["focus", "press", "click"]);
    expect(JSON.stringify(events)).not.toMatch(/secret|draft/);
  });

  it("names the focus line from its text without strict mode, and still the click strictly", async () => {
    document.body.innerHTML = html;
    const recording = startTimeline(document.querySelector("main")!, {
      interactions: true,
    });
    const a = byId("a");
    a.focus();
    a.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    a.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await tick();
    const [focus, , click] = recording.stop();
    expect(focus).toMatchObject({ stop: { name: "my secret draft" } });
    expect(JSON.stringify(click)).not.toMatch(/secret|draft/);
  });
});

describe("startTimeline({ redactInput }) and a list's options", () => {
  // Strict mode withholds the option of any choice field, not only a
  // sensitive one, as a strict tab order does: which option holds focus, or
  // was clicked, says which choice is made.
  const html = `<main><ul role="listbox" aria-label="Shipping">
    <li role="option" tabindex="0" id="opt">Overnight to 12 Elm St</li>
  </ul></main>`;

  it("withholds a focused or clicked option's name in strict mode", async () => {
    document.body.innerHTML = html;
    const recording = startTimeline(document.querySelector("main")!, {
      interactions: true,
      redactInput: true,
    });
    byId("opt").focus();
    await tick();
    byId("opt").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await tick();
    const events = recording.stop();
    expect(events).toMatchObject([
      { kind: "focus", stop: { role: "option", name: "[redacted]" } },
      { kind: "click", target: { role: "option", name: "[redacted]" } },
    ]);
    expect(JSON.stringify(events)).not.toMatch(/Elm/);
  });

  it("withholds a clicked option that can't take focus in strict mode", async () => {
    // No tabindex: the extraction marks only a node that can take focus, so
    // the click line has to find the option itself.
    document.body.innerHTML = `<main><ul role="listbox" aria-label="Shipping">
      <li role="option" id="opt">Overnight to 12 Elm St</li>
    </ul></main>`;
    const recording = startTimeline(document.querySelector("main")!, {
      interactions: true,
      redactInput: true,
    });
    byId("opt").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await tick();
    const events = recording.stop();
    expect(events).toMatchObject([
      { kind: "click", target: { role: "option", name: "[redacted]" } },
    ]);
    expect(JSON.stringify(events)).not.toMatch(/Elm/);
  });

  it("withholds the keys that move through a choice field in strict mode", async () => {
    // How far the keys moved is the choice: two ArrowDowns from the first
    // option of a page anyone can read.
    document.body.innerHTML = `<main>
      <select id="sel" aria-label="Shipping"><option>Standard</option><option>Express</option><option>Overnight to 12 Elm St</option></select>
      <ul role="listbox" aria-label="Speed"><li role="option" tabindex="0" id="o1">Slow</li></ul>
      <div role="slider" tabindex="0" id="sl" aria-label="Tip" aria-valuenow="10"></div>
      <button id="b">Next</button>
    </main>`;
    const press = (id: string, key: string) =>
      byId(id).dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true }),
      );
    const record = async (redactInput: boolean) => {
      const recording = startTimeline(document.querySelector("main")!, {
        focus: false,
        announcements: false,
        interactions: true,
        redactInput,
      });
      press("sel", "ArrowDown");
      press("o1", "ArrowDown");
      press("sl", "ArrowRight");
      press("b", "ArrowDown");
      press("sel", "Tab");
      await tick();
      return recording.stop().map((e) => (e.kind === "press" ? e.key : e.kind));
    };
    // A key that moves nothing a strict recording hides still prints, and
    // so does one that leaves the field.
    expect(await record(true)).toEqual(["ArrowDown", "Tab"]);
    expect(await record(false)).toEqual([
      "ArrowDown",
      "ArrowDown",
      "ArrowRight",
      "ArrowDown",
      "Tab",
    ]);
  });

  it("withholds a key held with Ctrl that moves through a choice field", async () => {
    document.body.innerHTML = `<main><select id="sel" multiple aria-label="Pick"><option>A</option><option>B</option></select></main>`;
    const recording = startTimeline(document.querySelector("main")!, {
      focus: false,
      announcements: false,
      interactions: true,
      redactInput: true,
    });
    byId("sel").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        ctrlKey: true,
        bubbles: true,
      }),
    );
    await tick();
    expect(recording.stop()).toEqual([]);
  });

  it("prints one focus line for moves through a roving-tabindex listbox in strict mode", async () => {
    document.body.innerHTML = `<main><ul role="listbox" aria-label="Shipping">
      <li role="option" tabindex="0" id="a">Standard</li>
      <li role="option" tabindex="-1" id="b">Express</li>
      <li role="option" tabindex="-1" id="c">Overnight to 12 Elm St</li>
    </ul><button id="next">Next</button></main>`;
    const record = async (redactInput: boolean) => {
      (document.activeElement as HTMLElement | null)?.blur();
      const recording = startTimeline(document.querySelector("main")!, {
        redactInput,
      });
      for (const id of ["a", "b", "c", "next"]) {
        byId(id).focus();
        await tick();
      }
      return recording
        .stop()
        .map((e) => (e.kind === "focus" ? (e.stop?.name ?? "(none)") : e.kind));
    };
    // In, then out: no line per step.
    expect(await record(true)).toEqual(["[redacted]", "Next"]);
    expect(await record(false)).toEqual([
      "Standard",
      "Express",
      "Overnight to 12 Elm St",
      "Next",
    ]);
  });

  it("prints a move within one option, to a link inside it, in strict mode", async () => {
    document.body.innerHTML = `<main><ul role="listbox" aria-label="Shipping">
      <li role="option" tabindex="0" id="opt">Overnight <a href="#" id="more">details</a></li>
    </ul></main>`;
    const recording = startTimeline(document.querySelector("main")!, {
      redactInput: true,
    });
    byId("opt").focus();
    await tick();
    byId("more").focus();
    await tick();
    expect(recording.stop().map((e) => e.kind)).toEqual(["focus", "focus"]);
  });

  it("holds one line for options a list re-renders under focus, and across aria-owns", async () => {
    document.body.innerHTML = `<main>
      <ul role="listbox" aria-label="Shipping" id="list"><li role="option" tabindex="0" id="a">Standard</li></ul>
      <div role="listbox" aria-label="Speed" aria-owns="s1 s2"></div>
      <div><span role="option" tabindex="0" id="s1">Slow</span><span role="option" tabindex="-1" id="s2">Fast</span></div>
      <button id="next">Next</button>
    </main>`;
    const recording = startTimeline(document.querySelector("main")!, {
      redactInput: true,
    });
    byId("a").focus();
    await tick();
    for (const id of ["b", "c"]) {
      // A virtualized list swaps its option nodes as focus moves.
      byId("list").innerHTML =
        `<li role="option" tabindex="0" id="${id}">Option ${id}</li>`;
      byId(id).focus();
      await tick();
    }
    byId("s1").focus();
    await tick();
    byId("s2").focus();
    await tick();
    byId("next").focus();
    await tick();
    const names = recording
      .stop()
      .map((e) => (e.kind === "focus" ? (e.stop?.name ?? "(none)") : e.kind));
    expect(names).toEqual(["[redacted]", "[redacted]", "Next"]);
  });

  it("records through an aria-owns cycle in strict mode, rather than climbing for ever", async () => {
    document.body.innerHTML = `<main>
      <button id="self" aria-owns="self">Self</button>
      <span id="x" aria-owns="y"><button id="y" aria-owns="x">Loop</button></span>
    </main>`;
    const recording = startTimeline(document.querySelector("main")!, {
      redactInput: true,
    });
    byId("self").focus();
    await tick();
    byId("y").focus();
    await tick();
    expect(
      recording.stop().map((e) => e.kind === "focus" && e.stop?.name),
    ).toEqual(["Self", "Loop"]);
  }, 5_000);

  it("prints a shortcut in a sensitive field without strict mode", async () => {
    document.body.innerHTML = `<main><input type="password" id="pw" aria-label="Password"></main>`;
    const recording = startTimeline(document.querySelector("main")!, {
      focus: false,
      announcements: false,
      interactions: true,
    });
    byId("pw").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Home",
        ctrlKey: true,
        bubbles: true,
      }),
    );
    await tick();
    expect(recording.stop()).toEqual([
      { kind: "press", key: "Home", modifiers: ["Ctrl"] },
    ]);
  });

  it("names an ordinary option without strict mode", async () => {
    document.body.innerHTML = html;
    const recording = startTimeline(document.querySelector("main")!, {
      interactions: true,
    });
    byId("opt").focus();
    await tick();
    byId("opt").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await tick();
    expect(recording.stop()).toMatchObject([
      { kind: "focus", stop: { name: "Overnight to 12 Elm St" } },
      { kind: "click", target: { name: "Overnight to 12 Elm St" } },
    ]);
  });
});

describe("startTimeline in pages that push it", () => {
  it("records a block that removes more children than the engine's argument limit", async () => {
    document.body.innerHTML = `<main><div id="big"></div><p role="status" id="s"></p></main>`;
    const big = byId("big");
    const children = document.createDocumentFragment();
    for (let i = 0; i < 150_000; i++)
      children.appendChild(document.createElement("i"));
    big.appendChild(children);
    const recording = startTimeline(document.querySelector("main")!);
    big.textContent = "";
    byId("s").textContent = "Cleared.";
    await tick();
    expect(recording.stop()).toMatchObject([
      { kind: "announce", text: "Cleared." },
    ]);
  }, 30_000);

  it("announces a region holding an empty editor in strict mode", async () => {
    document.body.innerHTML = `<main><div role="log"><p id="p"></p><div contenteditable="true"> </div></div></main>`;
    const recording = startTimeline(document.querySelector("main")!, {
      redactInput: true,
    });
    byId("p").textContent = "Order shipped.";
    await tick();
    expect(recording.stop()).toMatchObject([
      { kind: "announce", text: "Order shipped." },
    ]);
  });

  it("withholds an option's label from a focusable element inside it in strict mode", async () => {
    document.body.innerHTML = `<main><ul role="listbox" aria-label="Shipping"><li role="option"><a href="#" id="l">Overnight to 12 Elm St</a></li></ul></main>`;
    const recording = startTimeline(document.querySelector("main")!, {
      interactions: true,
      redactInput: true,
    });
    byId("l").focus();
    await tick();
    byId("l").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await tick();
    const events = recording.stop();
    expect(events.map((e) => e.kind)).toEqual(["focus", "click"]);
    expect(JSON.stringify(events)).not.toMatch(/Elm/);
  });
});

describe("startTimeline({ redactInput }) and live regions", () => {
  // A live region whose text a user types: a chat composer marked live, or
  // an editor inside a `log`. Strict mode keeps what was typed in the page.
  const html = `<main><div role="log" id="log"><div contenteditable="true" id="ed"></div></div></main>`;

  it("withholds announced text that comes from inside an editor", async () => {
    document.body.innerHTML = html;
    const recording = startTimeline(document.querySelector("main")!, {
      redactInput: true,
    });
    byId("ed").textContent = "my password is hunter2";
    await tick();
    expect(recording.stop()).toEqual([
      { kind: "announce", role: "log", text: "[redacted]", live: "polite" },
    ]);
  });

  it("announces it without strict mode", async () => {
    document.body.innerHTML = html;
    const recording = startTimeline(document.querySelector("main")!);
    byId("ed").textContent = "my password is hunter2";
    await tick();
    expect(recording.stop()).toMatchObject([
      { kind: "announce", text: "my password is hunter2" },
    ]);
  });

  it("withholds it in a designMode document, which is one editor whole", async () => {
    document.body.innerHTML = `<main><p role="status" id="s"></p></main>`;
    document.designMode = "on";
    try {
      const recording = startTimeline(document.querySelector("main")!, {
        redactInput: true,
      });
      byId("s").textContent = "my password is hunter2";
      await tick();
      expect(recording.stop()).toEqual([
        {
          kind: "announce",
          role: "status",
          text: "[redacted]",
          live: "polite",
        },
      ]);
    } finally {
      document.designMode = "off";
    }
  });

  it("still announces a region's own text in strict mode", async () => {
    document.body.innerHTML = `<main><p role="status" id="s"></p></main>`;
    const recording = startTimeline(document.querySelector("main")!, {
      redactInput: true,
    });
    byId("s").textContent = "Saved.";
    await tick();
    expect(recording.stop()).toMatchObject([{ text: "Saved." }]);
  });
});

describe("heardAt", () => {
  it("places a region among more positions than an engine takes as arguments", () => {
    const region = document.createElement("p");
    const positions = Array.from({ length: 300_000 }, (_, i) => 2 * i + 1);
    expect(heardAt(region, positions, [])).toBe(599_999);
    expect(heardAt(region, positions, [{ at: 10 }])).toBe(599_999);
  });
});
