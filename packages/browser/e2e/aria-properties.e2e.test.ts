/**
 * ARIA properties in `a11y.properties`, from both producers in real Chromium.
 *
 * `dom-extractor.test.ts` pins the DOM producer's rules in jsdom. This runs
 * the same markup through the injected page bundle and through Chromium's own
 * tree, and asserts that every property key both carry has the same value.
 *
 * Exempt, each with its reason:
 * - `<select>`'s `haspopup`: Chromium says `menu`, the combobox default is
 *   `listbox` (B-8).
 * - `valuemin`/`valuemax`: pinned by the range-bounds cases, not here.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e aria-properties`
 */

import { nativeTree, pageBundleSource } from "@real-a11y-dev/browser";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

afterAll(async () => {
  await browser.close();
});

type Props = Record<string, Record<string, string>>;

/** Each element's properties by id, from both producers. */
async function propsById(): Promise<{ dom: Props; native: Props }> {
  await page.addScriptTag({ content: pageBundleSource() });
  const dom = await page.evaluate(() => {
    const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
      extractA11yTree(root: Element): {
        nodes: Map<
          string,
          {
            dom?: { attributes: Record<string, string> };
            a11y: { properties: Record<string, string> };
          }
        >;
      };
    };
    const out: Record<string, Record<string, string>> = {};
    for (const node of ra.extractA11yTree(document.body).nodes.values()) {
      const id = node.dom?.attributes["id"];
      if (id) out[id] = node.a11y.properties;
    }
    return out;
  });
  const native: Props = {};
  for (const node of (await nativeTree(page)).nodes.values()) {
    const id = node.dom?.attributes["id"];
    if (id) native[id] = node.a11y.properties;
  }
  return { dom, native };
}

const EXEMPT = new Set(["valuemin", "valuemax"]);
const SHARED = [
  "roledescription",
  "haspopup",
  "orientation",
  "autocomplete",
  "keyshortcuts",
  "level",
];

