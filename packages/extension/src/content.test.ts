/**
 * Content-script integration tests.
 *
 * Like `background.ts`, `content.ts` is wiring rather than a pure module: it
 * registers the `chrome.runtime.onMessage` listener and owns the per-frame
 * state (curtain, observation, the tree asked for) that the handlers read.
 * That state is only observable at that level, so these tests stand up a fake
 * `chrome`, import the real module, and drive it through the listener it
 * registers.
 */

import {
  getElementRefs,
  type SemanticNode,
  type TimelineEvent,
} from "@real-a11y-dev/core";
import { serializeTimeline } from "@real-a11y-dev/serialize";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const EXTENSION_ID = "test-extension-id";

type MessageListener = (
  message: { type: string; payload?: unknown },
  sender: { id?: string; url?: string; tab?: { id: number }; frameId?: number },
  sendResponse: (response?: unknown) => void,
) => unknown;

interface Harness {
  /** Everything the content script sent to the background. */
  sent: Array<{ type: string; payload?: unknown }>;
  /** Deliver a message as the background would, returning the response.
   *  `sender` stands in for who sent it: the service worker by default. */
  send: (
    message: { type: string; payload?: unknown },
    sender?: { id?: string; url?: string; tab?: { id: number } },
  ) => unknown;
  chromeMock: unknown;
}

function makeHarness(): Harness {
  const sent: Array<{ type: string; payload?: unknown }> = [];
  const listeners: MessageListener[] = [];

  const chromeMock = {
    runtime: {
      id: EXTENSION_ID,
      getURL: (path: string) => `chrome-extension://${EXTENSION_ID}/${path}`,
      onMessage: {
        addListener: (fn: MessageListener) => listeners.push(fn),
      },
      sendMessage: (msg: { type: string; payload?: unknown }) => {
        sent.push(msg);
      },
    },
  };

  return {
    sent,
    chromeMock,
    send(message, sender = { id: EXTENSION_ID }) {
      let response: unknown;
      for (const fn of listeners) {
        // The real background is the only sender the content script trusts.
        fn(message, sender, (r) => {
          response = r;
        });
      }
      return response;
    },
  };
}

/** The most recent tree the content script announced. */
function lastTree(h: Harness): Array<[string, SemanticNode]> {
  const frames = h.sent.filter((m) => m.type === "FRAME_TREE_DATA");
  const last = frames[frames.length - 1] as
    { payload: { nodes: Array<[string, SemanticNode]> } } | undefined;
  return last?.payload.nodes ?? [];
}

/** Node id of the first node whose DOM element is `tagName`. */
function nodeIdByTag(h: Harness, tagName: string): string {
  const match = lastTree(h).find(
    ([, node]) => node.dom?.tagName.toLowerCase() === tagName.toLowerCase(),
  );
  if (!match) throw new Error(`no ${tagName} node in the announced tree`);
  return match[0];
}

describe("content: the actions a TAB row dispatches", () => {
  let h: Harness;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    document.body.innerHTML =
      `<button id="target">Click me</button>` +
      `<input id="field" type="text" aria-label="Field" />`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
    // Populate the element-ref map so node ids resolve.
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
  });

  afterEach(() => {
    // Everything this module armed hangs off `document`, which outlives
    // `vi.resetModules()`: the DomObserver / live-region MutationObserver
    // that `REQUEST_TREE` starts. A module left armed keeps pushing stray
    // FRAME_TREE_DATA into the NEXT test's `h.sent` — which is what
    // `lastTree()` reads — through a `chrome` global it no longer owns.
    // Disarm it while this test's module is still the live one.
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  it("clicks", () => {
    const nodeId = nodeIdByTag(h, "button");
    const clicks: Event[] = [];
    document
      .getElementById("target")!
      .addEventListener("click", (e) => clicks.push(e));

    const result = h.send({
      type: "DISPATCH_ACTION",
      payload: { nodeId, action: "click" },
    });

    expect(result).toEqual({ success: true, choiceWithheld: false });
    expect(clicks).toHaveLength(1);
  });

  it("types into a field", () => {
    const nodeId = nodeIdByTag(h, "input");

    const result = h.send({
      type: "DISPATCH_ACTION",
      payload: { nodeId, action: "type", payload: { value: "hello" } },
    });

    // No line names an item after typing, so the choice isn't read for it.
    expect(result).toEqual({ success: true, choiceWithheld: true });
    expect((document.getElementById("field") as HTMLInputElement).value).toBe(
      "hello",
    );
  });

  it("says whether the item picked is where the tree withholds a choice", () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<input role="combobox" autocomplete="cc-exp-month" aria-label="Month" aria-expanded="true" aria-controls="lb">` +
        `<ul role="listbox" id="lb"><li role="option" id="m3" tabindex="0">03</li></ul>`,
    );
    // Picking a month closes the popup: the verdict is the item's as the
    // user picked it, read before the action lands.
    document.getElementById("m3")!.addEventListener("click", () => {
      document
        .querySelector("[aria-controls]")!
        .removeAttribute("aria-controls");
      document.getElementById("lb")!.remove();
    });
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    const nodeId = nodeIdByTag(h, "li");

    const result = h.send({
      type: "DISPATCH_ACTION",
      payload: { nodeId, action: "click" },
    });

    expect(result).toEqual({ success: true, choiceWithheld: true });
    expect(document.getElementById("lb")).toBeNull();
  });

  it("fails closed for an item it can't find", () => {
    const result = h.send({
      type: "DISPATCH_ACTION",
      payload: { nodeId: "gone", action: "click" },
    });

    expect(result).toEqual({
      success: false,
      error: "Element no longer in DOM",
      choiceWithheld: true,
    });
  });

  it("toggles a <details>", () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<details id="d"><summary>More</summary>body</details>`,
    );
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    const nodeId = nodeIdByTag(h, "details");

    const result = h.send({
      type: "DISPATCH_ACTION",
      payload: { nodeId, action: "toggle" },
    });

    expect(result).toEqual({ success: true, choiceWithheld: false });
    expect((document.getElementById("d") as HTMLDetailsElement).open).toBe(
      true,
    );
  });
});

/**
 * The native tree's selection follow (App.tsx's `revealNativeSelectionOnPage`)
 * moves real page focus over `chrome.debugger`, a `focusin` this script can't
 * tell from a user's. `ARM_NATIVE_OVERLAY` makes it drop that one, so the
 * reverse focus-sync listener doesn't re-highlight and re-scroll to it, and
 * lets exactly one nonce-carrying reveal event draw the outline.
 */
