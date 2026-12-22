import { describe, it, expect, beforeEach, afterEach } from "vitest";

import { extractA11yTree } from "../extraction/a11y-extractor.js";
import { extractDomTree } from "../extraction/dom-extractor.js";
import { resetIdCounter } from "../utils/id-generator.js";

import { diffTrees } from "./diff.js";
import { findByRole, findAllByRole } from "./find-by-role.js";
import { linearize } from "./linearize.js";
import { getOutline } from "./outline.js";
import { getTabSequence, isGhostStop } from "./tab-sequence.js";

beforeEach(() => {
  resetIdCounter();
});

function createPage(html: string): Element {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
}

describe("findByRole", () => {
  it("finds the first node with a matching role in document order", () => {
    const root = createPage(`
      <button>First</button>
      <button>Second</button>
    `);
    const tree = extractDomTree(root);
    const button = findByRole(tree, "button");
    expect(button?.a11y.name).toBe("First");
  });

  it("filters by accessible name (string = exact, case-insensitive)", () => {
    const root = createPage(`
      <button>Save</button>
      <button>Save changes</button>
    `);
    const tree = extractDomTree(root);
    expect(findByRole(tree, "button", { name: "save" })?.a11y.name).toBe(
      "Save",
    );
    expect(
      findByRole(tree, "button", { name: "SAVE CHANGES" })?.a11y.name,
    ).toBe("Save changes");
  });

  it("filters by accessible name (RegExp)", () => {
    const root = createPage(`
      <button>Save</button>
      <button>Save changes</button>
    `);
    const tree = extractDomTree(root);
    const match = findByRole(tree, "button", { name: /changes/i });
    expect(match?.a11y.name).toBe("Save changes");
  });

  it("filters headings by level", () => {
    const root = createPage(`
      <h1>Top</h1>
      <h2>Section A</h2>
      <h2>Section B</h2>
      <h3>Sub</h3>
    `);
    const tree = extractDomTree(root);
    const h2s = findAllByRole(tree, "heading", { level: 2 });
    expect(h2s.map((h) => h.a11y.name)).toEqual(["Section A", "Section B"]);
  });

  it("filters by aria state (checked)", () => {
    const root = createPage(`
      <input type="checkbox" aria-label="a" />
      <input type="checkbox" checked aria-label="b" />
    `);
    const tree = extractDomTree(root);
    const checked = findAllByRole(tree, "checkbox", { checked: true });
    expect(checked.map((n) => n.a11y.name)).toEqual(["b"]);
  });

  it("filters native checkboxes by unchecked and mixed", () => {
    const root = createPage(`
      <input type="checkbox" aria-label="a" />
      <input type="checkbox" checked aria-label="b" />
      <input type="checkbox" checked aria-label="c" />
      <div role="checkbox" aria-checked="mixed" tabindex="0">d</div>
    `);
    (root.querySelector('[aria-label="c"]') as HTMLInputElement).indeterminate =
      true;
    const tree = extractDomTree(root);
    const names = (checked: boolean | "mixed") =>
      findAllByRole(tree, "checkbox", { checked }).map((n) => n.a11y.name);
    expect(names(false)).toEqual(["a"]);
    expect(names(true)).toEqual(["b"]);
    expect(names("mixed")).toEqual(["c", "d"]);
  });

  it("filters popover invokers by their popover's state, not aria-expanded", () => {
    // Connected: an invoker finds its popover by id in its own tree.
    document.body.innerHTML = `
      <button popovertarget="menu">a</button>
      <button popovertarget="menu" aria-expanded="true">b</button>
      <button aria-expanded="true">c</button>
      <div id="menu" popover>x</div>
    `;
    try {
      const tree = extractDomTree(document.body);
      const names = (expanded: boolean) =>
        findAllByRole(tree, "button", { expanded }).map((n) => n.a11y.name);
      expect(names(false)).toEqual(["a", "b"]);
      expect(names(true)).toEqual(["c"]);
    } finally {
      document.body.innerHTML = "";
    }
  });

  it("filters by selected, pressed and disabled, and ANDs them with the name", () => {
    const root = createPage(`
      <div role="tab" aria-selected="true" tabindex="0">on</div>
      <div role="tab" aria-selected="false" tabindex="0">off</div>
      <button aria-pressed="true">p1</button>
      <button aria-pressed="mixed">p2</button>
      <button aria-pressed="false">p3</button>
      <button disabled>d1</button>
      <button>d2</button>
    `);
    const tree = extractDomTree(root);
    const names = (
      role: string,
      options: Parameters<typeof findAllByRole>[2],
    ) => findAllByRole(tree, role, options).map((n) => n.a11y.name);
    expect(names("tab", { selected: true })).toEqual(["on"]);
    expect(names("tab", { selected: false })).toEqual(["off"]);
    expect(names("button", { pressed: true })).toEqual(["p1"]);
    expect(names("button", { pressed: "mixed" })).toEqual(["p2"]);
    expect(names("button", { pressed: false })).toEqual(["p3"]);
    expect(names("button", { disabled: true })).toEqual(["d1"]);
    expect(names("button", { disabled: true, name: "d2" })).toEqual([]);
    expect(names("button", { disabled: true, name: /^d/ })).toEqual(["d1"]);
  });

  it("returns null when nothing matches", () => {
    const root = createPage(`<p>No buttons here</p>`);
    const tree = extractDomTree(root);
    expect(findByRole(tree, "button")).toBeNull();
  });
});

