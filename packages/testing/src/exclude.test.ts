import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  boxedOutlineSnapshot,
  boxedTabSequenceSnapshot,
  boxedTreeSnapshot,
  registerA11yMatchers,
} from "./matchers.js";

import {
  A11yAssertionError,
  assertHeadingOrder,
  assertNoUnlabeledInteractive,
  collectFindings,
  extract,
  findByRole,
  flow,
  getOutline,
  getTabSequence,
  numberTabStops,
  outlineSnapshot,
  tabSequenceSnapshot,
  treeSnapshot,
} from "./index.js";

beforeAll(() => {
  registerA11yMatchers(expect);
});

afterEach(() => {
  document.body.innerHTML = "";
});

/**
 * A page in development, as issue #856 gives it: the app, and a dev overlay
 * beside it that isn't the page. `real-a11y outline` and `real-a11y tabs`
 * with `--exclude "#dev-overlay"` print `h1 Orders` and three stops for it.
 */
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

function page(html = PAGE): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

describe("the snapshots, with exclude", () => {
  it("gives the outline and the tab sequence the CLI gives", () => {
    expect(outlineSnapshot(page(), OUT)).toBe(
      "Excluded: #dev-overlay\n\nh1 Orders",
    );
    expect(numberTabStops(tabSequenceSnapshot(page(), OUT))).toBe(
      [
        "Excluded: #dev-overlay",
        "",
        '01. link "Home"',
        '02. button "New order"',
        '03. link "Privacy"',
      ].join("\n"),
    );
  });

  it("leaves the overlay out of the tree, and says so in the snapshot", () => {
    expect(boxedTreeSnapshot(page(), OUT)).toMatchInlineSnapshot(`
      Excluded: #dev-overlay

      banner
        link "Home"
      main
        heading "Orders" (level 1)
        button "New order"
      contentinfo
        link "Privacy"
    `);
  });

  it("boxes what the plain snapshots print, byte for byte", () => {
    const body = page();
    expect(boxedTreeSnapshot(body, OUT).text).toBe(treeSnapshot(body, OUT));
    expect(boxedOutlineSnapshot(body, OUT).text).toBe(
      outlineSnapshot(body, OUT),
    );
    expect(boxedTabSequenceSnapshot(body, OUT).text).toBe(
      tabSequenceSnapshot(body, OUT),
    );
  });

  it("shows a changed list in the snapshot, not only the rows that went with it", () => {
    const one = outlineSnapshot(page(), OUT);
    const two = outlineSnapshot(page(), { exclude: ["#dev-overlay", "h1"] });
    expect(two).toBe("Excluded: #dev-overlay\nExcluded: h1\n\n(no headings)");
    expect(two).not.toBe(one);
    // And one that matches nothing yet is in the list all the same.
    expect(outlineSnapshot(page(), { exclude: ["#not-mounted"] })).toBe(
      "Excluded: #not-mounted\n\nh1 Orders\n  h2 Mock responses",
    );
  });

  it("refuses a root inside what is left out, where it would print nothing", () => {
    page();
    const overlay = document.querySelector("#dev-overlay")!;
    expect(() => treeSnapshot(overlay, OUT)).toThrow(
      "serializeTree: the root element is inside what exclude leaves out, so there is nothing to read.",
    );
    expect(() => boxedTabSequenceSnapshot(overlay, OUT)).toThrow(
      /^serializeTabSequence: the root element is inside what exclude leaves out/,
    );
  });

  it("reads a tree with the list once, for every helper after", () => {
    const tree = extract(page(), "a11y", OUT);
    expect(tree.source?.exclude).toEqual([
      { selector: "#dev-overlay", elements: 1 },
    ]);
    expect(getOutline(tree).map((entry) => entry.name)).toEqual(["Orders"]);
    expect(findByRole(tree, "button", { name: "Switch variant" })).toBeNull();
    expect(outlineSnapshot(tree, OUT)).toBe(outlineSnapshot(page(), OUT));
    const dom = extract(page(), "dom", OUT);
    expect(getTabSequence(dom).map((node) => node.a11y.name)).toEqual([
      "Home",
      "New order",
      "Privacy",
    ]);
  });

  it("says what a tree was read without, whether the list is repeated or not", () => {
    const a11y = extract(page(), "a11y", OUT);
    const dom = extract(page(), "dom", OUT);
    expect(treeSnapshot(a11y)).toBe(treeSnapshot(page(), OUT));
    expect(outlineSnapshot(a11y)).toBe(outlineSnapshot(page(), OUT));
    expect(tabSequenceSnapshot(dom)).toBe(tabSequenceSnapshot(page(), OUT));
    expect(boxedTreeSnapshot(a11y).text).toBe(treeSnapshot(page(), OUT));
    // Other options are kept, and a tree read with no list has no header.
    expect(treeSnapshot(a11y, { states: false })).toMatch(
      /^Excluded: #dev-overlay\n\n/,
    );
    expect(treeSnapshot(extract(page(), "a11y"))).not.toContain("Excluded:");
    // A list that is passed must still be the tree's own.
    expect(() => treeSnapshot(a11y, { exclude: ["#app"] })).toThrow(
      /needs a tree read with the same list/,
    );
    expect(() => treeSnapshot(a11y, { exclude: [] })).toThrow(
      /needs a tree read with the same list/,
    );
  });
});