describe("content: a native reveal's arm", () => {
  let h: Harness;
  let originalScrollIntoView: typeof Element.prototype.scrollIntoView;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    // jsdom has no real layout engine, so `highlightElement`'s own
    // `scrollIntoView` call (the exact behavior these tests exist to
    // confirm is suppressed) has nothing to call through to.
    originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () {};
    document.body.innerHTML = `<button id="target">Click me</button>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: true } });
    // A native read numbers the page: a focus report names the focused
    // element by its number, and the top frame sends none without one.
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
  });

  afterEach(() => {
    // The focusin listener hangs off `document`, same as every other
    // listener this module arms — and unlike SET_OBSERVING above, no earlier
    // test in this file ever turned SET_FOCUS_TRACKER on,
    // so this specific leak had nothing to expose until this describe block.
    // Left enabled, a stale listener from THIS test still fires (and still
    // reaches the CURRENT test's `chrome.runtime.sendMessage`, since it's
    // read off `globalThis` at call time, not captured) once the next test's
    // `vi.resetModules()` layers a second listener on top of it.
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: false } });
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    // Same leak, other listener: a suppression this test left armed would
    // let its still-attached reveal listener draw during a later test. One
    // focusin consumes the one-shot, and the overlay hangs off
    // `documentElement`, which the `body` reset below doesn't reach.
    document.body.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    // A preview's arm drops no focusin, so release every arm this test left.
    for (const seq of armed) suppress(seq, false);
    armed.clear();
    document.getElementById("__sn-highlight")?.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
    Element.prototype.scrollIntoView = originalScrollIntoView;
  });

  function focusTarget(): void {
    document
      .getElementById("target")!
      .dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  }

  it("reports a real focus change to the panel when nothing suppressed it", () => {
    // Baseline: the tracker itself works absent this PR's own new message.
    h.sent.length = 0;
    focusTarget();
    expect(h.sent.filter((m) => m.type === "FOCUS_CHANGED")).toHaveLength(1);
  });

  /** The arms a test opened, released after it. */
  const armed = new Set<number>();

  /** Arm (or release) overlay `seq`, whose nonce is `n-<seq>`: a reveal's
   *  unless `kind` says otherwise. */
  function suppress(
    seq: number,
    active: boolean,
    kind?: "reveal" | "preview",
  ): void {
    if (active) armed.add(seq);
    h.send({
      type: "ARM_NATIVE_OVERLAY",
      payload: {
        seq,
        active,
        ...(kind ? { kind } : {}),
        ...(active ? { nonce: `n-${seq}` } : {}),
      },
    });
  }

  function reported(): number {
    return h.sent.filter((m) => m.type === "FOCUS_CHANGED").length;
  }

  it("drops the focus change the native dispatch causes while armed", () => {
    suppress(1, true);
    h.sent.length = 0;

    focusTarget();

    expect(reported()).toBe(0);
  });

  it("drops only that ONE focus change, not every one inside the window", () => {
    // A blanket window swallowed a
    // genuine user click or Tab landing in the same 800ms, leaving reverse
    // focus sync stale until the next focus event.
    suppress(1, true);
    h.sent.length = 0;

    focusTarget();
    focusTarget();

    expect(reported()).toBe(1);
  });

  it("stops suppressing once the panel releases it", () => {
    suppress(1, true);
    suppress(1, false);
    h.sent.length = 0;

    focusTarget();

    expect(reported()).toBe(1);
  });

  it("ignores a late release from an older follow", () => {
    suppress(1, true);
    suppress(2, true);
    suppress(1, false);
    h.sent.length = 0;

    focusTarget();

    expect(reported()).toBe(0);
  });

  /** The event `pageReveal` fires: at the element, not bubbling, carrying
   *  the arm's nonce. */
  function reveal(nonce = "n-1"): void {
    document.getElementById("target")!.dispatchEvent(
      new CustomEvent("real-a11y:native-reveal", {
        bubbles: false,
        composed: true,
        detail: nonce,
      }),
    );
  }

  function overlay(): HTMLElement | null {
    return document.getElementById("__sn-highlight");
  }

  it("draws the highlight overlay for a native reveal while a follow is armed", () => {
    // The native follow moved real
    // focus but showed nothing — no focus ring is painted while the side
    // panel has window focus. The overlay is the visible indicator, the same
    // one the DOM tree's own select draws.
    suppress(1, true);
    reveal();
    expect(overlay()).not.toBeNull();
    expect(overlay()!.style.display).toBe("block");
  });

  it("ignores a reveal event no native follow asked for", () => {
    // The page can dispatch this event itself; it must not get to draw over
    // or scroll the page on the extension's behalf.
    reveal();
    expect(overlay()).toBeNull();
  });

  it("ignores a reveal event without the arm's nonce, even while armed", () => {
    suppress(1, true);
    reveal("guessed");
    expect(overlay()).toBeNull();
  });

  it("honours the armed reveal once, so the page can't replay it", () => {
    suppress(1, true);
    reveal();
    expect(overlay()!.style.display).toBe("block");
    overlay()!.remove();
    // The page saw the nonce on the first event and sends it again.
    reveal();
    expect(overlay()).toBeNull();
  });

  it("draws no overlay while Screen Curtain is on", () => {
    h.send({ type: "TOGGLE_CURTAIN", payload: { visible: true } });
    suppress(1, true);
    reveal();
    expect(overlay()).toBeNull();
    h.send({ type: "TOGGLE_CURTAIN", payload: { visible: false } });
  });

  /** The event `pagePreview` fires: like the reveal's, under its own name. */
  function preview(nonce = "n-1"): void {
    document.getElementById("target")!.dispatchEvent(
      new CustomEvent("real-a11y:native-preview", {
        bubbles: false,
        composed: true,
        detail: nonce,
      }),
    );
  }

  it("draws a hovered native row's overlay in place, without scrolling", () => {
    // A hover is a preview, as on the DOM tree: sweeping the pointer down
    // the native tree must not scroll-jump the page row by row.
    const scroll = vi.fn();
    document.getElementById("target")!.scrollIntoView = scroll;
    suppress(1, true, "preview");
    preview();
    expect(overlay()!.style.display).toBe("block");
    expect(scroll).not.toHaveBeenCalled();
  });

  it("ignores a preview event no native hover asked for, or past its deadline", () => {
    preview();
    expect(overlay()).toBeNull();
    suppress(1, true, "preview");
    preview("guessed");
    expect(overlay()).toBeNull();
    vi.advanceTimersByTime(801);
    preview();
    expect(overlay()).toBeNull();
  });

  it("draws no preview while Screen Curtain is on", () => {
    h.send({ type: "TOGGLE_CURTAIN", payload: { visible: true } });
    suppress(1, true, "preview");
    preview();
    expect(overlay()).toBeNull();
    h.send({ type: "TOGGLE_CURTAIN", payload: { visible: false } });
  });

  it("lets each arm draw only its own kind", () => {
    // A preview's arm can't draw a reveal, which scrolls the page, even with
    // the right nonce; nor a reveal's a preview.
    suppress(1, true, "preview");
    reveal();
    expect(overlay()).toBeNull();
    suppress(2, true, "reveal");
    preview("n-2");
    expect(overlay()).toBeNull();
  });

  it("drops no real focus change while a preview is armed", () => {
    // A preview moves no focus, so it has none of its own to drop: a focus
    // change during it is the user's, or the page's.
    suppress(1, true, "preview");
    h.sent.length = 0;
    focusTarget();
    expect(reported()).toBe(1);
  });

  it("resumes tracking once the deadline passes with no release", () => {
    suppress(1, true);
    vi.advanceTimersByTime(801);
    h.sent.length = 0;

    focusTarget();

    expect(reported()).toBe(1);
  });
});

/**
 * What a frame does before any side panel connects to it.
 *
 * The content script is injected into every frame of every page the user
 * visits — banking, webmail, credential pages included — so what it does
 * while dormant is a privacy property, not just a cost one. These pin it:
 * an unarmed frame announces itself and nothing more.
 */
describe("content: a frame whose panel never connected", () => {
  let h: Harness;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    document.body.innerHTML = `<button id="target">Click me</button>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    // Deliberately no REQUEST_TREE / SET_OBSERVING: this is a frame the
    // background never armed, because no panel is open for its tab.
    await import("./content.js");
  });

  afterEach(() => {
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  it("announces itself without extracting a tree", () => {
    expect(h.sent.map((m) => m.type)).toEqual(["FRAME_HELLO"]);
  });

  it("tells the background nothing about the page it is in", () => {
    // The announce is payload-free by design: the background identifies the
    // frame from `sender.tab.id` / `sender.frameId`, so a URL here would be
    // page data leaving a page the extension was never opened on.
    expect(h.sent).toEqual([{ type: "FRAME_HELLO" }]);
  });

  it("does not extract when the page mutates", async () => {
    h.sent.length = 0;
    document.body.appendChild(document.createElement("section"));
    await vi.advanceTimersByTimeAsync(2000);

    expect(h.sent).toEqual([]);
  });
});

/**
 * The focus ring walks up from the focused element to the nearest node in the
 * tree. A form rendered since the last extraction isn't in it yet — a dialog's
 * form that focuses its first field as it opens is focused before the
 * debounced refresh runs — so the walk has to get past the form.
 */
