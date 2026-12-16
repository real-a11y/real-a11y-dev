import { afterEach, describe, expect, it, vi } from "vitest";

import { getTabSequence } from "../query/tab-sequence.js";
import type { ExtractionResult } from "../types.js";

import { buildA11yTree } from "./a11y-extractor.js";
import { extractDomTree, type ExtractDomTreeOptions } from "./dom-extractor.js";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const PAGE = `
  <div id="app">
    <main><h1>Orders</h1><button>New order</button></main>
    <footer><a href="/privacy">Privacy</a></footer>
  </div>
  <aside id="dev-overlay" aria-label="Dev tools">
    <h2>Mock responses</h2>
    <button id="switch">Switch variant</button>
  </aside>`;

function read(
  html: string,
  exclude: readonly string[],
  { root = "body", ...options }: ExtractDomTreeOptions & { root?: string } = {},
): ExtractionResult {
  document.body.innerHTML = html;
  return extractDomTree(document.querySelector(root)!, { ...options, exclude });
}

/** Every named node of the a11y view, as `role name`. */
function rows(tree: ExtractionResult): string[] {
  const { nodes, rootId, focusedId, source } = tree;
  return [...buildA11yTree(nodes, rootId, focusedId, source).nodes.values()]
    .filter((node) => node.a11y.name)
    .map((node) => `${node.a11y.role} ${node.a11y.name}`);
}

const stops = (tree: ExtractionResult): string[] =>
  getTabSequence(tree).map((node) => node.a11y.name || node.a11y.role);

/** jsdom has no `:modal`: answer it for one element. */
function makeModal(selector: string): void {
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (
    this: Element,
    query: string,
  ) {
    return query === ":modal"
      ? matches.call(this, selector)
      : matches.call(this, query);
  });
}

