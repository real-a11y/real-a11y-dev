/**
 * End-to-end: `exclude` on the MCP tools, against a real headless Chromium.
 * The unit tests (`src/exclude.test.ts`) fake the session; this is the
 * selector actually matched over CDP and in the page, the tree actually read
 * without it, the checkpoints re-read the same way after a real click, and a
 * target it holds refused.
 * Requires a Chromium binary (`npx playwright install chromium`); run via
 * `pnpm test:e2e`.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BrowserSession } from "@real-a11y-dev/browser";
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";

import { buildServer } from "../src/server.js";

/**
 * An app, and a dev overlay a tool mounted next to it: a second landmark, a
 * heading before its level, a control with no name, tab stops, and a button of
 * the app's own name. The page the CLI's `exclude` e2e reads, with controls
 * that change it.
 */
const page = (main: string) =>
  "data:text/html," +
  encodeURIComponent(`<!doctype html><html lang="en"><title>Orders</title><body>
<div id="app">
  <header><a href="/">Home</a></header>
  <main>${main}</main>
  <footer><a href="/privacy">Privacy</a></footer>
</div>
<aside id="dev-overlay" aria-label="Dev tools">
  <h2>Mock responses</h2>
  <button type="button" onclick="document.querySelector('h1').textContent = 'Switched'">Switch variant</button>
  <button type="button"></button>
  <button type="button">Refresh</button>
</aside></body></html>`);

const MAIN = `<h1>Orders</h1>
  <button type="button" onclick="
    document.getElementById('list').insertAdjacentHTML('beforeend', '<li>Order 2</li>');
    document.getElementById('dev-overlay').insertAdjacentHTML('beforeend', '<p role=note>1 request</p><button></button>');
  ">Refresh</button>
  <ul id="list"><li>Order 1</li></ul>`;
const ORDERS = page(MAIN);
const NO_H1 = page(MAIN.replace("<h1>Orders</h1>", ""));

const SAID = "Excluded: #dev-overlay (1 element)\n\n";
const OUT = { exclude: ["#dev-overlay"] };

const session = new BrowserSession({ headless: true });
let client: Client;

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

function textOf(res: ToolResult): string {
  const content = res.content as { type: string; text?: string }[];
  return content.map((c) => c.text ?? "").join("");
}

const run = (name: string, args: Record<string, unknown> = {}) =>
  client.callTool({ name, arguments: args });
const out = async (name: string, args: Record<string, unknown> = {}) =>
  textOf(await run(name, args));

beforeAll(async () => {
  const server = buildServer(session);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "e2e", version: "0.0.0" });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
});

// A fresh document for every test: several of them change the page.
beforeEach(async () => {
  await run("open_page", { url: ORDERS });
});

afterAll(async () => {
  await session.close();
});

describe("exclude on the reads (MCP, real Chromium)", () => {
  it("leaves the element and all it holds out of every view, and says so", async () => {
    expect(await out("get_semantic_tree")).toContain('button "Switch variant"');

    const tree = await out("get_semantic_tree", OUT);
    expect(tree.startsWith(SAID)).toBe(true);
    expect(tree).toContain('button "Refresh"');
    expect(tree).not.toMatch(/Dev tools|Mock responses|Switch variant/);

    expect(await out("get_heading_outline", OUT)).toBe(`${SAID}h1 Orders`);
    // The in-page walk agrees, and its numbers have no gap.
    expect(await out("get_tab_order", OUT)).toBe(
      `${SAID}01. link "Home"\n02. button "Refresh"\n03. link "Privacy"`,
    );
    const buttons = await out("list_elements", { filter: "button", ...OUT });
    expect(buttons).toMatch(
      /^Excluded: #dev-overlay \(1 element\)\n\nbutton "Refresh"[^\n]*$/,
    );
  });

  it("audits what is left, checks of the whole page included", async () => {
    expect(await out("audit_page")).toMatch(/no-unlabeled-interactive/);
    expect(await out("audit_page", OUT)).toBe(
      `${SAID}No accessibility issues found.`,
    );
    await run("open_page", { url: NO_H1 });
    expect(await out("audit_page", OUT)).toMatch(/Missing <h1>/);
  });

  it("reports a selector that matched nothing as 0, beside a root", async () => {
    expect(
      await out("get_heading_outline", {
        rootSelector: "main",
        exclude: ["#dev-overlay", ".gone"],
      }),
    ).toMatch(
      /^Scoped to rootSelector "main": [^\n]*\nExcluded: #dev-overlay \(1 element\)\nExcluded: \.gone \(0 elements\)\n\nh1 Orders$/,
    );
  });

  it("refuses a selector that is none, and a root it left out, on both producers", async () => {
    for (const tool of ["get_semantic_tree", "get_tab_order"]) {
      const invalid = await run(tool, { exclude: ["a["] });
      expect(invalid.isError, tool).toBe(true);
      expect(textOf(invalid), tool).toMatch(
        /^exclude "a\[" is not a valid CSS selector\. Pass selectors/,
      );
      const inside = await run(tool, {
        rootSelector: "main",
        exclude: ["#app"],
      });
      expect(inside.isError, tool).toBe(true);
      expect(textOf(inside), tool).toMatch(
        /^rootSelector "main" names an element inside what exclude leaves out\./,
      );
    }
  });
});

