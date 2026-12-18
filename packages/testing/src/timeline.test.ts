import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { a11ySnapshotSerializer } from "./snapshot-box.js";

import { a11yDiff, capture, flow, recordTimeline } from "./index.js";

expect.addSnapshotSerializer(a11ySnapshotSerializer);

/** Let the page's microtasks and the observer's callback run, as an `await`
 *  between two steps of a test does. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

/** A delete button that removes its own list item, with a status message. */
function draftPage(): HTMLElement {
  document.body.innerHTML = `<main>
    <p role="status" id="s"></p>
    <ul><li>Draft <button id="d">Delete draft</button></li></ul>
    <button id="n">New draft</button>
  </main>`;
  return document.querySelector("main")!;
}

/** The deletion: a status while it works, a removal, then the result. */
async function deleteDraft(): Promise<void> {
  byId("s").textContent = "Deleting…";
  await tick();
  byId("d").closest("li")!.remove(); // focus falls to <body>
  byId("s").textContent = "";
  await tick();
  byId("s").textContent = "Draft deleted.";
  byId("n").focus();
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("recordTimeline", () => {
  it("records what a diff of the two ends can't show", async () => {
    const main = draftPage();
    byId("d").focus();
    const before = capture(main);
    const timeline = recordTimeline(main);

    await deleteDraft();

    // The diff sees two moments...
    expect(a11yDiff(before, main, { childIds: false })).toMatchInlineSnapshot(`
      - button "Delete draft"
      - text "Draft"
      - listitem
      ~ status "Draft deleted.": a11y.name "" → "Draft deleted."
      focus: button "Delete draft" → button "New draft"
    `);
    // ...the timeline, everything between them, in order.
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete draft"
      announce  status "Deleting…"
      focus     (none)
      announce  status "Draft deleted."
      focus     button "New draft"
    `);
  });

  it("puts an announcement made after a focus move after it", async () => {
    const main = draftPage();
    const timeline = recordTimeline(main);
    byId("n").focus();
    byId("s").textContent = "Ready.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "New draft"
      announce  status "Ready."
    `);
  });

  it("prints no line for focus that starts on nothing", () => {
    const main = draftPage();
    expect(recordTimeline(main).stop()).toMatchInlineSnapshot(
      `(nothing recorded)`,
    );
  });

  it("records a line for each move made in its own task", async () => {
    const main = draftPage();
    const timeline = recordTimeline(main);
    byId("d").focus();
    await tick();
    byId("n").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete draft"
      focus     button "New draft"
    `);
  });

  it("records only where focus lands when it passes through within one block", () => {
    const main = draftPage();
    const timeline = recordTimeline(main);
    byId("d").focus();
    byId("n").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `focus     button "New draft"`,
    );
  });

  it("records a blur as focus resting on nothing", async () => {
    const main = draftPage();
    byId("d").focus();
    const timeline = recordTimeline(main);
    byId("d").blur();
    byId("s").textContent = "Closed.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete draft"
      focus     (none)
      announce  status "Closed."
    `);
  });

  it("orders a removal and an announcement in one block as the page made them", async () => {
    const main = draftPage();
    byId("d").focus();
    const timeline = recordTimeline(main);
    byId("s").textContent = "Deleting…";
    byId("d").closest("li")!.remove();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete draft"
      announce  status "Deleting…"
      focus     (none)
    `);
  });

  it("reads where focus went when stopped before the page's next task", () => {
    const main = draftPage();
    byId("d").focus();
    const timeline = recordTimeline(main);
    byId("d").closest("li")!.remove();
    byId("s").textContent = "Deleted.";
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete draft"
      focus     (none)
      announce  status "Deleted."
    `);
  });

  it("names focus outside the root (none) even while an overlay is showing", async () => {
    // A filled status outside the root is what makes a tree extraction widen
    // to <body>; what counts as inside the root mustn't hang on it.
    document.body.innerHTML = `<main><button id="a">In</button></main>
      <div role="status">Saved</div><button id="b">Out</button>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("a").focus();
    await tick();
    byId("b").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "In"
      focus     (none)
    `);
  });

  it("orders a drop from a removed shadow host as the page made it", async () => {
    document.body.innerHTML = `<main>
      <p role="status" id="s"></p><div id="wrap"><div id="host"></div></div>
    </main>`;
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<button>Inside</button>`;
    shadow.querySelector("button")!.focus();
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("wrap").remove();
    byId("s").textContent = "Removed.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Inside"
      focus     (none)
      announce  status "Removed."
    `);
  });

  it("keeps a removal, an announcement and a focus move in one block in their order", async () => {
    const main = draftPage();
    byId("d").focus();
    const timeline = recordTimeline(main);
    byId("d").closest("li")!.remove();
    byId("s").textContent = "Deleted.";
    byId("n").focus();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete draft"
      announce  status "Deleted."
      focus     button "New draft"
    `);
  });

  it("marks focus inside aria-hidden content above the root", () => {
    document.body.innerHTML = `<div aria-hidden="true"><main><button id="a">A</button></main></div>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("a").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `focus     button "A" [hidden]`,
    );
  });

  it("marks focus on an element the tree doesn't reach, rather than (none)", async () => {
    document.body.innerHTML = `<main><button id="v">Visible</button><div hidden><button id="h">Hidden</button></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("v").focus();
    await tick();
    byId("h").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Visible"
      focus     button [hidden]
    `);
  });

  it("marks focus that lands where assistive tech can't reach", () => {
    document.body.innerHTML = `<main><div aria-hidden="true"><button id="h">Hidden</button></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("h").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `focus     button "Hidden" [hidden]`,
    );
  });

  it("names focus outside the root (none)", async () => {
    document.body.innerHTML = `<main><button id="a">In</button></main><button id="b">Out</button>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("a").focus();
    await tick();
    byId("b").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "In"
      focus     (none)
    `);
  });

  it("prints a focused node's states, as a tab stop does", async () => {
    document.body.innerHTML = `<main>
      <label for="day">Day</label><input id="day" required aria-invalid="true">
      <button id="m" aria-expanded="false">Menu</button>
    </main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("day").focus();
    await tick();
    byId("m").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     textbox "Day" {required, invalid}
      focus     button "Menu" {expanded=false}
    `);
  });

  it("names a focused node with no name", () => {
    document.body.innerHTML = `<main><div id="c" tabindex="-1"><p>Results</p></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("c").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(`focus     generic`);
  });

  it("follows focus into a shadow root", () => {
    document.body.innerHTML = `<main><div id="host"></div></main>`;
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<button>Inside</button>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    shadow.querySelector("button")!.focus();
    expect(timeline.stop()).toMatchInlineSnapshot(`focus     button "Inside"`);
  });

  it("follows focus between controls inside one shadow root", async () => {
    // A move within one shadow root stops at its host: the document hears
    // nothing, so the recorder listens in the shadow root too.
    document.body.innerHTML = `<main><div id="host"></div></main>`;
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<button>First</button><button>Second</button><button>Third</button>`;
    const [first, second, third] = shadow.querySelectorAll("button");
    first!.focus();
    const timeline = recordTimeline(document.querySelector("main")!);
    second!.focus();
    await tick();
    third!.focus();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "First"
      focus     button "Second"
      focus     button "Third"
    `);
  });

  it("withholds a sensitive field's focused choice, as the tab order does", () => {
    // Which option of a card-expiry popup holds focus says which month is
    // chosen (ADR-0001), so its name never reaches the line.
    document.body.innerHTML = `<main>
      <input role="combobox" aria-label="Month" aria-expanded="true" aria-controls="lb" autocomplete="cc-exp-month">
      <ul role="listbox" id="lb" aria-label="Months">
        <li role="option" tabindex="-1">01</li>
        <li role="option" tabindex="0" id="chosen" aria-selected="true">03</li>
      </ul>
    </main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("chosen").focus();
    const text = timeline.stop().text;
    expect(text).not.toContain("03");
    expect(text).toBe(`focus     option "[redacted]"`);
  });

  it("records nothing for a focus that stays put", () => {
    const main = draftPage();
    byId("d").focus();
    const timeline = recordTimeline(main);
    byId("d").textContent = "Remove draft";
    byId("d").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `focus     button "Delete draft"`,
    );
  });

  it("puts a message a focus listener writes after the focus line", async () => {
    document.body.innerHTML = `<main><button id="back">Back</button><label>Password <input id="pw"></label><p role="status" id="s"></p></main>`;
    byId("pw").addEventListener("focus", () => {
      byId("s").textContent = "At least 12 characters.";
    });
    byId("back").focus();
    const timeline = recordTimeline(document.querySelector("main")!);
    await tick();
    byId("pw").focus();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Back"
      focus     textbox "Password"
      announce  status "At least 12 characters."
    `);
  });

  it("puts a message a blur listener writes after focus leaves", async () => {
    document.body.innerHTML = `<main><label>Email <input id="em"></label><p role="alert" id="a"></p></main>`;
    byId("em").addEventListener("blur", () => {
      byId("a").textContent = "Email is required.";
    });
    byId("em").focus();
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("em").blur();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     textbox "Email"
      focus     (none)
      announce  alert "Email is required."
    `);
  });

  it("reads no focus while it is between two elements, as a browser leaves it", async () => {
    // A browser runs microtasks between the events of a native move, with
    // focus on <body> after `focusout` and before `focus`.
    const main = draftPage();
    byId("d").focus();
    const timeline = recordTimeline(main);
    byId("d").blur();
    byId("d").dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: byId("n") }),
    );
    await Promise.resolve();
    await Promise.resolve();
    byId("n").focus();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete draft"
      focus     button "New draft"
    `);
  });

  it("reads each block when queueMicrotask is faked, as Jest's fake timers fake it", async () => {
    // Queued, never run: what `jest.useFakeTimers()` does to it until the
    // clock moves.
    vi.stubGlobal("queueMicrotask", () => {});
    try {
      const main = draftPage();
      const timeline = recordTimeline(main);
      byId("d").focus();
      await Promise.resolve();
      await Promise.resolve();
      byId("n").focus();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        focus     button "Delete draft"
        focus     button "New draft"
      `);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("puts (none) where focus fell, not at a later move outside the root", async () => {
    document.body.innerHTML = `<main><p role="status" id="s"></p><ul><li>Draft <button id="d">Delete</button></li></ul></main><button id="outside">Help</button>`;
    byId("d").focus();
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("d").closest("li")!.remove();
    byId("s").textContent = "Deleted.";
    byId("outside").focus();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete"
      focus     (none)
      announce  status "Deleted."
    `);
  });

  it("follows focus from a shadow host into its own shadow tree", async () => {
    document.body.innerHTML = `<main><div id="host" tabindex="0"></div><p role="status" id="s"></p></main>`;
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<button>First</button><button>Second</button>`;
    const [first, second] = shadow.querySelectorAll("button");
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("host").focus();
    await tick();
    first!.focus();
    await tick();
    byId("s").textContent = "Saved.";
    await tick();
    second!.focus();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     generic
      focus     button "First"
      announce  status "Saved."
      focus     button "Second"
    `);
  });

  it("follows focus into the shadow tree of a host focused at the start", async () => {
    document.body.innerHTML = `<main><div id="host" tabindex="0"></div><p role="status" id="s"></p></main>`;
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<button>First</button>`;
    byId("host").focus();
    const timeline = recordTimeline(document.querySelector("main")!);
    shadow.querySelector("button")!.focus();
    await tick();
    byId("s").textContent = "Saved.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     generic
      focus     button "First"
      announce  status "Saved."
    `);
  });

  it("marks focus inside a hidden ancestor above the root", () => {
    document.body.innerHTML = `<div hidden><main><button id="a">A</button></main></div>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("a").focus();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `focus     button "A" [hidden]`,
    );
  });
});

describe("recordTimeline announcements", () => {
  it("coalesces text set and cleared within one synchronous block", async () => {
    const main = draftPage();
    const timeline = recordTimeline(main);
    byId("s").textContent = "Saving…";
    byId("s").textContent = "";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("announces the same text again only once the region has emptied", async () => {
    const main = draftPage();
    const timeline = recordTimeline(main);
    byId("s").textContent = "Saved.";
    await tick();
    byId("s").textContent = "Saved.";
    await tick();
    byId("s").textContent = "";
    await tick();
    byId("s").textContent = "Saved.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Saved."
      announce  status "Saved."
    `);
  });

  it("reads text a focus move interrupts only as the block left it", async () => {
    const main = draftPage();
    const timeline = recordTimeline(main);
    byId("s").textContent = "Saving…";
    byId("n").focus();
    byId("s").textContent = "";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `focus     button "New draft"`,
    );
  });

  it("announces a region put back with the text it had when removed", async () => {
    document.body.innerHTML = `<main><p role="alert" id="a">Session expired.</p></main>`;
    const main = document.querySelector("main")!;
    const alert = byId("a");
    alert.remove();
    const timeline = recordTimeline(main);
    main.append(alert);
    await tick();
    alert.remove();
    await tick();
    main.append(alert);
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  alert "Session expired."
      announce  alert "Session expired."
    `);
  });

  it("hears an <output>, a status by its tag", async () => {
    document.body.innerHTML = `<main><output id="o"></output></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("o").textContent = "42";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "42"`);
  });

  it("stays silent for a change under aria-live=off inside a region", async () => {
    document.body.innerHTML = `<main><div role="status">Total: <span aria-live="off" id="c">1</span></div></main>`;
    const timeline = recordTimeline(document.body);
    byId("c").textContent = "2";
    await tick();
    // Nor does a later restyle above it bring the silenced change up.
    document.body.className = "theme-dark";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("places text written after a focus move after it", async () => {
    const main = draftPage();
    const timeline = recordTimeline(main);
    byId("s").textContent = "Working";
    byId("n").focus();
    byId("s").textContent = "Done";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "New draft"
      announce  status "Done"
    `);
  });

  it("records text an await of a resolved promise separates, as documented", async () => {
    // A browser would render both writes together; the recorder reads at the
    // first microtask checkpoint, so it hears the first one.
    const main = draftPage();
    const timeline = recordTimeline(main);
    byId("s").textContent = "Saving…";
    await Promise.resolve();
    byId("s").textContent = "";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "Saving…"`);
  });

  it("doesn't announce a region moved within one block", async () => {
    const main = draftPage();
    byId("s").textContent = "Hi";
    const timeline = recordTimeline(main);
    main.append(byId("s"));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("doesn't announce a region again when aria-hidden above it comes off", async () => {
    // A modal hides the rest of the page this way, and shows it again.
    document.body.innerHTML = `<div id="app"><p role="status">3 results</p></div>`;
    const timeline = recordTimeline(document.body);
    byId("app").setAttribute("aria-hidden", "true");
    await tick();
    byId("app").removeAttribute("aria-hidden");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("doesn't replay a silent change made while hidden from above", async () => {
    document.body.innerHTML = `<div id="app"><p role="status" id="s">Total: <span aria-live="off" id="o">1</span></p></div>`;
    const timeline = recordTimeline(document.body);
    byId("app").setAttribute("aria-hidden", "true");
    await tick();
    byId("o").textContent = "2";
    await tick();
    byId("app").removeAttribute("aria-hidden");
    await tick();
    byId("s").append(" items");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "Total: 2 items"`,
    );
  });

  it("treats text a region hidden from above holds at the start as already said", async () => {
    document.body.innerHTML = `<div id="app" inert><p role="status">3 results</p></div>`;
    const timeline = recordTimeline(document.body);
    byId("app").removeAttribute("inert");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("still announces what a restyle reveals behind text hidden inside a region", async () => {
    document.body.innerHTML = `<style>.more { display: none } .open .more { display: inline }</style>
      <main id="m"><p role="status"><span aria-hidden="true">✓</span> <span class="more">Saved</span></p></main>`;
    const timeline = recordTimeline(byId("m"));
    byId("m").className = "open";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "Saved"`);
  });

  it("stays silent for a change under aria-live=off made with a restyle above it", async () => {
    document.body.innerHTML = `<main id="m"><p role="status">Total: <span aria-live="off" id="o">1</span></p></main>`;
    const timeline = recordTimeline(byId("m"));
    byId("m").className = "busy";
    byId("o").textContent = "2";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("places text a restyle reveals after a focus move made before it", async () => {
    document.body.innerHTML = `<style>.more { display: none } .open .more { display: inline }</style>
      <main id="m"><button id="b">Sync</button><p role="status">Saved <span class="more">3 files synced</span></p></main>`;
    const timeline = recordTimeline(byId("m"));
    byId("m").className = "busy";
    byId("b").focus();
    byId("m").className = "open";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Sync"
      announce  status "Saved 3 files synced"
    `);
  });

  it("keeps a line before a focus move it came before, whatever changes after", async () => {
    document.body.innerHTML = `<style>.more { display: none } .open .more { display: inline }</style>
      <main id="m"><button id="a">Sync</button><button id="b">Close</button>
      <p role="status" id="s">Saved <span class="more">3 files synced</span></p></main>`;
    const timeline = recordTimeline(byId("m"));
    byId("m").className = "open";
    byId("a").focus();
    byId("m").style.backgroundColor = "white";
    await tick();
    byId("s").textContent = "Done.";
    byId("b").focus();
    byId("s").className = "done";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Saved 3 files synced"
      focus     button "Sync"
      announce  status "Done."
      focus     button "Close"
    `);
  });

  it("announces text a change reveals alongside a silent one", async () => {
    document.body.innerHTML = `<main><p role="status">Total: <span aria-live="off" id="o">1</span><span id="r" hidden> results loaded</span></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("o").textContent = "2";
    byId("r").hidden = false;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "Total: 2 results loaded"`,
    );
  });

  it("announces a message shown in place of another, though shorter", async () => {
    document.body.innerHTML = `<main><p role="status"><span id="i">Upload incomplete</span><span id="c" hidden>Upload complete</span></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("i").hidden = true;
    byId("c").hidden = false;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "Upload complete"`,
    );
  });

  it("announces what a region shown from behind inert gains as it shows", async () => {
    document.body.innerHTML = `<section id="sec" inert><p role="status">Saved<span id="d" hidden>, 3 files synced</span></p></section>`;
    const timeline = recordTimeline(document.body);
    byId("sec").removeAttribute("inert");
    byId("d").hidden = false;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "Saved, 3 files synced" {revealed}`,
    );
  });

  it("announces a region that drops its own aria-hidden, as one revealed", async () => {
    document.body.innerHTML = `<main><p role="alert" id="a" aria-hidden="true">Name is required.</p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("a").removeAttribute("aria-hidden");
    await tick();
    byId("a").setAttribute("aria-hidden", "true");
    await tick();
    byId("a").removeAttribute("aria-hidden");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  alert "Name is required."
      announce  alert "Name is required."
    `);
  });

  it("stays silent for text straight under an aria-live=off host's shadow root", async () => {
    document.body.innerHTML = `<main><p role="status" id="s">Total</p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    const host = document.createElement("span");
    host.setAttribute("aria-live", "off");
    host.attachShadow({ mode: "open" }).textContent = " 2 items";
    byId("s").append(host);
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("keeps a line before a focus move that only a silent change follows", async () => {
    document.body.innerHTML = `<main><button id="b">Done</button><p role="status"><span id="m"></span> <span aria-live="off" id="c">1</span></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("m").textContent = "Saved";
    byId("b").focus();
    byId("c").textContent = "2";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Saved 2"
      focus     button "Done"
    `);
  });

  it("keeps a line before a focus move when the same words re-render after it", async () => {
    document.body.innerHTML = `<main><button id="b">Done</button><p role="status" id="s"></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").textContent = "Saved";
    byId("b").focus();
    byId("s").innerHTML = "<span>Saved</span>";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Saved"
      focus     button "Done"
    `);
  });

  it("places words reordered after a focus move after it", async () => {
    document.body.innerHTML = `<main><button id="b">Done</button><div role="status" id="s"></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").innerHTML = `<p>Saved</p><p id="o">Offline</p>`;
    byId("b").focus();
    byId("s").prepend(byId("o"));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Done"
      announce  status "Offline Saved"
    `);
  });

  it("keeps a log's new entry before a focus move that a trim follows", async () => {
    document.body.innerHTML = `<main><button id="b">Continue</button><div role="log" id="l"><p id="old">Connecting</p></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("l").insertAdjacentHTML("beforeend", "<p>Connected</p>");
    byId("b").focus();
    byId("old").remove();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  log "Connected"
      focus     button "Continue"
    `);
  });

  it("places a trimmed entry re-rendered after a focus move after it, as documented", async () => {
    // Pins a limitation: the surviving entry is now a new node, so the region
    // no longer only lost text nodes since the move, and its line goes after.
    document.body.innerHTML = `<main><button id="b">Continue</button><div role="log" id="l"><p id="old">Connecting</p></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("l").insertAdjacentHTML(
      "beforeend",
      `<p id="new">Con<b>nected</b></p>`,
    );
    byId("b").focus();
    byId("old").remove();
    byId("new").textContent = "Connected";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Continue"
      announce  log "Connected"
    `);
  });

  it("places new words that only read like part of the old after a focus move", async () => {
    document.body.innerHTML = `<main><button id="b">Done</button><p role="status" id="s"></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").innerHTML = "<span>1</span> failed, <span>2</span> pending";
    byId("b").focus();
    byId("s").textContent = "12 pending";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Done"
      announce  status "12 pending"
    `);
  });

  it("keeps a line before a focus move when the same message re-renders as plain text", async () => {
    document.body.innerHTML = `<main><button id="a">Done</button><button id="b">Close</button><div role="status" id="s"></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    // Words apart by a space-only node, then by a block edge.
    byId("s").innerHTML = "<span>Draft</span> <span>saved</span>";
    byId("a").focus();
    byId("s").textContent = "Draft saved";
    await tick();
    byId("s").innerHTML = "<p>Sync</p><p>done</p>";
    byId("b").focus();
    byId("s").textContent = "Sync done";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Draft saved"
      focus     button "Done"
      announce  status "Sync done"
      focus     button "Close"
    `);
  });

  it("places text that only becomes audible after a focus move after it", async () => {
    document.body.innerHTML = `<main><button id="b">Done</button><p role="status" id="s"></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").innerHTML = `<span aria-live="off">Saved</span>`;
    byId("b").focus();
    byId("s").innerHTML = "<span>Saved</span>";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Done"
      announce  status "Saved"
    `);
  });

  it("keeps a line before a focus move that a silent edit and a re-render follow", async () => {
    document.body.innerHTML = `<main><button id="b">Done</button><p role="status" id="s"></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").innerHTML = `<span>Saved </span><span aria-live="off">1</span>`;
    byId("b").focus();
    byId("s").innerHTML = `<span>Saved </span><span aria-live="off">2</span>`;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Saved 2"
      focus     button "Done"
    `);
  });

  it("keeps a word break a silenced space makes when placing a line", async () => {
    document.body.innerHTML = `<main><button id="b">Done</button><p role="status" id="s"></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").innerHTML =
      `<span>Draft</span><span aria-live="off"> </span><span>saved</span>`;
    byId("b").focus();
    byId("s").textContent = "Draft saved";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Draft saved"
      focus     button "Done"
    `);
  });

  it("ignores a silenced detail's own spaces when placing a line", async () => {
    document.body.innerHTML = `<main><button id="b">Done</button><p role="status" id="s"></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").innerHTML = `Saved<span aria-live="off">2 files</span>.`;
    byId("b").focus();
    byId("s").textContent = "Saved.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Saved."
      focus     button "Done"
    `);
  });

  it("places slotted text changed before a focus move before it", async () => {
    document.body.innerHTML = `<div id="host"><span id="t" slot="msg"></span></div>`;
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<main id="m"><button id="b">Sync</button><p role="status"><slot name="msg"></slot></p></main>`;
    const timeline = recordTimeline(shadow.getElementById("m")!);
    byId("t").textContent = "Saved";
    (shadow.getElementById("b") as HTMLElement).focus();
    byId("t").style.backgroundColor = "white";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Saved"
      focus     button "Sync"
    `);
  });

  it("prints nothing for text a restyle or a removal takes away", async () => {
    document.body.innerHTML = `<style>.more { display: none } .open .more { display: inline }</style>
      <main id="m" class="open">
        <p role="status">Saved<span class="more">, 3 files synced</span></p>
        <div role="log"><p id="first">Sam joined.</p><p>Jo <b id="b">left</b></p></div>
      </main>`;
    const timeline = recordTimeline(byId("m"));
    byId("m").className = "";
    byId("first").remove();
    byId("b").remove();
    await tick();
    // Shown again, the text is news again.
    byId("m").className = "open";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "Saved, 3 files synced"`,
    );
  });

  it("announces a region inserted into another once, as itself", async () => {
    document.body.innerHTML = `<main><div role="log" id="l"></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("l").insertAdjacentHTML("beforeend", `<div role="status">Hi</div>`);
    await tick();
    // The log already on the page announces what is added to it.
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "Hi"`);
  });

  it("stays silent for a child inserted under its own aria-live=off", async () => {
    document.body.innerHTML = `<main><div role="status" id="s">Total</div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").insertAdjacentHTML(
      "beforeend",
      `<span aria-live="off"> 2</span>`,
    );
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("announces nothing from a root taken off the page in the same block", async () => {
    document.body.innerHTML = `<div role="dialog" aria-label="Edit" id="dlg"><p role="status" id="s"></p></div>`;
    const timeline = recordTimeline(byId("dlg"));
    byId("s").textContent = "Closed.";
    byId("dlg").remove();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("announces text a restyle above a shown region reveals in it", async () => {
    document.body.innerHTML = `<style>.more { display: none } .open .more { display: inline }</style>
      <main id="m"><p role="status">Saved <span class="more">3 files synced</span></p></main>`;
    const timeline = recordTimeline(byId("m"));
    byId("m").className = "open";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "Saved 3 files synced"`,
    );
  });

  it("announces a region inside an inserted region for itself too", async () => {
    document.body.innerHTML = `<main></main>`;
    const main = document.querySelector("main")!;
    const timeline = recordTimeline(main);
    main.insertAdjacentHTML(
      "beforeend",
      `<div role="log">Attempt 1 <p role="alert">Session expired.</p></div>`,
    );
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  log "Attempt 1 Session expired." {inserted}
      announce  alert "Session expired."
    `);
  });

  describe("{inserted}: a region that arrives holding its text", () => {
    /** An empty `<main>`, its markup's own observer delivery let go first. */
    async function emptyMain(): Promise<HTMLElement> {
      document.body.innerHTML = `<main></main>`;
      await tick();
      return document.querySelector("main")!;
    }

    it("flags a status inserted with its text", async () => {
      const main = await emptyMain();
      const timeline = recordTimeline(main);
      main.insertAdjacentHTML("beforeend", `<p role="status">Saved.</p>`);
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {inserted}`,
      );
    });

    it("doesn't flag one inserted empty and filled in a later task", async () => {
      const main = await emptyMain();
      const timeline = recordTimeline(main);
      main.insertAdjacentHTML("beforeend", `<p role="status" id="s"></p>`);
      await tick();
      byId("s").textContent = "Saved.";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved."`,
      );
    });

    it("flags one inserted empty and filled in the same synchronous block", async () => {
      const main = await emptyMain();
      const timeline = recordTimeline(main);
      main.insertAdjacentHTML("beforeend", `<p role="status" id="s"></p>`);
      byId("s").textContent = "Saved.";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {inserted}`,
      );
    });

    it("flags only the arrival: the same region's next message is a change", async () => {
      const main = await emptyMain();
      const timeline = recordTimeline(main);
      main.insertAdjacentHTML(
        "beforeend",
        `<p role="status" id="s">Saving…</p>`,
      );
      await tick();
      byId("s").textContent = "Saved.";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        announce  status "Saving…" {inserted}
        announce  status "Saved."
      `);
    });

    it("flags a region inside an inserted container, and shares the block with live=…", async () => {
      const main = await emptyMain();
      const timeline = recordTimeline(main);
      main.insertAdjacentHTML(
        "beforeend",
        `<section><div aria-live="polite">3 results</div>
          <p role="status" aria-live="assertive">Offline.</p></section>`,
      );
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        announce  generic "3 results" {live=polite, inserted}
        announce  status "Offline." {live=assertive, inserted}
      `);
    });

    it("doesn't flag a region added to a live container already on the page, which announces it", async () => {
      document.body.innerHTML = `<main><div aria-live="polite" id="toasts"></div></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("toasts").insertAdjacentHTML(
        "beforeend",
        `<div><p role="status">Saved.</p></div>`,
      );
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved."`,
      );
    });

    it("flags a region added under aria-live=off, or to a container inserted with it", async () => {
      document.body.innerHTML = `<main><div aria-live="off" id="quiet"></div></main>`;
      await tick();
      const main = document.querySelector("main")!;
      const timeline = recordTimeline(main);
      byId("quiet").insertAdjacentHTML(
        "beforeend",
        `<p role="status">Saved.</p>`,
      );
      await tick();
      main.insertAdjacentHTML(
        "beforeend",
        `<div aria-live="polite"><p role="status">Synced.</p></div>`,
      );
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        announce  status "Saved." {inserted}
        announce  status "Synced." {inserted}
      `);
    });

    it("flags a region inserted with an aria-live=off wrapper into a live container, which the wrapper silences", async () => {
      document.body.innerHTML = `<main><div role="log" id="log"></div></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("log").insertAdjacentHTML(
        "beforeend",
        `<div aria-live="off"><p role="status">Saved.</p></div>`,
      );
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {inserted}`,
      );
    });

    it("doesn't flag a region added under a live container above the recording root", async () => {
      document.body.innerHTML = `<div aria-live="polite"><main id="app"></main></div>`;
      await tick();
      const timeline = recordTimeline(byId("app"));
      byId("app").insertAdjacentHTML(
        "beforeend",
        `<p role="status">Saved.</p>`,
      );
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved."`,
      );
    });

    it("flags a region whose container above the root was inserted with it", async () => {
      document.body.innerHTML = `<div id="host"><main id="app"></main></div>`;
      await tick();
      const app = byId("app");
      const timeline = recordTimeline(app);
      const log = document.createElement("div");
      log.setAttribute("role", "log");
      log.append(app);
      byId("host").append(log);
      app.insertAdjacentHTML("beforeend", `<p role="status">Saved.</p>`);
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {inserted}`,
      );
    });

    it("flags a region whose container above the root came in a wrapper inserted with it", async () => {
      document.body.innerHTML = `<div id="host"><main id="app"></main></div>`;
      await tick();
      const app = byId("app");
      const timeline = recordTimeline(app);
      const wrapper = document.createElement("section");
      const log = document.createElement("div");
      log.setAttribute("role", "log");
      wrapper.append(log);
      log.append(app);
      byId("host").append(wrapper);
      app.insertAdjacentHTML("beforeend", `<p role="status">Saved.</p>`);
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {inserted}`,
      );
    });

    it("doesn't flag a region inserted inside an alert, which is announced with it", async () => {
      const main = await emptyMain();
      const timeline = recordTimeline(main);
      main.insertAdjacentHTML(
        "beforeend",
        `<div role="alert"><p role="status">Saved.</p></div>`,
      );
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved."`,
      );
    });

    it("doesn't flag an alert inserted with its text, which is announced", async () => {
      const main = await emptyMain();
      const timeline = recordTimeline(main);
      main.insertAdjacentHTML(
        "beforeend",
        `<p role="alert">Session expired.</p>`,
      );
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  alert "Session expired."`,
      );
    });

    it("flags a region inserted in a container the same step revealed", async () => {
      document.body.innerHTML = `<main><div role="log" id="log" hidden></div></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("log").hidden = false;
      byId("log").insertAdjacentHTML(
        "beforeend",
        `<p role="status">Saved.</p>`,
      );
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {inserted}`,
      );
    });
  });

  describe("{revealed}: a region that comes into view holding its text", () => {
    it("flags a region shown already holding its text, by its own hidden or a container's display", async () => {
      document.body.innerHTML = `<main>
        <p role="status" id="own" hidden>Saved.</p>
        <div id="box" style="display: none"><p role="status">Synced.</p></div>
      </main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("own").hidden = false;
      await tick();
      byId("box").style.display = "";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        announce  status "Saved." {revealed}
        announce  status "Synced." {revealed}
      `);
    });

    it("flags a region written and shown in one step, and in two", async () => {
      document.body.innerHTML = `<main>
        <p role="status" id="one" hidden></p>
        <p role="status" id="two" aria-hidden="true"></p>
      </main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("one").textContent = "Saved.";
      byId("one").hidden = false;
      await tick();
      byId("two").textContent = "Synced.";
      await tick();
      byId("two").removeAttribute("aria-hidden");
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        announce  status "Saved." {revealed}
        announce  status "Synced." {revealed}
      `);
    });

    it("flags a region a stylesheet hides while empty, which jsdom applies too", async () => {
      document.body.innerHTML = `<style>.live:empty { display: none }</style>
        <main><p role="status" id="s" class="live"></p></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("s").textContent = "Saved.";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {revealed}`,
      );
    });

    it("doesn't flag a region a sibling's change showed empty, written into a step later", async () => {
      document.body.innerHTML = `<style>[aria-expanded="false"] + .msg { display: none }</style>
        <main><button id="b" aria-expanded="false">More</button><p role="status" id="s" class="msg"></p></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!, {
        focus: false,
      });
      byId("b").setAttribute("aria-expanded", "true");
      await tick();
      byId("s").textContent = "Saved.";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved."`,
      );
    });

    it("flags a region a sibling's change hid, then showed with new text", async () => {
      document.body.innerHTML = `<style>[aria-expanded="false"] + .msg { display: none }</style>
        <main><button id="b" aria-expanded="true">More</button><p role="status" id="s" class="msg"></p></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!, {
        focus: false,
      });
      byId("b").setAttribute("aria-expanded", "false");
      await tick();
      byId("b").setAttribute("aria-expanded", "true");
      byId("s").textContent = "Saved.";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {revealed}`,
      );
    });

    it("announces a region a sibling's change alone shows holding its text, flagged", async () => {
      document.body.innerHTML = `<style>[aria-expanded="false"] + .msg { display: none }</style>
        <main><button id="b" aria-expanded="false">More</button><p role="status" class="msg">Saved.</p></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!, {
        focus: false,
      });
      byId("b").setAttribute("aria-expanded", "true");
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {revealed}`,
      );
    });

    it("places a region a sibling's change shows where it showed, before or after a focus move", async () => {
      document.body.innerHTML = `<style>[aria-expanded="false"] + .msg { display: none }</style>
        <main>
          <button id="b" aria-expanded="false">More</button><p role="status" class="msg">Saved.</p>
          <button id="c">Close</button>
        </main>`;
      await tick();
      const main = document.querySelector("main")!;
      const first = recordTimeline(main, { interactions: false });
      byId("b").setAttribute("aria-expanded", "true");
      byId("c").focus();
      await tick();
      expect(first.stop()).toMatchInlineSnapshot(`
        announce  status "Saved." {revealed}
        focus     button "Close"
      `);
      byId("b").setAttribute("aria-expanded", "false");
      byId("b").focus();
      await tick();
      const second = recordTimeline(main, { interactions: false });
      byId("c").focus();
      byId("b").setAttribute("aria-expanded", "true");
      await tick();
      expect(second.stop()).toMatchInlineSnapshot(`
        focus     button "More" {expanded=false}
        focus     button "Close"
        announce  status "Saved." {revealed}
      `);
    });

    it("keeps a region a sibling's change shows after a status written before it in the same step", async () => {
      document.body.innerHTML = `<style>[aria-expanded="false"] + .msg { display: none }</style>
        <main>
          <p role="status" id="s"></p>
          <button id="b" aria-expanded="false">More</button><p role="status" class="msg">Preferences saved.</p>
        </main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!, {
        focus: false,
      });
      byId("s").textContent = "Saving preferences.";
      byId("b").setAttribute("aria-expanded", "true");
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        announce  status "Saving preferences."
        announce  status "Preferences saved." {revealed}
      `);
    });

    it("places a region another region's class change shows at that change", async () => {
      document.body.innerHTML = `<style>.msg { display: none } .done + .msg { display: block }</style>
        <main>
          <p role="status" id="a"></p>
          <p role="status" id="s"></p><p role="status" class="msg">Preferences saved.</p>
        </main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!, {
        focus: false,
      });
      byId("a").textContent = "Saving preferences.";
      byId("s").classList.add("done");
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        announce  status "Saving preferences."
        announce  status "Preferences saved." {revealed}
      `);
    });

    it("keeps a region a sibling's change shows ahead of a status written after it in the same step", async () => {
      document.body.innerHTML = `<style>[aria-expanded="false"] + .msg { display: none }</style>
        <main>
          <p role="status" id="s"></p>
          <button id="b" aria-expanded="false">More</button><p role="status" class="msg">Preferences saved.</p>
        </main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!, {
        focus: false,
      });
      byId("b").setAttribute("aria-expanded", "true");
      byId("s").textContent = "Synced.";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        announce  status "Preferences saved." {revealed}
        announce  status "Synced."
      `);
    });

    it("flags a region that shows through a live container still hidden by visibility, which says nothing for it", async () => {
      document.body.innerHTML = `<main><div role="log" style="visibility: hidden"><p role="status" id="s" style="visibility: hidden"></p></div></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("s").textContent = "Saved.";
      byId("s").style.visibility = "visible";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {revealed}`,
      );
    });

    it("flags a region inserted in a live container above the root the same step revealed", async () => {
      document.body.innerHTML = `<div role="log" id="log" hidden><main id="app"></main></div>`;
      await tick();
      const timeline = recordTimeline(byId("app"));
      byId("log").hidden = false;
      byId("app").insertAdjacentHTML(
        "beforeend",
        `<p role="status">Saved.</p>`,
      );
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved." {inserted}`,
      );
    });

    it("doesn't flag a region shown empty and written into a step later", async () => {
      document.body.innerHTML = `<main><p role="status" id="s" hidden></p></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("s").hidden = false;
      await tick();
      byId("s").textContent = "Saved.";
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved."`,
      );
    });

    it("flags text a region gained behind aria-hidden above it, once shown, and nothing it held already", async () => {
      document.body.innerHTML = `<main>
        <div id="page"><p role="status" id="s">3 results</p></div>
      </main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("page").setAttribute("aria-hidden", "true");
      await tick();
      byId("page").removeAttribute("aria-hidden");
      await tick();
      byId("page").setAttribute("aria-hidden", "true");
      byId("s").textContent = "4 results";
      await tick();
      byId("page").removeAttribute("aria-hidden");
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "4 results" {revealed}`,
      );
    });

    it("doesn't flag a region revealed inside a live container already shown, which announces it", async () => {
      document.body.innerHTML = `<main><div role="log"><p role="status" id="s" hidden>Saved.</p></div></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("s").hidden = false;
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  status "Saved."`,
      );
    });

    it("doesn't flag an alert revealed with its text, which is announced", async () => {
      document.body.innerHTML = `<main><p role="alert" id="a" hidden>Name is required.</p></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("a").hidden = false;
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  alert "Name is required."`,
      );
    });

    it("flags a region revealed holding its text with its politeness override", async () => {
      document.body.innerHTML = `<main><div aria-live="polite" id="p" hidden>Saved.</div></main>`;
      await tick();
      const timeline = recordTimeline(document.querySelector("main")!);
      byId("p").hidden = false;
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(
        `announce  generic "Saved." {live=polite, revealed}`,
      );
    });
  });

  it("prints no line for an inserted region with nothing of its own but a nested region", async () => {
    document.body.innerHTML = `<main></main>`;
    const main = document.querySelector("main")!;
    const timeline = recordTimeline(main);
    main.insertAdjacentHTML(
      "beforeend",
      `<div role="log"><p role="alert">Session expired.</p></div>`,
    );
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  alert "Session expired."`,
    );
  });

  it("reads text a stylesheet's change alone shows at the region's next change, as documented", async () => {
    document.body.innerHTML = `<style id="css">.more { display: none }</style>
      <main id="m"><p role="status" id="s">Saved <span class="more">3 files synced</span></p></main>`;
    const timeline = recordTimeline(byId("m"));
    byId("css").textContent = "";
    await tick();
    byId("s").append(".");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "Saved 3 files synced."`,
    );
  });

  it("forgets a region a silent removal emptied, so the same text is news again", async () => {
    document.body.innerHTML = `<main><p role="status" id="s"><span aria-live="off" id="o">Saved.</span></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("o").remove();
    await tick();
    byId("s").textContent = "Saved.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "Saved."`);
  });

  it("treats the text a region holds at the start as already said", async () => {
    document.body.innerHTML = `<main><p role="status" id="s">3 results</p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").textContent = "3 results";
    await tick();
    byId("s").textContent = "4 results";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "4 results"`,
    );
  });

  it("names the region's role, and a politeness its role doesn't imply", async () => {
    document.body.innerHTML = `<main>
      <div role="alert" id="a"></div>
      <div aria-live="polite" id="p"></div>
      <div role="status" aria-live="assertive" id="sa"></div>
      <div role="log" id="l"></div>
    </main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("a").textContent = "Card declined.";
    byId("p").textContent = "Saved.";
    byId("sa").textContent = "Offline.";
    byId("l").textContent = "Sam joined.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  alert "Card declined."
      announce  generic "Saved." {live=polite}
      announce  status "Offline." {live=assertive}
      announce  log "Sam joined."
    `);
  });

  it("ignores regions switched off and plain elements", async () => {
    document.body.innerHTML = `<main>
      <div role="status" aria-live="off" id="o"></div>
      <p id="p"></p>
    </main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("o").textContent = "Quiet.";
    byId("p").textContent = "Plain.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("reads the whole region's text when part of it changes, on one line", async () => {
    document.body.innerHTML = `<main><div role="status" id="s">
      <span id="count">3</span>
      <span>results</span>
    </div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("count").textContent = "4";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "4 results"`,
    );
  });

  it("keeps blocks apart, as a screen reader reads them", async () => {
    document.body.innerHTML = `<main><div role="status" id="s"></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").innerHTML = `<p>Saved.</p><p>3 items<br>synced</p>`;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "Saved. 3 items synced"`,
    );
  });

  it("leaves out what a screen reader can't reach in a region", async () => {
    document.body.innerHTML = `<main><div role="status" id="s"></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").innerHTML =
      `Saved <span aria-hidden="true">✓</span><span hidden>secret</span><textarea>draft text</textarea>`;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "Saved"`);
  });

  it("announces a region inserted with its text", async () => {
    document.body.innerHTML = `<main></main>`;
    const main = document.querySelector("main")!;
    const timeline = recordTimeline(main);
    main.insertAdjacentHTML(
      "beforeend",
      `<div><p role="alert">Session expired.</p></div>`,
    );
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  alert "Session expired."`,
    );
  });

  it("announces a region revealed with its text, and forgets it once hidden", async () => {
    document.body.innerHTML = `<main><p role="alert" id="e" hidden>Name is required.</p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("e").hidden = false;
    await tick();
    byId("e").hidden = true;
    await tick();
    byId("e").hidden = false;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  alert "Name is required."
      announce  alert "Name is required."
    `);
  });

  it("records only regions the root holds", async () => {
    document.body.innerHTML = `<main><p role="status" id="in"></p></main><p role="status" id="out"></p>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("out").textContent = "Elsewhere.";
    byId("in").textContent = "Here.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "Here."`);
  });

  it("redacts focused names and announced text", async () => {
    document.body.innerHTML = `<main>
      <p role="status" id="s"></p>
      <button id="b">Order 4471</button>
    </main>`;
    const timeline = recordTimeline(document.querySelector("main")!, {
      redact: [/\d{4}/],
    });
    byId("b").focus();
    byId("s").textContent = "Order 4471 placed, 4471 confirmed.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Order [REDACTED]"
      announce  status "Order [REDACTED] placed, [REDACTED] confirmed."
    `);
  });

  it("doesn't print a nested region's text again for the region around it", async () => {
    document.body.innerHTML = `<main><form aria-live="polite"><label>Name <input id="n"></label><p role="alert" id="e"></p></form></main>`;
    const timeline = recordTimeline(document.body);
    byId("e").textContent = "Name is required.";
    await tick();
    byId("n").focus();
    await tick();
    document.body.style.overflow = "hidden"; // a scroll lock
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  alert "Name is required."
      focus     textbox "Name"
    `);
  });

  it("doesn't announce what is left of nested regions when one is removed", async () => {
    document.body.innerHTML = `<main><div aria-live="polite"><p role="alert" id="a"></p><p role="alert" id="b"></p></div></main>`;
    const timeline = recordTimeline(document.body);
    byId("a").textContent = "Card declined.";
    byId("b").textContent = "Try another card.";
    await tick();
    byId("a").remove();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  alert "Card declined."
      announce  alert "Try another card."
    `);
  });

  it("places text a reveal above shows after a focus move, though written before it", async () => {
    document.body.innerHTML = `<main><label>Name <input id="n"></label><div id="panel" hidden></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("panel").innerHTML = `<p role="alert">Name is required.</p>`;
    byId("n").focus();
    byId("panel").hidden = false;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     textbox "Name"
      announce  alert "Name is required."
    `);
  });

  it("places text a restyle reveals after a focus move that a silent write came before", async () => {
    document.body.innerHTML = `<style>.more { display: none } .open .more { display: inline }</style>
      <main id="m"><button id="b">Sync</button><p role="status">Saved <span class="more">3 files, <span aria-live="off" id="o">0</span> left</span></p></main>`;
    const timeline = recordTimeline(byId("m"));
    byId("o").textContent = "2";
    byId("b").focus();
    byId("m").className = "open";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Sync"
      announce  status "Saved 3 files, 2 left"
    `);
  });

  it("places text shown after a focus move after it, though no change to the region shows it", async () => {
    // A stylesheet's own change restyles the page without touching a region.
    document.body.innerHTML = `<style id="css">.more { display: none }</style>
      <main id="m"><button id="b">Sync</button><p role="status">Saved <span class="more" id="o"></span></p></main>`;
    const timeline = recordTimeline(byId("m"));
    byId("o").textContent = "3 files synced";
    byId("b").focus();
    byId("css").textContent = "";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Sync"
      announce  status "Saved 3 files synced"
    `);
  });

  it("announces a region shown by un-hiding its container", async () => {
    document.body.innerHTML = `<main><div id="panel" hidden><p role="alert">Name is required.</p></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("panel").hidden = false;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  alert "Name is required."`,
    );
  });

  it("forgets a region its container hides, so shown again its text is news", async () => {
    document.body.innerHTML = `<style>.closed { display: none }</style>
      <main><div id="panel"><p role="alert">Name is required.</p></div></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("panel").className = "closed";
    await tick();
    byId("panel").className = "";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  alert "Name is required."`,
    );
  });

  it("announces a region shown by opening the <details> it is in", async () => {
    document.body.innerHTML = `<main><details id="d"><summary>Errors</summary><p role="alert">Name is required.</p></details></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    (byId("d") as HTMLDetailsElement).open = true;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  alert "Name is required."`,
    );
  });

  it("hears text given to the host of a slotted live region", async () => {
    document.body.innerHTML = `<main><div id="host"></div></main>`;
    byId("host").attachShadow({ mode: "open" }).innerHTML =
      `<p role="status"><slot></slot></p>`;
    const timeline = recordTimeline(document.body);
    byId("host").textContent = "Saved.";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "Saved."`);
  });

  it("forgets a slotted region a removal from its host emptied", async () => {
    document.body.innerHTML = `<main><div id="host"><span id="t">Saved.</span></div></main>`;
    byId("host").attachShadow({ mode: "open" }).innerHTML =
      `<p role="status"><slot></slot></p>`;
    const timeline = recordTimeline(document.body);
    const text = byId("t");
    text.remove();
    await tick();
    byId("host").append(text);
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "Saved."`);
  });

  it("treats text a region in a shadow root holds at the start as already said", async () => {
    document.body.innerHTML = `<main><div id="host"><span id="t">3 results</span></div></main>`;
    byId("host").attachShadow({ mode: "open" }).innerHTML =
      `<div role="status"><slot></slot></div>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("t").className = "bold";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("doesn't announce regions when an ancestor of the root moves", async () => {
    document.body.innerHTML = `<div id="other"></div><div id="wrap"><main><p role="status">3 results</p><p role="alert">Card declined.</p></main></div>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    document.body.insertBefore(byId("wrap"), byId("other"));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("stays silent for text a region gained while switched off, once it is back on", async () => {
    document.body.innerHTML = `<main><p aria-live="polite" id="s">3 results</p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").setAttribute("aria-live", "off");
    await tick();
    byId("s").textContent = "5 results";
    await tick();
    byId("s").setAttribute("aria-live", "polite");
    await tick();
    byId("s").textContent = "6 results";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  paragraph "6 results" {live=polite}`,
    );
  });

  it("treats text a switched-off region holds at the start as already said", async () => {
    document.body.innerHTML = `<main><p role="status" aria-live="off" id="s">3 results</p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").removeAttribute("aria-live");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("stays silent for a switched-off part of a region once it turns live itself", async () => {
    document.body.innerHTML = `<main><p role="status">Total: <span aria-live="off" id="o">1</span></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("o").textContent = "2";
    await tick();
    byId("o").setAttribute("aria-live", "polite");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("places a reveal through any attribute where it shows", async () => {
    document.body.innerHTML = `<style>[data-state="closed"] { display: none }</style><main><button id="b">Next</button><p role="alert" id="a" data-state="closed">Name is required.</p></main>`;
    const timeline = recordTimeline(document.body);
    byId("a").setAttribute("data-state", "open");
    await tick();
    byId("b").focus();
    await tick();
    document.body.className = "theme-dark";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  alert "Name is required."
      focus     button "Next"
    `);
  });

  it("reads only a region's text nodes, not an image's alt, as documented", async () => {
    document.body.innerHTML = `<main><p role="status" id="s"></p></main>`;
    const timeline = recordTimeline(document.querySelector("main")!);
    byId("s").innerHTML = `<img alt="Success"> Saved`;
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`announce  status "Saved"`);
  });
});

