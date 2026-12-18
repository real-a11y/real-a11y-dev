// `attach()`'s `exclude`, without a browser. The DOM handle's page functions
// run here in jsdom against the real page bundle, so what they refuse and what
// they pass on is checked on every `pnpm test`; a native read is stood in for,
// since only Chromium has one. Both trees in Chromium are
// `e2e/playwright.test.ts`'s.

import { runInThisContext } from "node:vm";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  assertHeadingOrder,
  numberTabStops,
  outlineSnapshot,
  tabSequenceSnapshot,
  treeSnapshot,
} from "./index.js";

const native = vi.hoisted(() => ({
  options: [] as unknown[],
  error: undefined as Error | undefined,
}));

vi.mock("@real-a11y-dev/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@real-a11y-dev/browser")>()),
  nativeTree: vi.fn(async (_page: unknown, options: unknown) => {
    native.options.push(options);
    throw native.error ?? new Error("no native tree in a unit test");
  }),
}));

const { NativeExcludeError, NativeRootError } =
  await import("@real-a11y-dev/browser");
const { attach } = await import("./playwright.js");

const PREFIX = "@real-a11y-dev/testing/playwright:";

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

/**
 * A Chromium `Page` whose `evaluate` runs in this jsdom document: a string at
 * global scope, as Playwright evaluates the bundle, and a function with its
 * argument, as it calls one in the page.
 */
function jsdomPage() {
  const evaluate = vi.fn(async (run: unknown, arg?: unknown) =>
    typeof run === "string"
      ? (runInThisContext(run) as unknown)
      : (run as (arg: unknown) => unknown)(arg),
  );
  return {
    context: () => ({
      browser: () => ({ browserType: () => ({ name: () => "chromium" }) }),
    }),
    addInitScript: vi.fn(async () => undefined),
    evaluate: evaluate as typeof evaluate & (<R>() => Promise<R>),
  };
}

/** Where the bundle's `var` lands. A `var` can't be deleted, only cleared. */
const bundle = () => globalThis as { __realA11y__?: unknown };

beforeEach(() => {
  document.body.innerHTML = PAGE;
  native.options = [];
  native.error = undefined;
});

afterEach(() => {
  document.body.innerHTML = "";
  bundle().__realA11y__ = undefined;
});

describe("attach({ exclude }), validated before anything is read", () => {
  it.each([["#dev-overlay"], [[1]], [{}], [null]])(
    "refuses %j, which is no list of selectors",
    async (exclude) => {
      const page = jsdomPage();
      await expect(attach(page, { exclude: exclude as never })).rejects.toThrow(
        new TypeError(
          `${PREFIX} exclude must be an array of CSS selectors (received ${typeof exclude === "string" ? `"${exclude}"` : String(exclude)}).`,
        ),
      );
      expect(page.evaluate).not.toHaveBeenCalled();
    },
  );
});