describe("exclude in the checkpoints (MCP, real Chromium)", () => {
  it("diff_findings leaves out what the checkpoint did, through an export and an import", async () => {
    expect(await out("checkpoint_findings", { name: "base", ...OUT })).toMatch(
      /^Excluded: #dev-overlay \(1 element\)\n\n"base" saved: 0 finding/,
    );
    const artifact = await out("export_checkpoint", { name: "base" });
    // The click adds a row to the app, and an unnamed button to the overlay.
    await run("click_element", { role: "button", name: "Refresh", ...OUT });
    const diff = await out("diff_findings", { name: "base" });
    expect(diff.startsWith(SAID)).toBe(true);
    expect(diff).toMatch(/0 new, 0 fixed, 0 changed, 0 unchanged/);
    // The app's row alone: not the overlay's button, nor its note.
    expect(diff).toMatch(/1 added \/ 0 removed line \(listitem ×1\)/);
    // Under the same label: a `data:` page has no route to be known by.
    expect(await out("import_checkpoint", { name: "base", artifact })).toMatch(
      /^Imported "base"/,
    );
    expect(await out("diff_findings", { name: "base" })).toBe(diff);
  });

  it("diff_tree shows what a click changed in the app, and nothing of the overlay", async () => {
    expect(await out("checkpoint_tree", OUT)).toMatch(
      /^Excluded: #dev-overlay \(1 element\)\n\nTree checkpoint captured/,
    );
    await run("click_element", { role: "button", name: "Refresh", ...OUT });
    const diff = await out("diff_tree");
    expect(diff.startsWith(SAID)).toBe(true);
    expect(diff).toContain("Order 2");
    expect(diff).not.toContain("1 request");
  });
});

describe("a checkpoint whose page moved on (MCP, real Chromium)", () => {
  const openHtml = (body: string) =>
    out("open_page", {
      url: `data:text/html;charset=utf-8,${encodeURIComponent(
        `<!doctype html><html lang="en"><title>T</title><main><h1>T</h1>${body}</main></html>`,
      )}`,
    });

  it("an imported one leaves out what it did, a tab in a selector included", async () => {
    await openHtml(
      '<div data-widget="dev\ttools"><button></button></div><button>Save</button>',
    );
    const exclude = ['[data-widget="dev\ttools"]'];
    expect(await out("checkpoint_findings", { name: "tab", exclude })).toMatch(
      /^Excluded: \[data-widget="dev tools"\] \(1 element\)\n/,
    );
    const artifact = await out("export_checkpoint", { name: "tab" });
    await out("import_checkpoint", { name: "tab", artifact });
    const diff = await out("diff_findings", { name: "tab" });
    expect(diff).toMatch(/\(1 element\)\n/);
    expect(diff).toContain("0 new, 0 fixed, 0 changed, 0 unchanged");
  });

  it("diff_tree reports a root the page moved into an excluded part", async () => {
    await openHtml(
      '<div id="toast"><p>Saved</p></div><div id="archive"></div>' +
        '<button onclick="archive.append(toast)">Dismiss</button>',
    );
    await out("checkpoint_tree", {
      rootSelector: "#toast",
      exclude: ["#archive"],
    });
    await out("click_element", { role: "button", name: "Dismiss" });
    const diff = await run("diff_tree");
    expect(diff.isError).toBeFalsy();
    expect(textOf(diff)).toMatch(
      /^The element the checkpoint is scoped to \(rootSelector "#toast"\) is now inside what its exclude leaves out, /,
    );
  });
});

describe("exclude on the act tools (MCP, real Chromium)", () => {
  it("finds its target in what is left, and refuses one it left out", async () => {
    // Two buttons have the name; only one is the app's.
    const ambiguous = await run("click_element", {
      role: "button",
      name: "Refresh",
    });
    expect(ambiguous.isError).toBe(true);
    expect(
      await out("click_element", { role: "button", name: "Refresh", ...OUT }),
    ).toMatch(/^Excluded: [^\n]+\n\nClicked button "Refresh"\./);
    expect(await out("get_semantic_tree", OUT)).toContain("Order 2");

    const refused = await run("click_element", {
      role: "button",
      name: "Switch variant",
      ...OUT,
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(
      /^The button named "Switch variant" is inside what exclude leaves out/,
    );
    // Still there, and still what it was: the click never went out.
    expect(await out("get_heading_outline", OUT)).toBe(`${SAID}h1 Orders`);
  });
});