describe("content: focus inside a form whose control shadows its properties", () => {
  let h: Harness;
  const scrollIntoView = Element.prototype.scrollIntoView;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    // jsdom has no scrollIntoView, which highlighting the focused node calls.
    Element.prototype.scrollIntoView = () => {};
    document.body.innerHTML = `<main id="app"></main>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: true } });
  });

  afterEach(() => {
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: false } });
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    vi.clearAllTimers();
    vi.useRealTimers();
    Element.prototype.scrollIntoView = scrollIntoView;
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  /** `main`, where only it measures itself: a ring drawn for it, and not
   *  for an element inside it, is where it is. */
  function measureMain(): void {
    document.getElementById("app")!.getBoundingClientRect = () =>
      new DOMRect(12, 34, 56, 78);
  }

  /** Where the ring was last drawn, if it was. */
  function ringAt() {
    const overlay = document.getElementById("__sn-highlight");
    if (overlay?.style.display !== "block") return undefined;
    const { left, top, width, height } = overlay.style;
    return { left, top, width, height };
  }

  const MAIN_AT = { left: "12px", top: "34px", width: "56px", height: "78px" };

  it("walks past the form to the nearest node in the tree", () => {
    measureMain();
    document.getElementById("app")!.innerHTML =
      `<form><input type="hidden" name="parentElement">` +
      `<input id="inside" aria-label="Inside"></form>`;
    // In a browser `form.parentElement` is that control, whose parent is the
    // form again, so a plain walk never ends. Forced, because jsdom doesn't
    // shadow a form's properties.
    const form = document.querySelector("form")!;
    Object.defineProperty(form, "parentElement", {
      configurable: true,
      get: () => form.querySelector('[name="parentElement"]'),
    });
    h.sent.length = 0;

    document
      .getElementById("inside")!
      .dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

    expect(ringAt()).toEqual(MAIN_AT);
  });

  it("walks past a form whose control shadows nodeType", () => {
    // `form.nodeType` is then that control, not 1, so the walk took the form
    // for no element at all and stopped below it, ringing nothing.
    measureMain();
    document.getElementById("app")!.innerHTML =
      `<form><input type="hidden" name="nodeType">` +
      `<input id="inside" aria-label="Inside"></form>`;
    const form = document.querySelector("form")!;
    const control = form.querySelector('[name="nodeType"]');
    Object.defineProperty(form, "nodeType", {
      configurable: true,
      get: () => control,
    });
    h.sent.length = 0;

    document
      .getElementById("inside")!
      .dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

    expect(ringAt()).toEqual(MAIN_AT);
  });

  it("moves focus to an editable form selected in the panel", () => {
    // The form is the editing host: its parent is not editable. Read through
    // the control, which inherits the form's editability, it looked like an
    // element inside an editor, which takes no focus of its own.
    document.getElementById("app")!.innerHTML =
      `<form contenteditable="true" aria-label="Note">` +
      `<input name="parentElement" aria-label="Title"></form>`;
    const form = document.querySelector("form")!;
    Object.defineProperty(form, "parentElement", {
      configurable: true,
      get: () => form.querySelector('[name="parentElement"]'),
    });
    // jsdom has no isContentEditable; give each element Chrome's answer.
    const editable: Array<[Element, boolean]> = [
      [document.getElementById("app")!, false],
      [form, true],
      [form.querySelector("input")!, true],
    ];
    for (const [el, value] of editable) {
      Object.defineProperty(el, "isContentEditable", {
        configurable: true,
        value,
      });
    }
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });

    h.send({
      type: "HIGHLIGHT_NODE",
      payload: { nodeId: nodeIdByTag(h, "form") },
    });

    expect(focus.mock.contexts).toContain(form);
  });
});

/**
 * The live-region observer reports what a screen reader would announce when a
 * `status`/`alert`/`log`/`aria-live` region changes, and sends it over the
 * extension's message channel to the panel. What the page never shows as
 * text has no business on that channel — least of all a `<textarea>`'s
 * markup text, which is its DEFAULT value and, for a sensitive field
 * (ADR-0001), the secret itself.
 */
describe("content: live regions", () => {
  let h: Harness;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    document.body.innerHTML =
      `<div id="ready" role="status">Ready</div>` +
      `<div id="status" role="status"></div>` +
      `<div id="polite" aria-live="polite"></div>` +
      `<p id="elsewhere">Not a region</p>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
    // Arms the observers, as a panel opening does.
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    h.sent.length = 0;
  });

  afterEach(() => {
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  /** Replace region `id`'s content and let the observer's debounce run. */
  /** Let the observer's debounce run; then every region logged so far. */
  async function flush(): Promise<unknown[]> {
    await vi.advanceTimersByTimeAsync(500);
    return h.sent.filter((m) => m.type === "LIVE_REGION").map((m) => m.payload);
  }

  /** Replace region `id`'s content, then {@link flush}. */
  async function announce(id: string, html: string): Promise<unknown[]> {
    document.getElementById(id)!.innerHTML = html;
    return await flush();
  }

  it("reports a region's text", async () => {
    expect(await announce("status", "Saved")).toEqual([
      { text: "Saved", level: "polite", role: "status" },
    ]);
  });

  it("keeps logging, once each, past the point its recorder renews itself", async () => {
    const region = document.getElementById("status")!;
    const said: unknown[] = [];
    for (let i = 0; i < 250; i++) {
      region.textContent = `Step ${i}`;
      said.push(...(await flush()).splice(said.length));
    }
    const texts = (await flush()).map((p) => (p as { text: string }).text);
    expect(texts).toHaveLength(250);
    expect(new Set(texts).size).toBe(250);
    expect(texts.at(-1)).toBe("Step 249");
  });

  it("names a region by its author's role, and one with none a status", async () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<p id="para" aria-live="polite"></p>` +
        `<section id="sect" role="region" aria-label="Updates" aria-live="polite"></section>`,
    );
    await flush();
    h.sent.length = 0;
    document.getElementById("para")!.textContent = "Draft saved";
    document.getElementById("sect")!.textContent = "2 new";
    expect(await flush()).toEqual([
      { text: "Draft saved", level: "polite", role: "status" },
      { text: "2 new", level: "polite", role: "region" },
    ]);
  });

  it('names an <output role="none" aria-live> a status, as ARIA and Chrome do', async () => {
    // ARIA's presentational role conflict resolution: a global property
    // (aria-live is one) voids `none`, and the element keeps its implicit
    // role, `status` for <output>. The live log and the TIMELINE view's line
    // both say what core's recorder says, and that is it.
    document.body.insertAdjacentHTML(
      "beforeend",
      `<output id="out" role="none" aria-live="polite"></output>`,
    );
    await flush();
    h.sent.length = 0;
    document.getElementById("out")!.textContent = "3 results";
    expect(await flush()).toEqual([
      { text: "3 results", level: "polite", role: "status" },
    ]);
  });

  it("announces no region that nothing changed in", async () => {
    // `#ready` held its text before the panel opened. A screen reader never
    // announces that, and reading every region on each change used to log it
    // the first time anything on the page moved.
    expect(await announce("elsewhere", "Changed")).toEqual([]);
  });

  it("reads a region added with its text", async () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section><div role="alert">Session expired</div></section>`,
    );
    expect(await flush()).toEqual([
      { text: "Session expired", level: "assertive", role: "alert" },
    ]);
  });

  it("never sends a sensitive textarea's markup text", async () => {
    const sent = await announce(
      "status",
      `Code sent <textarea autocomplete="one-time-code">902114</textarea>`,
    );
    expect(sent).toEqual([
      { text: "Code sent", level: "polite", role: "status" },
    ]);
    expect(JSON.stringify(sent)).not.toContain("902114");
  });

  it("never sends the markup text of a textarea that is the region", async () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<textarea id="otp" aria-live="polite" autocomplete="one-time-code"></textarea>`,
    );
    const sent = await announce("otp", "902114");
    expect(JSON.stringify(sent)).not.toContain("902114");
  });

  it("reads no control's child text as the region's", async () => {
    const sent = await announce(
      "polite",
      `Draft saved<textarea>first draft</textarea>` +
        `<select><option>Apple</option><option>Pear</option></select>`,
    );
    expect(sent).toEqual([
      { text: "Draft saved", level: "polite", role: "status" },
    ]);
  });

  it("leaves out what a screen reader would not announce", async () => {
    const sent = await announce(
      "status",
      `3 results` +
        `<span aria-hidden="true"> ✓</span>` +
        `<span hidden> hidden</span>` +
        `<span style="display: none"> display-none</span>` +
        `<span style="visibility: hidden"> invisible</span>` +
        `<span inert> inert</span>` +
        `<style>.x { color: red }</style>` +
        `<script>window.leak = 1</script>`,
    );
    expect(sent).toEqual([
      { text: "3 results", level: "polite", role: "status" },
    ]);
  });

  it("sends nothing from a region hidden from assistive technology", async () => {
    document.getElementById("status")!.setAttribute("aria-hidden", "true");
    expect(await announce("status", "Saved")).toEqual([]);
  });

  it("sends nothing from a region inside something hidden", async () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div style="display: none"><div id="toast" role="status"></div></div>` +
        `<div aria-hidden="true"><div id="backdrop" aria-live="polite"></div></div>`,
    );
    await vi.advanceTimersByTimeAsync(500);
    expect(await announce("toast", "Saved")).toEqual([]);
    expect(await announce("backdrop", "Loading")).toEqual([]);
  });

  it("sends nothing from a region slotted into something hidden", async () => {
    // Its light-DOM parents are all visible; what renders it is not.
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="card"><div id="slotted" role="status"></div></div>`,
    );
    document.getElementById("card")!.attachShadow({ mode: "open" }).innerHTML =
      `<div style="display: none"><slot></slot></div>`;
    await vi.advanceTimersByTimeAsync(500);
    expect(await announce("slotted", "Saved")).toEqual([]);
  });

  it("logs no region whose aria-live is off, whatever its role", async () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="off" role="status" aria-live="off"></div>` +
        `<div id="bare" aria-live></div>`,
    );
    await vi.advanceTimersByTimeAsync(500);
    expect(await announce("off", "3 unread")).toEqual([]);
    expect(await announce("bare", "Typing")).toEqual([]);
  });

  it("reads text a child shows again under visibility: hidden", async () => {
    // `visibility` is inherited but overridable: the child is on screen and
    // announced, while its parent's own text is not.
    const sent = await announce(
      "status",
      `<div style="visibility: hidden">Draft saved ` +
        `<span style="visibility: visible">Card declined</span></div>`,
    );
    expect(sent).toEqual([
      { text: "Card declined", level: "polite", role: "status" },
    ]);
  });

  it("reads a closed <details> as its summary", async () => {
    const sent = await announce(
      "status",
      `Saved. <details><summary>Details</summary>debug trace</details>`,
    );
    expect(sent).toEqual([
      { text: "Saved. Details", level: "polite", role: "status" },
    ]);
  });

  it("reads a region's shadow tree as rendered", async () => {
    // The shadow tree renders, with the light DOM slotted into it; light
    // children no slot takes don't render at all.
    const status = document.getElementById("status")!;
    status.attachShadow({ mode: "open" }).innerHTML =
      `<b>Saved</b> <slot name="detail"></slot>`;
    const sent = await announce(
      "status",
      `<span slot="detail">2 files</span><span>unslotted</span>`,
    );
    expect(sent).toEqual([
      { text: "Saved 2 files", level: "polite", role: "status" },
    ]);
  });

  it("still reads a form whose controls shadow the attribute reads", async () => {
    // In a browser `form.getAttribute` and `form.hasAttribute` are those
    // controls, so a hidden-check that calls either throws, and nothing in the
    // region is logged. Forced, because jsdom doesn't shadow a form's
    // properties. (A shadowed `nodeType` can't be modelled here: jsdom's own
    // getComputedStyle reads it and throws, where Chromium's never does.)
    const status = document.getElementById("status")!;
    status.innerHTML =
      `<form><input name="getAttribute"><input name="hasAttribute">` +
      `Sent</form>`;
    const form = status.querySelector("form")!;
    for (const name of ["getAttribute", "hasAttribute"]) {
      Object.defineProperty(form, name, {
        configurable: true,
        get: () => form.querySelector(`[name="${name}"]`),
      });
    }
    expect(await flush()).toEqual([
      { text: "Sent", level: "polite", role: "status" },
    ]);
  });

  it("still logs a batch when the region itself is such a form", async () => {
    // Every read of the region goes through a clobber-safe accessor too: one
    // plain `region.getAttribute` threw, and the batch's other regions went
    // unlogged with it.
    document.body.insertAdjacentHTML(
      "beforeend",
      `<form id="form" role="status"><input name="getAttribute"></form>`,
    );
    await flush();
    const form = document.getElementById("form")!;
    Object.defineProperty(form, "getAttribute", {
      configurable: true,
      get: () => form.querySelector('[name="getAttribute"]'),
    });
    form.append("Sent");
    document.getElementById("polite")!.textContent = "Saved";
    expect(await flush()).toEqual([
      { text: "Sent", level: "polite", role: "status" },
      { text: "Saved", level: "polite", role: "status" },
    ]);
  });

  it("reads a role the way core does", async () => {
    // The first token core recognises, in any case; an explicit aria-live
    // decides the level over the role's, in any case too.
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="upper" role="Status"></div>` +
        `<div id="toast" role="toast alert"></div>` +
        `<div id="loud" aria-live="Assertive"></div>` +
        `<div id="quiet" role="alert" aria-live="polite"></div>`,
    );
    await flush();
    for (const [id, text] of [
      ["upper", "One"],
      ["toast", "Two"],
      ["loud", "Three"],
      ["quiet", "Four"],
    ]) {
      document.getElementById(id)!.textContent = text!;
    }
    expect(await flush()).toEqual([
      { text: "One", level: "polite", role: "status" },
      { text: "Two", level: "assertive", role: "alert" },
      { text: "Three", level: "assertive", role: "status" },
      { text: "Four", level: "polite", role: "alert" },
    ]);
  });

  it("logs an alert the page reveals, each time it does", async () => {
    // Already filled, and shown by an attribute alone: Chromium announces it.
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="declined" role="alert" hidden>Card declined</div>`,
    );
    expect(await flush()).toEqual([]);
    const alert = document.getElementById("declined")!;
    alert.hidden = false;
    expect(await flush()).toEqual([
      { text: "Card declined", level: "assertive", role: "alert" },
    ]);
    h.sent.length = 0;
    alert.hidden = true;
    await flush();
    alert.hidden = false;
    expect(await flush()).toEqual([
      { text: "Card declined", level: "assertive", role: "alert" },
    ]);
  });

  it("logs a region a stylesheet class stops hiding", async () => {
    document.head.insertAdjacentHTML(
      "beforeend",
      `<style id="sheet">.is-hidden { display: none }</style>`,
    );
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="panel" class="is-hidden"><div role="status">Uploaded</div></div>`,
    );
    try {
      expect(await flush()).toEqual([]);
      document.getElementById("panel")!.className = "";
      expect(await flush()).toEqual([
        { text: "Uploaded", level: "polite", role: "status" },
      ]);
    } finally {
      document.getElementById("sheet")!.remove();
    }
  });

  it("logs text slotted into a region inside a shadow tree", async () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="widget"><span>Idle</span></div>`,
    );
    document
      .getElementById("widget")!
      .attachShadow({ mode: "open" }).innerHTML =
      `<div role="status"><slot></slot></div>`;
    await flush();
    h.sent.length = 0;
    document.querySelector("#widget span")!.textContent = "Syncing";
    expect(await flush()).toEqual([
      { text: "Syncing", level: "polite", role: "status" },
    ]);
  });

  it("reads no media fallback content", async () => {
    const sent = await announce(
      "status",
      `<video>Your browser does not support video</video>Uploaded`,
    );
    expect(sent).toEqual([
      { text: "Uploaded", level: "polite", role: "status" },
    ]);
  });
});

describe("content: numbering the page for the native tree", () => {
  let h: Harness;
  const scrollIntoView = Element.prototype.scrollIntoView;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    Element.prototype.scrollIntoView = () => {};
    document.body.innerHTML = `<main id="app"><div><button id="target">Save</button></div></main>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: true } });
  });

  afterEach(() => {
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: false } });
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    document.getElementById("__sn-highlight")?.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    Element.prototype.scrollIntoView = scrollIntoView;
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  /** Each element's number, as a walk of the page now gives it. */
  async function numbers(): Promise<Map<Element, number>> {
    const { livePageKeyWalker, walkPageKeys } =
      await import("./native/page-keys.js");
    const keys = new Map<Element, number>();
    walkPageKeys(document.documentElement, livePageKeyWalker(), (el, key) =>
      keys.set(el, key),
    );
    return keys;
  }

  function focusTarget(): void {
    document
      .getElementById("target")!
      .dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  }

  const focusReports = () =>
    h.sent.filter((m) => m.type === "FOCUS_CHANGED") as Array<{
      payload: { pageKeys?: Record<string, number[]> };
    }>;

  it("answers a read with the digest of its walk of the page, and the page's URL", async () => {
    const { livePageKeyWalker, walkPageKeys } =
      await import("./native/page-keys.js");
    expect(
      h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } }),
    ).toEqual({
      ...walkPageKeys(document.documentElement, livePageKeyWalker(), () => {}),
      url: location.href,
    });
  });

  it("reports focus by the read's numbers, the focused element's first, and nothing else", async () => {
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
    const keys = await numbers();
    const target = document.getElementById("target")!;
    h.sent.length = 0;
    focusTarget();
    const [report] = focusReports();
    expect(report?.payload).toEqual({
      pageKeys: {
        "read-1": [
          keys.get(target),
          keys.get(target.parentElement!),
          keys.get(document.getElementById("app")!),
          keys.get(document.body),
          keys.get(document.documentElement),
        ],
      },
    });
  });

  it("reports by the numbers the read gave, after the page changed", async () => {
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
    const before = (await numbers()).get(document.getElementById("target")!);
    document.body.prepend(document.createElement("p"));
    h.sent.length = 0;
    focusTarget();
    expect(focusReports()[0]?.payload.pageKeys?.["read-1"]?.[0]).toBe(before);
  });

  it("hears a move between two elements of one shadow root, which never reaches the document", async () => {
    const host = document.createElement("div");
    document.getElementById("app")!.append(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<button id="a">A</button><button id="b">B</button>`;
    const [a, b] = [root.getElementById("a")!, root.getElementById("b")!];
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
    const keys = await numbers();
    const focus = (el: Element, from: Element | null) =>
      el.dispatchEvent(
        new FocusEvent("focusin", {
          bubbles: true,
          composed: true,
          relatedTarget: from,
        }),
      );
    // Into the root from outside: the document hears it.
    h.sent.length = 0;
    focus(a, document.getElementById("target"));
    expect(focusReports()).toHaveLength(1);
    expect(focusReports()[0]!.payload.pageKeys!["read-1"]![0]).toBe(
      keys.get(a),
    );

    // Within it: only the root hears it.
    h.sent.length = 0;
    focus(b, a);
    expect(focusReports()).toHaveLength(1);
    expect(focusReports()[0]!.payload.pageKeys!["read-1"]![0]).toBe(
      keys.get(b),
    );

    // Out of it again: the document alone.
    h.sent.length = 0;
    focus(document.getElementById("target")!, b);
    expect(focusReports()).toHaveLength(1);
    expect(focusReports()[0]!.payload.pageKeys!["read-1"]![0]).toBe(
      keys.get(document.getElementById("target")!),
    );
  });

  it("hears focus moving between a shadow host and its own shadow tree, which the document never does", async () => {
    // A list box whose host takes focus and moves it to its options: from the
    // host into the root, only the root hears a focusin; back out to the
    // host, nobody does, and only the root hears the focusout.
    const host = document.createElement("div");
    host.tabIndex = 0;
    document.getElementById("app")!.append(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div id="o1" tabindex="-1">1</div>`;
    const option = root.getElementById("o1")!;
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
    const keys = await numbers();
    const fire = (type: string, el: Element, related: Element | null) =>
      el.dispatchEvent(
        new FocusEvent(type, {
          bubbles: true,
          composed: true,
          relatedTarget: related,
        }),
      );
    const target = document.getElementById("target")!;
    fire("focusin", host, target);
    h.sent.length = 0;

    fire("focusout", host, option);
    fire("focusin", option, host);
    expect(
      focusReports().map((r) => r.payload.pageKeys!["read-1"]![0]),
    ).toEqual([keys.get(option)]);

    h.sent.length = 0;
    fire("focusout", option, host);
    fire("focusin", host, option);
    expect(
      focusReports().map((r) => r.payload.pageKeys!["read-1"]![0]),
    ).toEqual([keys.get(host)]);
  });

  it("reports a move from inside a shadow root to an element slotted into its host once", async () => {
    const host = document.createElement("div");
    const slotted = document.createElement("button");
    host.append(slotted);
    document.getElementById("app")!.append(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<button id="a">A</button><slot></slot>`;
    const a = root.getElementById("a")!;
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
    const keys = await numbers();
    const focus = (el: Element, from: Element | null) =>
      el.dispatchEvent(
        new FocusEvent("focusin", {
          bubbles: true,
          composed: true,
          relatedTarget: from,
        }),
      );
    focus(a, document.getElementById("target"));
    h.sent.length = 0;
    focus(slotted, a);
    expect(focusReports()).toHaveLength(1);
    expect(focusReports()[0]!.payload.pageKeys!["read-1"]![0]).toBe(
      keys.get(slotted),
    );
  });

  it("reports no numbers before a read, and nothing at all with the tracker off", () => {
    h.sent.length = 0;
    focusTarget();
    expect(focusReports()[0]?.payload.pageKeys).toBeUndefined();

    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: false } });
    h.sent.length = 0;
    focusTarget();
    expect(focusReports()).toEqual([]);
  });
});

describe("content: numbering a frame's document for the native tree", () => {
  let h: Harness;
  const top = Object.getOwnPropertyDescriptor(window, "top")!;
  const scrollIntoView = Element.prototype.scrollIntoView;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    // The element refs are the realm's, shared with every earlier test's
    // module: one may still name `body`, which a focus report then
    // highlights.
    Element.prototype.scrollIntoView = () => {};
    // In a frame: the top window is another one.
    Object.defineProperty(window, "top", { configurable: true, value: {} });
    document.body.innerHTML = `<main><div><button id="target">Inner save</button></div></main>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: true } });
  });

  afterEach(() => {
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: false } });
    Object.defineProperty(window, "top", top);
    document.getElementById("__sn-highlight")?.remove();
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  it("numbers its own document, and reports focus inside it by those numbers", async () => {
    const { livePageKeyWalker, walkPageKeys } =
      await import("./native/page-keys.js");
    const keys = new Map<Element, number>();
    const digest = walkPageKeys(
      document.documentElement,
      livePageKeyWalker(),
      (el, key) => keys.set(el, key),
    );
    expect(
      h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } }),
    ).toEqual({ ...digest, url: location.href });

    h.sent.length = 0;
    const target = document.getElementById("target")!;
    target.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    const reports = h.sent.filter((m) => m.type === "FOCUS_CHANGED") as Array<{
      payload: { nodeId?: string; pageKeys?: Record<string, number[]> };
    }>;
    expect(reports).toHaveLength(1);
    expect(reports[0]!.payload.pageKeys?.["read-1"]?.slice(0, 2)).toEqual([
      keys.get(target),
      keys.get(target.parentElement!),
    ]);
  });
});

