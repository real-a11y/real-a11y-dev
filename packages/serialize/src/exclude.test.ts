import { extractA11yTree, extractDomTree } from "@real-a11y-dev/core";
import { afterEach, describe, expect, it } from "vitest";

import { splitExcluded } from "./excluded-header.js";

import {
  extract,
  numberTabStops,
  serializeOutline,
  serializeTabSequence,
  serializeTree,
} from "./index.js";

afterEach(() => {
  document.body.innerHTML = "";
});

/** A page in development: the app, and a dev overlay that isn't the page. */
const PAGE = `
  <div id="app">
    <header><a href="/">Home</a></header>
    <main><h1>Orders</h1><button type="button">New order</button></main>
    <footer><a href="/privacy">Privacy</a></footer>
  </div>
  <aside id="dev-overlay" aria-label="Dev tools">
    <h2>Mock responses</h2>
    <button type="button">Switch variant</button>
  </aside>`;

const OUT = { exclude: ["#dev-overlay"] };
const SAID = "Excluded: #dev-overlay\n\n";

function page(): HTMLElement {
  document.body.innerHTML = PAGE;
  return document.body;
}

describe("the three views, with exclude", () => {
  it("leaves the overlay out of the outline, and says so", () => {
    expect(serializeOutline(page())).toBe("h1 Orders\n  h2 Mock responses");
    expect(serializeOutline(page(), OUT)).toBe(`${SAID}h1 Orders`);
  });

  it("lists the stops that are left, with no gap where one went", () => {
    const stops = serializeTabSequence(page(), OUT);
    expect(stops).toBe(
      `${SAID}link "Home"\nbutton "New order"\nlink "Privacy"`,
    );
    expect(numberTabStops(stops)).toBe(
      `${SAID}01. link "Home"\n02. button "New order"\n03. link "Privacy"`,
    );
  });

  it("leaves the overlay's rows out of the tree, in either mode", () => {
    const tree = serializeTree(page(), OUT);
    expect(tree.startsWith(SAID)).toBe(true);
    expect(tree).toContain('button "New order"');
    expect(tree).not.toMatch(/Dev tools|Switch variant|Mock responses/);
    const dom = serializeTree(page(), { ...OUT, mode: "dom" });
    expect(dom.startsWith(SAID)).toBe(true);
    expect(dom).not.toMatch(/Switch variant/);
  });

  it("names each selector on its own line, in the order given", () => {
    const out = serializeOutline(page(), {
      exclude: ["footer", "#nope", "h2"],
    });
    // One that matched nothing is named all the same: the list is what was
    // asked for, and an overlay that isn't mounted yet is no error.
    expect(out).toBe(
      "Excluded: footer\nExcluded: #nope\nExcluded: h2\n\nh1 Orders",
    );
  });

  it("prints no header for an empty list", () => {
    expect(serializeOutline(page(), { exclude: [] })).toBe(
      serializeOutline(page()),
    );
  });

  it("keeps a header to one line each, whatever the selector holds", () => {
    const out = serializeOutline(page(), {
      exclude: ["#dev-overlay,\n  footer"],
    });
    expect(out).toBe("Excluded: #dev-overlay, footer\n\nh1 Orders");
  });

  it("says so when nothing is left to show", () => {
    const all = { exclude: ["body > *"] };
    expect(serializeTree(page(), all)).toBe("Excluded: body > *\n\n");
    expect(serializeOutline(page(), all)).toBe(
      "Excluded: body > *\n\n(no headings)",
    );
    const stops = serializeTabSequence(page(), all);
    expect(stops).toBe("Excluded: body > *\n\n(nothing focusable)");
    expect(numberTabStops(stops)).toBe(stops);
  });

  it("keeps a name computed from what it left out", () => {
    document.body.innerHTML = `<button aria-labelledby="label">x</button>
      <div id="tip"><span id="label">Save draft</span></div>`;
    expect(serializeTree(document.body, { exclude: ["#tip"] })).toBe(
      'Excluded: #tip\n\nbutton "Save draft"',
    );
  });
});

describe("what exclude refuses", () => {
  it("throws on a string that is not a selector", () => {
    expect(() => serializeTree(page(), { exclude: ["!!"] })).toThrow(
      'Invalid exclude: "!!".',
    );
  });

  it.each([
    ["serializeTree", serializeTree],
    ["serializeOutline", serializeOutline],
    ["serializeTabSequence", serializeTabSequence],
  ] as const)("%s refuses a root inside what is left out", (fn, serialize) => {
    page();
    const inside = document.querySelector("#dev-overlay button")!;
    const refusal = new TypeError(
      `${fn}: the root element is inside what exclude leaves out, so there is nothing to read.`,
    );
    expect(() => serialize(inside, OUT)).toThrow(refusal);
    expect(() =>
      serialize(document.querySelector("#dev-overlay")!, OUT),
    ).toThrow(refusal);
    // The page itself is never inside the list, which can only empty it.
    expect(() => serialize(document.body, { exclude: ["body"] })).not.toThrow();
  });

  it("takes a tree read with the same list, and refuses any other", () => {
    const read = extractA11yTree(page(), OUT);
    expect(serializeOutline(read, OUT)).toBe(`${SAID}h1 Orders`);
    // No list asked for: the tree prints as it came, with no header.
    expect(serializeOutline(read)).toBe("h1 Orders");
    const refusal = new TypeError(
      "serializeOutline: { exclude } needs a tree read with the same list. " +
        "Pass the DOM root instead, or extract with { exclude }.",
    );
    expect(() => serializeOutline(read, { exclude: ["footer"] })).toThrow(
      refusal,
    );
    expect(() => serializeOutline(extractA11yTree(page()), OUT)).toThrow(
      refusal,
    );
  });
});

describe("extract(root, mode, { exclude })", () => {
  it("stamps what went on the tree, in either view", () => {
    for (const mode of ["a11y", "dom"] as const) {
      const tree = extract(page(), mode, OUT);
      expect(tree.source?.exclude).toEqual([
        { selector: "#dev-overlay", elements: 1 },
      ]);
    }
    expect(extract(page()).source).not.toHaveProperty("exclude");
  });

  it("reads as extractDomTree does for the DOM view", () => {
    const names = (tree: { nodes: Map<string, { a11y: { name: string } }> }) =>
      [...tree.nodes.values()].map((node) => node.a11y.name);
    expect(names(extract(page(), "dom", OUT))).toEqual(
      names(extractDomTree(page(), OUT)),
    );
  });

  it("refuses a root inside what is left out", () => {
    page();
    expect(() =>
      extract(document.querySelector("#dev-overlay")!, "a11y", OUT),
    ).toThrow(
      "extract: the root element is inside what exclude leaves out, so there is nothing to read.",
    );
  });
});

describe("splitExcluded", () => {
  it("parts a snapshot into its header and its view", () => {
    const stops = serializeTabSequence(page(), OUT);
    expect(splitExcluded(stops)).toEqual({
      header: SAID,
      view: serializeTabSequence(extract(page(), "dom", OUT)),
    });
  });

  it("gives a snapshot with no header back whole", () => {
    for (const text of ["", "h1 Orders", 'button "Excluded: x"\n\nlink "a"']) {
      expect(splitExcluded(text)).toEqual({ header: "", view: text });
    }
  });

  it("parts a header from an empty view", () => {
    expect(splitExcluded("Excluded: body > *\n\n")).toEqual({
      header: "Excluded: body > *\n\n",
      view: "",
    });
  });
});
