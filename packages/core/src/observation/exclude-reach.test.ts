/**
 * `exclude` on a live tree, at its edge: what the tree shows can depend on
 * something it leaves out without reading a name or a value from it. An owner
 * in there gives an element outside its role, a popover in there gives a
 * button outside its `expanded`, a radio in there can hold the one tab stop
 * of a group with radios outside, and so on (left-out-reach.ts has the list).
 * The observer has to hear a change to any of those, and a refresh has to end
 * where a whole read would.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DomObserver,
  extractA11yTree,
  extractDomTree,
  getTabSequence,
  LiveTreeExtractor,
} from "../index.js";
import type { ExtractionResult, TreeChange } from "../types.js";

const EXCLUDE = ["#dev-overlay"];

const byId = (id: string): HTMLElement => document.getElementById(id)!;

/** Let the mutation records arrive, then the debounce run out. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(100);
}

/** jsdom never matches `:popover-open`: answer it for one element. */
function showPopover(selector: string): void {
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (
    this: Element,
    query: string,
  ) {
    return query === ":popover-open"
      ? matches.call(this, selector)
      : matches.call(this, query);
  });
}

/**
 * A live tree of `<body>` and its observer. `follow()` is the tree after each
 * change the observer reported, and none it kept to itself: a change it
 * drops leaves the tree as it was.
 */
function watch(html: string, exclude: readonly string[] = EXCLUDE) {
  document.body.innerHTML = html;
  const live = new LiveTreeExtractor(document.body, { exclude });
  const changes: (TreeChange | undefined)[] = [];
  const observer = new DomObserver(
    document.body,
    (change) => changes.push(change),
    50,
    undefined,
    undefined,
    live,
  );
  observer.start();
  let tree = live.extract();
  return {
    live,
    changes,
    async follow(): Promise<ExtractionResult> {
      await settle();
      for (const change of changes.splice(0)) tree = live.refresh(change);
      return tree;
    },
    /** A whole read of the page as it is now, to compare with. */
    whole: (): ExtractionResult => extractA11yTree(document.body, { exclude }),
    stop: () => observer.stop(),
  };
}

/** The names of the tab stops of a DOM view. */
const stops = (tree: ExtractionResult): string[] =>
  getTabSequence(tree).map((node) => node.a11y.name || node.a11y.role);

