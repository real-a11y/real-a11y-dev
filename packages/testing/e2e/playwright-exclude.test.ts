// `attach(page, { exclude })` in Chromium, with each tree: what is left out of
// every read, what the snapshots say of it, and what is refused. The DOM
// handle's page functions also run in jsdom (`src/playwright-exclude.test.ts`);
// a native read exists only here.

import { test, expect } from "@playwright/test";

import { attach, type SemanticNavigatorPageHandle } from "../src/playwright.js";

const TREES = ["dom", "native"] as const;
const PREFIX = "@real-a11y-dev/testing/playwright:";

/** A page in development: the app, and a dev overlay that isn't the page. */
const PAGE = `<!doctype html><html lang="en"><head><title>Orders</title></head><body>
  <div id="app">
    <header><a href="/">Home</a></header>
    <main><h1>Orders</h1><button type="button">New order</button></main>
    <footer><a href="/privacy">Privacy</a></footer>
  </div>
  <aside id="dev-overlay" aria-label="Dev tools">
    <h4>Mock responses</h4>
    <button type="button" aria-label=""></button>
    <button type="button">Switch variant</button>
    <button type="button">Switch variant</button>
    <div role="dialog"><button type="button">Close</button></div>
  </aside>
</body></html>`;

const OUT = { exclude: ["#dev-overlay"] };
const SAID = "Excluded: #dev-overlay\n\n";

const ASSERTIONS = [
  "assertNoUnlabeledInteractive",
  "assertHeadingOrder",
  "assertDialogsLabeled",
  "assertLandmarkStructure",
  "assertUniqueInteractiveNames",
] as const;

/** What the two page-level assertions say: each finding and each check not
 *  run, a line apiece, as either handle's error words them. */
async function pageChecks(sn: SemanticNavigatorPageHandle): Promise<string[]> {
  const lines: string[] = [];
  for (const assert of [
    "assertHeadingOrder",
    "assertLandmarkStructure",
  ] as const) {
    try {
      await sn[assert]();
    } catch (error) {
      for (const line of (error as Error).message.split("\n")) {
        const said = /(Not checked: Missing <\w+>|Missing <\w+>)/.exec(line);
        if (said) lines.push(said[1]!);
      }
    }
  }
  return lines;
}