describe("ARIA properties, against Chromium", () => {
  it("agrees on every key both producers carry", async () => {
    await page.setContent(`
      <button id="rd" aria-roledescription="slide">x</button>
      <button id="rd-empty" aria-roledescription="">x</button>
      <button id="hp-menu" aria-haspopup="menu">y</button>
      <button id="hp-true" aria-haspopup="true">y</button>
      <button id="hp-garbage" aria-haspopup="garbage">y</button>
      <div id="cb" role="combobox" tabindex="0" aria-label="c" aria-expanded="false"></div>
      <div id="lb" role="listbox" tabindex="0" aria-label="l"></div>
      <div id="lb-h" role="listbox" tabindex="0" aria-orientation="horizontal" aria-label="l"></div>
      <div id="tl" role="tablist" aria-label="t"></div>
      <div id="tb" role="toolbar" aria-label="t"></div>
      <div id="mn" role="menu" aria-label="m"></div>
      <div id="mb" role="menubar" aria-label="m"></div>
      <div id="sl" role="slider" tabindex="0" aria-label="s" aria-valuenow="1"></div>
      <input id="range" type="range" aria-label="r">
      <hr id="hr">
      <input id="range-v" type="range" aria-label="v" style="writing-mode: vertical-lr">
      <input id="ac-dangling" list="missing" aria-label="a">
      <input id="ac-color" type="color" role="combobox" list="d" aria-label="c">
      <div role="tree" aria-label="owner" aria-owns="owned"></div>
      <div id="owned" role="treeitem">owned</div>
      <div id="sep" role="separator" tabindex="0" aria-label="sep" aria-valuenow="1"></div>
      <div id="sb" role="scrollbar" tabindex="0" aria-controls="lb" aria-valuenow="1"></div>
      <div id="tr" role="tree" aria-label="tr"></div>
      <div id="tg" role="treegrid" aria-label="tg"></div>
      <button id="rd-ws" aria-roledescription=" slide ">x</button>
      <input id="ac" aria-autocomplete="both" aria-label="a">
      <input id="ac-list" list="d" aria-label="a"><datalist id="d"><option value="x"></option></datalist>
      <button id="ks" aria-keyshortcuts="Alt+S">x</button>
      <div role="tree" aria-label="tree">
        <div id="ti1" role="treeitem" aria-expanded="true">a
          <div role="group"><div id="ti2" role="treeitem">b</div></div>
        </div>
        <div id="ti-lvl" role="treeitem" aria-level="3">c</div>
      </div>
      <ul><li id="li" aria-level="3">x<ul><li id="li2">y</li></ul></li></ul>
    `);
    const { dom, native } = await propsById();
    const compared: string[] = [];
    for (const [id, d] of Object.entries(dom)) {
      const n = native[id];
      if (!n) continue;
      for (const key of SHARED) {
        if (EXEMPT.has(key)) continue;
        if (!(key in d) && !(key in n)) continue;
        compared.push(`${id}.${key}`);
        expect(d[key], `${id} ${key}: dom vs native`).toBe(n[key]);
      }
    }
    expect(compared).toEqual(
      expect.arrayContaining([
        "rd.roledescription",
        "hp-menu.haspopup",
        "hp-true.haspopup",
        "cb.haspopup",
        "lb.orientation",
        "lb-h.orientation",
        "tl.orientation",
        "tb.orientation",
        "mn.orientation",
        "mb.orientation",
        "sl.orientation",
        "range.orientation",
        "hr.orientation",
        "range-v.orientation",
        "ac-color.autocomplete",
        "owned.level",
        "sep.orientation",
        "sb.orientation",
        "tr.orientation",
        "rd-ws.roledescription",
        "ac.autocomplete",
        "ac-list.autocomplete",
        "ks.keyshortcuts",
        "ti2.level",
        "ti-lvl.level",
      ]),
    );
    expect(dom["rd-empty"]).toEqual({});
    expect(dom["hp-garbage"]).toEqual({});
    expect(dom["li"]?.["level"]).toBeUndefined();
    expect(dom["li2"]?.["level"]).toBeUndefined();
  });

  it("<select>'s popup is the combobox default, listbox (Chromium says menu: B-8)", async () => {
    await page.setContent(
      `<select id="s" aria-label="s"><option>a</option></select>`,
    );
    const { dom } = await propsById();
    expect(dom["s"]?.["haspopup"]).toBe("listbox");
  });

  it("carries posinset, setsize, sort, the col/row keys and placeholder in the DOM tree only (CDP never sends them)", async () => {
    await page.setContent(`
      <div role="tree" aria-label="t">
        <div id="ti" role="treeitem" aria-level="2" aria-posinset="3" aria-setsize="5">x</div>
      </div>
      <table><tr><th id="th" aria-sort="ascending">H</th></tr></table>
      <div id="g" role="grid" aria-label="g" aria-colcount="4" aria-rowcount="-1">
        <div id="r" role="row" aria-rowindex="2">
          <div id="c" role="gridcell" aria-colindex="3" aria-colspan="2" aria-rowspan="1">c</div>
        </div>
      </div>
      <input id="ph" placeholder="Search">
      <div id="aph" role="textbox" tabindex="0" aria-label="a" aria-placeholder="Type"></div>
    `);
    const { dom, native } = await propsById();
    expect(dom["ti"]).toMatchObject({ posinset: "3", setsize: "5" });
    expect(dom["th"]?.["sort"]).toBe("ascending");
    expect(dom["g"]).toMatchObject({ colcount: "4", rowcount: "-1" });
    expect(dom["r"]?.["rowindex"]).toBe("2");
    expect(dom["c"]).toMatchObject({
      colindex: "3",
      colspan: "2",
      rowspan: "1",
    });
    expect(dom["ph"]?.["placeholder"]).toBe("Search");
    expect(dom["aph"]?.["placeholder"]).toBe("Type");
    // Chromium sends none of these over CDP, so native carries none: the
    // spec-correct side of the gap, not a parity regression.
    const DOM_ONLY = [
      "posinset",
      "setsize",
      "sort",
      "colindex",
      "colcount",
      "colspan",
      "rowindex",
      "rowcount",
      "rowspan",
      "placeholder",
    ];
    for (const props of Object.values(native)) {
      for (const key of DOM_ONLY) expect(props).not.toHaveProperty(key);
    }
    for (const props of Object.values(dom)) {
      expect(props).not.toHaveProperty("valuenow");
      expect(props).not.toHaveProperty("valuetext");
    }
  });

  describe("live regions, multiselectable, modal and multiline", () => {
    type Facts = {
      properties: Record<string, string>;
      states: Record<string, string | boolean>;
    };

    /** Each element's properties and states by id, from both producers. */
    async function factsById(): Promise<{
      dom: Record<string, Facts>;
      native: Record<string, Facts>;
    }> {
      await page.addScriptTag({ content: pageBundleSource() });
      const dom = await page.evaluate(() => {
        const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
          extractA11yTree(root: Element): {
            nodes: Map<
              string,
              {
                dom?: { attributes: Record<string, string> };
                a11y: {
                  properties: Record<string, string>;
                  states: Record<string, string | boolean>;
                };
              }
            >;
          };
        };
        const out: Record<string, Facts> = {};
        for (const node of ra.extractA11yTree(document.body).nodes.values()) {
          const id = node.dom?.attributes["id"];
          if (id) {
            out[id] = {
              properties: node.a11y.properties,
              states: node.a11y.states,
            };
          }
        }
        return out;
      });
      const native: Record<string, Facts> = {};
      for (const node of (await nativeTree(page)).nodes.values()) {
        const id = node.dom?.attributes["id"];
        if (id) {
          native[id] = {
            properties: node.a11y.properties,
            states: node.a11y.states,
          };
        }
      }
      return { dom, native };
    }

    const PROPS = ["live", "atomic", "relevant", "multiselectable"];
    const STATES = ["modal", "multiline"];

    // One element per row of the Chromium 157 probe. The two rows where the
    // spec wins over Chromium are exempt (`live-garbage`, `rel-garbage`) and
    // pinned apart below.
    const MARKUP = `
      <div id="st" role="status"><p id="st-p">p</p><b id="st-b">b</b><button id="st-btn">x</button></div>
      <output id="out">o</output>
      <div id="al" role="alert">a</div>
      <div id="lg" role="log">l</div>
      <div id="tm" role="timer">t</div>
      <div id="mq" role="marquee">m</div>
      <div id="st-off" role="status" aria-live="off">s</div>
      <div id="lv-pol" aria-live="polite">p</div>
      <div id="lv-ass" aria-live="assertive">a</div>
      <div id="st-all" role="status" aria-atomic="false" aria-relevant="all">s</div>
      <div id="rel-ord" aria-live="polite" aria-relevant="text additions">r</div>
      <div id="rel-rem" aria-live="polite" aria-relevant="removals">r</div>
      <div id="live-garbage" aria-live="garbage">g</div>
      <div id="rel-garbage" aria-live="polite" aria-relevant="garbage">g</div>
      <div id="al-st" role="alert">a<div id="al-st-in" role="status">s</div></div>
      <div id="lb" role="listbox" tabindex="0" aria-label="l"></div>
      <div id="tl" role="tablist" aria-label="t"></div>
      <div id="tr" role="tree" aria-label="t"></div>
      <div id="gr" role="grid" aria-label="g"></div>
      <div id="tg" role="treegrid" aria-label="g"></div>
      <div id="mn" role="menu" aria-label="m"></div>
      <select id="sel-m" multiple aria-label="s"><option>a</option></select>
      <div id="lb-m" role="listbox" tabindex="0" aria-multiselectable="true" aria-label="l"></div>
      <div id="lb-yes" role="listbox" tabindex="0" aria-multiselectable="yes" aria-label="l"></div>
      <div id="lb-up" role="listbox" tabindex="0" aria-multiselectable="TRUE" aria-label="l"></div>
      <select id="sel" aria-label="s"><option>a</option></select>
      <input id="in" aria-label="i">
      <input id="in-ml" aria-multiline="true" aria-label="i">
      <textarea id="ta" aria-label="t"></textarea>
      <div id="ce" role="textbox" contenteditable aria-multiline="true" aria-label="c"></div>
      <div id="ce-plain" role="textbox" contenteditable aria-label="c"></div>
      <div id="ce-off" role="textbox" contenteditable aria-multiline="false" aria-label="c"></div>
      <textarea id="ta-off" aria-multiline="false" aria-label="t"></textarea>
      <div id="tb-plain" role="textbox" tabindex="0" aria-label="c"></div>
      <div id="tb-on" role="textbox" tabindex="0" aria-multiline="true" aria-label="c"></div>
      <div id="dlg-m" role="dialog" aria-modal="true" aria-label="d"></div>
      <div id="dlg-f" role="dialog" aria-modal="false" aria-label="d"></div>
      <dialog id="dlg-n" open aria-label="d">x</dialog>
    `;

    it("agrees on every one of these keys", async () => {
      await page.setContent(MARKUP);
      const { dom, native } = await factsById();
      const exempt = new Set(["live-garbage", "rel-garbage"]);
      const compared: string[] = [];
      for (const [id, d] of Object.entries(dom)) {
        const n = native[id];
        if (!n || exempt.has(id)) continue;
        for (const key of PROPS) {
          compared.push(`${id}.${key}`);
          expect(d.properties[key], `${id} ${key}: dom vs native`).toBe(
            n.properties[key],
          );
        }
        for (const key of STATES) {
          compared.push(`${id}:${key}`);
          expect(d.states[key], `${id} ${key}: dom vs native`).toBe(
            n.states[key],
          );
        }
      }
      expect(compared).toEqual(
        expect.arrayContaining([
          "st.live",
          "out.live",
          "al.live",
          "lg.atomic",
          "tm.live",
          "st-off.live",
          "lv-pol.atomic",
          "st-all.relevant",
          "rel-ord.relevant",
          "rel-rem.relevant",
          "al-st-in.live",
          "lb.multiselectable",
          "tg.multiselectable",
          "mn.multiselectable",
          "sel-m.multiselectable",
          "lb-m.multiselectable",
          "lb-yes.multiselectable",
          "lb-up.multiselectable",
          "sel.multiselectable",
          "in:multiline",
          "in-ml:multiline",
          "ta:multiline",
          "ce:multiline",
          "ce-plain:multiline",
          "ce-off:multiline",
          "ta-off:multiline",
          "tb-plain:multiline",
          "tb-on:multiline",
          "dlg-m:modal",
          "dlg-f:modal",
          "dlg-n:modal",
        ]),
      );
    });

    it("pins the implicit values of a role=status region, on its root only", async () => {
      await page.setContent(MARKUP);
      const { dom, native } = await factsById();
      for (const tree of [dom, native]) {
        expect(tree["st"]?.properties).toMatchObject({
          live: "polite",
          atomic: "true",
          relevant: "additions text",
        });
        expect(tree["tm"]?.properties).not.toHaveProperty("live");
        expect(tree["st-off"]?.properties).not.toHaveProperty("live");
        expect(tree["lb"]?.properties["multiselectable"]).toBe("false");
        expect(tree["dlg-n"]?.states["modal"]).toBe(false);
      }
      for (const id of ["st-p", "st-b", "st-btn"]) {
        expect(dom[id]?.properties ?? {}).not.toHaveProperty("live");
        expect(native[id]?.properties ?? {}).not.toHaveProperty("live");
      }
    });

    it("names the two rows where the spec wins over Chromium", async () => {
      await page.setContent(MARKUP);
      const { dom, native } = await factsById();
      // An invalid aria-live is not a live region; Chromium passes it through.
      expect(dom["live-garbage"]?.properties ?? {}).not.toHaveProperty("live");
      expect(native["live-garbage"]?.properties["live"]).toBe("garbage");
      // An aria-relevant with no valid token is the default; Chromium passes
      // the token through.
      expect(dom["rel-garbage"]?.properties["relevant"]).toBe("additions text");
      expect(native["rel-garbage"]?.properties["relevant"]).toBe("garbage");
    });
  });
});