describe("recordTimeline options", () => {
  it("records focus alone with { announcements: false }", async () => {
    const main = draftPage();
    byId("d").focus();
    const timeline = recordTimeline(main, { announcements: false });
    await deleteDraft();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete draft"
      focus     (none)
      focus     button "New draft"
    `);
  });

  it("records announcements alone with { focus: false }", async () => {
    const main = draftPage();
    byId("d").focus();
    const timeline = recordTimeline(main, { focus: false });
    await deleteDraft();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      announce  status "Deleting…"
      announce  status "Draft deleted."
    `);
  });

  it("throws when told to record nothing", () => {
    const main = draftPage();
    expect(() =>
      recordTimeline(main, {
        focus: false,
        announcements: false,
        interactions: false,
      }),
    ).toThrow(/records nothing/);
    // Interactions are on by default: the other two off still records them.
    recordTimeline(main, { focus: false, announcements: false }).stop();
  });

  it("throws on a root that isn't an element", () => {
    expect(() => recordTimeline(null as unknown as Element)).toThrow(
      /expected a DOM Element, received null/,
    );
  });

  it("throws on a root that isn't in the document", () => {
    // Its changes never reach the document's observer: a test that can't fail.
    const root = document.createElement("main");
    expect(() => recordTimeline(root)).toThrow(/isn't in the document/);
  });

  it("stops listening once stopped, and returns the same box again", async () => {
    const main = draftPage();
    const timeline = recordTimeline(main);
    byId("d").focus();
    const box = timeline.stop();
    byId("n").focus();
    byId("s").textContent = "Later.";
    await tick();
    expect(timeline.stop()).toBe(box);
    expect(box).toMatchInlineSnapshot(`focus     button "Delete draft"`);
  });
});