describe("content: the mark a frame leaves on its <iframe>", () => {
  let h: Harness;
  let holder: HTMLIFrameElement;
  const top = Object.getOwnPropertyDescriptor(window, "top")!;
  const frameElement = Object.getOwnPropertyDescriptor(window, "frameElement");

  /** Load the script in a frame held by `holder`, or by an element it can't
   *  reach when `reachable` is false: one of another origin's document. */
  async function load(reachable = true): Promise<void> {
    vi.useFakeTimers();
    vi.resetModules();
    Object.defineProperty(window, "top", { configurable: true, value: {} });
    // Out of the document: in it, jsdom would load a frame of its own.
    holder = document.createElement("iframe");
    Object.defineProperty(window, "frameElement", {
      configurable: true,
      get: () => (reachable ? holder : null),
    });
    document.body.innerHTML = `<main><button id="target">Inner save</button></main>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
  }

  afterEach(() => {
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    Object.defineProperty(window, "top", top);
    if (frameElement) {
      Object.defineProperty(window, "frameElement", frameElement);
    } else {
      delete (window as { frameElement?: unknown }).frameElement;
    }
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  const keysAnswer = () =>
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } }) as {
      owner?: string;
    };
  const lastTreePayload = () => {
    const trees = h.sent.filter((m) => m.type === "FRAME_TREE_DATA");
    return trees[trees.length - 1]!.payload as {
      owner?: string;
      embeds?: unknown;
    };
  };

  it("marks the element as it loads, before anything asks", async () => {
    await load();
    const { frameOwnerMark } = await import("./frame-owner.js");
    expect(frameOwnerMark(holder)).toMatch(/^[0-9a-f]{24}$/);
    // And tells the extension nothing by it: the announce is still empty.
    expect(h.sent).toEqual([{ type: "FRAME_HELLO" }]);
  });

  it("answers a read with its mark, and sends it with its tree", async () => {
    await load();
    const { frameOwnerMark } = await import("./frame-owner.js");
    const mark = frameOwnerMark(holder);
    expect(keysAnswer().owner).toBe(mark);
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    expect(lastTreePayload().owner).toBe(mark);
  });

  it("puts its mark back over whatever is there, each time it reports it", async () => {
    await load();
    const { frameOwnerMark, markFrameOwner } = await import("./frame-owner.js");
    const mark = frameOwnerMark(holder);
    // An earlier document's script, still running as it unloads.
    markFrameOwner({ frameElement: holder } as unknown as Window, "stale");
    expect(keysAnswer().owner).toBe(mark);
    expect(frameOwnerMark(holder)).toBe(mark);
  });

  it("takes its mark off as its document leaves the frame, and not for the back/forward cache", async () => {
    await load();
    const { frameOwnerMark } = await import("./frame-owner.js");
    const mark = frameOwnerMark(holder);
    const hide = (persisted: boolean) => {
      const event = new Event("pagehide");
      Object.defineProperty(event, "persisted", { value: persisted });
      window.dispatchEvent(event);
    };
    hide(true);
    expect(frameOwnerMark(holder)).toBe(mark);
    hide(false);
    expect(frameOwnerMark(holder)).toBeUndefined();
  });

  it("reports focus in a document written since the read as in this frame, naming no element", async () => {
    await load();
    // The focus ring is drawn on the element, which jsdom can't scroll to.
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = () => {};
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: true } });
    // What `document.open()` leaves: a root element no read has seen.
    const original = document.documentElement;
    const html = document.createElement("html");
    html.innerHTML = `<head></head><body><button id="new">New</button></body>`;
    original.remove();
    document.append(html);
    try {
      await vi.advanceTimersByTimeAsync(0);
      h.sent.length = 0;
      document
        .getElementById("new")!
        .dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      // The service worker adds the frame, and the panel takes its row.
      expect(h.sent.filter((m) => m.type === "FOCUS_CHANGED")).toEqual([
        { type: "FOCUS_CHANGED", payload: { pageKeys: { "read-1": [] } } },
      ]);
    } finally {
      h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: false } });
      Element.prototype.scrollIntoView = scrollIntoView;
      document.getElementById("__sn-highlight")?.remove();
      html.remove();
      document.append(original);
      await vi.advanceTimersByTimeAsync(0);
    }
  });

  it("reports no mark from a frame that can't reach its element", async () => {
    await load(false);
    const { frameOwnerMark } = await import("./frame-owner.js");
    expect(frameOwnerMark(holder)).toBeUndefined();
    expect(keysAnswer()).not.toHaveProperty("owner");
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    expect(lastTreePayload()).not.toHaveProperty("owner");
  });
});

describe("content: the marked frames inside a document", () => {
  let h: Harness;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    document.body.innerHTML =
      `<main><iframe id="one" title="One"></iframe>` +
      `<iframe id="two" title="Two"></iframe>` +
      `<iframe id="none" title="None"></iframe></main>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
    // The frames' own scripts have marked their <iframe>s.
    const { markFrameOwner } = await import("./frame-owner.js");
    for (const id of ["one", "two"]) {
      markFrameOwner(
        { frameElement: document.getElementById(id) } as unknown as Window,
        `mark-${id}`,
      );
    }
  });

  afterEach(() => {
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  it("go back with a read's answer, each by its element's number", async () => {
    const { livePageKeyWalker, walkPageKeys } =
      await import("./native/page-keys.js");
    const keys = new Map<Element, number>();
    walkPageKeys(document.documentElement, livePageKeyWalker(), (el, key) =>
      keys.set(el, key),
    );
    const answer = h.send({
      type: "NATIVE_PAGE_KEYS",
      payload: { readId: "read-1" },
    }) as { embeds?: unknown; owner?: unknown };
    expect(answer.embeds).toEqual([
      [keys.get(document.getElementById("one")!), "mark-one"],
      [keys.get(document.getElementById("two")!), "mark-two"],
    ]);
    // The top frame is held by nothing.
    expect(answer).not.toHaveProperty("owner");
  });

  it("go with the tree, each by its <iframe>'s node", () => {
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    const trees = h.sent.filter((m) => m.type === "FRAME_TREE_DATA");
    const payload = trees[trees.length - 1]!.payload as {
      nodes: Array<[string, SemanticNode]>;
      embeds?: Array<[string, string]>;
    };
    const nodeFor = (id: string) =>
      payload.nodes.find(([, n]) => n.dom?.attributes?.["id"] === id)![0];
    expect(payload.embeds).toEqual([
      [nodeFor("one"), "mark-one"],
      [nodeFor("two"), "mark-two"],
    ]);
    expect(payload).not.toHaveProperty("owner");
  });

  it("go with no node when the tree has none for their <iframe>", async () => {
    // Not rendered, so no view of the walk has a node for it. (An `aria-hidden`
    // one has: the DOM view keeps it, as a ghost stop.)
    const hidden = document.createElement("iframe");
    hidden.id = "hidden";
    hidden.style.display = "none";
    document.querySelector("main")!.append(hidden);
    const { markFrameOwner } = await import("./frame-owner.js");
    markFrameOwner(
      { frameElement: hidden } as unknown as Window,
      "mark-hidden",
    );

    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    const trees = h.sent.filter((m) => m.type === "FRAME_TREE_DATA");
    const payload = trees[trees.length - 1]!.payload as {
      nodes: Array<[string, SemanticNode]>;
      embeds?: Array<[string, string]>;
    };
    expect(
      payload.nodes.some(([, n]) => n.dom?.attributes?.["id"] === "hidden"),
    ).toBe(false);
    expect(payload.embeds).toHaveLength(3);
    expect(payload.embeds).toContainEqual(["", "mark-hidden"]);
  });

  it("are left out of a tree that holds none", () => {
    document.body.innerHTML = `<main><button>Save</button></main>`;
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    const trees = h.sent.filter((m) => m.type === "FRAME_TREE_DATA");
    expect(trees[trees.length - 1]!.payload).not.toHaveProperty("embeds");
  });
});

describe("content: the tree the panel asks for", () => {
  let h: Harness;
  let originalScrollIntoView: typeof Element.prototype.scrollIntoView;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    // jsdom has no layout for the overlay's `scrollIntoView` to call into.
    originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () {};
    document.title = "The page";
    document.body.innerHTML =
      `<main><h1>Title</h1><button id="save">Save</button>` +
      `<iframe title="Video" src="https://video.test/embed"></iframe></main>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
  });

  afterEach(() => {
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: false } });
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    document.getElementById("__sn-highlight")?.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
    document.title = "";
    Element.prototype.scrollIntoView = originalScrollIntoView;
  });

  /** The payloads of the trees sent since the last call. */
  function sentTrees(): Array<Record<string, unknown>> {
    const trees = h.sent
      .filter((m) => m.type === "FRAME_TREE_DATA")
      .map((m) => m.payload as Record<string, unknown>);
    h.sent.length = 0;
    return trees;
  }

  /** The local names of a sent tree's elements. */
  const tags = (tree: Record<string, unknown> | undefined) =>
    (tree?.["nodes"] as Array<[string, SemanticNode]>).map(
      ([, node]) => node.dom?.tagName,
    );

  const arm = (tree?: object) =>
    h.send({
      type: "SET_OBSERVING",
      payload: { enabled: true, ...(tree ? { tree } : {}) },
    });

  /** The Save button, where only it measures itself: an overlay drawn for
   *  it, and not for an element around it, is where it is. */
  function saveButton(): HTMLElement {
    const save = document.getElementById("save")!;
    save.getBoundingClientRect = () => new DOMRect(45, 123, 67, 8);
    return save;
  }

  /** Where the overlay was last drawn, if it was. */
  function overlayAt() {
    const overlay = document.getElementById("__sn-highlight");
    if (overlay?.style.display !== "block") return undefined;
    const { left, top, width, height } = overlay.style;
    return { left, top, width, height };
  }

  /** The Save button's own place, as the overlay draws it. */
  const SAVE_AT = { left: "45px", top: "123px", width: "67px", height: "8px" };

  it("sends only its skeleton, with the page's title, until the panel asks for the tree", () => {
    arm();
    const [tree] = sentTrees();
    expect(tree).toMatchObject({
      framesOnly: true,
      pageTitle: "The page",
      frameUrl: location.href,
    });
    expect(tags(tree)).toEqual(["html", "iframe"]);
  });

  it("sends the whole tree the panel asks for, and its skeleton again once it asks for that", () => {
    arm();
    sentTrees();
    h.send({
      type: "SET_VIEW_MODE",
      payload: { framesOnly: false },
    });
    let [tree] = sentTrees();
    expect(tree).not.toHaveProperty("framesOnly");
    expect(tags(tree)).toContain("button");
    h.send({
      type: "REQUEST_TREE",
      payload: { framesOnly: true },
    });
    [tree] = sentTrees();
    expect(tree).toHaveProperty("framesOnly", true);
    expect(tags(tree)).toEqual(["html", "iframe"]);
  });

  it("sends its skeleton for each change to the page, dated as a change", async () => {
    arm();
    sentTrees();
    const changedAt = Date.now();
    document.querySelector("main")!.append(document.createElement("iframe"));
    await vi.advanceTimersByTimeAsync(2000);
    const trees = sentTrees();
    expect(trees.length).toBeGreaterThan(0);
    expect(trees[0]).toMatchObject({ framesOnly: true, changedAt });
    expect(tags(trees.at(-1))).toEqual(["html", "iframe", "iframe"]);
  });

  it("starts observing with the tree it is armed with", () => {
    arm({ framesOnly: false });
    const trees = sentTrees();
    expect(trees).toHaveLength(1);
    expect(trees[0]).not.toHaveProperty("framesOnly");
    // The whole tree, the button in it.
    expect(tags(trees[0])).toContain("button");
  });

  it("sends the tree it is armed with again where it sent another, and nothing more where it is the same", () => {
    arm();
    sentTrees();
    arm({ framesOnly: true });
    expect(sentTrees()).toEqual([]);
    arm({ framesOnly: false });
    const trees = sentTrees();
    expect(trees).toHaveLength(1);
    expect(trees[0]).toHaveProperty("reread", true);
    expect(trees[0]).not.toHaveProperty("framesOnly");
    expect(tags(trees[0])).toContain("button");
  });

  it("rings the focused element whichever tree it sends, and reports focus no native read numbered to nobody", () => {
    arm();
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: true } });
    h.sent.length = 0;
    const save = saveButton();
    save.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(overlayAt()).toEqual(SAVE_AT);
    // The top frame, with no native read to number it: nothing to report.
    expect(h.sent.filter((m) => m.type === "FOCUS_CHANGED")).toEqual([]);

    // With the tree, for the TAB view, the same.
    h.send({ type: "SET_VIEW_MODE", payload: { framesOnly: false } });
    document.getElementById("__sn-highlight")?.remove();
    save.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(overlayAt()).toEqual(SAVE_AT);
    expect(h.sent.filter((m) => m.type === "FOCUS_CHANGED")).toEqual([]);
  });

  it("draws a native reveal's overlay on the element itself while it sends its skeleton", () => {
    arm();
    h.send({
      type: "ARM_NATIVE_OVERLAY",
      payload: { seq: 1, active: true, nonce: "n-1" },
    });
    saveButton().dispatchEvent(
      new CustomEvent("real-a11y:native-reveal", {
        bubbles: false,
        composed: true,
        detail: "n-1",
      }),
    );
    expect(overlayAt()).toEqual(SAVE_AT);
    h.send({ type: "ARM_NATIVE_OVERLAY", payload: { seq: 1, active: false } });
  });
});

describe("content: what a tree says of how it was read", () => {
  let h: Harness;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    document.body.innerHTML = `<main><button>Save</button></main>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
  });

  afterEach(() => {
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  /** The payloads of the trees sent since the last call. */
  function sentTrees(): Array<Record<string, unknown>> {
    const trees = h.sent
      .filter((m) => m.type === "FRAME_TREE_DATA")
      .map((m) => m.payload as Record<string, unknown>);
    h.sent.length = 0;
    return trees;
  }

  it("calls a tree sent on request, or after a key, a re-read", async () => {
    sentTrees();
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    h.send({ type: "RESEND_TREE" });
    h.send({ type: "SET_VIEW_MODE", payload: { framesOnly: false } });
    h.send({
      type: "SEND_KEY",
      payload: { key: "Tab", code: "Tab", keyCode: 9 },
    });
    await vi.advanceTimersByTimeAsync(200);
    const trees = sentTrees();
    expect(trees.map((t) => t["reread"])).toEqual([true, true, true, true]);
    // A re-read isn't a change, so it carries no date for one.
    for (const tree of trees) expect(tree).not.toHaveProperty("changedAt");
  });

  it("dates a change the observer saw by when the page went quiet", async () => {
    sentTrees();
    const changedAt = Date.now();
    document.querySelector("main")!.append(document.createElement("button"));
    await vi.advanceTimersByTimeAsync(2000);
    const trees = sentTrees();
    expect(trees.length).toBeGreaterThan(0);
    for (const tree of trees) expect(tree).not.toHaveProperty("reread");
    // Sent a debounce later, but dated to the change.
    expect(trees[0]).toHaveProperty("changedAt", changedAt);
  });

  it("dates a tree sent unasked otherwise by when it was read", () => {
    // Armed again, as after a panel reconnects: the frame's first tree.
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    sentTrees();
    h.send({ type: "SET_OBSERVING", payload: { enabled: true } });
    const trees = sentTrees();
    expect(trees).toHaveLength(1);
    expect(trees[0]).not.toHaveProperty("reread");
    expect(trees[0]).toHaveProperty("changedAt", Date.now());
  });
});

describe("content: the user acting on the page", () => {
  let h: Harness;

  /** What the stand-in filter was given as each event's element. */
  let targetsSeen: Array<[string, Element | null]>;

  async function load({
    trusted,
    body = `<main><button>Save</button></main>`,
    dom,
  }: {
    trusted: boolean;
    body?: string;
    dom?: { openOrClosedShadowRoot: (el: Element) => ShadowRoot | null };
  }) {
    vi.useFakeTimers();
    vi.resetModules();
    targetsSeen = [];
    // jsdom makes no event the browser's own: stand in for one.
    if (trusted) {
      vi.doMock("./page-input.js", async (importOriginal) => {
        const actual = await importOriginal<typeof import("./page-input.js")>();
        return {
          ...actual,
          pageInputFilter:
            () =>
            (e: { type: string }, target: () => Element | null): boolean => {
              targetsSeen.push([e.type, target()]);
              return true;
            },
          isTyping: (e: { type: string }) => e.type === "input",
          typingClock: () => {
            const clock = actual.typingClock();
            return {
              ...clock,
              keyPressed: (e: Event) =>
                clock.keyPressed({
                  type: e.type,
                  isTrusted: true,
                  timeStamp: e.timeStamp,
                }),
              pointerPressed: (e: Event) =>
                clock.pointerPressed({
                  type: e.type,
                  isTrusted: true,
                  timeStamp: e.timeStamp,
                }),
            };
          },
        };
      });
    }
    document.body.innerHTML = body;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = dom
      ? { ...(h.chromeMock as object), dom }
      : h.chromeMock;
    await import("./content.js");
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    h.sent.length = 0;
  }

  afterEach(() => {
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    vi.doUnmock("./page-input.js");
    vi.restoreAllMocks();
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  const inputs = () => h.sent.filter((m) => m.type === "PAGE_INPUT");
  const typing = () => h.sent.filter((m) => m.type === "PAGE_TYPING");
  const type = (into: Element) =>
    into.dispatchEvent(
      new InputEvent("input", { inputType: "insertText", bubbles: true }),
    );

  it("says the user acted, and when, and nothing about what or where", async () => {
    await load({ trusted: true });
    document.querySelector("button")!.click();
    expect(inputs()).toEqual([{ type: "PAGE_INPUT", at: Date.now() }]);
  });

  /** An event the browser took from the user `ago` ms before the page,
   *  busy, got round to dispatching it. */
  function late<E extends Event>(e: E, ago: number): E {
    vi.spyOn(performance, "now").mockReturnValue(10_000);
    Object.defineProperty(e, "timeStamp", { value: 10_000 - ago });
    return e;
  }

  it("dates a click by when the user made it, though the page dispatched it late", async () => {
    await load({ trusted: true });
    document
      .querySelector("button")!
      .dispatchEvent(late(new MouseEvent("click", { bubbles: true }), 700));
    expect(inputs()).toEqual([{ type: "PAGE_INPUT", at: Date.now() - 700 }]);
  });

  it("dates typing by the key that typed it", async () => {
    await load({ trusted: true, body: `<input type="search">` });
    const field = document.querySelector("input")!;
    field.dispatchEvent(
      late(new KeyboardEvent("keydown", { key: "a", bubbles: true }), 700),
    );
    // The edit, made when it was dispatched.
    type(field);
    expect(typing()).toEqual([
      { type: "PAGE_TYPING", at: Date.now(), pressedAt: Date.now() - 700 },
    ]);
  });

  it("says nothing while the panel is closed", async () => {
    await load({ trusted: true });
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    document.querySelector("button")!.click();
    expect(inputs()).toEqual([]);
  });

  it("says nothing of what a script did, the extension's own among them", async () => {
    await load({
      trusted: false,
      body:
        `<main><button>Save</button>` +
        `<form><label for="agree">Agree</label>` +
        `<input id="agree" type="checkbox"><button>Send</button></form></main>`,
    });
    const form = document.querySelector("form")!;
    form.addEventListener("submit", (e) => e.preventDefault());
    document.querySelector("button")!.click();
    h.send({
      type: "SEND_KEY",
      payload: { key: "Enter", code: "Enter", keyCode: 13 },
    });
    // The browser fires these as its own: the form's submit, and the
    // label's click on its control.
    form.querySelector("button")!.click();
    form.requestSubmit();
    form.querySelector("label")!.click();
    type(document.querySelector("input")!);
    expect(inputs()).toEqual([]);
    expect(typing()).toEqual([]);
  });

  it("says each time the user typed, and when, and nothing more", async () => {
    await load({ trusted: true, body: `<input type="search">` });
    const field = document.querySelector("input")!;
    const first = Date.now();
    type(field);
    vi.advanceTimersByTime(100);
    type(field);
    expect(typing()).toEqual([
      { type: "PAGE_TYPING", at: first, pressedAt: first },
      { type: "PAGE_TYPING", at: first + 100, pressedAt: first + 100 },
    ]);
  });

  it("dates an edit after a press of the pointer by itself", async () => {
    await load({ trusted: true, body: `<input type="search">` });
    const field = document.querySelector("input")!;
    field.dispatchEvent(
      late(new KeyboardEvent("keydown", { key: "a", bubbles: true }), 700),
    );
    // A click into the field, then a paste from its menu.
    field.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    type(field);
    expect(typing()).toEqual([
      { type: "PAGE_TYPING", at: Date.now(), pressedAt: Date.now() },
    ]);
  });

  it("dates typing by no key the user pressed while the panel was closed", async () => {
    await load({ trusted: true, body: `<input type="search">` });
    const field = document.querySelector("input")!;
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    field.dispatchEvent(
      late(new KeyboardEvent("keydown", { key: "a", bubbles: true }), 700),
    );
    h.send({ type: "SET_OBSERVING", payload: { enabled: true } });
    type(field);
    expect(typing()).toEqual([
      { type: "PAGE_TYPING", at: Date.now(), pressedAt: Date.now() },
    ]);
  });

  it("says nothing of typing while the panel is closed", async () => {
    await load({ trusted: true, body: `<input type="search">` });
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    type(document.querySelector("input")!);
    expect(typing()).toEqual([]);
  });

  it("judges Enter by the field it went to, inside a closed shadow root too", async () => {
    const roots = new Map<Element, ShadowRoot>();
    await load({
      trusted: true,
      body: `<div id="host"></div>`,
      dom: { openOrClosedShadowRoot: (el) => roots.get(el) ?? null },
    });
    const host = document.getElementById("host")!;
    const root = host.attachShadow({ mode: "closed" });
    roots.set(host, root);
    root.innerHTML = "<textarea></textarea>";
    const area = root.querySelector("textarea")!;
    area.focus();
    area.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        composed: true,
      }),
    );
    expect(targetsSeen).toEqual([["keydown", area]]);
  });

  it("judges a click by the element clicked", async () => {
    await load({ trusted: true, body: `<input type="search">` });
    const field = document.querySelector("input")!;
    field.click();
    expect(targetsSeen).toEqual([["click", field]]);
  });
});