describe("the DOM handle, with exclude", () => {
  const dom = (options: Parameters<typeof attach>[1] = {}) =>
    attach(jsdomPage(), { tree: "dom", ...options });

  it("prints what the jsdom helpers print for the same list", async () => {
    const sn = await dom(OUT);
    expect(await sn.outlineSnapshot()).toBe(
      "Excluded: #dev-overlay\n\nh1 Orders",
    );
    expect(await sn.outlineSnapshot()).toBe(
      outlineSnapshot(document.body, OUT),
    );
    expect(await sn.treeSnapshot()).toBe(treeSnapshot(document.body, OUT));
    expect(await sn.treeSnapshot({ mode: "dom" })).toBe(
      treeSnapshot(document.body, { ...OUT, mode: "dom" }),
    );
    const stops = await sn.tabSequenceSnapshot();
    expect(stops).toBe(tabSequenceSnapshot(document.body, OUT));
    expect(numberTabStops(stops)).toBe(
      'Excluded: #dev-overlay\n\n01. link "Home"\n02. button "New order"\n03. link "Privacy"',
    );
  });

  it("prints as it always did with no list, or an empty one", async () => {
    for (const options of [{}, { exclude: [] }]) {
      const sn = await dom(options);
      expect(await sn.outlineSnapshot()).toBe("h1 Orders\n  h2 Mock responses");
    }
  });

  it("checks the page without what it leaves out", async () => {
    document.querySelector("#dev-overlay h2")!.outerHTML = "<h4>Mocks</h4>";
    document.querySelector("#dev-overlay button")!.textContent = "";
    const all = await dom();
    await expect(all.assertHeadingOrder()).rejects.toThrow(/Heading level/);
    await expect(all.assertNoUnlabeledInteractive()).rejects.toThrow(
      /Unlabeled/,
    );
    const sn = await dom(OUT);
    await sn.assertHeadingOrder();
    await sn.assertNoUnlabeledInteractive();
    await sn.assertDialogsLabeled();
    await sn.assertLandmarkStructure();
    await sn.assertUniqueInteractiveNames();
  });

  it("still checks the whole page: an excluded <h1> is a missing one", async () => {
    const sn = await dom({ exclude: ["h1", "#dev-overlay"] });
    await expect(sn.assertHeadingOrder()).rejects.toThrow(/Missing <h1>/);
    expect(() =>
      assertHeadingOrder(document.body, { exclude: ["h1", "#dev-overlay"] }),
    ).toThrow(/Missing <h1>/);
  });

  it("reads strict mode and the list together", async () => {
    document.body.innerHTML = `<main><h1>Draft: <span contenteditable>secret</span></h1></main>
      <aside id="dev-overlay"><h2>Mocks</h2></aside>`;
    const sn = await dom({ ...OUT, redactInput: true });
    const outline = await sn.outlineSnapshot();
    expect(outline).toBe(
      outlineSnapshot(document.body, { ...OUT, redactInput: true }),
    );
    expect(outline).not.toContain("secret");
  });

  it("takes a redact pattern across with the list", async () => {
    const sn = await dom(OUT);
    expect(await sn.treeSnapshot({ redact: [/Orders/g] })).toBe(
      treeSnapshot(document.body, { ...OUT, redact: [/Orders/g] }),
    );
  });

  it("leaves out nothing for a selector that matches nothing", async () => {
    const sn = await dom({ exclude: ["#not-mounted"] });
    expect(await sn.outlineSnapshot()).toBe(
      "Excluded: #not-mounted\n\nh1 Orders\n  h2 Mock responses",
    );
  });

  it("refuses an exclude entry that is no selector, on each read", async () => {
    const sn = await dom({ exclude: ["#dev-overlay", "!!"] });
    const refusal = new Error(
      `${PREFIX} exclude "!!" is not a valid CSS selector.`,
    );
    await expect(sn.treeSnapshot()).rejects.toThrow(refusal);
    await expect(sn.tabSequenceSnapshot()).rejects.toThrow(refusal);
    await expect(sn.assertHeadingOrder()).rejects.toThrow(refusal);
  });

  it("refuses a rootSelector inside what it leaves out", async () => {
    const refusal = (selector: string) =>
      new Error(
        `${PREFIX} rootSelector "${selector}" names an element inside what exclude leaves out.`,
      );
    for (const rootSelector of ["#dev-overlay", "#dev-overlay button"]) {
      const sn = await dom({ ...OUT, rootSelector });
      await expect(sn.treeSnapshot()).rejects.toThrow(refusal(rootSelector));
      await expect(sn.assertDialogsLabeled()).rejects.toThrow(
        refusal(rootSelector),
      );
    }
    // The page itself is never inside the list, which can only empty it.
    const all = await dom({ exclude: ["body"] });
    expect(await all.outlineSnapshot()).toBe("Excluded: body\n\n(no headings)");
  });

  it("refuses a rootSelector that names nothing, or is no selector", async () => {
    await expect(
      (await dom({ ...OUT, rootSelector: "#nope" })).outlineSnapshot(),
    ).rejects.toThrow(`${PREFIX} rootSelector "#nope" matched no element.`);
    await expect(
      (await dom({ rootSelector: "!!" })).outlineSnapshot(),
    ).rejects.toThrow(
      `${PREFIX} rootSelector "!!" is not a valid CSS selector.`,
    );
  });

  it("says so when the document that held the bundle is gone", async () => {
    const sn = await dom(OUT);
    bundle().__realA11y__ = undefined;
    await expect(sn.outlineSnapshot()).rejects.toThrow(
      `${PREFIX} the page bundle is missing — this document navigated since attach(). Call attach() again.`,
    );
  });
});

describe("the native handle, with exclude", () => {
  it("asks the native read to leave the same out", async () => {
    const sn = await attach(jsdomPage(), OUT);
    await expect(sn.treeSnapshot()).rejects.toThrow("no native tree");
    expect(native.options).toEqual([
      { redactInput: false, exclude: ["#dev-overlay"] },
    ]);
  });

  it("asks for nothing to be left out with no list", async () => {
    for (const options of [{}, { exclude: [] }]) {
      native.options = [];
      const sn = await attach(jsdomPage(), options);
      await expect(sn.outlineSnapshot()).rejects.toThrow("no native tree");
      expect(native.options).toEqual([{ redactInput: false }]);
    }
  });

  it("words the native read's refusals as the DOM handle's", async () => {
    const sn = await attach(jsdomPage(), {
      exclude: ["!!"],
      rootSelector: "#dev-overlay",
    });
    native.error = new NativeExcludeError("!!");
    await expect(sn.assertHeadingOrder()).rejects.toThrow(
      `${PREFIX} exclude "!!" is not a valid CSS selector.`,
    );
    native.error = new NativeRootError("excluded", "#dev-overlay");
    await expect(sn.treeSnapshot()).rejects.toThrow(
      `${PREFIX} rootSelector "#dev-overlay" names an element inside what exclude leaves out.`,
    );
  });

  it("leaves the same out of the two views it reads in the page", async () => {
    const page = jsdomPage();
    const sn = await attach(page, OUT);
    // No bundle until one of those views is asked for.
    expect(page.evaluate).not.toHaveBeenCalled();
    expect(await sn.tabSequenceSnapshot()).toBe(
      tabSequenceSnapshot(document.body, OUT),
    );
    expect(await sn.treeSnapshot({ mode: "dom" })).toBe(
      treeSnapshot(document.body, { ...OUT, mode: "dom" }),
    );
  });

  it("refuses the same things in those two views", async () => {
    const bad = await attach(jsdomPage(), { exclude: ["!!"] });
    await expect(bad.tabSequenceSnapshot()).rejects.toThrow(
      `${PREFIX} exclude "!!" is not a valid CSS selector.`,
    );
    const inside = await attach(jsdomPage(), {
      ...OUT,
      rootSelector: "#dev-overlay button",
    });
    await expect(inside.tabSequenceSnapshot()).rejects.toThrow(
      `${PREFIX} rootSelector "#dev-overlay button" names an element inside what exclude leaves out.`,
    );
  });
});