for (const tree of TREES) {
  test.describe(`exclude, ${tree} tree`, () => {
    test("leaves the overlay out of the three views, and says so", async ({
      page,
    }) => {
      await page.setContent(PAGE);
      const all = await attach(page, { tree });
      expect(await all.outlineSnapshot()).toBe(
        "h1 Orders\n      h4 Mock responses",
      );
      const sn = await attach(page, { tree, ...OUT });
      expect(await sn.outlineSnapshot()).toBe(`${SAID}h1 Orders`);
      expect(await sn.tabSequenceSnapshot()).toBe(
        `${SAID}link "Home"\nbutton "New order"\nlink "Privacy"`,
      );
      const rows = [
        "banner",
        '  link "Home"',
        "main",
        '  heading "Orders" (level 1)',
        '  button "New order"',
        "contentinfo",
        '  link "Privacy"',
      ];
      // Chromium's tree has a row for the document, over the page's own.
      const printed =
        tree === "dom" ? rows : ["document", ...rows.map((row) => `  ${row}`)];
      expect(await sn.treeSnapshot()).toBe(`${SAID}${printed.join("\n")}`);
      const dom = await sn.treeSnapshot({ mode: "dom" });
      expect(dom.startsWith(SAID)).toBe(true);
      expect(dom).toContain('button "New order"');
      expect(dom).not.toContain("Switch variant");
    });

    test("judges nothing in what it leaves out", async ({ page }) => {
      await page.setContent(PAGE);
      const all = await attach(page, { tree });
      for (const assert of ASSERTIONS) {
        if (assert === "assertLandmarkStructure") continue;
        await expect(all[assert](), assert).rejects.toThrow();
      }
      const sn = await attach(page, { tree, ...OUT });
      for (const assert of ASSERTIONS) await sn[assert]();
    });

    test("still checks the whole page: an excluded <h1> is a missing one", async ({
      page,
    }) => {
      await page.setContent(PAGE);
      const sn = await attach(page, { tree, exclude: ["h1", "#dev-overlay"] });
      expect(await pageChecks(sn)).toEqual(["Missing <h1>"]);
      // Where a read from one element can't say, and says so.
      await page.setContent(
        `<div id="app"><p>No heading yet</p></div><aside id="chat">Chat</aside>`,
      );
      const left = await attach(page, { tree, exclude: ["#chat"] });
      expect(await pageChecks(left)).toEqual([
        "Missing <h1>",
        "Missing <main>",
      ]);
      const scoped = await attach(page, { tree, rootSelector: "#app" });
      expect(await pageChecks(scoped)).toEqual([
        "Not checked: Missing <h1>",
        "Not checked: Missing <main>",
      ]);
    });

    test("names a selector that matches nothing, and leaves nothing out for it", async ({
      page,
    }) => {
      await page.setContent(PAGE);
      const sn = await attach(page, { tree, exclude: ["#not-mounted"] });
      expect(await sn.outlineSnapshot()).toBe(
        "Excluded: #not-mounted\n\nh1 Orders\n      h4 Mock responses",
      );
    });

    test("keeps a name computed from what it left out", async ({ page }) => {
      await page.setContent(`<main><h1>Draft</h1>
        <button aria-labelledby="label">x</button></main>
        <div id="tip"><span id="label">Save draft</span></div>`);
      const sn = await attach(page, { tree, exclude: ["#tip"] });
      expect(await sn.treeSnapshot()).toContain('button "Save draft"');
      expect(await sn.tabSequenceSnapshot()).toBe(
        'Excluded: #tip\n\nbutton "Save draft"',
      );
    });

    test("matches in the page's own document, never inside a shadow root", async ({
      page,
    }) => {
      await page.setContent(`<main><h1>Page</h1><div id="host"></div></main>
        <script>
          document.querySelector("#host").attachShadow({ mode: "open" })
            .innerHTML = '<button class="inner">In shadow</button>';
        </script>`);
      const inner = await attach(page, { tree, exclude: [".inner"] });
      expect(await inner.tabSequenceSnapshot()).toBe(
        'Excluded: .inner\n\nbutton "In shadow"',
      );
      expect(await inner.treeSnapshot()).toContain('button "In shadow"');
      // The host goes with what its shadow root holds.
      const host = await attach(page, { tree, exclude: ["#host"] });
      expect(await host.tabSequenceSnapshot()).toBe(
        "Excluded: #host\n\n(nothing focusable)",
      );
      expect(await host.treeSnapshot()).not.toContain("In shadow");
    });

    test("refuses an entry that is no selector, on every read", async ({
      page,
    }) => {
      await page.setContent(PAGE);
      const sn = await attach(page, { tree, exclude: ["#dev-overlay", "!!"] });
      for (const read of [
        () => sn.treeSnapshot(),
        () => sn.treeSnapshot({ mode: "dom" }),
        () => sn.outlineSnapshot(),
        () => sn.tabSequenceSnapshot(),
        () => sn.assertHeadingOrder(),
      ]) {
        await expect(read()).rejects.toThrow(
          new RegExp(
            `^(page\\.evaluate: )?${PREFIX} exclude "!!" is not a valid CSS selector\\.$`,
          ),
        );
      }
    });

    test("refuses a rootSelector inside what it leaves out", async ({
      page,
    }) => {
      await page.setContent(PAGE);
      for (const rootSelector of [
        "#dev-overlay",
        "#dev-overlay [role=dialog]",
      ]) {
        const sn = await attach(page, { tree, ...OUT, rootSelector });
        for (const read of [
          () => sn.treeSnapshot(),
          () => sn.treeSnapshot({ mode: "dom" }),
          () => sn.tabSequenceSnapshot(),
          () => sn.assertDialogsLabeled(),
        ]) {
          await expect(read()).rejects.toThrow(
            `${PREFIX} rootSelector "${rootSelector}" names an element inside what exclude leaves out.`,
          );
        }
      }
      // A root beside it reads as ever, and names the list all the same.
      const beside = await attach(page, { tree, ...OUT, rootSelector: "main" });
      expect(await beside.outlineSnapshot()).toBe(`${SAID}h1 Orders`);
    });

    test("finds its list on a page that names a control querySelectorAll", async ({
      page,
    }) => {
      await page.setContent(
        PAGE.replace("<h1>", `<img name="querySelectorAll" alt=""><h1>`),
      );
      const sn = await attach(page, { tree, ...OUT });
      expect(await sn.outlineSnapshot()).toBe(`${SAID}h1 Orders`);
      expect(await sn.tabSequenceSnapshot()).toBe(
        `${SAID}link "Home"\nbutton "New order"\nlink "Privacy"`,
      );
    });

    test("leaves the same out in strict mode", async ({ page }) => {
      await page.setContent(`<main><h1>Draft</h1>
        <label>Note <input value="TYPED-SECRET"></label></main>
        <aside id="dev-overlay"><input aria-label="Mock" value="OVERLAY-SECRET"></aside>`);
      const sn = await attach(page, { tree, ...OUT, redactInput: true });
      const views = [
        await sn.treeSnapshot({ values: true }),
        await sn.treeSnapshot({ mode: "dom", values: true }),
        await sn.tabSequenceSnapshot({ values: true }),
      ];
      for (const view of views) {
        expect(view.startsWith(SAID)).toBe(true);
        expect(view).toContain('textbox "Note"');
        expect(view).not.toMatch(/SECRET|Mock/);
      }
    });
  });
}