describe("the assertions, with exclude", () => {
  const broken = PAGE.replace("Switch variant", "").replace("<h2>", "<h4>");

  it("judge the page without the overlay", () => {
    expect(() => assertNoUnlabeledInteractive(page(broken))).toThrow(
      A11yAssertionError,
    );
    expect(() => assertNoUnlabeledInteractive(page(broken), OUT)).not.toThrow();
    expect(() => assertHeadingOrder(page(broken))).toThrow(A11yAssertionError);
    expect(() => assertHeadingOrder(page(broken), OUT)).not.toThrow();
    expect(collectFindings(page(broken), undefined, OUT)).toEqual([]);
  });

  it("still check the whole page: an excluded <h1> is a missing one", () => {
    expect(() => assertHeadingOrder(page(), { exclude: ["h1"] })).toThrow(
      /Missing <h1>/,
    );
  });
});

describe("the matchers, with exclude", () => {
  const broken = PAGE.replace("Switch variant", "")
    .replace("<h2>", "<h4>")
    .replace("</aside>", `<div role="dialog">x</div><main>2</main></aside>`);

  it("toHaveTabSequence lists the stops that are left", () => {
    const body = page();
    expect(body).toHaveTabSequence(
      ['link "Home"', 'button "New order"', 'link "Privacy"'],
      OUT,
    );
    expect(body).not.toHaveTabSequence(
      ['link "Home"', 'button "New order"', 'link "Privacy"'],
      { exclude: [] },
    );
  });

  it("the audit matchers judge the page without the overlay", () => {
    const body = page(broken);
    expect(body).not.toHaveNoUnlabeledInteractive();
    expect(body).toHaveNoUnlabeledInteractive(OUT);
    expect(body).not.toHaveValidHeadingOrder();
    expect(body).toHaveValidHeadingOrder(OUT);
    expect(body).not.toHaveLabeledDialogs();
    expect(body).toHaveLabeledDialogs(OUT);
    expect(body).not.toHaveValidLandmarks();
    expect(body).toHaveValidLandmarks(OUT);
    expect(body).toHaveUniqueInteractiveNames(OUT);
  });

  it("throw for a root inside what is left out, so .not can't pass on nothing", () => {
    page(broken);
    const overlay = document.querySelector("#dev-overlay")!;
    expect(() => expect(overlay).not.toHaveNoUnlabeledInteractive(OUT)).toThrow(
      /the root element is inside what exclude leaves out/,
    );
    expect(() => expect(overlay).not.toHaveTabSequence([], OUT)).toThrow(
      "toHaveTabSequence: the root element is inside what exclude leaves out, so there is nothing to read.",
    );
  });

  it("toBeValidA11yTree judges the page without the overlay", () => {
    // A role that isn't one: an ARIA error, and the overlay's alone.
    const body = page(
      PAGE.replace("</aside>", `<div role="video">Mocks</div></aside>`),
    );
    expect(body).not.toBeValidA11yTree();
    expect(body).toBeValidA11yTree(OUT);
    const overlay = document.querySelector("#dev-overlay")!;
    expect(() => expect(overlay).toBeValidA11yTree(OUT)).toThrow(
      "toBeValidA11yTree: the root element is inside what exclude leaves out, so there is nothing to read.",
    );
  });

  it("throw on a string that is not a selector", () => {
    expect(() =>
      expect(page()).not.toHaveTabSequence([], { exclude: ["!!"] }),
    ).toThrow('Invalid exclude: "!!".');
  });

  it("toMatchA11yContract reads a snapshot past what it says it left out", () => {
    const text = treeSnapshot(page(), OUT);
    expect(text).toMatchA11yContract(`
      main
        heading "Orders"
        button "New order"
    `);
    expect(text).not.toMatchA11yContract(`button "Switch variant"`);
  });
});

describe("flow, with exclude", () => {
  it("expectTree takes the list with treeSnapshot's other options", async () => {
    const body = page(`<main><button>Save</button></main>
      <aside id="dev-overlay"><button>Switch variant</button></aside>`);
    await flow(body).expectTree(
      'Excluded: #dev-overlay\n\nmain\n  button "Save"',
      OUT,
    );
  });
});
