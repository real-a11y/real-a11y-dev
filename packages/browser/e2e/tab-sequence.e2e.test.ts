/**
 * Frames in the DOM producer's tab sequence, against what Chromium's Tab does.
 *
 * A frame is listed once, where Tab enters it, however many stops it holds.
 * `<iframe>` and an `<object>` showing a document are stops; an image, a failed
 * load, `display: contents`, `inert`, `visibility: hidden` and a negative
 * `tabindex` are not. This depends on layout and a real nested document, so
 * jsdom cannot close it.
 *
 * A keyboard-focusable scroller (Chromium 130+) is a stop too: a container
 * whose content overflows on a scrolling axis, with no `tabindex` and no stop
 * inside it. The walk reads its layout, which only a real browser has.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e tab-sequence`
 */

import { pageBundleSource } from "@real-a11y-dev/browser";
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

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const HTML_DOC = "data:text/html,<button>o</button>";
const SVG_DOC =
  "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>";

/** The DOM producer's sequence, by accessible name, or role when unnamed. */
async function domSequence(): Promise<string[]> {
  await page.addScriptTag({ content: pageBundleSource() });
  return page.evaluate(() => {
    const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
      extractDomTree(root: Element): unknown;
      getTabSequence(tree: unknown): Array<{ id: string }>;
    };
    const tree = ra.extractDomTree(document.body) as {
      nodes: Map<string, { a11y: { name: string; role: string } }>;
    };
    return ra
      .getTabSequence(tree)
      .map((n) => tree.nodes.get(n.id)!.a11y)
      .map((a) => a.name || a.role);
  });
}

/**
 * What Tab focuses, as `data-t` of the first thing focused in each element
 * on the page's top document. A press that moves focus inside a frame counts
 * as the frame, once.
 */
async function chromiumSequence(): Promise<string[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  const seen: string[] = [];
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    const t = await page.evaluate(() => {
      // Down through open shadow roots, to the element that has focus; the
      // nearest label on the way down names it.
      let active = document.activeElement;
      let label = active?.getAttribute("data-t") ?? null;
      while (active?.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement;
        label = active.getAttribute("data-t") ?? label;
      }
      return label ?? (active === document.body ? "<body>" : "?");
    });
    if (t === "<body>") break;
    if (seen[seen.length - 1] === t) continue;
    // Some Chromium builds wrap to the first stop instead of leaving the page.
    if (seen.includes(t)) break;
    seen.push(t);
    if (seen.length > 12) break;
  }
  return seen;
}

async function both(html: string) {
  await page.setContent(html);
  // `object` data: URLs load asynchronously.
  await page.waitForLoadState("load");
  await page.waitForTimeout(150);
  const dom = await domSequence();
  const real = await chromiumSequence();
  // The DOM sequence must be what Tab actually visits, frame entries included.
  expect(dom).toEqual(real);
  return { dom, real };
}

const FRAME = (attrs = "") =>
  `<iframe srcdoc="<button>in</button>" title="if" data-t="if" ${attrs}></iframe>`;

