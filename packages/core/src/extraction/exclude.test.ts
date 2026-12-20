import { afterEach, describe, expect, it, vi } from "vitest";

import { getTabSequence } from "../query/tab-sequence.js";
import type { ExtractionResult } from "../types.js";

import { buildA11yTree, extractA11yTree } from "./a11y-extractor.js";
import { extractDomTree, type ExtractDomTreeOptions } from "./dom-extractor.js";
import { isLeftOut, requireRootKept, requireSameExclude } from "./exclude.js";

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

    it("does not widen from a root it leaves out: that reads nothing", () => {
      const tree = read(overlay, ["#root"], { root: "#root" });
      expect(tree.nodes.size).toBe(0);
      expect(tree.rootId).toBe("");
      expect(tree.source?.exclude).toEqual([
        { selector: "#root", elements: 1 },
      ]);
    });

    it("does not widen from a root inside what it leaves out", () => {
      const inside = `<section id="shell">${overlay}</section>
        <div role="status">Saved</div>`;
      const tree = read(inside, ["#shell"], { root: "#root" });
      expect(tree.nodes.size).toBe(0);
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

  // A dialog the page marks modal itself: `aria-modal`, which hides nothing
  // on its own. Whether the page was hidden is the page's doing, and what is
  // left after a cut can read the other way.
  describe("with a dialog marked aria-modal", () => {
    const dialog = `<div id="dialog" role="dialog" aria-modal="true" aria-label="Cookies">
        <button>Accept</button>
      </div>`;
    const shown = `<div id="app"><main><h1>Page</h1></main></div>${dialog}`;
    const hidden = (how: string, page = "<main><h1>Page</h1></main>") =>
      `<div id="app" ${how}>${page}</div>${dialog}
       <aside id="tools"><button>Switch</button></aside>`;
    const behind = (html: string, exclude: string[], root?: string) =>
      read(html, exclude, { root }).source?.behindModal;

    it("says the page was not hidden when all of it beside the dialog went", () => {
      // What is left is the dialog alone, as a page hidden behind one reads.
      expect(behind(shown, ["#app"])).toBe(false);
      // Hidden or not, what was left out is not the page's to be missed.
      const html = hidden(`aria-hidden="true"`);
      expect(behind(html, ["#app", "#tools"])).toBe(false);
    });

    it("says nothing when the tree still shows which", () => {
      // The dialog went and the page is there, or part of the page stays.
      expect(behind(shown, ["#dialog"])).toBeUndefined();
      expect(behind(shown, ["h1"])).toBeUndefined();
      expect(behind(shown, ["#nothing"])).toBeUndefined();
    });

    it.each([`aria-hidden="true"`, "inert"])(
      "says the page was hidden when the dialog went, hidden by %s",
      (how) => {
        // What is left shows no dialog, and no page either.
        expect(behind(hidden(how), ["#dialog", "#tools"])).toBe(true);
      },
    );

    it.each([`aria-hidden="true"`, "inert"])(
      "says nothing when the dialog stays over a page hidden by %s",
      (how) => {
        // An overlay beside the dialog went. The hidden <h1> says a page is
        // behind it, which the dialog left in the tree says already.
        expect(behind(hidden(how), ["#tools"])).toBeUndefined();
      },
    );

    it.each([`aria-hidden="true"`, "inert"])(
      "says the page was not hidden when the page hidden by %s is what went",
      (how) => {
        // No overlay beside the dialog: its rows were the tree's only ones
        // before the cut too, and what they hid is not the page's any more.
        const html = `<div id="app" ${how}><main><h1>Page</h1></main></div>${dialog}`;
        expect(behind(html, ["#app"])).toBe(false);
        expect(behind(html, ["main"])).toBe(false);
        // With the dialog gone too, the rows show no dialog: nothing to say.
        expect(behind(html, ["#app", "#dialog"])).toBeUndefined();
        // Only its heading went: a <main> is still hidden behind the dialog.
        expect(behind(html, ["h1"])).toBeUndefined();
        expect(behind(html, ["h1", "#dialog"])).toBe(true);
      },
    );

    it("reads a page that hides neither as it does with no list", () => {
      // The dialog is all the tree shows, and what went hid no <h1> or
      // <main>: a page behind the dialog, for all anyone can tell.
      for (const gone of [
        `<div id="gone" aria-hidden="true"><p>Loading</p></div>`,
        `<div id="gone" hidden></div>`,
      ]) {
        expect(behind(gone + dialog, ["#gone"])).toBeUndefined();
        expect(behind(gone + dialog, ["#gone", "#dialog"])).toBe(true);
      }
    });

    it("keeps a page behind a showModal() dialog in a shadow root hidden", () => {
      // The read moves to a modal dialog it finds, and finds none inside a
      // shadow root: that one is a row of the page's own tree.
      const behindShadowed = (how: string, exclude: string[]) => {
        document.body.innerHTML = `<div id="app" ${how}><main><h1>Page</h1></main></div>
          <div id="host"></div>`;
        document
          .querySelector("#host")!
          .attachShadow({ mode: "open" }).innerHTML =
          `<dialog open aria-modal="true" aria-label="Edit"><button>Save</button></dialog>`;
        return extractDomTree(document.body, { exclude }).source?.behindModal;
      };
      // Marked by the page alone, what it hid is what went.
      expect(behindShadowed("inert", ["#app"])).toBe(false);
      expect(behindShadowed("", ["#app"])).toBe(false);
      // Opened with showModal(), it hides the page with no mark on it.
      makeModal("dialog");
      expect(behindShadowed("inert", ["#app"])).toBeUndefined();
      expect(behindShadowed("inert", ["main"])).toBeUndefined();
      expect(behindShadowed("", ["#app"])).toBeUndefined();
      // The dialog went with its host: the page it took is not there to check.
      expect(behindShadowed("", ["#app", "#host"])).toBe(true);
    });

    it("reads a heading's level and a landmark's role from its markup", () => {
      const page = `<div role="main"><h2 aria-level="1">Page</h2></div>`;
      const html = hidden("inert", page);
      expect(behind(html, ["#dialog", "#tools"])).toBe(true);
      // An <h1> given another role is no heading, and a <main> none is no main.
      const neither = `<main role="none"><h1 role="tab">Page</h1></main>`;
      expect(behind(hidden("inert", neither), ["#tools"])).toBe(false);
    });

    it("reads a presentational role as the tree does: not where it is void", () => {
      // A tabindex or a global ARIA attribute voids `role="none"`, so the
      // element is the heading or the landmark its tag makes it.
      const exclude = ["#dialog", "#tools"];
      const heading = `<h1 role="none" tabindex="0">Page</h1>`;
      expect(behind(hidden("inert", heading), exclude)).toBe(true);
      const landmark = `<main role="presentation" aria-live="polite"></main>`;
      expect(behind(hidden("inert", landmark), exclude)).toBe(true);
    });

    it("does not count one that no slot takes, in a shadow host", () => {
      document.body.innerHTML = `<div id="app" inert><div id="host"><h1>Unslotted</h1></div></div>
        ${dialog}<aside id="tools"><button>Switch</button></aside>`;
      document
        .querySelector("#host")!
        .attachShadow({ mode: "open" }).innerHTML = `<p>Shadow</p>`;
      const tree = extractDomTree(document.body, { exclude: ["#tools"] });
      expect(tree.source?.behindModal).toBe(false);
    });

    it("says the page was not hidden when no <h1> or <main> was", () => {
      // The overlay was all the page showed beside the dialog, and what is
      // hidden holds nothing a page is missed by.
      const html = hidden(`aria-hidden="true"`, "<p>Loading</p>");
      expect(behind(html, ["#tools"])).toBe(false);
    });

    it("does not count an <h1> hidden inside the dialog as the page's", () => {
      const html = `<div id="dialog" role="dialog" aria-modal="true" aria-label="Edit">
          <div aria-hidden="true"><h1>Old title</h1></div><button>Save</button>
        </div>
        <aside id="tools"><button>Switch</button></aside>`;
      expect(behind(html, ["#tools"])).toBe(false);
    });

    it("says nothing of a tree read from one element", () => {
      const html = `<div id="shell">${shown}</div>`;
      expect(behind(html, ["#app"], "#shell")).toBeUndefined();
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

describe("isLeftOut", () => {
  const at = (selector: string) => document.querySelector(selector)!;

  it("is true of what a selector names, and of all inside it", () => {
    document.body.innerHTML = PAGE;
    expect(isLeftOut(at("aside"), ["#dev-overlay"])).toBe(true);
    expect(isLeftOut(at("#switch"), ["main", "#dev-overlay"])).toBe(true);
    expect(isLeftOut(at("main"), ["#dev-overlay"])).toBe(false);
    expect(isLeftOut(at("main"), [])).toBe(false);
    expect(isLeftOut(at("main"))).toBe(false);
  });

  it("is false of the page itself, which a list can empty but not hold", () => {
    document.body.innerHTML = PAGE;
    expect(isLeftOut(document.body, ["body"])).toBe(false);
    expect(isLeftOut(document.documentElement, ["html"])).toBe(false);
  });

  it("reaches through a shadow root to its host", () => {
    document.body.innerHTML = `<div id="host"></div>`;
    const shadow = at("#host").attachShadow({ mode: "open" });
    shadow.innerHTML = `<button>In shadow</button>`;
    expect(isLeftOut(shadow.querySelector("button")!, ["#host"])).toBe(true);
  });

  it("throws on a string that is not a selector", () => {
    document.body.innerHTML = PAGE;
    expect(() => isLeftOut(at("main"), ["!!"])).toThrow(
      'Invalid exclude: "!!".',
    );
  });
});

describe("requireRootKept", () => {
  it("refuses a root inside what is left out, naming the helper", () => {
    document.body.innerHTML = PAGE;
    const root = document.querySelector("#switch")!;
    expect(() => requireRootKept("treeSnapshot", root, ["aside"])).toThrow(
      new TypeError(
        "treeSnapshot: the root element is inside what exclude leaves out, so there is nothing to read.",
      ),
    );
    expect(() => requireRootKept("treeSnapshot", root, ["main"])).not.toThrow();
    expect(() =>
      requireRootKept("treeSnapshot", root, undefined),
    ).not.toThrow();
  });
});

describe("requireSameExclude", () => {
  const refusal = new TypeError(
    "outlineSnapshot: { exclude } needs a tree read with the same list. " +
      "Pass the DOM root instead, or extract with { exclude }.",
  );
  const check = (tree: ExtractionResult, exclude?: string[]) => () =>
    requireSameExclude("outlineSnapshot", tree, exclude);

  it("takes a tree read with the same list, in the same order", () => {
    const tree = read(PAGE, ["#dev-overlay", "footer"]);
    expect(check(tree, ["#dev-overlay", "footer"])).not.toThrow();
    // No list asked for: the tree is used as it came.
    expect(check(tree)).not.toThrow();
  });

  it("refuses a tree read with another list, or with none", () => {
    const tree = read(PAGE, ["#dev-overlay", "footer"]);
    expect(check(tree, ["footer", "#dev-overlay"])).toThrow(refusal);
    expect(check(tree, ["#dev-overlay"])).toThrow(refusal);
    expect(check(tree, [])).toThrow(refusal);
    expect(check(read(PAGE, []), ["footer"])).toThrow(refusal);
  });

  it("takes an empty list for a tree read with none", () => {
    expect(check(read(PAGE, []), [])).not.toThrow();
  });
});

describe("extractA11yTree({ exclude })", () => {
  it("leaves the same out as the DOM view it is built from", () => {
    document.body.innerHTML = PAGE;
    const tree = extractA11yTree(document.body, { exclude: ["#dev-overlay"] });
    const names = [...tree.nodes.values()].map((node) => node.a11y.name);
    expect(names).toContain("New order");
    expect(names).not.toContain("Switch variant");
    expect(tree.source?.exclude).toEqual([
      { selector: "#dev-overlay", elements: 1 },
    ]);
  });
});
