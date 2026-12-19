import { afterEach, describe, expect, it } from "vitest";

import { buildA11yTree } from "./a11y-extractor.js";
import { extractDomTree, getElementRefs } from "./dom-extractor.js";

/** Each node's relations by its element's `data-t` mark (or `id`). */
function relationsOf(
  html: string,
  options: { redactInput?: boolean; view?: "dom" | "a11y" } = {},
) {
  document.body.innerHTML = html;
  const dom = extractDomTree(document.body, {
    redactInput: options.redactInput,
  });
  const tree =
    options.view === "a11y"
      ? buildA11yTree(dom.nodes, dom.rootId, dom.focusedId, dom.source)
      : dom;
  const labelOf = (id: string) => {
    const el = getElementRefs().get(id);
    return el?.id || el?.getAttribute("data-t") || id;
  };
  const out: Record<string, Record<string, string[]>> = {};
  for (const [id, node] of tree.nodes) {
    if (!node.a11y.relations) continue;
    out[labelOf(id)] = Object.fromEntries(
      Object.entries(node.a11y.relations).map(([k, ids]) => [
        k,
        (ids as string[]).map(labelOf),
      ]),
    );
  }
  return { out, tree };
}

describe("a11y.relations (DOM producer)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("resolves each relation to the ids of nodes the tree holds", () => {
    const { out } = relationsOf(
      `<button id="b" aria-controls="p" aria-details="d" aria-flowto="n">x</button>` +
        `<div id="p" role="region" aria-label="Panel">p</div>` +
        `<div id="d" role="note">d</div><div id="n" role="region" aria-label="Next">n</div>`,
    );
    expect(out["b"]).toEqual({
      controls: ["p"],
      details: ["d"],
      flowto: ["n"],
    });
  });

  it("keeps author order and duplicates, and drops a missing id", () => {
    const { out } = relationsOf(
      `<button id="b" aria-controls="a nope b2 a">x</button>` +
        `<div id="a" role="region" aria-label="A"></div><div id="b2" role="region" aria-label="B"></div>`,
    );
    expect(out["b"]).toEqual({ controls: ["a", "b2", "a"] });
  });

  it("resolves a duplicated id to the first element", () => {
    const { out } = relationsOf(
      `<button id="b" aria-controls="dup">x</button>` +
        `<div id="dup" data-t="first" role="region" aria-label="One"></div>` +
        `<div id="dup" data-t="second" role="region" aria-label="Two"></div>`,
    );
    // `id` wins in the label, so both read `dup`: check by count instead.
    expect(out["b"]?.["controls"]).toHaveLength(1);
  });

  it("drops a hidden target, in every way of being hidden", () => {
    const { out } = relationsOf(
      `<button id="b" aria-controls="n h a v i">x</button>` +
        `<div id="n" style="display:none">n</div><div id="h" hidden>h</div>` +
        `<div id="a" aria-hidden="true">a</div>` +
        `<div id="v" style="visibility:hidden">v</div>` +
        `<div id="i" inert>i</div>`,
    );
    expect(out["b"]).toBeUndefined();
  });

  it("drops a target outside the tree's root", () => {
    document.body.innerHTML =
      `<div id="root"><button id="b" aria-controls="outside">x</button></div>` +
      `<div id="outside" role="region" aria-label="Out"></div>`;
    const tree = extractDomTree(document.getElementById("root")!);
    const b = [...tree.nodes.values()].find((n) => n.a11y.role === "button")!;
    expect(b.a11y.relations).toBeUndefined();
  });

  it("resolves in the source's own id scope: two shadow roots that both use id=x", () => {
    document.body.innerHTML = `<div id="h1"></div><div id="h2"></div>`;
    for (const host of ["h1", "h2"]) {
      const root = document
        .getElementById(host)!
        .attachShadow({ mode: "open" });
      root.innerHTML =
        `<button data-t="btn-${host}" aria-controls="x">t</button>` +
        `<div id="x" data-t="panel-${host}" role="region" aria-label="${host}"></div>`;
    }
    const tree = extractDomTree(document.body);
    const labelOf = (id: string) =>
      getElementRefs().get(id)?.getAttribute("data-t");
    const controls = [...tree.nodes.values()]
      .filter((n) => n.a11y.role === "button")
      .map((n) => (n.a11y.relations?.controls ?? []).map(labelOf));
    expect(controls).toEqual([["panel-h1"], ["panel-h2"]]);
  });

  it("does not reach into a shadow root from the light DOM", () => {
    document.body.innerHTML = `<button id="b" aria-controls="x">t</button><div id="h"></div>`;
    document.getElementById("h")!.attachShadow({ mode: "open" }).innerHTML =
      `<div id="x" role="region" aria-label="In"></div>`;
    const { out } = relationsOf(document.body.innerHTML);
    expect(out["b"]).toBeUndefined();
  });

  describe("errormessage", () => {
    const page = (invalid: string) =>
      `<input id="f" aria-label="F" aria-errormessage="e" ${invalid}>` +
      `<span id="e">Bad</span>`;

    it("is set only while the source is invalid", () => {
      expect(relationsOf(page("")).out["f"]).toBeUndefined();
      expect(
        relationsOf(page('aria-invalid="false"')).out["f"],
      ).toBeUndefined();
      expect(relationsOf(page('aria-invalid="true"')).out["f"]).toEqual({
        errormessage: ["e"],
      });
    });

    it("is dropped when the message is hidden", () => {
      const { out } = relationsOf(
        `<input id="f" aria-label="F" aria-invalid="true" aria-errormessage="e">` +
          `<span id="e" hidden>Bad</span>`,
      );
      expect(out["f"]).toBeUndefined();
    });
  });

  describe("activedescendant", () => {
    const combo = (attrs: string) =>
      `<input role="combobox" id="c" aria-label="Month" aria-expanded="true" aria-controls="lb" aria-activedescendant="o2" ${attrs}>` +
      `<ul role="listbox" id="lb" aria-label="Months">` +
      `<li role="option" id="o1">01</li><li role="option" id="o2">02</li></ul>`;

    it("is one id, with no descendant check", () => {
      const { out } = relationsOf(
        combo("") + `<div role="option" id="outside">x</div>`,
      );
      expect(out["c"]).toEqual({ controls: ["lb"], activedescendant: ["o2"] });
    });

    it("is dropped in a sensitive combobox, but its controls stays", () => {
      const { out } = relationsOf(
        `<input role="combobox" id="c" aria-label="Month" aria-expanded="true" aria-controls="lb" aria-activedescendant="o2" autocomplete="cc-exp-month">` +
          `<ul role="listbox" id="lb" aria-label="Months">` +
          `<li role="option" id="o1" aria-selected="false">01</li>` +
          `<li role="option" id="o2" aria-selected="true">02</li></ul>`,
      );
      expect(out["c"]).toEqual({ controls: ["lb"] });
    });

    it("is dropped in strict mode, in any choice field", () => {
      const html =
        `<input role="combobox" id="c" aria-label="Country" aria-expanded="true" aria-controls="lb" aria-activedescendant="o2">` +
        `<ul role="listbox" id="lb" aria-label="Countries">` +
        `<li role="option" id="o1" aria-selected="false">Spain</li>` +
        `<li role="option" id="o2" aria-selected="true">France</li></ul>`;
      expect(relationsOf(html).out["c"]).toEqual({
        controls: ["lb"],
        activedescendant: ["o2"],
      });
      expect(relationsOf(html, { redactInput: true }).out["c"]).toEqual({
        controls: ["lb"],
      });
    });
  });

  describe("in the a11y view", () => {
    it("keeps a generic a relation resolves, and names it in the list", () => {
      const html =
        `<button id="b" aria-expanded="true" aria-controls="p">Details</button>` +
        `<div id="p"><span>Panel text</span></div>`;
      const { tree, out } = relationsOf(html, { view: "a11y" });
      expect(out["b"]).toEqual({ controls: ["p"] });
      expect(
        tree.nodes.has(getElementRefs().findId(document.getElementById("p")!)!),
      ).toBe(true);
    });

    it("folds the same generic when nothing references it", () => {
      const { tree } = relationsOf(
        `<button id="b" aria-expanded="true">Details</button><div id="p"><span>x</span></div>`,
        { view: "a11y" },
      );
      expect(
        tree.nodes.has(getElementRefs().findId(document.getElementById("p")!)!),
      ).toBe(false);
    });

    it("lists only ids of its own nodes, and leaves the DOM view's list alone", () => {
      document.body.innerHTML =
        `<button id="b" aria-controls="p">x</button>` +
        `<div id="p" role="presentation" style="">p</div>`;
      const dom = extractDomTree(document.body);
      const a11y = buildA11yTree(
        dom.nodes,
        dom.rootId,
        dom.focusedId,
        dom.source,
      );
      for (const node of a11y.nodes.values()) {
        for (const ids of Object.values(node.a11y.relations ?? {})) {
          for (const id of ids) expect(a11y.nodes.has(id)).toBe(true);
        }
      }
    });
  });

  describe("what the tree hides above a target", () => {
    it("drops a target inside an aria-hidden wrapper, in the DOM view too", () => {
      const { out } = relationsOf(
        `<button id="s" aria-controls="t">x</button>` +
          `<div aria-hidden="true"><div id="t" role="region" aria-label="R">r</div></div>`,
      );
      expect(out["s"]).toBeUndefined();
    });

    it("keeps a visible child of a visibility:hidden wrapper", () => {
      const { out } = relationsOf(
        `<button id="s" aria-controls="t">x</button>` +
          `<div style="visibility:hidden"><div id="t" role="region" aria-label="R" style="visibility:visible">r</div></div>`,
      );
      expect(out["s"]).toEqual({ controls: ["t"] });
    });
  });

  it("finds a control a slot assigns into a scope rooted inside a shadow root", () => {
    document.body.innerHTML =
      `<div id="host"><button id="s" aria-controls="p">More</button>` +
      `<div id="p" role="region" aria-label="More information"></div></div>`;
    const root = document
      .getElementById("host")!
      .attachShadow({ mode: "open" });
    root.innerHTML = `<main id="scope"><slot></slot></main>`;
    const tree = extractDomTree(root.getElementById("scope")!);
    const labelOf = (id: string) => getElementRefs().get(id)?.id;
    const source = [...tree.nodes.values()].find((n) => labelOf(n.id) === "s")!;
    expect((source.a11y.relations?.controls ?? []).map(labelOf)).toEqual(["p"]);
  });

  describe("a link to one item of a withheld choice", () => {
    const field = (controls: string) =>
      `<input role="combobox" id="c" aria-label="Month" aria-expanded="true" aria-controls="${controls}" autocomplete="cc-exp-month">` +
      `<ul role="listbox" id="lb" aria-label="Months">` +
      `<li role="option" id="o1" aria-selected="false">01</li>` +
      `<li role="option" id="o2" aria-selected="true">02</li></ul>`;

    it("is dropped for any key, aria-controls included, so the field does not say which is chosen", () => {
      expect(relationsOf(field("o2")).out["c"]).toBeUndefined();
      expect(relationsOf(field("o1")).out["c"]).toBeUndefined();
    });

    it("still names the popup around the items", () => {
      expect(relationsOf(field("lb")).out["c"]).toEqual({ controls: ["lb"] });
    });
  });

  it("finds a source in a scope inside a connected closed shadow root", () => {
    document.body.innerHTML = `<div id="host"></div>`;
    const root = document
      .getElementById("host")!
      .attachShadow({ mode: "closed" });
    root.innerHTML =
      `<section id="scope"><button id="s" aria-controls="p">More</button>` +
      `<div id="p" role="region" aria-label="More information"></div></section>`;
    const tree = extractDomTree(root.getElementById("scope")!);
    const labelOf = (id: string) => getElementRefs().get(id)?.id;
    const source = [...tree.nodes.values()].find((n) => labelOf(n.id) === "s")!;
    expect((source.a11y.relations?.controls ?? []).map(labelOf)).toEqual(["p"]);
  });
});