describe("content: a page that replaces its document", () => {
  let h: Harness;
  let original: Element;
  let added: Array<[string, EventListenerOrEventListenerObject]>;
  const addEventListener = document.addEventListener;
  const scrollIntoView = Element.prototype.scrollIntoView;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    Element.prototype.scrollIntoView = () => {};
    original = document.documentElement;
    document.body.innerHTML = `<main><button id="old">Old</button></main>`;
    // The listeners the script hangs on the document, as it adds them.
    added = [];
    document.addEventListener = function (
      this: Document,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      added.push([type, listener]);
      return addEventListener.call(this, type, listener, options);
    } as typeof document.addEventListener;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
  });

  afterEach(async () => {
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: false } });
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    document.addEventListener = addEventListener;
    Element.prototype.scrollIntoView = scrollIntoView;
    document.getElementById("__sn-highlight")?.remove();
    // Back to the document every other test shares.
    if (document.documentElement !== original) {
      document.documentElement?.remove();
      document.append(original);
    }
    await vi.advanceTimersByTimeAsync(0);
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
  });

  /** What `document.open()` and a `write()` leave: another root element. */
  async function rewrite(body: string): Promise<void> {
    const html = document.createElement("html");
    html.innerHTML = `<head></head><body>${body}</body>`;
    document.documentElement?.remove();
    document.append(html);
    // The observer that hears it runs after the script that did it.
    await vi.advanceTimersByTimeAsync(0);
  }

  const trees = () =>
    h.sent.filter((m) => m.type === "FRAME_TREE_DATA") as Array<{
      payload: { nodes: Array<[string, SemanticNode]> };
    }>;
  const names = (tree: { payload: { nodes: Array<[string, SemanticNode]> } }) =>
    tree.payload.nodes.map(([, n]) => n.a11y?.name).filter(Boolean);

  it("sends the new document's tree, read from its root", async () => {
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    expect(names(trees().at(-1)!)).toContain("Old");
    h.sent.length = 0;

    await rewrite(`<button id="new">New</button>`);
    expect(trees()).toHaveLength(1);
    expect(names(trees()[0]!)).toContain("New");
    expect(names(trees()[0]!)).not.toContain("Old");
    // Nothing more follows from the old root, which is watched no longer.
    original.querySelector("#old")!.textContent = "Changed";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(trees()).toHaveLength(1);
  });

  it("keeps watching the new document for changes", async () => {
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    await rewrite(`<button id="new">New</button>`);
    h.sent.length = 0;

    const later = document.createElement("button");
    later.textContent = "Later";
    document.body.append(later);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(names(trees().at(-1)!)).toEqual(
      expect.arrayContaining(["New", "Later"]),
    );
  });

  it("reads nothing, and sends nothing, for a page whose panel never connected", async () => {
    h.sent.length = 0;
    await rewrite(`<button id="new">New</button>`);
    expect(h.sent).toEqual([]);
    // Armed later, it reads the document that is there now: the whole tree,
    // as the panel last asked the tab for.
    h.send({
      type: "SET_OBSERVING",
      payload: { enabled: true, tree: { framesOnly: false } },
    });
    expect(names(trees().at(-1)!)).toContain("New");
  });

  it("adds its listeners to the document again, the same ones", async () => {
    // `document.open()` removes every listener from the document and its
    // window, which jsdom's stand-in for it here doesn't. Adding the very
    // same listener again restores it where it was lost, and does nothing
    // where it wasn't.
    const atLoad = [...added];
    expect(atLoad.map(([type]) => type).sort()).toEqual([
      "focusin",
      "real-a11y:native-preview",
      "real-a11y:native-reveal",
    ]);
    added.length = 0;
    await rewrite(`<button id="new">New</button>`);
    // Each of them once more. Earlier tests' modules are still on this
    // document and add theirs again too, so count this module's own.
    for (const [type, listener] of atLoad) {
      expect(
        added.filter(([t, l]) => t === type && l === listener),
        type,
      ).toHaveLength(1);
    }

    // Not lost here, so not doubled: one report for one focus change. The
    // top frame reports only what a read numbered, so number it first.
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: true } });
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
    h.sent.length = 0;
    document
      .getElementById("new")!
      .dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(h.sent.filter((m) => m.type === "FOCUS_CHANGED")).toHaveLength(1);
  });

  it("numbers the new document for a read, and reports focus in it by those numbers", async () => {
    await rewrite(`<main><button id="new">New</button></main>`);
    const { livePageKeyWalker, walkPageKeys } =
      await import("./native/page-keys.js");
    const keys = new Map<Element, number>();
    const digest = walkPageKeys(
      document.documentElement,
      livePageKeyWalker(),
      (el, key) => keys.set(el, key),
    );
    expect(
      h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } }),
    ).toEqual({ ...digest, url: location.href });

    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: true } });
    h.sent.length = 0;
    const target = document.getElementById("new")!;
    target.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    const [report] = h.sent.filter((m) => m.type === "FOCUS_CHANGED") as Array<{
      payload: { pageKeys?: Record<string, number[]> };
    }>;
    expect(report?.payload.pageKeys?.["read-1"]?.[0]).toBe(keys.get(target));
  });

  it("sends no focus report that names nothing: the top frame has no row of its own", async () => {
    h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } });
    h.send({ type: "SET_FOCUS_TRACKER", payload: { enabled: true } });
    await rewrite(`<button id="new">New</button>`);
    h.sent.length = 0;
    // No element of the new document was numbered, and no tree was asked
    // for, so the in-page tree tracks none of them either.
    document
      .getElementById("new")!
      .dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(h.sent.filter((m) => m.type === "FOCUS_CHANGED")).toEqual([]);
  });

  it("draws the screen curtain again over the new document", async () => {
    h.send({ type: "TOGGLE_CURTAIN", payload: { visible: true } });
    expect(document.getElementById("__sn-curtain")).not.toBeNull();
    await rewrite(`<button id="new">New</button>`);
    const curtain = document.getElementById("__sn-curtain");
    expect(curtain).not.toBeNull();
    expect(curtain!.parentElement).toBe(document.documentElement);

    h.send({ type: "TOGGLE_CURTAIN", payload: { visible: false } });
    expect(document.getElementById("__sn-curtain")).toBeNull();
    await rewrite(`<button id="newer">Newer</button>`);
    expect(document.getElementById("__sn-curtain")).toBeNull();
  });

  it("lifts the screen curtain at the next key or press once the extension is gone", () => {
    const press = () =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    h.send({ type: "TOGGLE_CURTAIN", payload: { visible: true } });
    press();
    expect(document.getElementById("__sn-curtain")).not.toBeNull();

    // Reloaded or updated: the panel that could lift the curtain is gone, and
    // no new script comes to this page.
    delete (h.chromeMock as { runtime: { id?: string } }).runtime.id;
    press();
    expect(document.getElementById("__sn-curtain")).toBeNull();
  });

  describe("live regions", () => {
    const announced = () =>
      h.sent
        .filter((m) => m.type === "LIVE_REGION")
        .map((m) => (m.payload as { text: string }).text);
    /** Change the status region's text, and wait out the read's debounce. */
    async function say(text: string): Promise<void> {
      document.getElementById("status")!.textContent = text;
      await vi.advanceTimersByTimeAsync(500);
    }

    it("are heard in the new document", async () => {
      h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
      await rewrite(`<div role="status" id="status">Loading</div>`);
      h.sent.length = 0;
      await say("Ready");
      expect(announced()).toEqual(["Ready"]);
    });

    it("are heard in a body that arrives after the root element", async () => {
      // A document written in stages: the root and its head, and the body
      // some time later. The root is the same element both times.
      h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
      const html = document.createElement("html");
      html.append(document.createElement("head"));
      document.documentElement.remove();
      document.append(html);
      await vi.advanceTimersByTimeAsync(0);

      const body = document.createElement("body");
      body.innerHTML = `<div role="status" id="status">Loading</div>`;
      html.append(body);
      await vi.advanceTimersByTimeAsync(0);
      h.sent.length = 0;
      await say("Ready");
      expect(announced()).toEqual(["Ready"]);
    });

    it("are heard in a body that takes another's place", async () => {
      h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
      const body = document.createElement("body");
      body.innerHTML = `<div role="status" id="status">Loading</div>`;
      document.body.replaceWith(body);
      await vi.advanceTimersByTimeAsync(0);
      h.sent.length = 0;
      await say("Ready");
      expect(announced()).toEqual(["Ready"]);
    });

    it("are heard no more once the panel has gone", async () => {
      h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
      await rewrite(`<div role="status" id="status">Loading</div>`);
      h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
      // A body arriving now arms nothing.
      const body = document.createElement("body");
      body.innerHTML = `<div role="status" id="status">Loading</div>`;
      document.body.replaceWith(body);
      await vi.advanceTimersByTimeAsync(0);
      h.sent.length = 0;
      await say("Ready");
      expect(announced()).toEqual([]);
    });
  });

  it("waits out a document left with no root element, and reads the next one", async () => {
    // `document.open()` with nothing written yet.
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } });
    h.sent.length = 0;
    document.documentElement.remove();
    await vi.advanceTimersByTimeAsync(0);

    expect(() =>
      h.send({ type: "REQUEST_TREE", payload: { framesOnly: false } }),
    ).not.toThrow();
    expect(
      h.send({ type: "NATIVE_PAGE_KEYS", payload: { readId: "read-1" } }),
    ).toBeNull();
    expect(trees()).toEqual([]);

    await rewrite(`<button id="new">New</button>`);
    expect(names(trees().at(-1)!)).toContain("New");
  });
});