describe("extractDomTree({ exclude })", () => {
  it("leaves out each match and everything under it", () => {
    const tree = read(PAGE, ["#dev-overlay"]);
    expect(rows(tree)).toEqual([
      "heading Orders",
      "button New order",
      "link Privacy",
    ]);
    expect(stops(tree)).toEqual(["New order", "Privacy"]);
    // No node left behind, and no id pointing at one that went.
    for (const node of tree.nodes.values()) {
      for (const child of node.childIds)
        expect(tree.nodes.has(child)).toBe(true);
    }
  });

  it("stamps each selector with how many elements it matched", () => {
    const tree = read(PAGE, ["button", "#nothing-here"]);
    expect(tree.source).toStrictEqual({
      producer: "dom",
      exclude: [
        { selector: "button", elements: 2 },
        { selector: "#nothing-here", elements: 0 },
      ],
    });
  });

  it("stamps nothing when nothing was asked to be left out", () => {
    expect(read(PAGE, []).source).toStrictEqual({ producer: "dom" });
  });

  it("takes matches inside one another once", () => {
    const tree = read(PAGE, ["#switch", "aside"]);
    expect(stops(tree)).toEqual(["New order", "Privacy"]);
  });

  it("throws on a string that is not a selector", () => {
    expect(() => read(PAGE, ["##"])).toThrow('Invalid exclude: "##".');
  });

  it("holds nothing when the root is inside what is left out", () => {
    const tree = read(PAGE, ["#app"], { root: "main" });
    expect(tree.nodes.size).toBe(0);
    expect(tree.rootId).toBe("");
  });

  it("keeps no focus on an element it left out", () => {
    document.body.innerHTML = PAGE;
    document.querySelector<HTMLElement>("#switch")!.focus();
    const whole = extractDomTree(document.body);
    expect(whole.focusedId).toBeDefined();
    const cut = extractDomTree(document.body, { exclude: ["aside"] });
    expect(cut).not.toHaveProperty("focusedId");
  });

  it("keeps a name computed from what it left out", () => {
    const tree = read(
      `<div id="labels"><span id="l">Amount due</span></div>
       <input aria-labelledby="l">`,
      ["#labels"],
    );
    expect(rows(tree)).toEqual(["textbox Amount due"]);
  });

  it("does not turn a scroller into a stop by leaving out the one it holds", () => {
    document.body.innerHTML = `<div id="s" style="overflow-y:auto">
        <div id="x"><button>in</button></div>
      </div>`;
    const scroller = document.querySelector("#s")!;
    Object.defineProperty(scroller, "scrollHeight", { value: 400 });
    Object.defineProperty(scroller, "clientHeight", { value: 40 });
    expect(stops(extractDomTree(document.body, { exclude: ["#x"] }))).toEqual(
      [],
    );
  });

  describe("with a radio group", () => {
    const group = (first: string, second: string) =>
      `<button>Before</button>
       <label id="a"><input type="radio" name="d" ${first}>Standard</label>
       <label id="b"><input type="radio" name="d" ${second}>Express</label>
       <input type="radio" name="other" aria-label="Other">`;

    it("has no stop in it when Tab enters on a radio it left out", () => {
      // Tab still goes to the checked radio on the page, or with none checked
      // to the first, so no other radio takes its place.
      expect(stops(read(group("checked", ""), ["#a"]))).toEqual([
        "Before",
        "Other",
      ]);
      expect(stops(read(group("", ""), ["#a"]))).toEqual(["Before", "Other"]);
    });

    it("reads the group's stop as the tab sequence does, tabindex and all", () => {
      const group = (a: number, b: number) =>
        `<input id="a" type="radio" name="d" aria-label="A" tabindex="${a}">
         <input id="b" type="radio" name="d" aria-label="B" tabindex="${b}">`;
      // A positive tabindex comes first, and a negative one is no stop.
      for (const html of [group(0, 1), group(-1, 0)]) {
        expect(stops(read(html, []))).toEqual(["B"]);
        expect(stops(read(html, ["#a"]))).toEqual(["B"]);
        expect(stops(read(html, ["#b"]))).toEqual([]);
      }
    });

    it("keeps the stop when another radio is what it left out", () => {
      expect(stops(read(group("checked", ""), ["#b"]))).toEqual([
        "Before",
        "Standard",
        "Other",
      ]);
      expect(stops(read(group("", "checked"), ["#a"]))).toEqual([
        "Before",
        "Express",
        "Other",
      ]);
    });
  });

  it("resolves selectors in the document, never inside a shadow root", () => {
    document.body.innerHTML = `<div id="host"></div><p class="x">light</p>`;
    const shadow = document
      .querySelector("#host")!
      .attachShadow({ mode: "open" });
    shadow.innerHTML = `<button class="x">in shadow</button>`;
    const tree = extractDomTree(document.body, { exclude: [".x"] });
    expect(stops(tree)).toEqual(["in shadow"]);
    expect(tree.source?.exclude).toEqual([{ selector: ".x", elements: 1 }]);
  });

  it("leaves out a shadow host with what its shadow root holds", () => {
    document.body.innerHTML = `<div id="host"><button>slotted</button></div>`;
    document.querySelector("#host")!.attachShadow({ mode: "open" }).innerHTML =
      `<button>own</button><slot></slot>`;
    const whole = extractDomTree(document.body);
    expect(stops(whole)).toEqual(["own", "slotted"]);
    expect(
      stops(extractDomTree(document.body, { exclude: ["#host"] })),
    ).toEqual([]);
  });

  describe("with an overlay outside the root", () => {
    const overlay = `<div id="root"><button>In root</button></div>
      <p>Beside</p>
      <div id="menu" role="menu"><button>Overlay</button></div>`;

    it("does not widen to the page for one it leaves out", () => {
      const widened = read(overlay, ["#nothing"], { root: "#root" });
      expect(stops(widened)).toEqual(["In root", "Overlay"]);
      const tree = read(overlay, ["#menu"], { root: "#root" });
      expect(tree.nodes.get(tree.rootId)?.dom?.attributes?.id).toBe("root");
    });
  });

  describe("with a modal dialog open", () => {
    const modal = `<main><h1>Page</h1></main>
      <div id="tools"><dialog open aria-label="Tools"><button>Close</button></dialog></div>`;

    it("holds nothing when the dialog is what it left out, and says why", () => {
      makeModal("dialog");
      for (const exclude of ["dialog", "#tools"]) {
        const tree = read(modal, [exclude]);
        // The page behind it is inert, so it doesn't come back in its place.
        expect(tree.nodes.size).toBe(0);
        expect(tree.source?.behindModal).toBe(true);
      }
    });

    it("reads the dialog as ever when something else is left out", () => {
      makeModal("dialog");
      const tree = read(modal, ["h1"]);
      expect(stops(tree)).toEqual(["Close"]);
      expect(tree.source).not.toHaveProperty("behindModal");
    });
  });

  it("is for a whole extraction: a partial one ignores it", () => {
    document.body.innerHTML = PAGE;
    const tree = extractDomTree(document.querySelector("aside")!, {
      nodes: new Map(),
      exclude: ["aside"],
    });
    expect(stops(tree)).toEqual(["Switch variant"]);
    expect(tree.source).toStrictEqual({ producer: "dom" });
  });
});
