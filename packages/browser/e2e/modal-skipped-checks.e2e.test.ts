/**
 * While a modal dialog is open, the missing-`<h1>` and missing-`<main>` checks
 * are skipped and say so, on both producers, in real Chromium.
 *
 * Chromium leaves the page behind an open modal out of its tree, and so does
 * the DOM producer, so the tree alone can't tell "no `<main>`" from "hidden".
 * Both producers mark the open dialog `modal`, which is what the audit reads.
 * `collect-findings.test.ts` pins the messages in jsdom.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e modal-skipped-checks`
 */

import { collectFindings, skippedChecks } from "@real-a11y-dev/audit";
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

const RULES = ["heading-order", "landmark-structure"] as const;
const NOT_H1 =
  "Not checked: Missing <h1> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.";
const NOT_MAIN =
  "Not checked: Missing <main> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.";

// The page from the report.
const ORDERS = `<!doctype html><html lang="en"><head><title>Orders</title></head><body>
<main>
  <h1>Orders</h1>
  <button type="button" onclick="dlg.showModal()">Edit order</button>
  <p role="status" id="st"></p>
</main>
<dialog id="dlg" aria-labelledby="t">
  <h2 id="t">Edit order</h2>
  <label>Quantity <input value="1"></label>
  <button type="button" onclick="dlg.close()">Save</button>
</dialog>
</body></html>`;

const overHiddenPage = (hide: string) =>
  `<main ${hide}><h1>Orders</h1><p>Body</p></main>` +
  `<div role="dialog" aria-modal="true" aria-label="Edit order"><button>Save</button></div>`;

interface Seen {
  findings: string[];
  skipped: string[];
  modal: (string | boolean | undefined)[];
}

/** Findings, skips and each dialog's `modal` state, from both producers. */
async function both(): Promise<{ dom: Seen; native: Seen }> {
  await page.addScriptTag({ content: pageBundleSource() });
  const dom = await page.evaluate((rules) => {
    const ra = (globalThis as Record<string, unknown>).__realA11y__ as {
      collectFindings(root: Element, rules: string[]): { message: string }[];
      assertHeadingOrder(root: Element): void;
      assertLandmarkStructure(root: Element): void;
      extractA11yTree(root: Element): {
        nodes: Map<
          string,
          { a11y: { role: string; states: Record<string, unknown> } }
        >;
      };
    };
    // The bundle has no `skippedChecks`; its assertions name each skip on a
    // `Not checked:` line, which is the same message.
    const skipped: string[] = [];
    for (const assert of [ra.assertHeadingOrder, ra.assertLandmarkStructure]) {
      try {
        assert(document.body);
      } catch (err) {
        for (const line of (err as Error).message.split("\n"))
          if (line.startsWith("Not checked:")) skipped.push(line);
      }
    }
    const modal = [...ra.extractA11yTree(document.body).nodes.values()]
      .filter((n) => n.a11y.role === "dialog")
      .map((n) => n.a11y.states["modal"] as string | boolean | undefined);
    return {
      findings: ra
        .collectFindings(document.body, [...rules])
        .map((f) => f.message),
      skipped,
      modal,
    };
  }, RULES);
  const tree = await nativeTree(page);
  const native: Seen = {
    findings: collectFindings(tree, [...RULES]).map((f) => f.message),
    skipped: skippedChecks(tree, [...RULES]).map((s) => s.message),
    modal: [...tree.nodes.values()]
      .filter((n) => n.a11y.role === "dialog")
      .map((n) => n.a11y.states["modal"]),
  };
  return { dom, native };
}

describe("an open modal dialog skips the absence checks, DOM against native", () => {
  it("the report's page with the dialog closed: nothing found, nothing skipped", async () => {
    await page.setContent(ORDERS);
    const { dom, native } = await both();
    expect(native).toEqual({ findings: [], skipped: [], modal: [] });
    expect(dom).toEqual(native);
  });

  it("after showModal(): no Missing finding, two skips, the dialog modal", async () => {
    await page.setContent(ORDERS);
    await page.getByRole("button", { name: "Edit order" }).click();
    const { dom, native } = await both();
    expect(native).toEqual({
      findings: [],
      skipped: [NOT_H1, NOT_MAIN],
      modal: [true],
    });
    expect(dom).toEqual(native);
  });

  it("show(), not showModal(): the page stays in the tree, no modal state", async () => {
    await page.setContent(ORDERS);
    await page.evaluate(() =>
      (document.getElementById("dlg") as HTMLDialogElement).show(),
    );
    const { dom, native } = await both();
    expect(native.findings).toEqual([]);
    expect(native.skipped).toEqual([]);
    expect(native.modal.every((m) => m !== true)).toBe(true);
    // The DOM producer says `modal: false` of a dialog that is open and not
    // modal, where Chromium's row carries no such state.
    expect(dom).toEqual({ findings: [], skipped: [], modal: [false] });
  });

  for (const hide of ["inert", 'aria-hidden="true"']) {
    it(`an aria-modal dialog over <main ${hide}>: two skips on both`, async () => {
      await page.setContent(overHiddenPage(hide));
      const { dom, native } = await both();
      expect(native).toEqual({
        findings: [],
        skipped: [NOT_H1, NOT_MAIN],
        modal: [true],
      });
      expect(dom).toEqual(native);
    });
  }

  it("an aria-modal dialog beside a page still in the tree hides nothing", async () => {
    // A cookie bar marked aria-modal: Chromium keeps the page, so a missing
    // <h1> and <main> there are real.
    await page.setContent(
      `<div role="dialog" aria-modal="true" aria-label="Cookies"><button>OK</button></div>` +
        `<div><p>Content</p></div>`,
    );
    const { dom, native } = await both();
    expect(native).toEqual({
      findings: [
        "Missing <h1>: every document should have exactly one top-level heading.",
        "Missing <main>: a page should have one main landmark.",
      ],
      skipped: [],
      modal: [true],
    });
    expect(dom).toEqual(native);
  });

  it("a hidden <main> with no modal open is still Missing <main>", async () => {
    await page.setContent(`<main inert><h1>Orders</h1></main><p>Body</p>`);
    const { dom, native } = await both();
    expect(native.findings).toContain(
      "Missing <main>: a page should have one main landmark.",
    );
    expect(native.skipped).toEqual([]);
    expect(dom).toEqual(native);
  });
});