describe("recordTimeline interactions", () => {
  /** A key as a browser sends it: a `keydown` at the focused element. */
  function press(key: string, init: KeyboardEventInit = {}): void {
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        composed: true,
        ...init,
      }),
    );
  }

  /** A pointer click as a browser and `user-event` make one: the press
   *  focuses what can take focus from the target up, then, a task later,
   *  the release clicks. */
  async function pointerClick(el: HTMLElement): Promise<void> {
    const init = { bubbles: true, cancelable: true, composed: true };
    el.dispatchEvent(new MouseEvent("pointerdown", init));
    el.dispatchEvent(new MouseEvent("mousedown", init));
    el.closest<HTMLElement>("button, a[href], input, [tabindex]")?.focus();
    await tick();
    el.dispatchEvent(new MouseEvent("pointerup", init));
    el.dispatchEvent(new MouseEvent("mouseup", init));
    el.click();
  }

  /** Typing as a browser does it: a `keydown`, the value written, then an
   *  `input` carrying the character, for each one. */
  async function typeInto(el: HTMLInputElement, text: string): Promise<void> {
    for (const ch of text) {
      press(ch);
      el.dispatchEvent(
        new InputEvent("beforeinput", { bubbles: true, data: ch }),
      );
      el.value += ch;
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          data: ch,
          inputType: "insertText",
        }),
      );
      await tick();
    }
  }

  /** The markup, then a tick: the writes queue the observer's delivery. */
  async function page(html: string): Promise<HTMLElement> {
    document.body.innerHTML = `<main>${html}</main>`;
    await tick();
    return document.querySelector("main")!;
  }

  it("records them by default, and none with { interactions: false }", async () => {
    const main = await page(`<button id="a">A</button>`);
    const act = async (): Promise<void> => {
      await pointerClick(byId("a"));
      press("Escape");
      await tick();
    };
    const byDefault = recordTimeline(main);
    await act();
    expect(byDefault.stop()).toMatchInlineSnapshot(`
      focus     button "A"
      click     button "A"
      press     Escape
    `);
    byId("a").blur();
    const without = recordTimeline(main, { interactions: false });
    await act();
    // The focus a press gives, and nothing the user did.
    expect(without.stop()).toMatchInlineSnapshot(`focus     button "A"`);
  });

  it("prints a Tab before the focus move it makes", async () => {
    const main = await page(
      `<button id="a">A</button><button id="b">B</button>`,
    );
    byId("a").focus();
    const timeline = recordTimeline(main, { interactions: true });
    // jsdom has no default action for Tab: the move is the one a browser
    // makes once the keydown is through.
    press("Tab");
    byId("b").focus();
    await tick();
    press("Tab", { shiftKey: true });
    byId("a").focus();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "A"
      press     Tab
      focus     button "B"
      press     Shift+Tab
      focus     button "A"
    `);
  });

  it("prints a pointer click after the focus its press moved, and before what its handler announced", async () => {
    const main = await page(
      `<button id="a">A</button><button id="b">Save</button><p role="status" id="s"></p>`,
    );
    byId("a").focus();
    byId("b").addEventListener("click", () => {
      byId("s").textContent = "Saved.";
    });
    const timeline = recordTimeline(main, { interactions: true });
    await pointerClick(byId("b"));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "A"
      focus     button "Save"
      click     button "Save"
      announce  status "Saved."
    `);
  });

  describe("on a page that has no focus of its own", () => {
    // Chromium sends no focus event to a page without system focus: a
    // window behind another, a tab in the background, a preview whose
    // browser window isn't the one in front. Focus moves all the same, so
    // the recorder learns of it only by reading where focus is. Stopped at
    // the window, the events never reach the document's listeners either.
    const types = ["focus", "focusin", "blur", "focusout"];
    const swallow = (event: Event) => event.stopImmediatePropagation();
    beforeEach(() => {
      for (const type of types) window.addEventListener(type, swallow, true);
    });
    afterEach(() => {
      for (const type of types) {
        window.removeEventListener(type, swallow, true);
      }
    });

    it("prints a pointer click after the focus its press moved, as user-event's type() clicks first", async () => {
      const main = await page(
        `<label>Display name <input id="n"></label><button id="b">Save</button><p role="status" id="s"></p>`,
      );
      byId("b").addEventListener("click", () => {
        byId("s").textContent = "Profile saved";
      });
      const timeline = recordTimeline(main, { interactions: true });
      await pointerClick(byId("n"));
      await typeInto(byId<HTMLInputElement>("n"), "Ada");
      press("Tab");
      byId("b").focus();
      await tick();
      await pointerClick(byId("b"));
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        focus     textbox "Display name"
        click     textbox "Display name"
        type      textbox "Display name"
        press     Tab
        focus     button "Save"
        click     button "Save"
        announce  status "Profile saved"
      `);
    });

    it("prints the focus a click's handler moved after the click, though the press's move came before it", async () => {
      const main = await page(
        `<button id="e">Edit</button><label>Name <input id="n"></label>`,
      );
      // No change to the page: only the move says where the handler's
      // focus went, and no event tells of it.
      byId("e").addEventListener("click", () => byId("n").focus());
      const timeline = recordTimeline(main, { interactions: true });
      await pointerClick(byId("e"));
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        click     button "Edit"
        focus     textbox "Name"
      `);
    });

    it("prints a focus move once, where a block that settled read it", async () => {
      const main = await page(
        `<button id="a">A</button><button id="b">B</button><p role="status" id="s"></p>`,
      );
      const timeline = recordTimeline(main, { interactions: true });
      byId("a").focus();
      byId("s").textContent = "Ready.";
      await tick();
      await pointerClick(byId("a"));
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        announce  status "Ready."
        focus     button "A"
        click     button "A"
      `);
    });

    it("prints the focus a keyboard step moved before the line it typed", async () => {
      const main = await page(`<label>Name <input id="n"></label>`);
      const timeline = recordTimeline(main, { interactions: true });
      // As user-event's type() with { skipClick: true } after focus(): no
      // click, and the first key is where focus is read.
      byId("n").focus();
      await typeInto(byId<HTMLInputElement>("n"), "Ada");
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        focus     textbox "Name"
        type      textbox "Name"
      `);
    });
  });

  it("prints a scripted click with no focus move, as fireEvent sends it", async () => {
    const main = await page(
      `<button id="a">A</button><button id="b">Save</button><p role="status" id="s"></p>`,
    );
    byId("a").focus();
    byId("b").addEventListener("click", () => {
      byId("s").textContent = "Saved.";
    });
    const timeline = recordTimeline(main, { interactions: true });
    byId("b").click();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "A"
      click     button "Save"
      announce  status "Saved."
    `);
  });

  it("names a click as it happened, though its handler removed what was clicked", async () => {
    const main = await page(
      `<ul><li>Draft <button id="d"><svg aria-hidden="true"></svg><span id="icon">Delete draft</span></button></li></ul><p role="status" id="s"></p>`,
    );
    byId("d").addEventListener("click", () => {
      byId("d").closest("li")!.remove();
      byId("s").textContent = "Draft deleted.";
    });
    const timeline = recordTimeline(main, { interactions: true });
    await pointerClick(byId("icon"));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Delete draft"
      click     button "Delete draft"
      focus     (none)
      announce  status "Draft deleted."
    `);
  });

  it("names a click on what the tree folds away as generic, and leaves out one outside the root", async () => {
    document.body.innerHTML = `<aside><button id="out">Out</button></aside><main><div id="d"></div></main>`;
    await tick();
    const timeline = recordTimeline(document.querySelector("main")!, {
      interactions: true,
    });
    byId("d").click();
    byId("out").click();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`click     generic`);
  });

  it("prints Escape, the announcement it caused and the focus it returned, in order", async () => {
    const main = await page(
      `<button id="open">Filters</button><div role="dialog" aria-label="Filters" id="dlg"><button id="close">Close</button></div><p role="status" id="s"></p>`,
    );
    byId("close").focus();
    byId("dlg").addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key !== "Escape") return;
      byId("dlg").hidden = true;
      byId("s").textContent = "Filters closed.";
      byId("open").focus();
    });
    const timeline = recordTimeline(main, { interactions: true });
    press("Escape");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Close"
      press     Escape
      announce  status "Filters closed."
      focus     button "Filters"
    `);
  });

  it("prints one line for typing into a field, broken by what comes between", async () => {
    const main = await page(`<label>Email <input id="e"></label>`);
    const e = byId<HTMLInputElement>("e");
    e.focus();
    const timeline = recordTimeline(main, { interactions: true });
    await typeInto(e, "sam@exa");
    press("Backspace");
    e.value = e.value.slice(0, -1);
    e.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "deleteContentBackward",
      }),
    );
    await tick();
    await typeInto(e, "ample.com");
    press("Enter");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     textbox "Email"
      type      textbox "Email"
      press     Backspace
      type      textbox "Email"
      press     Enter
    `);
  });

  it("prints a line for every press of a repeated key", async () => {
    const main = await page(`<button id="a">A</button>`);
    byId("a").focus();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    for (let i = 0; i < 3; i++) press("ArrowDown", { repeat: i > 0 });
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      press     ArrowDown
      press     ArrowDown
      press     ArrowDown
    `);
  });

  it("prints a shortcut, and Space outside a field, but no key that types a character", async () => {
    const main = await page(
      `<button id="b">Play</button><label>Note <input id="n"></label>`,
    );
    byId("b").focus();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    press(" ");
    press("j");
    byId("n").focus();
    press(" ");
    press("a", { ctrlKey: true });
    press("a", { ctrlKey: true, altKey: true }); // AltGr types a character
    press("€", { ctrlKey: true, altKey: true });
    press("Shift", { shiftKey: true });
    press("hunter2"); // a synthetic keydown's key is any string
    press("Process", { isComposing: true });
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      press     Space
      press     Ctrl+A
    `);
  });

  it("never prints a typed character, a pasted one or a password, nor carries one in an event", async () => {
    const main = await page(`
      <label>Note <input id="note"></label>
      <label>Password <input type="password" id="pw" aria-describedby="hint" required></label>
      <p id="hint">At least 12 characters</p>
      <div contenteditable="true" role="textbox" aria-label="Message" id="ed"></div>`);
    const timeline = recordTimeline(main, { interactions: true });
    byId("note").focus();
    await typeInto(byId<HTMLInputElement>("note"), "zqx");
    byId("pw").focus();
    await typeInto(byId<HTMLInputElement>("pw"), "hunter2!");
    const pasted = new Event("paste", { bubbles: true });
    Object.defineProperty(pasted, "clipboardData", {
      value: { getData: () => "pasted-secret" },
    });
    byId("pw").dispatchEvent(pasted);
    byId("ed").focus();
    press("w");
    byId("ed").textContent = "wvk";
    byId("ed").dispatchEvent(
      new InputEvent("input", { bubbles: true, data: "wvk" }),
    );
    await tick();
    const { text } = timeline.stop();
    expect(text).toMatchInlineSnapshot(`
      "focus     textbox "Note"
      type      textbox "Note"
      focus     textbox "Password" {required, description="At least 12 characters"}
      type      textbox "Password"
      focus     textbox "Message"
      type      textbox "Message""
    `);
    for (const secret of ["zqx", "hunter2", "pasted-secret", "wvk"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("names a click inside an open shadow root by what was clicked there", async () => {
    const main = await page(`<x-toolbar id="host"></x-toolbar>`);
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<button id="inner">Bold</button>`;
    await tick();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    shadow.getElementById("inner")!.click();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`click     button "Bold"`);
  });

  it("redacts names in click and type lines as in focus lines", async () => {
    const main = await page(
      `<button id="b">Pay order 12345</button><label>Order 12345 note <input id="n"></label>`,
    );
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
      redact: [/\d{5}/],
    });
    byId("b").click();
    await tick();
    await typeInto(byId<HTMLInputElement>("n"), "ok");
    expect(timeline.stop()).toMatchInlineSnapshot(`
      click     button "Pay order [REDACTED]"
      type      textbox "Order [REDACTED] note"
    `);
  });

  it("names a click on a button's hidden icon as the button, reachable", async () => {
    const main = await page(
      `<button id="b"><svg id="icon" aria-hidden="true"></svg> Delete</button>`,
    );
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    byId("icon").dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`click     button "Delete"`);
  });

  it("never names a field by what was typed into it, through aria-labelledby", async () => {
    const main = await page(
      `<span id="lb">Qty</span><input id="q" aria-labelledby="lb q">`,
    );
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    // The whole value there at the first input, as a paste or autofill
    // leaves it, so a name read from the value would hold it.
    const q = byId<HTMLInputElement>("q");
    q.value = "typedsecret";
    q.dispatchEvent(new InputEvent("input", { bubbles: true }));
    q.click();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      type      textbox "[redacted]"
      click     textbox "[redacted]"
    `);
  });

  it("prints a Tab before its move though focus moved earlier in the same block", async () => {
    const main = await page(
      `<button id="a">A</button><button id="b">B</button>`,
    );
    const timeline = recordTimeline(main, { interactions: true });
    byId("a").focus();
    press("Tab");
    byId("b").focus();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      press     Tab
      focus     button "B"
    `);
  });

  it("prints no Enter that types a line break, in a textarea or an editor", async () => {
    const main = await page(
      `<label>Notes <textarea id="t"></textarea></label><label>Name <input id="n"></label><div id="ed" contenteditable="true" aria-label="Story"></div>`,
    );
    const t = byId<HTMLTextAreaElement>("t");
    t.focus();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    await typeInto(t as unknown as HTMLInputElement, "line1");
    press("Enter");
    await typeInto(t as unknown as HTMLInputElement, "line2");
    byId("ed").focus();
    press("Enter");
    byId("n").focus();
    press("Enter"); // a one-line field submits
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      type      textbox "Notes"
      press     Enter
    `);
  });

  it("prints no Space or Enter typed where it can't see the field: a closed shadow root, or a scripted textbox", async () => {
    const main = await page(
      `<x-login id="host"></x-login><div role="textbox" tabindex="0" aria-label="Draft" id="draft"></div>`,
    );
    const shadow = byId("host").attachShadow({ mode: "closed" });
    shadow.innerHTML = `<label>Passphrase <input type="password" id="pw"></label><textarea></textarea>`;
    await tick();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    const inside = (key: string) =>
      shadow
        .getElementById("pw")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, composed: true }),
        );
    inside(" ");
    inside("Enter");
    byId("draft").focus();
    press(" ");
    press("Enter");
    press("Escape");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`press     Escape`);
  });

  it("names a field afresh once something else came between two inputs in one block", async () => {
    const main = await page(
      `<label>Code <input id="c"></label><button id="b">Check</button>`,
    );
    const c = byId<HTMLInputElement>("c");
    c.addEventListener("input", () => c.setAttribute("aria-invalid", "true"));
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    c.dispatchEvent(new InputEvent("input", { bubbles: true }));
    byId("b").click();
    c.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      type      textbox "Code"
      click     button "Check"
      type      textbox "Code" {invalid}
    `);
  });

  it("never prints a sensitive field's clicked option, focusable or not", async () => {
    const main = await page(`
      <label>Card expiry month
        <input role="combobox" autocomplete="cc-exp-month" aria-controls="lb" aria-expanded="true"></label>
      <ul role="listbox" id="lb">
        <li role="option" id="o5">05</li>
        <li role="option" id="o6" tabindex="-1">06</li>
      </ul>
      <label>Card expiry year
        <select autocomplete="cc-exp-year" size="3"><option>2027</option><option id="y28">2028</option></select></label>`);
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    for (const id of ["o5", "o6", "y28"]) byId(id).click();
    await tick();
    const { text } = timeline.stop();
    expect(text).toMatchInlineSnapshot(`
      "click     option "[redacted]"
      click     option "[redacted]"
      click     option "[redacted]""
    `);
    for (const secret of ["05", "06", "2028"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("prints an ordinary list's clicked option by name, focusable or not", async () => {
    const main = await page(`
      <ul role="listbox" aria-label="City">
        <li role="option" id="p">Paris</li>
        <li role="option" id="r" tabindex="-1">Rome</li>
      </ul>`);
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    byId("p").click();
    byId("r").click();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      click     option "Paris"
      click     option "Rome"
    `);
  });

  it("prints Enter on a combobox input, and Space and Enter on a combobox button", async () => {
    const main = await page(
      `<input id="cb" role="combobox" aria-label="Fruit" aria-expanded="true" aria-controls="lb"><ul role="listbox" id="lb"><li role="option">Apple</li></ul><button id="sel" role="combobox" aria-label="Size">M</button><div id="ed" role="combobox" tabindex="0" aria-label="Tags"></div>`,
    );
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    for (const id of ["cb", "sel", "ed"]) {
      byId(id).focus();
      press(" ");
      press("Enter");
    }
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      press     Enter
      press     Space
      press     Enter
    `);
  });

  it("prints Space and Enter on a focusable custom element with a widget role", async () => {
    const main = await page(`
      <mat-expansion-panel-header id="h" role="button" tabindex="0" aria-expanded="false">Details</mat-expansion-panel-header>
      <my-toggle id="t" role="switch" tabindex="0" aria-checked="false">Dark</my-toggle>
      <div id="host" role="button"></div>`);
    const shadow = byId("host").attachShadow({ mode: "closed" });
    shadow.innerHTML = `<input type="password" id="pw" aria-label="PIN">`;
    await tick();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    for (const id of ["h", "t"]) {
      byId(id).focus();
      press("Enter");
      press(" ");
    }
    // A host that can't take focus still counts as a closed root's field.
    for (const key of [" ", "Enter"]) {
      shadow
        .getElementById("pw")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, composed: true }),
        );
    }
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      press     Enter
      press     Space
      press     Enter
      press     Space
    `);
  });

  it("prints the Space and Enter typed into an editor in such an element's closed root", async () => {
    // The cost of reading the host's role: the field that took the key is
    // out of sight, so its breaks print, though never a character.
    const main = await page(
      `<div role="tree" aria-label="Files"><file-tree-item id="item" role="treeitem" tabindex="0">notes.md</file-tree-item></div>`,
    );
    const shadow = byId("item").attachShadow({ mode: "closed" });
    shadow.innerHTML = `<textarea id="rename" aria-label="Rename"></textarea>`;
    await tick();
    const timeline = recordTimeline(main, { focus: false });
    for (const key of ["d", "o", " ", "i", "t", "Enter", "x"]) {
      shadow
        .getElementById("rename")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, composed: true }),
        );
    }
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      press     Space
      press     Enter
    `);
  });

  it("prints no Space or Enter typed into a closed shadow root on a built-in host", async () => {
    const main = await page(`<div id="host"></div>`);
    const shadow = byId("host").attachShadow({ mode: "closed" });
    shadow.innerHTML = `<label>Passphrase <input type="password" id="pw"></label>`;
    await tick();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    for (const key of ["c", "o", " ", "h", "Enter", "Escape"]) {
      shadow
        .getElementById("pw")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, composed: true }),
        );
    }
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`press     Escape`);
  });

  it("names a field afresh when the page changed it between two inputs in one block", async () => {
    const main = await page(
      `<label>Code <input id="c"></label><p role="status" id="s"></p>`,
    );
    const c = byId<HTMLInputElement>("c");
    c.addEventListener(
      "input",
      () => {
        c.setAttribute("aria-invalid", "true");
        byId("s").textContent = "Invalid code";
      },
      { once: true },
    );
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    c.dispatchEvent(new InputEvent("input", { bubbles: true }));
    c.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      type      textbox "Code"
      announce  status "Invalid code"
      type      textbox "Code" {invalid}
    `);
  });

  it("records an input a script sends in an open shadow root without composed, once focus is there", async () => {
    const main = await page(`<x-field id="host"></x-field>`);
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<label>Email <input id="e"></label><button id="b">Go</button>`;
    await tick();
    const timeline = recordTimeline(main, { interactions: true });
    const e = shadow.getElementById("e") as HTMLInputElement;
    e.focus();
    await tick();
    e.value = "x";
    // As a script sends it without `composed`: it never leaves the shadow
    // root, so only the root's own listener hears it.
    e.dispatchEvent(new Event("input", { bubbles: true }));
    // A composed one reaches both listeners, and is recorded once.
    shadow.getElementById("b")!.click();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     textbox "Email"
      type      textbox "Email"
      click     button "Go"
    `);
  });

  it("names a field afresh when the page changed it before more typing in a later block", async () => {
    const main = await page(
      `<label>Code <input id="c"></label><p role="status" id="s"></p>`,
    );
    const c = byId<HTMLInputElement>("c");
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    c.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await tick();
    c.setAttribute("aria-invalid", "true");
    byId("s").textContent = "Invalid code";
    c.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      type      textbox "Code"
      announce  status "Invalid code"
      type      textbox "Code" {invalid}
    `);
  });

  it("records the Flow API's typing into an open shadow root focus never entered", async () => {
    // The dispatcher's `input` is composed, as a browser's is, so it reaches
    // the document's listener though no focus move put one in the root.
    await page(`<x-field id="host"></x-field>`);
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<label>Email <input id="e"></label>`;
    await tick();
    const timeline = recordTimeline(document.body, { interactions: true });
    await flow(document.body)
      .findByRole("textbox", { name: "Email" })
      .type("x");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`type      textbox "Email"`);
  });

  it("keeps an announcement a rejected interaction's handler made", async () => {
    document.body.innerHTML = `<aside><input type="checkbox" id="f" aria-label="Filters"></aside><main><p role="status" id="s"></p></main>`;
    await tick();
    byId("f").addEventListener("click", () => {
      byId("s").textContent = "Filters enabled.";
    });
    const timeline = recordTimeline(document.querySelector("main")!, {
      interactions: true,
    });
    // Outside the root, and a checkbox's `input` types nothing: neither is
    // an interaction, but the block it ran in still settles.
    byId("f").click();
    await tick();
    byId("s").textContent = "";
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `announce  status "Filters enabled."`,
    );
  });

  it("never prints a constraint's invalid state on a type line, read from what was typed", async () => {
    const main = await page(
      `<label>Email <input type="email" id="e" required></label><label>Code <input id="c" pattern="[0-9]+"></label>`,
    );
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    await typeInto(byId<HTMLInputElement>("e"), "sam@example.com");
    await typeInto(byId<HTMLInputElement>("c"), "x42");
    expect(timeline.stop()).toMatchInlineSnapshot(`
      type      textbox "Email" {required}
      type      textbox "Code"
    `);
  });

  it("reads an authored aria-invalid as the extractor does: a token that defers to validity hides it, any other prints", async () => {
    const main = await page(
      `<label>Code <input id="c" pattern="[0-9]+" aria-invalid="undefined"></label><label>Pin <input id="p" pattern="[0-9]+" aria-invalid=" false"></label>`,
    );
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    await typeInto(byId<HTMLInputElement>("c"), "x42");
    await typeInto(byId<HTMLInputElement>("p"), "x42");
    expect(timeline.stop()).toMatchInlineSnapshot(`
      type      textbox "Code"
      type      textbox "Pin" {invalid}
    `);
  });

  it("records typing an editor applies itself, from a cancelled beforeinput, and never its data", async () => {
    const main = await page(
      `<div id="ed" contenteditable="true" role="textbox" aria-label="Message"></div><button id="b">Send</button>`,
    );
    const ed = byId("ed");
    const model: string[] = [];
    ed.addEventListener("beforeinput", (e) => {
      e.preventDefault();
      model.push((e as InputEvent).data ?? "\n");
    });
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    for (const ch of "secret") {
      press(ch);
      ed.dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          data: ch,
          inputType: "insertText",
        }),
      );
      await tick();
    }
    byId("b").click();
    await tick();
    const text = timeline.stop().text;
    expect(model.join("")).toBe("secret");
    expect(text).toBe(
      ['type      textbox "Message"', 'click     button "Send"'].join("\n"),
    );
    expect(text).not.toContain("secret");
  });

  it("records typing in a closed shadow root as typing into its host, and never what was typed", async () => {
    const main = await page(
      `<x-login id="host" aria-label="Sign in"></x-login>`,
    );
    const shadow = byId("host").attachShadow({ mode: "closed" });
    shadow.innerHTML = `<label>Passphrase <input type="password" id="pw"></label>`;
    await tick();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    const pw = shadow.getElementById("pw") as HTMLInputElement;
    for (const ch of "hunter2") {
      pw.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: ch,
          bubbles: true,
          composed: true,
        }),
      );
      pw.value += ch;
      pw.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          composed: true,
          data: ch,
          inputType: "insertText",
        }),
      );
      await tick();
    }
    const text = timeline.stop().text;
    expect(text).toMatch(/^type {6}\S/);
    expect(text.split("\n")).toHaveLength(1);
    expect(text).not.toContain("hunter2");
  });

  it("reads a focus line before the interaction after it in one run, not after its handler", async () => {
    const main = await page(
      `<button id="play">Play</button><label>Name <input id="n" required value="Sam"></label>`,
    );
    const play = byId("play");
    play.addEventListener("click", () => {
      play.textContent = "Pause";
    });
    const n = byId<HTMLInputElement>("n");
    n.addEventListener("input", () => {
      n.setAttribute("aria-invalid", n.value ? "false" : "true");
    });
    const timeline = recordTimeline(main, { interactions: true });
    play.focus();
    play.click();
    await tick();
    // As user-event's \`clear()\` does: focus, then empty the field, in one run.
    n.focus();
    n.value = "";
    n.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Play"
      click     button "Play"
      focus     textbox "Name" {required}
      type      textbox "Name" {required}
    `);
  });

  it("records each dispatch of one event object", async () => {
    const main = await page(`<button id="b">Menu</button>`);
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    byId("b").focus();
    const down = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
    });
    for (let i = 0; i < 3; i++) byId("b").dispatchEvent(down);
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      press     ArrowDown
      press     ArrowDown
      press     ArrowDown
    `);
  });

  it("never counts the keys that move through a sensitive field's choices", async () => {
    const main = await page(
      `<label>Expiry month <select id="m" autocomplete="cc-exp-month"><option>01</option><option>02</option><option>03</option></select></label><button>Pay</button>`,
    );
    const timeline = recordTimeline(main, { interactions: true });
    byId("m").focus();
    for (const key of ["ArrowDown", "ArrowDown", "End", "Home", "Tab"]) {
      press(key);
    }
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     combobox "Expiry month" {expanded=false, haspopup=listbox}
      press     Tab
    `);
  });

  it("prints no type line for a checkbox toggled in a closed shadow root, and one for typing under any host", async () => {
    const main = await page(
      `<x-prefs id="prefs"></x-prefs><div id="card" role="group" tabindex="0" aria-label="Card"></div>`,
    );
    const prefs = byId("prefs").attachShadow({ mode: "closed" });
    prefs.innerHTML = `<label><input type="checkbox" id="c"> Emails</label>`;
    const card = byId("card").attachShadow({ mode: "closed" });
    card.innerHTML = `<input id="n" aria-label="Note">`;
    await tick();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    const box = prefs.getElementById("c") as HTMLInputElement;
    box.checked = !box.checked;
    // As a checkbox's toggle sends it: composed, and no edit's inputType.
    box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await tick();
    // As a test sends it, with no inputType: an InputEvent all the same.
    card
      .getElementById("n")!
      .dispatchEvent(
        new InputEvent("input", { bubbles: true, composed: true }),
      );
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`type      group "Card"`);
  });

  it("reads a checkbox's focus line, when its click is in the same run, once the click is over", async () => {
    const main = await page(
      `<label><input type="checkbox" id="c"> Subscribe</label>`,
    );
    const c = byId<HTMLInputElement>("c");
    c.addEventListener("click", (e) => e.preventDefault());
    const timeline = recordTimeline(main, { interactions: true });
    c.focus();
    c.click();
    await tick();
    expect(c.checked).toBe(false);
    expect(timeline.stop().text.split("\n")[0]).toBe(
      `focus     checkbox "Subscribe" {checked=false}`,
    );
  });

  it("reads a checkbox's focus line once the run is over, though its click handler sends another click", async () => {
    const main = await page(
      `<label><input type="checkbox" id="c"> Subscribe</label><button id="log">Log</button>`,
    );
    const c = byId<HTMLInputElement>("c");
    c.addEventListener("click", (e) => {
      byId("log").click();
      e.preventDefault();
    });
    const timeline = recordTimeline(main, { interactions: true });
    c.focus();
    c.click();
    await tick();
    expect(c.checked).toBe(false);
    expect(timeline.stop().text.split("\n")[0]).toBe(
      `focus     checkbox "Subscribe" {checked=false}`,
    );
  });

  it("records one event object sent again from a shadow root to the light DOM", async () => {
    const main = await page(
      `<x-panel id="host"></x-panel><button id="b">Light</button>`,
    );
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<button id="in">Inner</button>`;
    const inner = shadow.getElementById("in")!;
    const timeline = recordTimeline(main, { interactions: true });
    // Focus has been in the root, so the recorder listens there.
    inner.focus();
    await tick();
    const click = new MouseEvent("click", { bubbles: true });
    inner.dispatchEvent(click); // not composed: it stops at the root
    byId("b").dispatchEvent(click);
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     button "Inner"
      click     button "Inner"
      click     button "Light"
    `);
  });

  it("prints no type line for a slider or select that fireEvent.input changes", async () => {
    const main = await page(
      `<label>Volume <input type="range" id="v"></label><label>Size <select id="s"><option>S</option><option>M</option></select></label>`,
    );
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    // As fireEvent.input sends it: an InputEvent, with no inputType.
    const v = byId<HTMLInputElement>("v");
    v.value = "40";
    v.dispatchEvent(new InputEvent("input", { bubbles: true }));
    const s = byId<HTMLSelectElement>("s");
    s.value = "M";
    s.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`(nothing recorded)`);
  });

  it("reads a fallback role list as the role it resolves to", async () => {
    const main = await page(
      `<x-btn id="b" role="foo button" tabindex="0">Go</x-btn>`,
    );
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    byId("b").focus();
    press("Enter");
    press(" ");
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      press     Enter
      press     Space
    `);
  });

  it("never prints a clicked option a sensitive field in a shadow root controls", async () => {
    const main = await page(
      `<x-cb id="host"><div role="option" id="o3">03</div></x-cb>`,
    );
    byId("host").attachShadow({ mode: "open" }).innerHTML =
      `<input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-controls="lb" aria-expanded="true">` +
      `<div role="listbox" id="lb" aria-label="Months"><slot></slot></div>`;
    await tick();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    byId("o3").click();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `click     option "[redacted]"`,
    );
  });

  it("names a click on a web component's slotted label by the button around the slot", async () => {
    const main = await page(`<x-button id="host">Save changes</x-button>`);
    const shadow = byId("host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<button><slot></slot></button>`;
    await tick();
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    // A pointer on slotted text is aimed at the slot, its flat-tree parent.
    shadow
      .querySelector("slot")!
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(
      `click     button "Save changes"`,
    );
  });

  it("listens on the document's own window when a named frame shadows defaultView", async () => {
    const main = await page(`<button id="b">Save</button>`);
    // As a cross-origin frame named `defaultView` does: the named property
    // wins, and its window throws on use.
    const foreign = {
      addEventListener: () => {
        throw new DOMException("Blocked a frame", "SecurityError");
      },
      removeEventListener: () => {
        throw new DOMException("Blocked a frame", "SecurityError");
      },
    };
    // Vitest's environment defines its own; put it back as it was.
    const own = Object.getOwnPropertyDescriptor(document, "defaultView");
    Object.defineProperty(document, "defaultView", {
      configurable: true,
      get: () => foreign,
    });
    try {
      const plain = recordTimeline(main);
      byId("b").focus();
      await tick();
      expect(plain.stop()).toMatchInlineSnapshot(`focus     button "Save"`);
      const timeline = recordTimeline(main, {
        interactions: true,
        focus: false,
      });
      byId("b").click();
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`click     button "Save"`);
    } finally {
      if (own) Object.defineProperty(document, "defaultView", own);
      else delete (document as { defaultView?: unknown }).defaultView;
    }
  });

  it("prints a Tab before the move a page's own capture listener makes", async () => {
    const main = await page(
      `<button id="a">First</button><button id="b">Last</button>`,
    );
    // A focus trap that wraps Tab from the last button, registered first.
    const trap = (event: Event) => {
      if ((event as KeyboardEvent).key !== "Tab") return;
      event.preventDefault();
      byId("a").focus();
    };
    document.addEventListener("keydown", trap, true);
    try {
      byId("b").focus();
      const timeline = recordTimeline(main, { interactions: true });
      press("Tab");
      await tick();
      expect(timeline.stop()).toMatchInlineSnapshot(`
        focus     button "Last"
        press     Tab
        focus     button "First"
      `);
    } finally {
      document.removeEventListener("keydown", trap, true);
    }
  });

  it("names a roving-tabindex option it clicks, under the focus line that named it", async () => {
    const main = await page(
      `<ul role="listbox" aria-label="Colour"><li role="option" id="red" tabindex="-1">Red</li><li role="option" id="green">Green</li></ul>`,
    );
    const timeline = recordTimeline(main, { interactions: true });
    byId("red").focus();
    await tick();
    byId("red").click();
    byId("green").click();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      focus     option "Red"
      click     option "Red"
      click     option "Green"
    `);
  });

  it("records the same announcements with interactions on as off", async () => {
    const run = async (interactions: boolean): Promise<string> => {
      const main = await page(
        `<label>Search <input id="q"></label><p role="status" id="s"></p><button id="b">Go</button>`,
      );
      const q = byId<HTMLInputElement>("q");
      q.addEventListener("keydown", async () => {
        byId("s").textContent = "Searching…";
        await null;
        byId("s").textContent = "2 results";
      });
      byId("b").addEventListener("click", () => {
        queueMicrotask(() => {
          byId("s").textContent = "Done.";
        });
        byId("s").textContent = "Working…";
      });
      const timeline = recordTimeline(main, { interactions, focus: false });
      // One keystroke as user-event sends it: keydown and input in one run.
      q.dispatchEvent(
        new KeyboardEvent("keydown", { key: "a", bubbles: true }),
      );
      q.value += "a";
      q.dispatchEvent(new InputEvent("input", { bubbles: true, data: "a" }));
      await tick();
      byId("b").click();
      await tick();
      return timeline
        .stop()
        .text.split("\n")
        .filter((l) => l.startsWith("announce"))
        .join("\n");
    };
    expect(await run(true)).toBe(await run(false));
  });

  it("keeps an announcement before a later click in the same run", async () => {
    const main = await page(
      `<button id="save">Save</button><button id="menu">Menu</button><p role="status" id="s"></p>`,
    );
    byId("save").addEventListener("click", () => {
      byId("s").textContent = "Saved.";
    });
    byId("menu").addEventListener("click", () => {
      main.classList.add("menu-open");
    });
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
    });
    byId("save").click();
    byId("menu").click();
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`
      click     button "Save"
      announce  status "Saved."
      click     button "Menu"
    `);
  });

  it("records interactions alone with focus and announcements off", async () => {
    const main = await page(`<button id="b">Save</button>`);
    const timeline = recordTimeline(main, {
      interactions: true,
      focus: false,
      announcements: false,
    });
    await pointerClick(byId("b"));
    await tick();
    expect(timeline.stop()).toMatchInlineSnapshot(`click     button "Save"`);
  });

  it("stops listening for interactions once stopped", async () => {
    const main = await page(`<button id="b">Save</button>`);
    const types = ["click", "keydown", "beforeinput", "input"];
    const add = vi.spyOn(EventTarget.prototype, "addEventListener");
    const remove = vi.spyOn(EventTarget.prototype, "removeEventListener");
    const calls = (spy: typeof add) =>
      spy.mock.calls.flatMap(([type, listener], i) =>
        types.includes(type) ? [[spy.mock.contexts[i], type, listener]] : [],
      );
    try {
      const timeline = recordTimeline(main, {
        interactions: true,
        focus: false,
      });
      const added = calls(add);
      // The document's and the window's, one each per type.
      expect(added).toHaveLength(8);
      const box = timeline.stop();
      expect(calls(remove)).toEqual(expect.arrayContaining(added));
      byId("b").click();
      await tick();
      expect(timeline.stop()).toBe(box);
      expect(box).toMatchInlineSnapshot(`(nothing recorded)`);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});