const wholeStops = (): string[] =>
  stops(extractDomTree(document.body, { exclude: EXCLUDE }));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("a radio group with radios on both sides", () => {
  /** Tab enters the group on its checked radio, which is left out. */
  const SPLIT = `
    <main>
      <button id="save">Save</button>
      <input type="radio" name="plan" id="basic" aria-label="Basic">
    </main>
    <aside id="dev-overlay">
      <input type="radio" name="plan" id="pro" aria-label="Pro" checked>
    </aside>`;

  it("keeps the group without a stop when a kept radio is read again", async () => {
    const watched = watch(SPLIT);
    expect(stops(watched.live.domResult())).toEqual(["Save"]);

    // Its name only: which radio is checked has not moved.
    byId("basic").setAttribute("aria-label", "Basic plan");
    const tree = await watched.follow();

    expect(stops(watched.live.domResult())).toEqual(["Save"]);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("loses the stop when a radio it leaves out is checked", async () => {
    const watched = watch(SPLIT);
    byId("pro").removeAttribute("checked");
    await watched.follow();
    // No radio checked: Tab enters on the first, which the tree shows.
    expect(stops(watched.live.domResult())).toEqual(["Save", "Basic"]);

    byId("pro").click();
    const tree = await watched.follow();

    expect(wholeStops()).toEqual(["Save"]);
    expect(stops(watched.live.domResult())).toEqual(["Save"]);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("gains the stop when the kept radio is checked", async () => {
    const watched = watch(SPLIT);

    byId("basic").click();
    const tree = await watched.follow();

    expect(wholeStops()).toEqual(["Save", "Basic"]);
    expect(stops(watched.live.domResult())).toEqual(["Save", "Basic"]);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("gains the stop when the radio it leaves out leaves the group", async () => {
    const watched = watch(SPLIT);

    byId("pro").setAttribute("name", "tier");
    const tree = await watched.follow();

    expect(wholeStops()).toEqual(["Save", "Basic"]);
    expect(stops(watched.live.domResult())).toEqual(["Save", "Basic"]);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("follows a left-out radio that script unchecks, at the next change", async () => {
    const watched = watch(SPLIT);

    // No event and no mutation: nothing to hear until something else changes.
    (byId("pro") as HTMLInputElement).checked = false;
    byId("save").textContent = "Save changes";
    const tree = await watched.follow();

    expect(wholeStops()).toEqual(["Save changes", "Basic"]);
    expect(stops(watched.live.domResult())).toEqual(["Save changes", "Basic"]);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("follows a checked radio with an authored role that script changes", async () => {
    const watched = watch(
      `<input type="radio" name="r" id="a" aria-label="A" role="button"><input type="radio" name="r" id="b" aria-label="B" role="button" checked><button id="save">Save</button>`,
    );
    const names = () =>
      getTabSequence(watched.live.domResult()).map((n) => n.a11y.name);
    expect(names()).toEqual(["B", "Save"]);

    // No event and no mutation: nothing to hear until something else changes.
    (byId("a") as HTMLInputElement).checked = true;
    byId("save").textContent = "Save changes";
    await watched.follow();

    expect(names()).toEqual(["A", "Save changes"]);
    watched.stop();
  });

  it("gives no stop to a radio that joins the group outside", async () => {
    const watched = watch(SPLIT);
    byId("basic").remove();
    await watched.follow();

    byId("save").insertAdjacentHTML(
      "afterend",
      `<p><input type="radio" name="plan" id="team" aria-label="Team"></p>`,
    );
    const tree = await watched.follow();

    expect(stops(watched.live.domResult())).toEqual(["Save"]);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("splices a group that is whole on one side as before", async () => {
    const watched = watch(`
      <main>
        <input type="radio" name="size" id="small" aria-label="Small" checked>
        <input type="radio" name="size" id="large" aria-label="Large">
      </main>
      <aside id="dev-overlay">
        <input type="radio" name="plan" id="pro" aria-label="Pro" checked>
      </aside>`);
    const extract = vi.spyOn(watched.live, "extract");

    byId("large").setAttribute("aria-label", "Extra large");
    const tree = await watched.follow();

    expect(extract).not.toHaveBeenCalled();
    expect(tree.nodes).toEqual(watched.whole().nodes);
    // And a click in the overlay's own group is the overlay's business.
    byId("pro").click();
    await settle();
    expect(watched.changes).toEqual([]);
    watched.stop();
  });
});

describe("an owner that is left out, of an element that is not", () => {
  const OWNED = `
    <main><div role="listitem" id="item">Kept item</div></main>
    <aside id="dev-overlay">
      <div role="list" id="list" aria-owns="item"></div>
    </aside>`;

  const role = (tree: ExtractionResult): string | undefined =>
    [...tree.nodes.values()].find((node) => node.a11y.name === "Kept item")
      ?.a11y.role;

  it("reads the item again when the owner lets go of it", async () => {
    const watched = watch(OWNED);
    const owned = role(watched.live.extract());

    byId("list").removeAttribute("aria-owns");
    const tree = await watched.follow();

    expect(role(watched.whole())).not.toBe(owned);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("reads the item again when an owner in there takes it", async () => {
    const watched = watch(OWNED.replace(` aria-owns="item"`, ""));

    byId("list").setAttribute("aria-owns", "item");
    const tree = await watched.follow();

    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("reads the item again when its owner's role changes", async () => {
    const watched = watch(OWNED);

    byId("list").setAttribute("role", "group");
    const tree = await watched.follow();

    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });
});

describe("a popover that is left out, with a button for it that is not", () => {
  const INVOKED = `
    <main><button id="open" popovertarget="tips">Tips</button></main>
    <aside id="dev-overlay"><div id="tips" popover>Press ? for help</div></aside>`;

  const expanded = (tree: ExtractionResult): unknown =>
    [...tree.nodes.values()].find((node) => node.a11y.name === "Tips")?.a11y
      .states["expanded"];

  beforeEach(() => showPopover("#nothing"));

  it("drops the button's state when its target stops being a popover", async () => {
    const watched = watch(INVOKED);
    expect(expanded(watched.live.extract())).toBe(false);

    byId("tips").removeAttribute("popover");
    const tree = await watched.follow();

    expect(expanded(tree)).toBeUndefined();
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("gives the button a state when its target becomes a popover", async () => {
    const watched = watch(INVOKED.replace(" popover>", ">"));
    expect(expanded(watched.live.extract())).toBeUndefined();

    byId("tips").setAttribute("popover", "");
    const tree = await watched.follow();

    expect(expanded(tree)).toBe(false);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("drops the state when the target takes another id", async () => {
    const watched = watch(INVOKED);

    byId("tips").id = "hints";
    const tree = await watched.follow();

    expect(expanded(tree)).toBeUndefined();
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("stays quiet about a popover in there that no button outside names", async () => {
    const watched = watch(INVOKED.replace(` popovertarget="tips"`, ""));

    byId("tips").removeAttribute("popover");
    byId("tips").textContent = "Press / to search";
    await settle();

    expect(watched.changes).toEqual([]);
    watched.stop();
  });
});

describe("an image that is left out, with a map that is not", () => {
  const MAPPED = `
    <main><map name="plan" id="plan"><area id="hall" href="/hall" alt="Hall"></map></main>
    <aside id="dev-overlay"><img id="img" alt="Plan" src="p.png" usemap="#plan"></aside>`;

  it("drops the map's areas when the image stops using it", async () => {
    const watched = watch(MAPPED);
    expect(stops(watched.live.domResult())).toEqual(["Hall"]);

    byId("img").setAttribute("usemap", "#other");
    const tree = await watched.follow();

    expect(stops(watched.live.domResult())).toEqual([]);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("drops them when the image is hidden, and gives them back", async () => {
    const watched = watch(MAPPED);

    byId("dev-overlay").setAttribute("hidden", "");
    await watched.follow();
    expect(stops(watched.live.domResult())).toEqual([]);

    byId("dev-overlay").removeAttribute("hidden");
    const tree = await watched.follow();
    expect(stops(watched.live.domResult())).toEqual(["Hall"]);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });
});

describe("a form that is left out, with a control that is not", () => {
  it("reads the control again when the form takes its name", async () => {
    const watched = watch(`
      <main>
        <button id="save">Save</button>
        <input type="radio" name="size" form="order" aria-label="Small">
        <input type="radio" name="size" aria-label="Large">
      </main>
      <aside id="dev-overlay"><form id="order"></form></aside>`);
    // Two owners, so two groups and two stops.
    expect(stops(watched.live.domResult())).toEqual(["Save", "Small", "Large"]);

    byId("order").id = "draft";
    const tree = await watched.follow();

    expect(wholeStops()).toEqual(["Save", "Small"]);
    expect(stops(watched.live.domResult())).toEqual(["Save", "Small"]);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });
});

describe("a sensitive field that is left out, with a popup that is not", () => {
  const POPUP = `
    <main>
      <div role="listbox" id="codes" aria-label="Codes">
        <div role="option" id="one" aria-selected="true">1234</div>
        <div role="option" id="two">9876</div>
      </div>
    </main>
    <aside id="dev-overlay">
      <input id="field" role="combobox" aria-controls="codes" aria-label="Code">
    </aside>`;

  const chosen = (tree: ExtractionResult): unknown =>
    [...tree.nodes.values()].filter((node) => node.a11y.role === "option");

  it("withholds the choice as soon as the field holds a secret", async () => {
    const watched = watch(POPUP);
    const before = chosen(watched.live.extract());

    byId("field").setAttribute("autocomplete", "one-time-code");
    const tree = await watched.follow();

    expect(chosen(watched.whole())).not.toEqual(before);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });

  it("withholds it when such a field comes to control the popup", async () => {
    const watched = watch(
      POPUP.replace(` aria-controls="codes"`, ` autocomplete="one-time-code"`),
    );
    const before = chosen(watched.live.extract());

    byId("field").setAttribute("aria-controls", "codes");
    const tree = await watched.follow();

    expect(chosen(watched.whole())).not.toEqual(before);
    expect(tree.nodes).toEqual(watched.whole().nodes);
    watched.stop();
  });
});