describe("content: the TIMELINE view's recording", () => {
  let h: Harness;
  // The service worker relays the panel's messages with the panel's own
  // sender: an extension page.
  const PANEL = {
    id: EXTENSION_ID,
    url: `chrome-extension://${EXTENSION_ID}/sidepanel/index.html`,
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    document.body.innerHTML =
      `<button id="delete">Delete draft</button>` +
      `<button id="other">New draft</button>` +
      `<div id="status" role="status"></div>`;
    h = makeHarness();
    (globalThis as { chrome?: unknown }).chrome = h.chromeMock;
    await import("./content.js");
    h.send({ type: "REQUEST_TREE", payload: { framesOnly: true } });
    h.sent.length = 0;
  });

  afterEach(() => {
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.innerHTML = "";
  });

  type Item = { event: TimelineEvent; nodeId?: string };

  /** Let the recorder's settles run; every item sent so far, for `session`. */
  async function items(session = "s1"): Promise<Item[]> {
    await vi.advanceTimersByTimeAsync(0);
    return h.sent
      .filter((m) => m.type === "TIMELINE_EVENTS")
      .map((m) => m.payload as { session: string; items: Item[] })
      .filter((p) => p.session === session)
      .flatMap((p) => p.items);
  }

  const lines = async (session?: string) =>
    serializeTimeline((await items(session)).map((i) => i.event));

  const start = (session = "s1", sender: object = PANEL) =>
    h.send({ type: "TIMELINE_START", payload: { session } }, sender);

  it("records a focus drop, each line with the node it names", async () => {
    const button = document.getElementById("delete") as HTMLButtonElement;
    button.focus();
    expect(start()).toEqual({ success: true });
    await items();
    button.remove();

    expect(await lines()).toBe(
      ['focus     button "Delete draft"', "focus     (none)"].join("\n"),
    );
    const [first, drop] = await items();
    expect(getElementRefs().get(first!.nodeId!)).toBe(button);
    expect(drop!.nodeId).toBeUndefined();
  });

  it("records an announcement with the region it came from", async () => {
    expect(start()).toEqual({ success: true });
    const region = document.getElementById("status")!;
    region.textContent = "Draft deleted.";

    expect(await lines()).toBe('announce  status "Draft deleted."');
    const [said] = await items();
    expect(getElementRefs().get(said!.nodeId!)).toBe(region);
  });

  it("starts for no one but the extension's own pages", async () => {
    // What a content script, which runs in the page's process, would send.
    const page = {
      id: EXTENSION_ID,
      url: "https://example.com/",
      tab: { id: 1 },
    };
    expect(start("s1", page)).toBe(undefined);
    expect(start("s1", { id: "another-extension", url: PANEL.url })).toBe(
      undefined,
    );
    document.getElementById("delete")!.focus();
    expect(await items()).toEqual([]);
  });

  it("stops at the panel's word, and for no other session", async () => {
    start();
    h.send({ type: "TIMELINE_STOP", payload: { session: "s0" } }, PANEL);
    document.getElementById("delete")!.focus();
    expect(await lines()).toBe('focus     button "Delete draft"');

    expect(
      h.send({ type: "TIMELINE_STOP", payload: { session: "s1" } }, PANEL),
    ).toEqual({ success: true });
    document.getElementById("other")!.focus();
    expect(await lines()).toBe('focus     button "Delete draft"');
  });

  it("starts afresh, the earlier recording stopped and its panel told", async () => {
    start("s1");
    start("s2");
    document.getElementById("delete")!.focus();
    expect(await items("s1")).toEqual([]);
    expect(await lines("s2")).toBe('focus     button "Delete draft"');
    expect(h.sent.filter((m) => m.type === "TIMELINE_ENDED")).toEqual([
      {
        type: "TIMELINE_ENDED",
        payload: { session: "s1", reason: "replaced" },
      },
    ]);
  });

  it("names the host of a closed shadow root a focus line names, not the control inside", async () => {
    const host = document.createElement("div");
    host.setAttribute("role", "group");
    host.setAttribute("aria-label", "Picker");
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<button>Inner</button>`;
    document.body.append(host);
    // Chrome lets the content script into a closed root, as page script
    // can't: the content script's own reads see the control inside.
    (h.chromeMock as { dom?: unknown }).dom = {
      openOrClosedShadowRoot: (el: Element) => (el === host ? root : null),
    };
    root.querySelector("button")!.focus();
    start();
    const [first] = await items();
    // The recorder sees no further than the host, and the line names it.
    expect(first!.event.kind).toBe("focus");
    expect(getElementRefs().get(first!.nodeId!)).toBe(host);
  });

  it("stops whatever its last run throws, and goes on", async () => {
    start();
    document.getElementById("delete")!.focus();
    // The run the stop settles can't be sent.
    (
      h.chromeMock as { runtime: { sendMessage: () => void } }
    ).runtime.sendMessage = () => {
      throw new Error("send failed");
    };
    expect(() =>
      h.send({ type: "SET_OBSERVING", payload: { enabled: false } }),
    ).not.toThrow();
  });

  it("ends when the document leaves, with what it settled last", async () => {
    start();
    document.getElementById("delete")!.focus();
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    expect(await lines()).toBe('focus     button "Delete draft"');
    expect(h.sent.filter((m) => m.type === "TIMELINE_ENDED")).toEqual([
      {
        type: "TIMELINE_ENDED",
        payload: { session: "s1", reason: "navigated" },
      },
    ]);
    document.getElementById("other")!.focus();
    expect(await items()).toHaveLength(1);
  });

  it("ends when the panel stops observing the page", async () => {
    start();
    h.send({ type: "SET_OBSERVING", payload: { enabled: false } });
    document.getElementById("delete")!.focus();
    expect(await items()).toEqual([]);
  });

  it("highlights a line's node without moving focus", async () => {
    const other = document.getElementById("other") as HTMLButtonElement;
    other.focus();
    start();
    const [first] = await items();
    expect(getElementRefs().get(first!.nodeId!)).toBe(other);
    const button = document.getElementById("delete") as HTMLButtonElement;
    button.focus();
    // jsdom lays nothing out, and has no `scrollIntoView`.
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      h.send({
        type: "HIGHLIGHT_NODE",
        payload: { nodeId: first!.nodeId!, keepFocus: true },
      });
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
    expect(scrolled).toEqual([other]);
    expect(document.activeElement).toBe(button);
  });
});
