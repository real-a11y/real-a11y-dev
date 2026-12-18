/**
 * `a11y.relations` from both producers in real Chromium, one case per row of
 * the Chromium 157 probe: the DOM producer (the injected page bundle) and the
 * native producer (`nativeTree`, Chromium's own tree over CDP) name the same
 * targets for every IDREF relation. Targets are compared by the `id` of the
 * element each row stands for, since node ids differ between producers.
 *
 * Two rows are named exemptions: ARIA element reflection
 * (`el.ariaControlsElements = [...]`), which Chromium follows and the DOM
 * producer, like every reference it resolves, does not.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e relations`
 */

import { nativeTree, pageBundleSource } from "@real-a11y-dev/browser";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

type Relations = Record<string, Record<string, string[]>>;

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

afterAll(async () => {
  await browser.close();
});

/** Each source's relations, as the ids of its targets' elements. */
async function relationsOfBoth(
  html: string,
): Promise<{ dom: Relations; native: Relations }> {
  await page.setContent(html);
  await page.addScriptTag({ content: pageBundleSource() });
  const dom = await page.evaluate(() => {
    const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
      extractA11yTree(root: Element): {
        nodes: Map<
          string,
          {
            dom?: { attributes: Record<string, string> };
            a11y: { relations?: Record<string, string[]> };
          }
        >;
      };
    };
    const nodes = ra.extractA11yTree(document.body).nodes;
    const out: Record<string, Record<string, string[]>> = {};
    for (const node of nodes.values()) {
      const id = node.dom?.attributes["id"];
      if (!id || !node.a11y.relations) continue;
      out[id] = Object.fromEntries(
        Object.entries(node.a11y.relations).map(([key, ids]) => [
          key,
          ids.map((t) => nodes.get(t)?.dom?.attributes["id"] ?? `?${t}`),
        ]),
      );
    }
    return out;
  });
  const tree = await nativeTree(page);
  const native: Relations = {};
  for (const node of tree.nodes.values()) {
    const id = node.dom?.attributes["id"];
    if (!id || !node.a11y.relations) continue;
    native[id] = Object.fromEntries(
      Object.entries(node.a11y.relations).map(([key, ids]) => [
        key,
        ids.map((t) => tree.nodes.get(t)?.dom?.attributes["id"] ?? `?${t}`),
      ]),
    );
  }
  return { dom, native };
}

/** Both producers say `expected` for source `id`'s relations. */
async function agree(
  html: string,
  id: string,
  expected?: Record<string, string[]>,
) {
  const { dom, native } = await relationsOfBoth(html);
  expect(native[id], "native").toEqual(expected);
  expect(dom[id], "dom").toEqual(expected);
}

