/**
 * Chromium exposes many elements under role tokens of its own: `DateTime`,
 * `ColorWell`, `LayoutTable`, `Legend`, `Figcaption`, `DisclosureTriangle`,
 * `Iframe`, `MathMLMath`… None is a WAI-ARIA role or a computed role HTML-AAM
 * defines (§3.5.1). The native tree prints the role the specs name for each
 * element instead, and reads a `DateTime`'s input `type` from the DOM walk to
 * tell a month, week and local date-time input apart.
 *
 * `ax-normalize.test.ts` pins the table over hand-built nodes; this checks the
 * tokens Chromium really sends, and that none reaches the printed tree but
 * the MathML ones below `<math>`, which no spec this project follows names.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e native-vocabulary`
 */

import { nativeTree, resolveTarget } from "@real-a11y-dev/browser";
import { findAllByRole } from "@real-a11y-dev/core";
import { serializeTree } from "@real-a11y-dev/serialize";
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

// The issue's page, with the other elements Chromium gives a token of its own.
const HTML = `<!doctype html><html lang="en"><head><title>raw roles</title></head><body><main>
  <label>Month <input type="month"></label>
  <label>Week <input type="week"></label>
  <label>Meeting <input type="datetime-local"></label>
  <label>Colour <input type="color"></label>
  <table><tr><td>Layout cell</td></tr></table>
  <fieldset><legend>Shipping</legend><label>Street <input></label></fieldset>
  <figure><p>Chart goes here</p><figcaption>Sales by month</figcaption></figure>
  <details><summary>More</summary><p>Hidden text</p></details>
  <details name="faq"><summary>Grouped</summary><p>Answer</p></details>
  <iframe title="Embedded" srcdoc="<p>Inside</p>"></iframe>
  <iframe role="none" title="Bare" srcdoc="<p>Bare inside</p>"></iframe>
  <math><mi>x</mi></math>
  <p><abbr title="HyperText Markup Language">HTML</abbr> and <ruby>漢<rt>kan</rt></ruby></p>
  <canvas aria-label="Plot"></canvas>
  <object aria-label="Doc" data="data:text/html,<p>o</p>"></object>
  <embed aria-label="Widget" type="text/html" src="data:text/html,<p>e</p>">
  <svg><text>Label</text></svg>
</main></body></html>`;

async function read() {
  await page.setContent(HTML);
  // Let the frames load, so their rows are in the tree.
  await page.waitForLoadState("load");
  const tree = await nativeTree(page);
  expect(tree.source.producer).toBe("native");
  return tree;
}

describe("native tree: Chromium's role tokens print as the specs' roles", () => {
  it("prints each element's spec role, and no Blink token but MathML's", async () => {
    const tree = await read();
    const roles = [...tree.nodes.values()].map((n) => n.a11y.role);
    const tokens = roles.filter(
      (r) => /[A-Z]/.test(r) && !/^MathML[A-Z]/.test(r),
    );
    expect(tokens).toEqual([]);

    const lines = serializeTree(tree, { mode: "a11y" }).split("\n");
    const line = (start: string) =>
      lines.find((l) => l.trimStart().startsWith(start));
    expect(line('html-input-month "Month"')).toBeDefined();
    expect(line('html-input-week "Week"')).toBeDefined();
    expect(line('html-input-datetime-local "Meeting"')).toBeDefined();
    expect(line('html-input-color "Colour"')).toBeDefined();
    expect(line('cell "Layout cell"')).toBeDefined();
    expect(line('html-legend "Shipping"')).toBeDefined();
    expect(line('caption "Sales by month"')).toBeDefined();
    expect(line('html-summary "More"')).toMatch(/expanded=false/);
    expect(line('html-summary "Grouped"')).toMatch(/expanded=false/);
    expect(line('html-iframe "Embedded"')).toBeDefined();
    expect(line("math")).toBeDefined();
    expect(roles).toEqual(
      expect.arrayContaining([
        "table",
        "row",
        "html-abbr",
        "html-ruby",
        "html-canvas",
        "html-object",
        "html-embed",
        "graphics-document",
      ]),
    );
  });

  it("still puts each frame's document under its row", async () => {
    const tree = await read();
    for (const [title, text] of [
      ["Embedded", "Inside"],
      ["Bare", "Bare inside"],
    ]) {
      const row = [...tree.nodes.values()].find(
        (n) => n.a11y.role === "html-iframe" && n.a11y.name === title,
      );
      expect(row, title).toBeDefined();
      const inside = row!.childIds.map((id) => tree.nodes.get(id)!);
      expect(inside.map((n) => n.a11y.name)).toContain(text);
    }
  });

  it("answers a role query and a target in ARIA's terms", async () => {
    const tree = await read();
    expect(findAllByRole(tree, "cell").map((n) => n.a11y.name)).toContain(
      "Layout cell",
    );
    expect(
      resolveTarget(tree, { role: "cell", name: "Layout cell" }).kind,
    ).toBe("resolved");
  });
});