describe("frames in the tab sequence", () => {
  it("lists an iframe, an object and media where Tab enters them", async () => {
    const { dom } = await both(
      `<a href="/" data-t="a1">a1</a>${FRAME()}<object data="${HTML_DOC}" data-t="generic"></object><video controls data-t="video"></video><a href="/" data-t="a2">a2</a>`,
    );
    expect(dom).toEqual(["a1", "if", "generic", "video", "a2"]);
  });

  it("lists a frame between the controls around it", async () => {
    const { dom, real } = await both(
      `<button data-t="before">before</button>${FRAME()}<button data-t="after">after</button>`,
    );
    expect(dom).toEqual(["before", "if", "after"]);
    expect(real[0]).toBe("before");
    expect(real).toContain("after");
  });

  it("lists a frame holding three buttons once", async () => {
    const { dom } = await both(
      `<button data-t="before">before</button><iframe srcdoc="<button>1</button><button>2</button><button>3</button>" title="if" data-t="if"></iframe><button data-t="after">after</button>`,
    );
    expect(dom).toEqual(["before", "if", "after"]);
  });

  it.each([
    ["text only", `<iframe srcdoc="text" title="if" data-t="if"></iframe>`],
    ["about:blank", `<iframe title="if" data-t="if"></iframe>`],
  ])("lists an empty frame (%s) once", async (_name, frame) => {
    const { dom } = await both(
      `<button data-t="before">before</button>${frame}<button data-t="after">after</button>`,
    );
    expect(dom).toEqual(["before", "if", "after"]);
  });

  it.each([
    ["tabindex=-1", `tabindex="-1"`],
    ["inert", `inert`],
    ["visibility:hidden", `style="visibility:hidden"`],
    ["display:contents", `style="display:contents"`],
  ])("leaves a frame out with %s", async (_name, attrs) => {
    const { dom, real } = await both(
      `<button data-t="before">before</button>${FRAME(attrs)}<button data-t="after">after</button>`,
    );
    expect(dom).toEqual(["before", "after"]);
    expect(real).toEqual(["before", "after"]);
  });

  it("sorts a frame with a positive tabindex first", async () => {
    const { dom } = await both(
      `<button data-t="b1">b1</button>${FRAME(`tabindex="1"`)}<button data-t="b2">b2</button>`,
    );
    expect(dom).toEqual(["if", "b1", "b2"]);
  });

  it("keeps a role=presentation frame and an aria-disabled one a stop", async () => {
    const pres = await both(
      `<button data-t="before">before</button>${FRAME(`role="presentation"`)}<button data-t="after">after</button>`,
    );
    expect(pres.dom).toEqual(["before", "if", "after"]);
    const dis = await both(
      `<button data-t="before">before</button><div aria-disabled="true">${FRAME()}</div><button data-t="after">after</button>`,
    );
    expect(dis.dom).toEqual(["before", "if", "after"]);
  });

  it.each([
    ["an HTML document", HTML_DOC, true],
    ["an SVG document", SVG_DOC, true],
    ["a PNG", PNG, false],
  ])("treats an object showing %s", async (_name, data, stop) => {
    const { dom } = await both(
      `<button data-t="before">before</button><object data="${data}" data-t="generic"></object><button data-t="after">after</button>`,
    );
    expect(dom).toEqual(
      stop ? ["before", "generic", "after"] : ["before", "after"],
    );
  });

  it("leaves out an object with no data, and keeps a failed one's fallback", async () => {
    const none = await both(
      `<button data-t="before">before</button><object data-t="generic">text</object><button data-t="after">after</button>`,
    );
    expect(none.dom).toEqual(["before", "after"]);
    const failed = await both(
      `<button data-t="before">before</button><object data="http://127.0.0.1:1/x.html" data-t="generic"><button data-t="fb">fb</button></object><button data-t="after">after</button>`,
    );
    expect(failed.dom).toContain("fb");
    expect(failed.dom).not.toContain("generic");
  });
});

const TALL = `<p style="height:400px">tall</p>`;
const SCROLLER = (
  attrs = "",
  inner = TALL,
  style = "overflow:auto;height:40px",
) => `<div style="${style}" data-t="generic" ${attrs}>${inner}</div>`;
const END = `<button data-t="end">end</button>`;

