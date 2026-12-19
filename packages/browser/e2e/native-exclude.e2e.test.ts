/**
 * Leaving parts of the page out of a read (`exclude`), in real Chromium, by
 * both producers: the native tree (`nativeTree(page, { exclude })`) and the
 * in-page read `real-a11y tabs` uses (`BrowserSession.snapshot`).
 *
 * `native-exclude.test.ts` pins the cut on hand-built payloads. This pins
 * what Chromium answers: which rows a matched element's markup turns into,
 * and that a selector it can't parse, or that matches nothing, is told apart.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e native-exclude`
 */

import { skippedChecks, collectFindings } from "@real-a11y-dev/audit";
import {
  BrowserSession,
  nativeTree,
  NativeExcludeError,
  NativeRootError,
  type NativeReadOptions,
} from "@real-a11y-dev/browser";
import { serializeOutline, serializeTree } from "@real-a11y-dev/serialize";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let browser: Browser;
let page: Page;
const session = new BrowserSession();

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

afterAll(async () => {
  await browser.close();
  await session.close();
});

const html = (body: string): string =>
  `<!doctype html><html lang="en"><head><title>Orders</title></head><body>${body}</body></html>`;

const APP = `<div id="app">
  <header><a href="/">Home</a></header>
  <main><h1>Orders</h1><button type="button">New order</button></main>
  <footer><a href="/privacy">Privacy</a></footer>
</div>`;
const OVERLAY = `<aside id="dev-overlay" aria-label="Dev tools">
  <h2>Mock responses</h2>
  <button type="button">Switch variant</button>
</aside>`;
const PANEL = `<aside data-real-a11y-panel aria-label="Marked tools">
  <button type="button">Marked button</button>
</aside>`;

async function read(body: string, options: NativeReadOptions = {}) {
  await page.setContent(html(body), { waitUntil: "load" });
  return nativeTree(page, options);
}

const text = async (body: string, options: NativeReadOptions = {}) =>
  serializeTree(await read(body, options));