describe("a11y.relations, against Chromium", () => {
  describe("controls", () => {
    it("names a visible region", async () => {
      await agree(
        `<button id="s" aria-controls="t">x</button><div id="t" role="region" aria-label="R">r</div>`,
        "s",
        { controls: ["t"] },
      );
    });

    it("names nothing hidden: display:none, aria-hidden, visibility:hidden, inert", async () => {
      for (const target of [
        `<div id="t" role="region" aria-label="R" style="display:none">r</div>`,
        `<div id="t" role="region" aria-label="R" aria-hidden="true">r</div>`,
        `<div id="t" role="region" aria-label="R" style="visibility:hidden">r</div>`,
        `<div id="t" role="region" aria-label="R" inert>r</div>`,
      ]) {
        await agree(
          `<button id="s" aria-controls="t">x</button>${target}`,
          "s",
        );
      }
    });

    it("names nothing for a missing id", async () => {
      await agree(`<button id="s" aria-controls="nope">x</button>`, "s");
    });

    it("names an unnamed div, empty or with text, as a generic row", async () => {
      for (const body of ["", "text"]) {
        await agree(
          `<button id="s" aria-controls="t">x</button><div id="t">${body}</div>`,
          "s",
          { controls: ["t"] },
        );
      }
    });

    it("keeps author order and duplicates, and drops a missing id", async () => {
      await agree(
        `<button id="s" aria-controls="a nope b a">x</button><div id="a">a</div><div id="b">b</div>`,
        "s",
        { controls: ["a", "b", "a"] },
      );
    });

    it("resolves a duplicated id to the first element", async () => {
      await agree(
        `<button id="s" aria-controls="dup">x</button><div id="dup">one</div><div id="dup">two</div>`,
        "s",
        { controls: ["dup"] },
      );
    });

    it("names itself when it controls itself", async () => {
      await agree(`<button id="s" aria-controls="s">x</button>`, "s", {
        controls: ["s"],
      });
    });

    it("stays inside its own shadow root", async () => {
      await page.setContent(
        `<div id="host"></div><button id="light" aria-controls="inner">l</button>`,
      );
      await page.evaluate(() => {
        const root = document
          .getElementById("host")!
          .attachShadow({ mode: "open" });
        root.innerHTML = `<button id="inside" aria-controls="panel">i</button><div id="panel" role="region" aria-label="P">p</div><button id="out" aria-controls="light">o</button>`;
      });
      await page.addScriptTag({ content: pageBundleSource() });
      const native = (await nativeTree(page)).nodes;
      const rel = (id: string) =>
        [...native.values()].find((n) => n.dom?.attributes["id"] === id)?.a11y
          .relations;
      // Light DOM to a shadow id, and shadow to a light id: nothing.
      expect(rel("light")).toBeUndefined();
      expect(rel("out")).toBeUndefined();
      expect(rel("inside")).toEqual({
        controls: [
          [...native.values()].find((n) => n.dom?.attributes["id"] === "panel")!
            .id,
        ],
      });
      const dom = await page.evaluate(() => {
        const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
          extractA11yTree(root: Element): {
            nodes: Map<
              string,
              {
                dom?: { attributes: Record<string, string> };
                a11y: { relations?: Record<string, string[]> };
              }
            >;
          };
        };
        const nodes = ra.extractA11yTree(document.body).nodes;
        const byId = (id: string) =>
          [...nodes.values()].find((n) => n.dom?.attributes["id"] === id);
        return {
          light: byId("light")?.a11y.relations ?? null,
          out: byId("out")?.a11y.relations ?? null,
          inside: byId("inside")?.a11y.relations?.["controls"]?.map(
            (t) => nodes.get(t)?.dom?.attributes["id"],
          ),
        };
      });
      expect(dom).toEqual({ light: null, out: null, inside: ["panel"] });
    });

    it("EXEMPTION: ARIA element reflection is followed by Chromium, not the DOM producer", async () => {
      await page.setContent(
        `<button id="s">x</button><div id="t" role="region" aria-label="R">r</div>`,
      );
      await page.evaluate(() => {
        (
          document.getElementById("s") as unknown as {
            ariaControlsElements: Element[];
          }
        ).ariaControlsElements = [document.getElementById("t")!];
      });
      await page.addScriptTag({ content: pageBundleSource() });
      const { native } = { native: (await nativeTree(page)).nodes };
      const source = [...native.values()].find(
        (n) => n.dom?.attributes["id"] === "s",
      );
      expect(source?.a11y.relations?.["controls"]).toHaveLength(1);
    });
  });

  describe("errormessage", () => {
    const field = (invalid: string, message = `<span id="e">Bad</span>`) =>
      `<input id="s" aria-label="F" aria-errormessage="e" ${invalid}>${message}`;

    it("is absent while aria-invalid is absent or false", async () => {
      await agree(field(""), "s");
      await agree(field('aria-invalid="false"'), "s");
    });

    it("names the message while the source is invalid, two ids giving both", async () => {
      await agree(field('aria-invalid="true"'), "s", { errormessage: ["e"] });
      await agree(
        `<input id="s" aria-label="F" aria-invalid="true" aria-errormessage="e1 e2"><span id="e1">A</span><span id="e2">B</span>`,
        "s",
        { errormessage: ["e1", "e2"] },
      );
    });

    it("is absent when the message is hidden", async () => {
      await agree(
        field('aria-invalid="true"', `<span id="e" hidden>Bad</span>`),
        "s",
      );
    });
  });

  describe("details and flowto", () => {
    it("names each id of aria-details, one or two", async () => {
      await agree(
        `<button id="s" aria-details="a b">x</button><div id="a">a</div><div id="b">b</div>`,
        "s",
        { details: ["a", "b"] },
      );
    });

    it("names each id of aria-flowto", async () => {
      await agree(
        `<button id="s" aria-flowto="a b">x</button><div id="a" role="region" aria-label="A">a</div><div id="b" role="region" aria-label="B">b</div>`,
        "s",
        { flowto: ["a", "b"] },
      );
    });
  });

  describe("activedescendant", () => {
    const combo = (attrs: string, extra = "") =>
      `<input id="s" role="combobox" aria-label="C" aria-expanded="true" ${attrs}>` +
      `<ul role="listbox" aria-label="L"><li id="o1" role="option">One</li><li id="o2" role="option">Two</li></ul>${extra}`;

    it("names the option", async () => {
      await agree(combo('aria-activedescendant="o2"'), "s", {
        activedescendant: ["o2"],
      });
    });

    it("names nothing for a missing id", async () => {
      await agree(combo('aria-activedescendant="nope"'), "s");
    });

    it("has no descendant check: an element outside the widget is named", async () => {
      await agree(
        combo(
          'aria-activedescendant="far"',
          `<div id="far" role="option">Far</div>`,
        ),
        "s",
        { activedescendant: ["far"] },
      );
    });
  });
});