describe("linearize", () => {
  it("returns nodes in pre-order", () => {
    const root = createPage(`
      <main>
        <h1>Title</h1>
        <p>Body</p>
      </main>
    `);
    const tree = extractDomTree(root);
    const order = linearize(tree).map((n) => n.a11y.role);
    // root (generic) → main → heading → paragraph
    expect(order).toContain("main");
    const mainIdx = order.indexOf("main");
    const headingIdx = order.indexOf("heading");
    const paragraphIdx = order.indexOf("paragraph");
    expect(mainIdx).toBeLessThan(headingIdx);
    expect(headingIdx).toBeLessThan(paragraphIdx);
  });
});

describe("getOutline", () => {
  it("returns headings in document order with their levels", () => {
    const root = createPage(`
      <h1>Top</h1>
      <h2>A</h2>
      <h3>A.1</h3>
      <h2>B</h2>
    `);
    const tree = extractDomTree(root);
    expect(getOutline(tree)).toEqual([
      expect.objectContaining({ level: 1, name: "Top" }),
      expect.objectContaining({ level: 2, name: "A" }),
      expect.objectContaining({ level: 3, name: "A.1" }),
      expect.objectContaining({ level: 2, name: "B" }),
    ]);
  });

  it("respects aria-level for role=heading", () => {
    const root = createPage(`
      <div role="heading" aria-level="2">Custom</div>
    `);
    const tree = extractDomTree(root);
    const [entry] = getOutline(tree);
    expect(entry).toEqual(
      expect.objectContaining({ level: 2, name: "Custom" }),
    );
  });
});

// The visually-hidden ("sr-only") pattern: clipped to 1px and positioned out
// of flow, but read by every screen reader. The extractor flags it
// `dom.isHidden` (it is not visible) while keeping it `a11y.isExposedToAT`.
// Queries follow what AT reads, so they keep it; content hidden from AT too
// (`visibility: hidden`, `aria-hidden`) stays out.
describe("screen-reader-only content", () => {
  const SR_ONLY =
    "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)";

  function attached(html: string) {
    const root = createPage(html);
    document.body.appendChild(root);
    return {
      tree: extractDomTree(root),
      [Symbol.dispose]: () => root.remove(),
    };
  }

  it("is flagged visually hidden but exposed to AT", () => {
    using page = attached(`<h2 style="${SR_ONLY}">Navigation Menu</h2>`);
    const h2 = findAllByRole(page.tree, "heading", { includeHidden: true })[0];
    expect(h2?.dom?.isHidden).toBe(true);
    expect(h2?.a11y.isExposedToAT).toBe(true);
  });

  it("stays in the heading outline", () => {
    using page = attached(`
      <h2 style="${SR_ONLY}">Navigation Menu</h2>
      <h1>Title</h1>
    `);
    expect(getOutline(page.tree).map((e) => e.name)).toEqual([
      "Navigation Menu",
      "Title",
    ]);
  });

  it("is found by findByRole and kept by linearize", () => {
    using page = attached(`<h1 style="${SR_ONLY}">Only heading</h1>`);
    expect(findByRole(page.tree, "heading")?.a11y.name).toBe("Only heading");
    expect(
      linearize(page.tree).some((n) => n.a11y.name === "Only heading"),
    ).toBe(true);
  });

  // The DOM view keeps an aria-hidden subtree and records exposure per
  // element, so a heading inside one still reads `isExposedToAT: true`. No
  // descendant can escape an aria-hidden ancestor, so the walk inherits it.
  it("leaves out an sr-only heading inside an aria-hidden ancestor", () => {
    using page = attached(`
      <div aria-hidden="true"><h2 style="${SR_ONLY}">Private</h2></div>
      <h2>Shown</h2>
    `);
    expect(getOutline(page.tree).map((e) => e.name)).toEqual(["Shown"]);
  });

  // A heading outline is what AT navigates by, so on a DOM-view tree (which
  // keeps aria-hidden subtrees) it leaves out headings AT can't reach, even
  // visible ones.
  it("leaves AT-hidden headings out of the outline of a DOM-view tree", () => {
    using page = attached(`
      <h2 aria-hidden="true">Decorative</h2>
      <div aria-hidden="true"><h2>Behind a modal</h2></div>
      <h2>Shown</h2>
    `);
    expect(getOutline(page.tree).map((e) => e.name)).toEqual(["Shown"]);
  });

  it("does not find an aria-hidden heading by default", () => {
    using page = attached(
      `<h2 aria-hidden="true">Decorative</h2><h2>Shown</h2>`,
    );
    expect(findAllByRole(page.tree, "heading").map((n) => n.a11y.name)).toEqual(
      ["Shown"],
    );
    expect(findByRole(page.tree, "heading")?.a11y.name).toBe("Shown");
  });

  it("does not find a visible heading inside an aria-hidden ancestor", () => {
    using page = attached(`
      <div aria-hidden="true"><h2>Behind a modal</h2></div>
      <h2>Shown</h2>
    `);
    expect(findAllByRole(page.tree, "heading").map((n) => n.a11y.name)).toEqual(
      ["Shown"],
    );
    expect(
      findAllByRole(page.tree, "heading", { includeHidden: true }).map(
        (n) => n.a11y.name,
      ),
    ).toEqual(["Behind a modal", "Shown"]);
  });

  // Chromium 151 hides for any aria-hidden value but `false`, empty or
  // `undefined`, in any case, and so its descendants too.
  it("reads an aria-hidden ancestor's value the way Chromium does", () => {
    using page = attached(`
      <div aria-hidden="TRUE"><h2>Upper</h2></div>
      <div aria-hidden="yes"><h2>Other value</h2></div>
      <div aria-hidden="FALSE"><h2>False</h2></div>
      <div aria-hidden=""><h2>Empty</h2></div>
    `);
    expect(findAllByRole(page.tree, "heading").map((n) => n.a11y.name)).toEqual(
      ["False", "Empty"],
    );
    expect(getOutline(page.tree).map((e) => e.name)).toEqual([
      "False",
      "Empty",
    ]);
  });

  it("still leaves out visibility:hidden and aria-hidden headings", () => {
    using page = attached(`
      <h2 style="visibility:hidden">Invisible</h2>
      <h2 aria-hidden="true" style="${SR_ONLY}">Hidden from AT</h2>
      <h2>Shown</h2>
    `);
    expect(getOutline(page.tree).map((e) => e.name)).toEqual(["Shown"]);
    expect(
      findAllByRole(page.tree, "heading", { includeHidden: true }).map(
        (n) => n.a11y.name,
      ),
    ).toEqual(["Invisible", "Hidden from AT", "Shown"]);
  });
});