describe("keyboard-focusable scrollers in the tab sequence", () => {
  it.each([
    ["overflows, nothing inside", SCROLLER(), true],
    [
      "overflows sideways only",
      SCROLLER(
        "",
        `<p style="width:900px">wide</p>`,
        "overflow-x:auto;width:40px",
      ),
      true,
    ],
    [
      "overflow-y: scroll, overflows",
      SCROLLER("", TALL, "overflow-y:scroll;height:40px"),
      true,
    ],
    [
      "overflow: auto, content fits",
      SCROLLER("", "<p>short</p>", "overflow:auto;height:80px"),
      false,
    ],
    [
      "overflow: scroll, content fits",
      SCROLLER("", "<p>short</p>", "overflow:scroll;height:80px"),
      false,
    ],
    [
      "overflow: hidden, overflows",
      SCROLLER("", TALL, "overflow:hidden;height:40px"),
      false,
    ],
    [
      "overflow: clip, overflows",
      SCROLLER("", TALL, "overflow:clip;height:40px"),
      false,
    ],
    ["tabindex=-1", SCROLLER(`tabindex="-1"`), false],
    ["tabindex=0 (one stop, not two)", SCROLLER(`tabindex="0"`), true],
    [
      "an aria-label",
      SCROLLER(`aria-label="sc"`).replace('data-t="generic"', 'data-t="sc"'),
      true,
    ],
    [
      "an <a> with no href",
      `<a style="display:block;overflow:auto;height:40px" data-t="tall">${TALL}</a>`,
      true,
    ],
    ["aria-disabled", `<div aria-disabled="true">${SCROLLER()}</div>`, true],
    [
      "a display: contents parent",
      `<div style="display:contents">${SCROLLER()}</div>`,
      true,
    ],
  ])("treats a scroller: %s", async (_name, html, stop) => {
    const { dom } = await both(`${html}${END}`);
    const first = dom[0];
    expect(dom).toEqual(stop ? [first, "end"] : ["end"]);
    if (stop) expect(first).toMatch(/^(generic|sc|tall)$/);
  });

  it.each([
    ["a button", TALL + `<button data-t="in">in</button>`, ["in", "end"]],
    [
      "a contenteditable host",
      TALL + `<div contenteditable data-t="generic">e</div>`,
      ["generic", "end"],
    ],
    [
      "an iframe",
      TALL + `<iframe srcdoc="x" title="if" data-t="if"></iframe>`,
      ["if", "end"],
    ],
    [
      "only tabindex=-1",
      TALL + `<button tabindex="-1">no</button>`,
      ["generic", "end"],
    ],
    [
      "a disabled button",
      TALL + `<button disabled>no</button>`,
      ["generic", "end"],
    ],
    [
      "a display: none button",
      TALL + `<button style="display:none">no</button>`,
      ["generic", "end"],
    ],
    [
      "a visibility: hidden button",
      TALL + `<button style="visibility:hidden">no</button>`,
      ["generic", "end"],
    ],
    ["an inert button", TALL + `<button inert>no</button>`, ["generic", "end"]],
    ["an <a> with no href", TALL + `<a>no</a>`, ["generic", "end"]],
  ])("a scroller holding %s", async (_name, inner, expected) => {
    const { dom } = await both(
      SCROLLER("", inner).replace('data-t="generic"', 'data-t="generic"') + END,
    );
    expect(dom).toEqual(expected);
  });

  it("lists only the inner scroller of two nested ones", async () => {
    const { dom } = await both(
      `<div style="overflow:auto;height:60px"><div style="overflow:auto;height:40px" data-t="generic">${TALL}</div><p style="height:400px">more</p></div>${END}`,
    );
    expect(dom).toEqual(["generic", "end"]);
  });

  it("sees a button in an open shadow root", async () => {
    await page.setContent(
      `<div id="h" data-t="in" style="overflow:auto;height:40px"></div>${END}`,
    );
    await page.evaluate(() => {
      const root = document.getElementById("h")!.attachShadow({ mode: "open" });
      root.innerHTML = `<p style="height:400px">tall</p><button>in</button>`;
    });
    expect(await domSequence()).toEqual(["in", "end"]);
    expect(await chromiumSequence()).toEqual(["in", "end"]);
  });

  it("leaves out a scroller inside an inert wrapper, even as the walk's root", async () => {
    await page.setContent(
      `<section inert>${SCROLLER(`id="log"`)}</section>${END}`,
    );
    await page.addScriptTag({ content: pageBundleSource() });
    const names = await page.evaluate(() => {
      const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
        extractDomTree(root: Element): unknown;
        getTabSequence(tree: unknown): Array<{ id: string }>;
      };
      return ra
        .getTabSequence(ra.extractDomTree(document.getElementById("log")!))
        .map((n) => n.id);
    });
    expect(names).toEqual([]);
  });

  it("lists a scroller inside a modal dialog that sits in an inert wrapper", async () => {
    await page.setContent(
      `<section inert><dialog id="d"><button data-t="start">start</button>${SCROLLER()}<button data-t="fin">fin</button></dialog></section>${END}`,
    );
    await page.evaluate(() =>
      (document.getElementById("d") as HTMLDialogElement).showModal(),
    );
    const dom = await domSequence();
    expect(dom).toEqual(["start", "generic", "fin"]);
    // showModal() focuses `start`, and Tab after the blur resumes from there.
    const real = await chromiumSequence();
    expect(real.slice(0, 2)).toEqual(["generic", "fin"]);
  });
});

