/**
 * Chromium exposes a `<dl>` as `DescriptionList`, a date input as `Date`, a
 * time input as `InputTime`, and an unnamed `<form>` as `form`. HTML-AAM maps
 * the first three itself (`list`, 3.5.36; `html-input-date`, 3.5.61;
 * `html-input-time`, 3.5.78) and says an unnamed form is not exposed as a
 * landmark (3.5.45). The native vocabulary prints those roles, and drops the
 * unnamed form, so both producers agree on them.
 *
 * `ax-normalize.test.ts` pins the rules over hand-built nodes; this checks the
 * tokens Chromium really sends.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e native-html-roles`
 */

import { nativeTree, pageBundleSource } from "@real-a11y-dev/browser";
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

const HTML = `<!doctype html><html lang="en"><body><main>
  <h1>Order</h1>
  <dl><dt>Plan</dt><dd>Basic</dd></dl>
  <form>
    <label for="d">Day</label><input id="d" type="date" required>
    <label for="t">Start</label><input id="t" type="time" required>
    <button>Save</button>
  </form>
  <form aria-label="Named"><input aria-label="Note"></form>
</main></body></html>`;

/** `role "name"` of every node, per producer. */
async function lines(): Promise<{ dom: string[]; native: string[] }> {
  await page.setContent(HTML);
  await page.addScriptTag({ content: pageBundleSource() });
  const dom = await page.evaluate(() => {
    const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
      extractA11yTree(root: Element): {
        nodes: Map<string, { a11y: { role: string; name: string } }>;
      };
    };
    return [...ra.extractA11yTree(document.body).nodes.values()].map(
      (n) => `${n.a11y.role} "${n.a11y.name}"`,
    );
  });
  const tree = await nativeTree(page);
  expect(tree.source.producer).toBe("native");
  const native = [...tree.nodes.values()].map(
    (n) => `${n.a11y.role} "${n.a11y.name}"`,
  );
  return { dom, native };
}

describe("HTML-AAM roles Chromium exposes under its own tokens", () => {
  it("prints list, html-input-date and html-input-time in both producers", async () => {
    const { dom, native } = await lines();
    for (const line of [
      'list ""',
      'html-input-date "Day"',
      'html-input-time "Start"',
      'form "Named"',
    ]) {
      expect(dom, `dom ${line}`).toContain(line);
      expect(native, `native ${line}`).toContain(line);
    }
    for (const token of ["DescriptionList", "Date", "InputTime"]) {
      expect(
        native.some((l) => l.startsWith(`${token} `)),
        token,
      ).toBe(false);
    }
  });

  it("marks a focused unnamed form in a default native snapshot", async () => {
    // A page focuses `<form tabindex="-1">` after a failed submit. It is no
    // landmark, but the snapshot still shows where focus went.
    await page.setContent(
      `<main><form id="f" tabindex="-1"><button>Save</button></form></main>`,
    );
    await page.focus("#f");
    const out = serializeTree(await nativeTree(page));
    expect(out).toContain("generic [focused]");
    expect(out).not.toMatch(/^\s*form\b/m);
  });

  it("keeps no unnamed form as a landmark in either producer", async () => {
    const { dom, native } = await lines();
    expect(dom).not.toContain('form ""');
    expect(native).not.toContain('form ""');
  });
});