describe("getTabSequence", () => {
  it("lists an iframe once, where Tab enters it", () => {
    const root = createPage(`
      <a href="/" data-t="a1">a1</a><iframe srcdoc="<button>in</button>" title="f"></iframe><video controls></video><a href="/">a2</a>
    `);
    const tree = extractA11yTree(root);
    const seq = getTabSequence(tree).map(
      (n) => `${n.a11y.role} ${n.a11y.name}`,
    );
    expect(seq).toEqual(["link a1", "group f", "video ", "link a2"]);
  });

  it("drops a frame with a negative tabindex from the sequence", () => {
    const root = createPage(
      `<button>before</button><iframe tabindex="-1" title="f"></iframe><button>after</button>`,
    );
    const tree = extractA11yTree(root);
    expect(getTabSequence(tree).map((n) => n.a11y.name)).toEqual([
      "before",
      "after",
    ]);
  });

  describe("in a merged tree, where a frame's own stops hang under its iframe", () => {
    function merged(withStop: boolean) {
      const tree = extractDomTree(
        createPage(
          `<button>before</button><iframe title="f"></iframe><button>after</button>`,
        ),
      );
      const frame = [...tree.nodes.values()].find(
        (n) => n.dom?.tagName === "iframe",
      )!;
      if (withStop) {
        const inner = extractDomTree(createPage(`<button>in</button>`));
        const button = [...inner.nodes.values()].find(
          (n) => n.a11y.role === "button",
        )!;
        tree.nodes.set(button.id, { ...button, parentId: frame.id });
        frame.childIds.push(button.id);
      }
      return tree;
    }

    it("lists the frame's stop and not the iframe", () => {
      expect(getTabSequence(merged(true)).map((n) => n.a11y.name)).toEqual([
        "before",
        "in",
        "after",
      ]);
    });

    it("lists only the inner frame when it is the outer frame's one stop", () => {
      const tree = merged(false);
      const outer = [...tree.nodes.values()].find(
        (n) => n.dom?.tagName === "iframe",
      )!;
      const inner = { ...outer, id: "inner", parentId: outer.id, childIds: [] };
      inner.a11y = { ...outer.a11y, name: "inner" };
      tree.nodes.set("inner", inner);
      outer.childIds.push("inner");
      expect(getTabSequence(tree).map((n) => n.a11y.name)).toEqual([
        "before",
        "inner",
        "after",
      ]);
    });

    it("lists the iframe when its frame contributed no stop", () => {
      expect(getTabSequence(merged(false)).map((n) => n.a11y.name)).toEqual([
        "before",
        "f",
        "after",
      ]);
    });
  });

  it("places positive tabindexes first, in ascending order", () => {
    const root = createPage(`
      <button>Zero</button>
      <button tabindex="2">Second</button>
      <button tabindex="1">First</button>
    `);
    const tree = extractDomTree(root);
    const names = getTabSequence(tree).map((n) => n.a11y.name);
    expect(names).toEqual(["First", "Second", "Zero"]);
  });

  it("withholds a stop that says which choice a sensitive field holds", () => {
    // A roving-tabindex list box's one stop is its chosen option.
    const root = createPage(`
      <input role="combobox" aria-label="Month" autocomplete="cc-exp-month" aria-expanded="true" aria-controls="lb">
      <ul role="listbox" id="lb" aria-label="Months">
        <li role="option" tabindex="-1">01</li>
        <li role="option" tabindex="0" aria-selected="true" title="March" aria-label="March 03" id="m03" aria-posinset="3" aria-setsize="12" aria-roledescription="spring month">03</li>
      </ul>
      <ul role="listbox" aria-label="Colors"><li role="option" tabindex="0">Red</li></ul>
    `);
    const tree = extractDomTree(root);
    const seq = getTabSequence(tree);
    expect(seq.map((n) => [n.a11y.role, n.a11y.name])).toEqual([
      ["combobox", "Month"],
      ["option", "[redacted]"],
      ["option", "Red"],
    ]);
    // Nothing left to tell it by, so a search over the stops can't find it.
    const stop = seq[1]!;
    expect(stop.a11y.description).toBe("");
    expect(stop.dom?.textContent).toBeNull();
    expect(stop.dom?.descendantText).toBe("");
    // Nor where it stands in its list, which says which one it is.
    expect(tree.nodes.get(stop.id)?.a11y.properties).toMatchObject({
      posinset: "3",
      setsize: "12",
    });
    expect(stop.a11y.properties).toEqual({});
    // Nor an attribute that names it: only its place in the page's order stays.
    expect(stop.dom?.attributes).toEqual({ tabindex: "0", role: "option" });
    // A copy, with the same id to act on: the tree keeps its name.
    expect(tree.nodes.get(stop.id)?.a11y.name).toBe("March 03");
    expect(stop).not.toBe(tree.nodes.get(stop.id));
  });

  it("drops a withheld stop's value, which can say the choice too", () => {
    const root = createPage(`
      <input autocomplete="cc-exp" aria-label="Expiry" aria-controls="dlg">
      <div role="dialog" id="dlg" aria-label="Pick">
        <div role="grid" aria-label="Years"><div role="row"><div role="gridcell">
          <input type="number" aria-label="Year" value="2027">
        </div></div></div>
      </div>
    `);
    const tree = extractDomTree(root);
    const year = getTabSequence(tree).find((n) => n.a11y.role === "spinbutton");
    expect(year?.a11y.name).toBe("[redacted]");
    expect(year?.a11y).not.toHaveProperty("value");
    expect(tree.nodes.get(year!.id)?.a11y.value).toBe("2027");
  });

  // The stops below were each checked with a Tab walk in Chromium 151.

  it("skips a link with no href, which Chromium never focuses", () => {
    // `<a name>` is a fragment target, not a control. And an `<a role=button>`
    // with no href or tabindex is a button no keyboard can reach: listing it
    // as a stop hid exactly the defect a tab-order view exists to show.
    const root = createPage(`
      <a name="top">Back to top anchor</a>
      <a role="button">Fake button</a>
      <a href="/x">Real link</a>
      <a tabindex="0">Card</a>
    `);
    const tree = extractDomTree(root);
    const names = getTabSequence(tree).map((n) => n.a11y.name);
    expect(names).toEqual(["Real link", "Card"]);
  });

  it("treats disabled as Chromium does, fieldset included, aria-disabled not", () => {
    const root = createPage(`
      <button aria-disabled="true">Publish</button>
      <fieldset disabled>
        <legend><button>Unlock</button></legend>
        <button>Save</button>
        <input aria-label="Title">
      </fieldset>
    `);
    const tree = extractDomTree(root);
    const names = getTabSequence(tree).map((n) => n.a11y.name);
    // aria-disabled only announces a state, so the button stays a stop. A
    // disabled fieldset disables everything in it but its first legend.
    expect(names).toEqual(["Publish", "Unlock"]);
  });

  it("reads tabindex the way HTML parses an integer", () => {
    const root = createPage(`
      <button>Zero</button>
      <div tabindex="">Empty</div>
      <div tabindex="abc">Word</div>
      <div tabindex="0.5">Half</div>
      <div tabindex="2.5">Two</div>
      <div tabindex="1abc">One</div>
      <button tabindex="-2">Minus two</button>
    `);
    const tree = extractDomTree(root);
    const names = getTabSequence(tree).map((n) => n.a11y.name);
    // Parsing stops at the first non-digit: "1abc" is 1, "2.5" is 2 and
    // "0.5" is 0. "" and "abc" are no integer, so those divs aren't stops.
    // Any negative tabindex takes a stop out, not just -1.
    expect(names).toEqual(["One", "Two", "Zero", "Half"]);
  });

  it("counts a details' summary, and only its first summary child", () => {
    // A disclosure or FAQ toggle is a stop wherever it sits among the
    // details' children. A second summary, one nested deeper, or one outside
    // any details is plain text to Chromium, and a disabled fieldset around
    // the details disables no summary.
    const root = createPage(`
      <details><summary>Shipping</summary><p>3 to 5 days.</p></details>
      <details open>
        <p>Lead paragraph</p>
        <summary>Returns</summary>
        <summary>Second summary</summary>
      </details>
      <details open><div><summary>Nested summary</summary></div></details>
      <div><summary>Stray summary</summary></div>
      <fieldset disabled><details><summary>Warranty</summary></details></fieldset>
      <details><summary tabindex="-1">Scripted only</summary></details>
    `);
    // Every stop that is not a ghost comes out the same from both views, and
    // a summary's text names its details in the a11y view, so the stop has to
    // survive that too.
    for (const tree of [extractDomTree(root), extractA11yTree(root)]) {
      const names = getTabSequence(tree).map((n) => n.a11y.name);
      expect(names).toEqual(["Shipping", "Returns", "Warranty"]);
    }
  });

  // Chromium 151's UA sheet rendered an <area> inline, and 153's gives it
  // `display: none`. Chromium tabs to an area of a map an image uses under
  // both, at the area's own place in the document rather than the image's:
  // each order here is a Tab walk in both versions.
  describe.each(["inline", "none"])(
    "image map areas, with `area { display: %s }`",
    (display) => {
      let sheet: HTMLStyleElement;
      beforeEach(() => {
        sheet = document.createElement("style");
        sheet.textContent = `area { display: ${display} }`;
        document.head.append(sheet);
      });
      afterEach(() => {
        sheet.remove();
        document.body.innerHTML = "";
      });

      function stops(html: string): string[][] {
        document.body.innerHTML = `<main>${html}</main>`;
        // Every stop that is not a ghost comes out the same from both views,
        // so the area has to come through the a11y view as well as the DOM one.
        return [
          extractDomTree(document.body),
          extractA11yTree(document.body),
        ].map((tree) => getTabSequence(tree).map((n) => n.a11y.name));
      }

      it("lists an area where its map sits, before or after the image", () => {
        for (const names of stops(`
          <button>Before</button>
          <map name="nav"><area href="/home" alt="Home"></map>
          <button>Middle</button>
          <img src="x.gif" alt="Site map" usemap="#nav">
          <img src="x.gif" alt="Floor plan" usemap="#floor">
          <button>Later</button>
          <map name="floor"><area href="/a" alt="Room A"><area href="/b" alt="Room B"></map>
          <button>After</button>
        `)) {
          expect(names).toEqual([
            "Before",
            "Home",
            "Middle",
            "Later",
            "Room A",
            "Room B",
            "After",
          ]);
        }
      });

      it("lists no area of a map no rendered image uses", () => {
        for (const names of stops(`
          <button>Before</button>
          <img src="x.gif" alt="Hidden map" usemap="#hidden" hidden>
          <map name="hidden"><area href="/a" alt="Behind a hidden image"></map>
          <map name="unused"><area href="/b" alt="Unused"></map>
          <img src="x.gif" alt="Site map" usemap="#nav">
          <map name="nav"><area href="/c" alt="Scripted" tabindex="-1"></map>
          <button>After</button>
        `)) {
          expect(names).toEqual(["Before", "After"]);
        }
      });

      it("lists an area hidden from AT in the DOM view only, like an aria-hidden button", () => {
        // Chromium tabs to all three but leaves them out of its accessibility
        // tree. The a11y view drops what AT can't reach, focusable or not,
        // and every shipped reader takes its sequence from that view.
        const [dom, a11y] = stops(`
          <button>Before</button>
          <button aria-hidden="true">Hidden button</button>
          <img src="x.gif" alt="Site map" usemap="#nav" aria-hidden="true">
          <map name="nav"><area href="/a" alt="Hidden image's area"></map>
          <img src="x.gif" alt="Floor plan" usemap="#floor">
          <map name="floor"><area href="/b" alt="Inert area" inert></map>
          <button>After</button>
        `);
        expect(dom).toEqual([
          "Before",
          "Hidden button",
          "Hidden image's area",
          "Inert area",
          "After",
        ]);
        expect(a11y).toEqual(["Before", "After"]);
      });
    },
  );

  it("skips tabindex=-1 and disabled nodes", () => {
    const root = createPage(`
      <button>A</button>
      <button tabindex="-1">Skipped</button>
      <button disabled>Disabled</button>
      <button>B</button>
    `);
    const tree = extractDomTree(root);
    const names = getTabSequence(tree).map((n) => n.a11y.name);
    expect(names).toEqual(["A", "B"]);
  });

  it("skips the controls in a closed details' body, as Chromium's Tab does", () => {
    // Chromium 151 tabs to the summaries and "Visible" only. Whether a summary
    // is itself a stop is a rule of its own, so only the rest is compared.
    const root = createPage(`
      <details><summary>S</summary>
        <a href="/x">Hidden link</a><button>Hidden button</button>
        <details><summary>Nested</summary><a href="/n">Nested link</a></details>
      </details>
      <details open><summary>O</summary><a href="/o">Open link</a></details>
      <a href="/y">Visible</a>
    `);
    const names = getTabSequence(extractDomTree(root))
      .filter((n) => n.dom?.tagName !== "summary")
      .map((n) => n.a11y.name);
    expect(names).toEqual(["Open link", "Visible"]);
  });

  // Every expectation below was recorded by pressing Tab through the same
  // markup in Chromium 151 and reading `document.activeElement`.
  describe("contenteditable", () => {
    const stops = (tree: ReturnType<typeof extractDomTree>) =>
      getTabSequence(tree).map((n) =>
        n.a11y.name ? `${n.a11y.role} "${n.a11y.name}"` : n.a11y.role,
      );

    const COMPOSER = `
      <h1>Compose</h1>
      <div contenteditable="true" role="textbox" aria-label="Message">
        <p>Reset link: <a href="https://x.test/reset?token=abc123">https://x.test/reset?token=abc123</a></p>
        <h3>Q3 layoffs plan</h3>
        <p>cc <a contenteditable="false" href="/u/alice" aria-label="Mention Alice">@alice</a></p>
      </div>
      <article><div contenteditable="true">my password is hunter2</div></article>
    `;

    // The a11y view is what `tabs` and `get_tab_order` serialize. The
    // role-less editor is a stop there too, and it is not named after what
    // was typed into it.
    it("lists each editing host and skips a link inside one (a11y view)", () => {
      const tree = extractA11yTree(createPage(COMPOSER));
      expect(stops(tree)).toEqual([
        'textbox "Message"',
        'link "Mention Alice"',
        "generic",
      ]);
    });

    it("lists each editing host and skips a link inside one (DOM view)", () => {
      const tree = extractDomTree(createPage(COMPOSER));
      expect(stops(tree)).toEqual([
        'textbox "Message"',
        'link "Mention Alice"',
        "generic",
      ]);
    });

    it("keeps an empty role-less editor as a stop", () => {
      const tree = extractA11yTree(
        createPage(`<button>Before</button><div contenteditable></div>`),
      );
      expect(stops(tree)).toEqual(['button "Before"', "generic"]);
    });

    // A link loses its focusability to editing; nothing else does.
    it("keeps controls and explicit tabindexes inside an editor", () => {
      const tree = extractDomTree(
        createPage(`
          <div contenteditable="true" role="textbox" aria-label="Doc">
            <a href="/plain">Plain link</a>
            <a href="/ti" tabindex="0">Tabbable link</a>
            <button>Inside button</button>
            <input aria-label="Inside input">
            <span role="button" tabindex="0">Chip</span>
          </div>
        `),
      );
      expect(stops(tree)).toEqual([
        'textbox "Doc"',
        'link "Tabbable link"',
        'button "Inside button"',
        'textbox "Inside input"',
        'button "Chip"',
      ]);
    });

    it("counts only the outermost host; a contenteditable=false island reopens one", () => {
      const tree = extractDomTree(
        createPage(`
          <div contenteditable="true" role="textbox" aria-label="Outer">
            <div contenteditable="true" role="textbox" aria-label="Nested">n</div>
            <div contenteditable="false">
              <a href="/island">Island link</a>
              <div contenteditable="true" role="textbox" aria-label="Reopened">
                <a href="/re">Link in reopened</a>
              </div>
            </div>
            <div contenteditable="bogus"><a href="/b">Link under invalid value</a></div>
          </div>
        `),
      );
      expect(stops(tree)).toEqual([
        'textbox "Outer"',
        'link "Island link"',
        'textbox "Reopened"',
      ]);
    });

    it("reads the attribute as HTML does: '', plaintext-only, any case; invalid inherits", () => {
      const tree = extractDomTree(
        createPage(`
          <div contenteditable="" role="textbox" aria-label="Empty string"></div>
          <div contenteditable="plaintext-only" role="textbox" aria-label="Plaintext"></div>
          <div contenteditable="TRUE" role="textbox" aria-label="Upper case"></div>
          <div contenteditable="bogus" role="textbox" aria-label="Invalid"></div>
          <div contenteditable="true" role="textbox" aria-label="Opted out" tabindex="-1"></div>
          <a href="/host" contenteditable="true">Link that is the host</a>
          <div contenteditable="false"><a href="/f">Link under false</a></div>
        `),
      );
      expect(stops(tree)).toEqual([
        'textbox "Empty string"',
        'textbox "Plaintext"',
        'textbox "Upper case"',
        // An editing host takes no name from its content, a link included.
        "link",
        'link "Link under false"',
      ]);
    });

    it("orders a positive-tabindex host first, like any other stop", () => {
      const tree = extractDomTree(
        createPage(`
          <button>Zero</button>
          <div contenteditable="true" role="textbox" aria-label="First" tabindex="1"></div>
        `),
      );
      expect(stops(tree)).toEqual(['textbox "First"', 'button "Zero"']);
    });

    // A light-DOM link slotted into a component inside an editor is still
    // editable content, so it is not a stop either.
    it("skips a link slotted into a component inside an editor", () => {
      const root = createPage(
        `<div contenteditable="true" role="textbox" aria-label="Editor"><span id="c"><a href="/s">Slotted link</a></span></div>`,
      );
      root.querySelector("#c")!.attachShadow({ mode: "open" }).innerHTML =
        "<b><slot></slot></b>";
      expect(stops(extractDomTree(root))).toEqual(['textbox "Editor"']);
    });

    // Editing does not cross into a shadow tree: a link a component renders
    // inside an editor is still a stop.
    it("does not reach into a shadow root under an editor", () => {
      const root = createPage(
        `<div contenteditable="true" role="textbox" aria-label="Editor"><span id="w"></span></div>`,
      );
      root.querySelector("#w")!.attachShadow({ mode: "open" }).innerHTML =
        `<a href="/s">Shadow link</a>`;
      expect(stops(extractDomTree(root))).toEqual([
        'textbox "Editor"',
        'link "Shadow link"',
      ]);
    });
  });
});