/** The `tabSequenceSnapshot()` the CLI's `tabs` prints, by name (else role). */
async function snapshotSequence(): Promise<string[]> {
  await page.addScriptTag({ content: pageBundleSource() });
  const text = await page.evaluate(() => {
    const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
      tabSequenceSnapshot(root: Element, o: { states: boolean }): string;
    };
    return ra.tabSequenceSnapshot(document.body, { states: false });
  });
  if (text === "(nothing focusable)") return [];
  return text.split("\n").map((line) => {
    const m = /^(\S+)(?: "(.*?)")?(?: \[aria-hidden\])?(?: \[focused\])?$/.exec(
      line,
    );
    return m ? (m[2] ?? m[1]!) : line;
  });
}

/** `both`, and the shipped snapshot says the same. */
async function agree(html: string): Promise<string[]> {
  const { dom } = await both(html);
  expect(await snapshotSequence()).toEqual(dom);
  return dom;
}

/** A radio whose accessible name is its `data-t`. */
const R = (t: string, attrs = "") =>
  `<input type="radio" aria-label="${t}" data-t="${t}" ${attrs}>`;
const B = (t: string, attrs = "") =>
  `<button data-t="${t}" ${attrs}>${t}</button>`;

describe("radio groups in the tab sequence", () => {
  it.each([
    [
      "two groups (Repro page 1)",
      `${R("r1", 'name="r"')}${R("r2", 'name="r" checked')}${R("r3", 'name="r"')}${R("q1", 'name="q"')}${R("q2", 'name="q"')}${END}`,
      ["r2", "q1", "end"],
    ],
    [
      "unnamed radios",
      `${R("u1")}${R("u2")}${R("u3")}${END}`,
      ["u1", "u2", "u3", "end"],
    ],
    [
      "unnamed radios, the middle one checked",
      `${R("u1")}${R("u2", "checked")}${R("u3")}${END}`,
      ["u1", "u2", "u3", "end"],
    ],
    [
      'name=""',
      `${R("e1", 'name=""')}${R("e2", 'name=""')}${END}`,
      ["e1", "e2", "end"],
    ],
    [
      "one name in two forms",
      `<form>${R("a1", 'name="n"')}${R("a2", 'name="n"')}</form><form>${R("b1", 'name="n"')}${R("b2", 'name="n"')}</form>${END}`,
      ["a1", "b1", "end"],
    ],
    [
      "a form attribute joining a form",
      `<form id="f">${R("a1", 'name="n"')}</form>${R("x", 'name="n" form="f"')}${R("loose", 'name="n"')}${END}`,
      ["a1", "loose", "end"],
    ],
    [
      "one radio in a form, one outside",
      `<form>${R("f1", 'name="n"')}</form>${R("o1", 'name="n"')}${END}`,
      ["f1", "o1", "end"],
    ],
    [
      "names that differ in case",
      `${R("c1", 'name="Size"')}${R("c2", 'name="size"')}${END}`,
      ["c1", "c2", "end"],
    ],
    [
      "a checked radio that is disabled",
      `${R("r1", 'name="r"')}${R("r2", 'name="r" checked disabled')}${R("r3", 'name="r"')}${END}`,
      ["r1", "end"],
    ],
    [
      "a checked radio with display:none",
      `${R("r1", 'name="r"')}${R("r2", 'name="r" checked style="display:none"')}${R("r3", 'name="r"')}${END}`,
      ["r1", "end"],
    ],
    [
      "a checked radio with visibility:hidden",
      `${R("r1", 'name="r"')}${R("r2", 'name="r" checked style="visibility:hidden"')}${R("r3", 'name="r"')}${END}`,
      ["r1", "end"],
    ],
    [
      "a checked radio with tabindex=-1",
      `${R("r1", 'name="r"')}${R("r2", 'name="r" checked tabindex="-1"')}${R("r3", 'name="r"')}${END}`,
      ["r1", "end"],
    ],
    [
      "a checked radio in a disabled fieldset",
      `<fieldset disabled>${R("r1", 'name="r" checked')}</fieldset>${R("r2", 'name="r"')}${END}`,
      ["r2", "end"],
    ],
    [
      "nothing checked, the first disabled",
      `${R("r1", 'name="r" disabled')}${R("r2", 'name="r"')}${END}`,
      ["r2", "end"],
    ],
    [
      "nothing checked, a button between",
      `${R("r1", 'name="r"')}${B("mid")}${R("r2", 'name="r"')}${END}`,
      ["r1", "mid", "end"],
    ],
    [
      "nothing checked, a positive tabindex on the second",
      `${B("b0")}${R("r1", 'name="r"')}${R("r2", 'name="r" tabindex="1"')}${END}`,
      ["r2", "b0", "end"],
    ],
    [
      "nothing checked, a positive tabindex on the third",
      `${B("b0")}${R("r1", 'name="r"')}${R("r2", 'name="r"')}${R("r3", 'name="r" tabindex="1"')}${END}`,
      ["r3", "b0", "end"],
    ],
    [
      "a positive tabindex on each of a checked and an unchecked one",
      `${B("b0")}${R("r1", 'name="r" tabindex="1"')}${R("r2", 'name="r" checked tabindex="2"')}${END}`,
      ["r2", "b0", "end"],
    ],
    [
      "a checked radio with an authored role=button",
      `${R("r1", 'name="r"')}${R("r2", 'name="r" checked role="button" aria-pressed="true"')}${END}`,
      ["r2", "end"],
    ],
    [
      "a checked radio inside aria-hidden",
      `${R("r1", 'name="r"')}${R("r2", 'name="r" checked aria-hidden="true"')}${R("r3", 'name="r"')}${END}`,
      ["r2", "end"],
    ],
    [
      "role=radio elements",
      `<div role="radiogroup" aria-label="g"><div role="radio" tabindex="0" aria-checked="false" aria-label="a1" data-t="a1"></div><div role="radio" tabindex="0" aria-checked="false" aria-label="a2" data-t="a2"></div></div>${END}`,
      ["a1", "a2", "end"],
    ],
  ])("%s", async (_name, html, expected) => {
    expect(await agree(html)).toEqual(expected);
  });

  /** A shadow host named `t`, holding the radios `labels` of one name. */
  async function shadowPage(parts: string): Promise<void> {
    await page.setContent(`${parts}${END}`);
    await page.evaluate(() => {
      for (const host of document.querySelectorAll<HTMLElement>(
        "[data-host]",
      )) {
        const labels = host.dataset.host!.split(",");
        host.attachShadow({ mode: "open" }).innerHTML = labels
          .map(
            (l) =>
              `<input type="radio" name="n" aria-label="${l}" data-t="${l}">`,
          )
          .join("");
      }
    });
  }

  it("groups the same name per shadow root", async () => {
    await shadowPage(
      `<div data-host="h1:s1,h1:s2"></div><div data-host="h2:s1,h2:s2"></div>`,
    );
    const expected = ["h1:s1", "h2:s1", "end"];
    expect(await domSequence()).toEqual(expected);
    expect(await chromiumSequence()).toEqual(expected);
  });

  it("keeps a light radio and a shadow one of one name apart", async () => {
    await shadowPage(
      `${R("L1", 'name="n"')}<div data-host="h1:s1"></div>${R("L2", 'name="n"')}`,
    );
    const expected = ["L1", "h1:s1", "end"];
    expect(await domSequence()).toEqual(expected);
    expect(await chromiumSequence()).toEqual(expected);
  });
});