// What an audit skips with a dialog open is the same on both trees, whatever
// `exclude` took out: jsdom's half of this is core's `exclude.test.ts`.
test.describe("exclude with a dialog the page marks modal, tree against tree", () => {
  const dialog = `<div id="dialog" role="dialog" aria-modal="true" aria-label="Cookies">
      <button type="button">Accept</button></div>`;
  const tools = `<aside id="tools"><button type="button">Switch</button></aside>`;
  const app = (how = "") =>
    `<div id="app" ${how}><main><h1>Page</h1></main></div>`;

  const cases: {
    name: string;
    html: string;
    exclude: string[];
    said: string[];
  }[] = [
    {
      name: "the page beside the dialog is what went: checked, and missing",
      html: app() + dialog,
      exclude: ["#app"],
      said: ["Missing <h1>", "Missing <main>"],
    },
    {
      name: "the dialog went from over an inert page: not checked",
      html: app("inert") + dialog + tools,
      exclude: ["#dialog", "#tools"],
      said: ["Not checked: Missing <h1>", "Not checked: Missing <main>"],
    },
    {
      name: "the dialog went from over an aria-hidden page: not checked",
      html: app(`aria-hidden="true"`) + dialog + tools,
      exclude: ["#dialog", "#tools"],
      said: ["Not checked: Missing <h1>", "Not checked: Missing <main>"],
    },
    {
      name: "an overlay went from beside a dialog over a hidden page: not checked",
      html: app("inert") + dialog + tools,
      exclude: ["#tools"],
      said: ["Not checked: Missing <h1>", "Not checked: Missing <main>"],
    },
    {
      name: "an overlay went from beside a dialog over a page with nothing hidden in it: checked",
      html: `<div id="app" inert><p>Loading</p></div>` + dialog + tools,
      exclude: ["#tools"],
      said: ["Missing <h1>", "Missing <main>"],
    },
    {
      name: "the hidden page went with the overlay: checked, and missing",
      html: app("inert") + dialog + tools,
      exclude: ["#app", "#tools"],
      said: ["Missing <h1>", "Missing <main>"],
    },
    {
      name: "the hidden <h1> has a presentational role its tabindex voids: not checked",
      html:
        `<div id="app" inert><h1 role="none" tabindex="0">Page</h1></div>` +
        dialog +
        tools,
      exclude: ["#dialog", "#tools"],
      said: ["Not checked: Missing <h1>", "Not checked: Missing <main>"],
    },
    {
      name: "the hidden <h1> and <main> are presentational: checked, and missing",
      html:
        `<div id="app" inert><main role="none"><h1 role="none">Page</h1></main></div>` +
        dialog +
        tools,
      exclude: ["#dialog", "#tools"],
      said: ["Missing <h1>", "Missing <main>"],
    },
    {
      name: "the inert page went from behind a dialog with nothing beside it: checked, and missing",
      html: app("inert") + dialog,
      exclude: ["#app"],
      said: ["Missing <h1>", "Missing <main>"],
    },
    {
      name: "the aria-hidden page went from behind a dialog with nothing beside it: checked, and missing",
      html: app(`aria-hidden="true"`) + dialog,
      exclude: ["#app"],
      said: ["Missing <h1>", "Missing <main>"],
    },
    {
      name: "only the hidden <h1> went, and its <main> is still behind the dialog: not checked",
      html: app("inert") + dialog,
      exclude: ["h1"],
      said: ["Not checked: Missing <h1>", "Not checked: Missing <main>"],
    },
    {
      name: "what went hid nothing, from a page that is its dialog alone: not checked",
      html: `<div id="mount" hidden></div>` + dialog,
      exclude: ["#mount"],
      said: ["Not checked: Missing <h1>", "Not checked: Missing <main>"],
    },
    {
      name: "nothing matched: the page behind the dialog is not checked",
      html: app("inert") + dialog,
      exclude: ["#not-mounted"],
      said: ["Not checked: Missing <h1>", "Not checked: Missing <main>"],
    },
  ];

  for (const { name, html, exclude, said } of cases) {
    test(name, async ({ page }) => {
      await page.setContent(html);
      for (const tree of TREES) {
        const sn = await attach(page, { tree, exclude });
        expect(await pageChecks(sn), tree).toEqual(said);
      }
    });
  }

  test("the page behind a showModal() dialog left out: not checked, since nothing on it says it is hidden", async ({
    page,
  }) => {
    await page.setContent(`<div id="app"><main><h1>Page</h1></main></div>
      <dialog aria-label="Tools"><button>Close</button></dialog>
      <script>document.querySelector("dialog").showModal()</script>`);
    for (const tree of TREES) {
      const sn = await attach(page, { tree, exclude: ["#app"] });
      expect(await pageChecks(sn), tree).toEqual([
        "Not checked: Missing <h1>",
        "Not checked: Missing <main>",
      ]);
    }
  });

  test("a hidden overlay left out from behind a showModal() dialog: the page is still behind it, not checked", async ({
    page,
  }) => {
    // The dialog hides the page with no mark on it, so the one mark there is,
    // on the overlay, is no sign that nothing else is behind the dialog.
    await page.setContent(`<div id="app"><main><h1>Page</h1></main></div>
      <aside id="tools" aria-hidden="true"><h1>Dev tools</h1></aside>
      <dialog aria-label="Edit"><button>Save</button></dialog>
      <script>document.querySelector("dialog").showModal()</script>`);
    for (const exclude of [["#tools"], ["#tools", "h1"], ["#app", "#tools"]]) {
      for (const tree of TREES) {
        for (const redactInput of [false, true]) {
          const sn = await attach(page, { tree, exclude, redactInput });
          expect(await pageChecks(sn), `${tree} ${exclude.join()}`).toEqual([
            "Not checked: Missing <h1>",
            "Not checked: Missing <main>",
          ]);
        }
      }
    }
  });

  for (const how of ["inert", ""]) {
    test(`the ${how || "unmarked"} page left out from behind a showModal() dialog in a shadow root: not checked`, async ({
      page,
    }) => {
      // The in-page read moves to a modal dialog it finds, and finds none
      // inside a shadow root: the dialog is a row of the page's tree there.
      await page.setContent(`<div id="app" ${how}><main><h1>Page</h1></main></div>
        <div id="host"></div>
        <script>
          const shadow = document.getElementById("host").attachShadow({ mode: "open" });
          shadow.innerHTML = '<dialog aria-label="Edit"><button>Save</button></dialog>';
          shadow.querySelector("dialog").showModal();
        </script>`);
      // A list that leaves part of an unmarked page in is another matter: the
      // in-page read does not know the browser hides what stays.
      const lists = how ? [["#app"], ["main"], ["h1", "main"]] : [["#app"]];
      for (const exclude of lists) {
        for (const tree of TREES) {
          const sn = await attach(page, { tree, exclude });
          expect(await pageChecks(sn), `${tree} ${exclude.join()}`).toEqual([
            "Not checked: Missing <h1>",
            "Not checked: Missing <main>",
          ]);
        }
      }
    });
  }

  test("a showModal() dialog left out: the page behind it is not checked", async ({
    page,
  }) => {
    await page.setContent(`<main><h1>Page</h1></main>
      <dialog id="tools" aria-label="Tools"><button>Close</button></dialog>
      <script>document.querySelector("dialog").showModal()</script>`);
    for (const tree of TREES) {
      const sn = await attach(page, { tree, exclude: ["#tools"] });
      expect(await sn.treeSnapshot(), tree).toBe("Excluded: #tools\n\n");
      expect(await pageChecks(sn), tree).toEqual([
        "Not checked: Missing <h1>",
        "Not checked: Missing <main>",
      ]);
    }
  });
});