describe("diffTrees", () => {
  it("detects added, removed, and changed nodes across extractions", () => {
    const root = createPage(`
      <button aria-expanded="false">Menu</button>
      <div id="drop"></div>
    `);
    const before = extractDomTree(root);

    // Mutate the DOM: open the menu, add a list, remove the empty div
    const btn = root.querySelector("button")!;
    btn.setAttribute("aria-expanded", "true");
    const ul = document.createElement("ul");
    ul.setAttribute("role", "menu");
    ul.innerHTML = `<li role="menuitem">New</li>`;
    root.replaceChild(ul, root.querySelector("#drop")!);

    const after = extractDomTree(root);
    const diff = diffTrees(before, after);

    // Menu button's expanded state changed
    const btnChange = diff.changed.find((c) => c.before.a11y.role === "button");
    expect(btnChange?.changes).toContain("a11y.states.expanded");

    // New menuitem added
    expect(diff.added.some((n) => n.a11y.role === "menuitem")).toBe(true);

    // Empty <div> removed
    expect(diff.removed.length).toBeGreaterThan(0);
  });

  it("reports what a field holds changing (ADR-0001)", () => {
    const root = createPage(`<input aria-label="Search">`);
    const before = extractDomTree(root);
    (root.querySelector("input") as HTMLInputElement).value = "hello";
    const diff = diffTrees(before, extractDomTree(root));
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0].changes).toEqual(["a11y.value"]);
    expect(diff.changed[0].before.a11y.value).toBeUndefined();
    expect(diff.changed[0].after.a11y.value).toBe("hello");
  });

  // Pins the whole report for one node: every observable field, in the order
  // `changes` lists them. A consumer may print the list as it comes.
  it("lists every observable field that differs, in a fixed order", () => {
    const root = createPage(`<button aria-expanded="false">Menu</button>`);
    const before = extractDomTree(root);
    const button = [...before.nodes.values()].find(
      (n) => n.a11y.role === "button",
    )!;
    const after = new Map(before.nodes);
    after.set(button.id, {
      ...button,
      childIds: [...button.childIds, "extra"],
      a11y: {
        ...button.a11y,
        role: "link",
        name: "Other",
        description: "described",
        value: "held",
        isExposedToAT: !button.a11y.isExposedToAT,
        // `busy` is listed first here and reported last: the keys of
        // `before` come first, then the ones only `after` has.
        states: { busy: true, ...button.a11y.states, expanded: true },
        properties: { ...button.a11y.properties, level: "2" },
      },
      dom: {
        ...button.dom!,
        textContent: "Other",
        isHidden: !button.dom!.isHidden,
      },
      interaction: {
        ...button.interaction!,
        isFocusable: !button.interaction!.isFocusable,
      },
    });

    const diff = diffTrees(before, after);
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0].changes).toEqual([
      "a11y.role",
      "a11y.name",
      "a11y.description",
      "a11y.value",
      "dom.textContent",
      "dom.isHidden",
      "a11y.isExposedToAT",
      "interaction.isFocusable",
      "a11y.states.expanded",
      "a11y.states.busy",
      "a11y.properties.level",
      "childIds",
    ]);
  });

  // Two native nodes both lack `dom` and `interaction`: nothing to report.
  // A facet on one side only reads as a change.
  it("compares the optional facets by presence as well as by value", () => {
    const root = createPage(`<button>Menu</button>`);
    const tree = extractDomTree(root);
    const button = [...tree.nodes.values()].find(
      (n) => n.a11y.role === "button",
    )!;
    const { dom: _dom, interaction: _interaction, ...bare } = button;
    const facetless = new Map([[button.id, bare]]);
    const full = new Map([[button.id, button]]);

    expect(diffTrees(facetless, new Map(facetless)).changed).toEqual([]);
    const facetPaths = [
      "dom.textContent",
      "dom.isHidden",
      "interaction.isFocusable",
    ];
    expect(diffTrees(facetless, full).changed[0].changes).toEqual(facetPaths);
    expect(diffTrees(full, facetless).changed[0].changes).toEqual(facetPaths);
  });
});