describe("a focusable control inside aria-hidden, in the tab sequence", () => {
  const HIDDEN = (inner: string, attrs = "") =>
    `<div aria-hidden="true" ${attrs}>${inner}</div>`;

  it.each([
    ["a button (Repro page 2)", `${HIDDEN(B("hb"))}${END}`, ["hb", "end"]],
    [
      "aria-hidden on the button itself",
      `${B("hb", 'aria-hidden="true"')}${END}`,
      ["hb", "end"],
    ],
    [
      "a button with tabindex=-1",
      `${HIDDEN(B("hb", 'tabindex="-1"'))}${END}`,
      ["end"],
    ],
    [
      "a wrapper with visibility:hidden",
      `${HIDDEN(B("hb"), 'style="visibility:hidden"')}${END}`,
      ["end"],
    ],
    ["a wrapper with inert", `${HIDDEN(B("hb"), "inert")}${END}`, ["end"]],
    [
      "a div with tabindex=0",
      `<div aria-hidden="true" tabindex="0" aria-label="hd" data-t="hd"></div>${END}`,
      ["hd", "end"],
    ],
    [
      "radios of a group",
      `${HIDDEN(`${R("r1", 'name="r"')}${R("r2", 'name="r"')}`)}${END}`,
      ["r1", "end"],
    ],
    [
      'aria-hidden="false" inside aria-hidden="true"',
      `${HIDDEN(`<div aria-hidden="false">${B("hb")}</div>`)}${END}`,
      ["hb", "end"],
    ],
    [
      "a link with a positive tabindex",
      `${B("b0")}${HIDDEN(`<a href="/" tabindex="1" aria-label="ha" data-t="ha"></a>`)}${END}`,
      ["ha", "b0", "end"],
    ],
    [
      "an overflowing scroller",
      `<div aria-hidden="true" style="overflow:auto;height:40px" aria-label="sc" data-t="sc">${TALL}</div>${END}`,
      ["sc", "end"],
    ],
    [
      "an overflowing scroller holding only a hidden button",
      `<div style="overflow:auto;height:40px" data-t="generic">${TALL}${HIDDEN(B("hb"))}</div>${END}`,
      ["hb", "end"],
    ],
    [
      "an iframe",
      HIDDEN(
        `<iframe srcdoc="<button>in</button>" title="if" data-t="if"></iframe>`,
      ) + END,
      ["if", "end"],
    ],
    [
      "a display:none button, which stays out",
      `<div style="display:none">${B("hb")}</div>${END}`,
      ["end"],
    ],
    [
      "a button in a closed <details>, which stays out",
      `<details><summary data-t="sum">sum</summary>${B("hb")}</details>${END}`,
      ["sum", "end"],
    ],
  ])("%s", async (_name, html, expected) => {
    expect(await agree(html)).toEqual(expected);
  });

  it("prints the marker in the snapshot", async () => {
    await page.setContent(`<div aria-hidden="true">${B("hb")}</div>${END}`);
    await page.addScriptTag({ content: pageBundleSource() });
    const text = await page.evaluate(() => {
      const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
        tabSequenceSnapshot(root: Element, o: { states: boolean }): string;
      };
      return ra.tabSequenceSnapshot(document.body, { states: false });
    });
    expect(text).toBe('button "hb" [aria-hidden]\nbutton "end"');
  });
});