describe("a native tree with exclude", () => {
  it("is the tree the page would have without the subtree", async () => {
    const without = await text(APP);
    const tree = await read(APP + OVERLAY, { exclude: ["#dev-overlay"] });
    expect(serializeTree(tree)).toBe(without);
    expect(serializeOutline(tree)).toBe("h1 Orders");
    expect(tree.source?.exclude).toEqual([
      { selector: "#dev-overlay", elements: 1 },
    ]);
  });

  it("counts every match, and says 0 for a selector that has none", async () => {
    const tree = await read(APP + OVERLAY, {
      exclude: ["button", ".not-here"],
    });
    expect(serializeTree(tree)).not.toContain("button");
    expect(tree.source?.exclude).toEqual([
      { selector: "button", elements: 2 },
      { selector: ".not-here", elements: 0 },
    ]);
  });

  it("stamps nothing when nothing was asked to be left out", async () => {
    expect((await read(APP)).source).not.toHaveProperty("exclude");
  });

  it("leaves out what a subtree holds with no row of its own around it", async () => {
    // Chromium has no node for the wrapper: its content hangs from <body>.
    const body = `${APP}<div id="chat" role="presentation"><p>Hi there</p>
      <button>Open chat</button></div>`;
    expect(await text(body)).toContain("Open chat");
    expect(await text(body, { exclude: ["#chat"] })).toBe(await text(APP));
  });

  it("cuts a run of text to what is around the element", async () => {
    const body = `<p>Pure <b class="x">debug</b> text. <a href="/">Link</a></p>`;
    expect(await text(body)).toContain('text "Pure debug text."');
    expect(await text(body, { exclude: [".x"] })).toBe(
      await text(`<p>Pure text. <a href="/">Link</a></p>`),
    );
  });

  it("leaves out a frame with its <iframe>, and what a shadow root holds with its host", async () => {
    const body = `${APP}<div id="widget"><iframe title="Chat"
        srcdoc="<button>In frame</button>"></iframe><span id="host"></span></div>
      <script>document.getElementById("host").attachShadow({ mode: "closed" })
        .innerHTML = "<button>In shadow</button>";</script>`;
    const whole = await text(body);
    expect(whole).toContain("In frame");
    expect(whole).toContain("In shadow");
    expect(await text(body, { exclude: ["#widget"] })).toBe(await text(APP));
  });

  it("never matches inside a shadow root or a frame", async () => {
    const body = `<iframe title="Chat" srcdoc="<button class=x>In frame</button>"></iframe>
      <span id="host"></span>
      <script>document.getElementById("host").attachShadow({ mode: "open" })
        .innerHTML = "<button class=x>In shadow</button>";</script>`;
    const tree = await read(body, { exclude: [".x"] });
    expect(serializeTree(tree)).toContain("In frame");
    expect(serializeTree(tree)).toContain("In shadow");
    expect(tree.source?.exclude).toEqual([{ selector: ".x", elements: 0 }]);
  });

  it("keeps a name computed from what it left out", async () => {
    const body = `<div id="labels"><span id="l">Amount due</span></div>
      <input aria-labelledby="l">`;
    expect(await text(body, { exclude: ["#labels"] })).toContain(
      'textbox "Amount due"',
    );
  });

  it("goes by the markup where aria-owns moved a node", async () => {
    const body = `<div id="tools" role="group" aria-label="Tools" aria-owns="page-own"></div>
      <div role="group" aria-label="Page" aria-owns="tool-own"></div>
      <button id="page-own">Of the page</button>
      <div class="tool"><button id="tool-own">Of the tool</button></div>`;
    const tree = await text(body, { exclude: ["#tools", ".tool"] });
    expect(tree).toContain("Of the page");
    expect(tree).not.toContain("Of the tool");
    expect(tree).not.toContain("Tools");
  });

  it("rejects what is not a selector, by name", async () => {
    const error = await read(APP, { exclude: ["#app", "##"] }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(NativeExcludeError);
    expect(error).toMatchObject({
      selector: "##",
      message: 'Invalid exclude: "##".',
    });
  });

  it("works with a root, and refuses one inside what it leaves out", async () => {
    const body = APP + OVERLAY;
    const tree = await read(body, {
      rootSelector: "main",
      exclude: ["button"],
    });
    expect(serializeTree(tree)).toBe('main\n  heading "Orders" (level 1)');
    const refused = await read(body, {
      rootSelector: "main",
      exclude: ["#app"],
    }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(NativeRootError);
    expect(refused).toMatchObject({ reason: "excluded", selector: "main" });
  });

  it("gives a page-level finding for what only the subtree had", async () => {
    const body = `<main><h1 class="x">Orders</h1></main>`;
    const tree = await read(body, { exclude: [".x"] });
    expect(collectFindings(tree).map((f) => f.message)).toContainEqual(
      expect.stringContaining("Missing <h1>"),
    );
    expect(skippedChecks(tree)).toEqual([]);
  });

  it("says the page can't be told when the open modal is what it left out", async () => {
    const body = `${APP}<dialog id="d" aria-label="Tools"><button>Close</button></dialog>
      <script>document.getElementById("d").showModal();</script>`;
    const tree = await read(body, { exclude: ["#d"] });
    expect(serializeTree(tree)).not.toContain("Close");
    expect(tree.source?.behindModal).toBe(true);
    expect(collectFindings(tree)).toEqual([]);
    expect(skippedChecks(tree).map((s) => s.reason)).toEqual([
      "modal",
      "modal",
    ]);
  });
});

describe("an aria-modal dialog and what it stood beside", () => {
  const COOKIES = `<div role="dialog" aria-modal="true" aria-label="Cookies"><svg aria-hidden="true"></svg><button>OK</button></div>`;
  const STAGING = `<div id="staging"><p>Staging</p></div>`;
  const PAGE_LEVEL = ["heading-order", "landmark-structure"] as const;
  const checks = async (body: string, exclude: string[]) => {
    const tree = await read(body, { exclude });
    return {
      missing: collectFindings(tree, [...PAGE_LEVEL]).map(
        (f) => /Missing <\w+>/.exec(f.message)?.[0],
      ),
      skipped: skippedChecks(tree, [...PAGE_LEVEL]).map((s) => s.reason),
    };
  };

  it("still reports what the page lacks once all it showed is left out", async () => {
    const reported = {
      missing: ["Missing <h1>", "Missing <main>"],
      skipped: [],
    };
    expect(await checks(STAGING + COOKIES, [])).toEqual(reported);
    expect(await checks(STAGING + COOKIES, ["#staging"])).toEqual(reported);
    // The dialog inside `<main>`, with only the heading left out.
    expect(
      await checks(`<main><h1 class="x">Orders</h1>${COOKIES}</main>`, [".x"]),
    ).toEqual({ missing: ["Missing <h1>"], skipped: [] });
  });

  it("reports what the page lacks when the page hidden behind the dialog is what is left out", async () => {
    const reported = {
      missing: ["Missing <h1>", "Missing <main>"],
      skipped: [],
    };
    const skipped = { missing: [], skipped: ["modal", "modal"] };
    const page = `<main><h1>Orders</h1></main>`;
    for (const how of ["inert", `aria-hidden="true"`]) {
      // Nothing beside the dialog, before the cut or after it.
      const body = `<div id="app" ${how}>${page}</div>${COOKIES}`;
      expect(await checks(body, [])).toEqual(skipped);
      expect(await checks(body, ["#app"])).toEqual(reported);
      // Its heading alone: a <main> is still hidden behind the dialog.
      expect(await checks(body, ["h1"])).toEqual(skipped);
    }
    // A showModal() dialog hides the page with no mark on it, so there the
    // page reads as it does with no list.
    const top = `<div id="app">${page}</div><dialog id="edit" aria-label="Edit"><button>Save</button></dialog>
      <script>document.getElementById("edit").showModal();</script>`;
    expect(await checks(top, [])).toEqual(skipped);
    expect(await checks(top, ["#app"])).toEqual(skipped);
  });

  it("isn't taken in by a hidden icon or backdrop beside the dialog", async () => {
    const reported = {
      missing: ["Missing <h1>", "Missing <main>"],
      skipped: [],
    };
    for (const decoration of [
      `<svg aria-hidden="true"><path d="M0 0"/></svg>`,
      `<div class="backdrop" aria-hidden="true"></div>`,
      `<span aria-hidden="true">★</span>`,
    ]) {
      const body = decoration + STAGING + COOKIES;
      for (const exclude of [["#staging"], ["#staging", "[role=dialog]"]]) {
        expect(await checks(body, exclude)).toEqual(reported);
      }
    }
  });

  it("reads what is hidden as Chromium lays it out and names it", async () => {
    const missing = {
      missing: ["Missing <h1>", "Missing <main>"],
      skipped: [],
    };
    const skipped = { missing: [], skipped: ["modal", "modal"] };
    const FALLBACK = "<slot><h1>Fallback</h1></slot>";
    const shell = (shadow: string, light: string) =>
      `<app-shell id="shell">${light}</app-shell><script>document.getElementById("shell")
        .attachShadow({ mode: "closed" }).innerHTML = ${JSON.stringify(shadow)};</script>`;
    for (const [hidden, expected] of [
      // Slotted into an inert wrapper, and never slotted at all.
      [shell(`<div inert><slot></slot></div>`, APP), skipped],
      [shell(`<div inert></div>`, APP), missing],
      // `aria-level` is the level of an implicit heading too.
      [`<div inert><h2 aria-level="1">Orders</h2></div>`, skipped],
      [`<div inert><h1 aria-level="2">Orders</h1></div>`, missing],
      // A slot's fallback shows only while nothing is slotted over it.
      [`<div inert>${shell(FALLBACK, "")}</div>`, skipped],
      [`<div inert>${shell(FALLBACK, "<span>Notice</span>")}</div>`, missing],
      [`<div inert>${shell(FALLBACK, "Notice")}</div>`, missing],
      // A label voids a presentational role.
      [`<div inert><h1 role="none" aria-label="Orders">x</h1></div>`, skipped],
      [`<div inert><h1 role="none">Orders</h1></div>`, missing],
      // `aria-disabled` doesn't, and a named region is no heading.
      [`<div inert><h1 role="none" aria-disabled="true">x</h1></div>`, missing],
      [
        `<div inert><h1 role="region none" aria-label="Orders">x</h1></div>`,
        missing,
      ],
    ] as const) {
      expect(await checks(hidden + STAGING + COOKIES, ["#staging"])).toEqual(
        expected,
      );
    }
  });

  it("can't say it of an app made inert behind the dialog", async () => {
    const skipped = { missing: [], skipped: ["modal", "modal"] };
    for (const hide of ["inert", 'aria-hidden="true"']) {
      const body = `<div id="root" ${hide}>${APP}</div>${STAGING}${COOKIES}`;
      expect(await checks(body, ["#staging"])).toEqual(skipped);
      expect(await checks(body, ["#staging", "[role=dialog]"])).toEqual(
        skipped,
      );
    }
  });
});

describe("this project's own panel", () => {
  it("is in neither producer's tree, without being asked", async () => {
    expect(await text(APP + PANEL)).toBe(await text(APP));
    await session.open(
      `data:text/html,${encodeURIComponent(html(APP + PANEL))}`,
    );
    const { tabOrder, tree } = await session.snapshot("body");
    expect(tabOrder).not.toContain("Marked button");
    expect(tree).not.toContain("Marked button");
    const native = serializeTree(await session.nativeTree());
    expect(native).not.toContain("Marked button");
  });

  it("is left out in a shadow root, and with the frame it holds", async () => {
    const body = `${APP}<div id="host"></div>
      <div data-real-a11y-panel><iframe title="P" srcdoc="<button>In panel frame</button>"></iframe></div>
      <script>document.getElementById("host").attachShadow({ mode: "open" })
        .innerHTML = "<div data-real-a11y-panel><button>Panel</button></div>";</script>`;
    expect(await text(body)).toBe(await text(APP));
  });

  it("is read when the root is inside it", async () => {
    expect(
      await text(APP + PANEL, { rootSelector: "[data-real-a11y-panel]" }),
    ).toContain("Marked button");
  });
});

describe("BrowserSession.snapshot with exclude", () => {
  const open = (body: string) =>
    session.open(`data:text/html,${encodeURIComponent(html(body))}`);

  it("lists the stops that are left, and what each selector matched", async () => {
    await open(OVERLAY + APP + PANEL);
    const { tabOrder, exclude } = await session.snapshot("body", {
      exclude: ["#dev-overlay", ".not-here"],
    });
    expect(tabOrder).toBe('link "Home"\nbutton "New order"\nlink "Privacy"');
    expect(exclude).toEqual([
      { selector: "#dev-overlay", elements: 1 },
      { selector: ".not-here", elements: 0 },
    ]);
  });

  it("names a selector that is not one, and a root it would leave out", async () => {
    await open(APP + OVERLAY);
    await expect(session.snapshot("body", { exclude: ["##"] })).rejects.toThrow(
      'Invalid exclude: "##".',
    );
    await expect(
      session.snapshot("main", { exclude: ["#app"] }),
    ).rejects.toThrow(
      'rootSelector "main" names an element inside what exclude leaves out.',
    );
  });
});