describe("getTabSequence: radio groups and aria-hidden stops", () => {
  const names = (html: string): string[] =>
    getTabSequence(extractDomTree(createPage(html))).map(
      (n) => n.a11y.name || n.a11y.role,
    );

  const PAGE1 = `
    <input type="radio" name="r" aria-label="r1"><input type="radio" name="r" aria-label="r2" checked><input type="radio" name="r" aria-label="r3">
    <input type="radio" name="q" aria-label="q1"><input type="radio" name="q" aria-label="q2"><button>end</button>`;
  const PAGE2 = `<div aria-hidden="true"><button>hidden but tabbable</button></div><button>end</button>`;

  it("stops once per group: the checked radio, else the first (Repro page 1)", () => {
    expect(names(PAGE1)).toEqual(["r2", "q1", "end"]);
  });

  it("agrees over the a11y view for every stop that is not a ghost", () => {
    const root = createPage(PAGE1);
    expect(
      getTabSequence(extractA11yTree(root)).map((n) => n.a11y.name),
    ).toEqual(["r2", "q1", "end"]);
  });

  it("keeps the first radio when none is checked and the first is disabled", () => {
    expect(
      names(
        `<input type="radio" name="r" aria-label="r1" disabled><input type="radio" name="r" aria-label="r2"><button>end</button>`,
      ),
    ).toEqual(["r2", "end"]);
  });

  it("falls to the first radio when the checked one is not a stop", () => {
    const radio = (extra: string) =>
      `<input type="radio" name="r" aria-label="r1"><input type="radio" name="r" aria-label="r2" checked ${extra}><input type="radio" name="r" aria-label="r3"><button>end</button>`;
    for (const extra of ["disabled", 'tabindex="-1"']) {
      expect(names(radio(extra))).toEqual(["r1", "end"]);
    }
  });

  it("keeps a group per form, and joins a radio to a form by its form attribute", () => {
    expect(
      names(`
        <form><input type="radio" name="n" aria-label="a1"><input type="radio" name="n" aria-label="a2"></form>
        <form><input type="radio" name="n" aria-label="b1"><input type="radio" name="n" aria-label="b2"></form>
        <button>end</button>`),
    ).toEqual(["a1", "b1", "end"]);
    expect(
      names(`
        <form id="f"><input type="radio" name="n" aria-label="a1"></form>
        <input type="radio" name="n" form="f" aria-label="x">
        <input type="radio" name="n" aria-label="loose"><button>end</button>`),
    ).toEqual(["a1", "loose", "end"]);
  });

  it("compares names case-sensitively and ignores unnamed radios", () => {
    expect(
      names(
        `<input type="radio" name="Size" aria-label="c1"><input type="radio" name="size" aria-label="c2"><button>end</button>`,
      ),
    ).toEqual(["c1", "c2", "end"]);
    expect(
      names(
        `<input type="radio" aria-label="u1"><input type="radio" aria-label="u2"><input type="radio" name="" aria-label="e1"><input type="radio" name="" aria-label="e2">`,
      ),
    ).toEqual(["u1", "u2", "e1", "e2"]);
  });

  it("never groups role=radio elements", () => {
    expect(
      names(
        `<div role="radiogroup"><div role="radio" tabindex="0" aria-label="a1"></div><div role="radio" tabindex="0" aria-label="a2"></div></div>`,
      ),
    ).toEqual(["a1", "a2"]);
  });

  it("groups by shadow root: one stop per root", () => {
    const root = createPage(`<button>end</button>`);
    for (const label of ["h1", "h2"]) {
      const host = document.createElement("div");
      host.attachShadow({ mode: "open" }).innerHTML =
        `<input type="radio" name="n" aria-label="${label}:s1"><input type="radio" name="n" aria-label="${label}:s2">`;
      root.prepend(host);
    }
    expect(
      getTabSequence(extractDomTree(root)).map((n) => n.a11y.name),
    ).toEqual(["h2:s1", "h1:s1", "end"]);
  });

  it("orders a group's stop by the kept radio's tabindex", () => {
    expect(
      names(
        `<button>b0</button><input type="radio" name="r" aria-label="r1"><input type="radio" name="r" aria-label="r2" tabindex="1"><button>end</button>`,
      ),
    ).toEqual(["r2", "b0", "end"]);
    expect(
      names(
        `<button>b0</button><input type="radio" name="r" aria-label="r1" tabindex="1"><input type="radio" name="r" aria-label="r2" checked tabindex="2"><button>end</button>`,
      ),
    ).toEqual(["r2", "b0", "end"]);
  });

  it("falls back to the first radio when the checked state is withheld", () => {
    const tree = extractDomTree(
      createPage(
        `<input type="radio" name="r" aria-label="r1"><input type="radio" name="r" aria-label="r2" checked>`,
      ),
    );
    // What the producer does where it withholds the choice: no `checked`,
    // and no `radioChecked` either.
    for (const node of tree.nodes.values()) {
      delete node.a11y.states.checked;
      delete node.interaction?.radioChecked;
    }
    expect(getTabSequence(tree).map((n) => n.a11y.name)).toEqual(["r1"]);
  });

  it("stops on a checked radio whose authored role moves its checkedness to pressed", () => {
    expect(
      names(
        `<input type=radio name=r aria-label=a><input type=radio name=r aria-label=b checked role=button aria-pressed=true><button>end</button>`,
      ),
    ).toEqual(["b", "end"]);
  });

  it("still falls back to the first radio when that checked radio's choice is withheld", () => {
    const html = `<input type=radio name=r aria-label=a><input type=radio name=r aria-label=b checked role=button aria-pressed=true><button>end</button>`;
    const tree = extractDomTree(createPage(html));
    for (const node of tree.nodes.values()) {
      delete node.a11y.states.pressed;
      delete node.interaction?.radioChecked;
    }
    expect(getTabSequence(tree).map((n) => n.a11y.name)).toEqual(["a", "end"]);
  });

  it("leaves isFocusable true for every radio", () => {
    const tree = extractDomTree(createPage(PAGE1));
    const radios = [...tree.nodes.values()].filter(
      (n) => n.a11y.role === "radio",
    );
    expect(radios).toHaveLength(5);
    expect(radios.every((n) => n.interaction?.isFocusable)).toBe(true);
  });

  it("lists a focusable control inside aria-hidden as a ghost stop (Repro page 2)", () => {
    const tree = extractDomTree(createPage(PAGE2));
    const stops = getTabSequence(tree);
    expect(stops.map((n) => n.a11y.name)).toEqual([
      "hidden but tabbable",
      "end",
    ]);
    expect(stops.map((n) => isGhostStop(n))).toEqual([true, false]);
    // The a11y view has dropped it, as the tree view still should.
    expect(
      getTabSequence(extractA11yTree(createPage(PAGE2))).map(
        (n) => n.a11y.name,
      ),
    ).toEqual(["end"]);
  });

  it("does not call a visible child of a visibility:hidden parent a ghost stop", () => {
    const tree = extractDomTree(
      createPage(
        `<div style="visibility:hidden"><button style="visibility:visible">Menu</button></div><div aria-hidden="false"><button>ok</button></div>`,
      ),
    );
    const stops = getTabSequence(tree);
    expect(stops.map((n) => n.a11y.name)).toEqual(["Menu", "ok"]);
    expect(stops.map((n) => isGhostStop(n))).toEqual([false, false]);
  });

  it("keeps out what Chromium never tabs to", () => {
    expect(
      names(`
        <div aria-hidden="true"><button tabindex="-1">neg</button></div>
        <div aria-hidden="true"><button disabled>dis</button></div>
        <div aria-hidden="true" style="visibility:hidden"><button>vis</button></div>
        <div aria-hidden="true" inert><button>inert</button></div>
        <div style="display:none"><button>none</button></div>
        <details><summary>sum</summary><button>closed</button></details>
        <button>end</button>`),
    ).toEqual(["sum", "end"]);
  });

  it("says a visibility:hidden element is no focusable facet, with isFocusable() unchanged", () => {
    const tree = extractDomTree(
      createPage(
        `<button style="visibility:hidden">h</button><div style="visibility:hidden"><button style="visibility:visible">v</button></div>`,
      ),
    );
    const facet = Object.fromEntries(
      [...tree.nodes.values()]
        .filter((n) => n.a11y.role === "button")
        .map((n) => [n.a11y.name || "", n.interaction?.isFocusable]),
    );
    expect(facet).toMatchObject({ v: true });
    expect(
      [...tree.nodes.values()].some(
        (n) => n.a11y.name === "h" && n.interaction?.isFocusable,
      ),
    ).toBe(false);
  });
});