describe("a slotted control behind an aria-hidden slot, in the tab sequence", () => {
  /**
   * A host holding a slotted button, whose shadow root is `shadow`. Chromium
   * tabs to the button wherever the `aria-hidden` sits.
   */
  async function slotPage(shadow: string): Promise<void> {
    await page.setContent(`<div id="h">${B("sb")}</div>${END}`);
    await page.evaluate((html) => {
      document.getElementById("h")!.attachShadow({ mode: "open" }).innerHTML =
        html;
    }, shadow);
  }

  async function snapshotText(): Promise<string> {
    await page.addScriptTag({ content: pageBundleSource() });
    return page.evaluate(() => {
      const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
        tabSequenceSnapshot(root: Element, o: { states: boolean }): string;
      };
      return ra.tabSequenceSnapshot(document.body, { states: false });
    });
  }

  async function a11yNames(): Promise<string[]> {
    await page.addScriptTag({ content: pageBundleSource() });
    return page.evaluate(() => {
      const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
        extractA11yTree(root: Element): {
          nodes: Map<string, { a11y: { name: string } }>;
        };
      };
      return [...ra.extractA11yTree(document.body).nodes.values()].map(
        (n) => n.a11y.name,
      );
    });
  }

  it.each([
    ["the slot", `<slot aria-hidden="true"></slot>`],
    [
      "a wrapper around the slot",
      `<section aria-hidden="true"><slot></slot></section>`,
    ],
  ])(
    "lists and marks the button when %s is aria-hidden",
    async (_n, shadow) => {
      await slotPage(shadow);
      expect(await chromiumSequence()).toEqual(["sb", "end"]);
      expect(await domSequence()).toEqual(["sb", "end"]);
      expect(await snapshotText()).toBe(
        'button "sb" [aria-hidden]\nbutton "end"',
      );
    },
  );

  it("lists and marks a button that is a hidden slot's fallback content", async () => {
    await page.setContent(`<div id="h"></div>${END}`);
    await page.evaluate(() => {
      document.getElementById("h")!.attachShadow({ mode: "open" }).innerHTML =
        `<slot aria-hidden="true"><button data-t="fb">fb</button></slot>`;
    });
    expect(await chromiumSequence()).toEqual(["fb", "end"]);
    expect(await domSequence()).toEqual(["fb", "end"]);
    expect(await a11yNames()).not.toContain("fb");
  });

  it("leaves out a button an inert slot forwards into an aria-hidden one", async () => {
    await page.setContent(`<div id="o">${B("sb")}</div>${END}`);
    await page.evaluate(() => {
      const outer = document
        .getElementById("o")!
        .attachShadow({ mode: "open" });
      outer.innerHTML = `<div id="i"><slot inert></slot></div>`;
      outer.getElementById("i")!.attachShadow({ mode: "open" }).innerHTML =
        `<slot aria-hidden="true"></slot>`;
    });
    expect(await chromiumSequence()).toEqual(["end"]);
    expect(await domSequence()).toEqual(["end"]);
  });

  it("leaves the button out of the a11y view", async () => {
    await slotPage(`<slot aria-hidden="true"></slot>`);
    expect(await a11yNames()).not.toContain("sb");
    expect(await a11yNames()).toContain("end");
  });

  it("keeps a hidden slot's text out of the host's name", async () => {
    await page.setContent(
      `<div id="h" role="button"><span>secret</span></div>${END}`,
    );
    await page.evaluate(() => {
      document.getElementById("h")!.attachShadow({ mode: "open" }).innerHTML =
        `<slot aria-hidden="true"></slot><b>shown</b>`;
    });
    expect(await a11yNames()).toContain("shown");
    expect((await a11yNames()).join("|")).not.toContain("secret");
  });
});
