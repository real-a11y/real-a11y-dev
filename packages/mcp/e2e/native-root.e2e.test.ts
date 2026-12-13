/**
 * End-to-end: `rootSelector` on the MCP reads of Chromium's tree, against a
 * real headless Chromium. The unit tests (`src/native-root.test.ts`) fake the
 * session; this is the selector actually resolved over CDP, the tree actually
 * cut, and the checkpoints re-read at their root after a real click.
 * Requires a Chromium binary (`npx playwright install chromium`); run via
 * `pnpm test:e2e`.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BrowserSession } from "@real-a11y-dev/browser";
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";

import { buildServer } from "../src/server.js";

const NAME = "Jane-Q-Public";
const PIN = "4921-PIN";

const page = (body: string) =>
  "data:text/html," +
  encodeURIComponent(
    `<!doctype html><html lang="en"><head><title>Shop</title></head><body>${body}</body></html>`,
  );

// Outside <main>: an unlabeled button (a finding) and a promo with an image
// that has no alt (another). Inside it: a form with a text field and a
// password, and the two buttons the checkpoint tests click.
const SHOP = page(`
  <header><a href="#home">Home</a><button></button></header>
  <main>
    <h1>Checkout</h1>
    <h3>Payment</h3>
    <form aria-label="Card">
      <label>Name <input value="${NAME}" /></label>
      <input type="password" aria-label="PIN" value="${PIN}" />
      <button type="button">Pay</button>
    </form>
    <button onclick="document.getElementById('toast').hidden = false">Show toast</button>
    <button onclick="document.getElementById('promo').remove()">Dismiss promo</button>
  </main>
  <aside id="promo" aria-label="Promo"><p>Sale</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" /></aside>
  <div id="toast" hidden><p role="status">Saved</p></div>
`);

const THANKS = page(`<main><h1>Thanks</h1></main>`);

const session = new BrowserSession({ headless: true });
let client: Client;
// The same browser behind a second server in strict mode.
let strict: Client;

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

function textOf(res: ToolResult): string {
  const content = res.content as { type: string; text?: string }[];
  return content.map((c) => c.text ?? "").join("");
}

const run = (name: string, args: Record<string, unknown> = {}) =>
  client.callTool({ name, arguments: args });
const out = async (name: string, args: Record<string, unknown> = {}) =>
  textOf(await run(name, args));

async function connect(options?: Parameters<typeof buildServer>[1]) {
  const server = buildServer(session, options);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const made = new Client({ name: "e2e", version: "0.0.0" });
  await Promise.all([server.connect(serverT), made.connect(clientT)]);
  return made;
}

beforeAll(async () => {
  client = await connect();
  strict = await connect({ redactInput: true });
});

// A fresh document for every test: several of them change the page.
beforeEach(async () => {
  await run("open_page", { url: SHOP });
});

afterAll(async () => {
  await session.close();
});

describe("rootSelector on the reads (MCP, real Chromium)", () => {
  it("get_semantic_tree reads one element and what it holds", async () => {
    const whole = await out("get_semantic_tree");
    expect(whole).not.toMatch(/Scoped to/);
    expect(whole).toContain('link "Home"');
    expect(whole).toContain('heading "Checkout"');

    const form = await out("get_semantic_tree", { rootSelector: "form" });
    expect(form).toMatch(
      /^Scoped to rootSelector "form": that element and what it holds, not the whole page\.\n\nform "Card"/,
    );
    expect(form).toContain('button "Pay"');
    expect(form).not.toContain('link "Home"');
    expect(form).not.toContain('heading "Checkout"');
    expect(form).not.toContain("Show toast");
  });

  it("a scoped tree's rows are the whole tree's own rows", async () => {
    const whole = (await out("get_semantic_tree")).split("\n");
    const form = (await out("get_semantic_tree", { rootSelector: "form" }))
      .split("\n")
      .slice(2);
    // Each row of the form, outdented to the left margin, is a row of the
    // whole tree, in the same order.
    const trimmed = whole.map((line) => line.trim());
    let from = 0;
    for (const row of form) {
      const at = trimmed.indexOf(row.trim(), from);
      expect(at, row).toBeGreaterThanOrEqual(from);
      from = at + 1;
    }
    expect(form.length).toBeGreaterThan(3);
  });

  it("withholds in a scoped tree exactly what the whole one does", async () => {
    const form = await out("get_semantic_tree", { rootSelector: "form" });
    // A text field's value is shown on a live read; a password's never is.
    expect(form).toContain(NAME);
    expect(form).not.toContain(PIN);
    expect(form).toContain("[redacted]");

    // Strict mode withholds both, scoped or not.
    const scoped = textOf(
      await strict.callTool({
        name: "get_semantic_tree",
        arguments: { rootSelector: "form" },
      }),
    );
    expect(scoped).toMatch(/^Scoped to rootSelector "form"/);
    expect(scoped).toContain('button "Pay"');
    expect(scoped).not.toContain(NAME);
    expect(scoped).not.toContain(PIN);
  });

  it("audit_page reports the element's findings, and skips what it can't say of the page", async () => {
    const whole = await out("audit_page");
    expect(whole).toMatch(/no-unlabeled-interactive/);
    expect(whole).toMatch(/image-alt/);
    expect(whole).toMatch(/heading-order/);
    expect(whole).not.toMatch(/Not checked/);

    const promo = await out("audit_page", { rootSelector: "#promo" });
    expect(promo).toMatch(/^Scoped to rootSelector "#promo"/);
    expect(promo).toMatch(/image-alt/);
    // The header's button and the skipped heading level are outside it.
    expect(promo).not.toMatch(/no-unlabeled-interactive/);
    expect(promo).not.toMatch(/Heading level skipped/);
    // The promo has no <h1> and no <main>; the page has both.
    expect(promo).toMatch(/Not checked: Missing <h1>/);
    expect(promo).toMatch(/Not checked: Missing <main>/);

    // A root that is the page's <main> and holds its <h1> is checked.
    const main = await out("audit_page", { rootSelector: "main" });
    expect(main).toMatch(/Heading level skipped/);
    expect(main).not.toMatch(/Not checked/);
    expect(main).not.toMatch(/no-unlabeled-interactive/);
  });

  it("list_elements and get_heading_outline take the same root", async () => {
    const buttons = await out("list_elements", {
      filter: "button",
      rootSelector: "main",
    });
    expect(buttons).toMatch(/^Scoped to rootSelector "main"/);
    expect(buttons).toContain('"Pay"');
    expect(buttons).toContain('"Dismiss promo"');
    // One row per button. The whole page has a fourth, unlabeled, in the
    // header.
    expect(buttons.match(/^button\b/gm)).toHaveLength(3);
    expect(
      (await out("list_elements", { filter: "button" })).match(/^button\b/gm),
    ).toHaveLength(4);

    const outline = await out("get_heading_outline", { rootSelector: "form" });
    expect(outline).toMatch(/^Scoped to rootSelector "form"/);
    expect(outline).not.toContain("Checkout");
    expect(await out("get_heading_outline", { rootSelector: "main" })).toMatch(
      /Checkout[^]*Payment/,
    );
  });

  it("reads the whole page for the document's own body", async () => {
    const body = await out("get_semantic_tree", { rootSelector: "body" });
    expect(body).not.toMatch(/Scoped to/);
    expect(body).toBe(await out("get_semantic_tree"));
    expect(await out("audit_page", { rootSelector: "html" })).toBe(
      await out("audit_page"),
    );
  });

  it("says a hidden root has nothing in the tree", async () => {
    const toast = await out("get_semantic_tree", { rootSelector: "#toast" });
    expect(toast).toMatch(
      /^Scoped to rootSelector "#toast", which has nothing in the accessibility tree/,
    );
    expect(toast).toMatch(/\(empty tree\)$/);
  });

  it("refuses a selector that names no element, or is not one", async () => {
    const gone = await run("get_semantic_tree", { rootSelector: "#nope" });
    expect(gone.isError).toBe(true);
    expect(textOf(gone)).toMatch(
      /^rootSelector "#nope" matched no element on the page\. Pass a CSS selector/,
    );
    const invalid = await run("audit_page", { rootSelector: "a[" });
    expect(invalid.isError).toBe(true);
    expect(textOf(invalid)).toMatch(
      /^rootSelector "a\[" is not a valid CSS selector\./,
    );
    // The in-page walks refuse the same roots in the same words, not as
    // Playwright's error with the page's stack frames after it.
    for (const selector of ["#nope", "a["]) {
      const read = await out("get_semantic_tree", { rootSelector: selector });
      for (const tool of ["get_tab_order", "start_timeline"]) {
        const res = await run(tool, { rootSelector: selector });
        expect(res.isError, `${tool} ${selector}`).toBe(true);
        expect(textOf(res), `${tool} ${selector}`).toBe(read);
      }
    }
    // The session is still usable.
    expect(await out("get_heading_outline")).toContain("Checkout");
  });
});

describe("checkpoints at a root (MCP, real Chromium)", () => {
  it("checkpoint_tree watches a hidden region appear, and nothing else", async () => {
    const saved = await out("checkpoint_tree", { rootSelector: "#toast" });
    expect(saved).toMatch(
      /so nothing was read\.\n\nTree checkpoint captured — an empty tree\./,
    );

    const clicked = await run("click_element", {
      role: "button",
      name: "Show toast",
    });
    expect(clicked.isError).toBeFalsy();

    const diff = await out("diff_tree");
    expect(diff).toMatch(/^Scoped to rootSelector "#toast": that element/);
    expect(diff).toMatch(/\+ .*Saved/);
    // The click moved focus to a button outside the root. A whole-page diff
    // reports that; this one is about the toast.
    expect(diff).not.toContain("Show toast");
    expect(diff).not.toContain("Checkout");
  });

  it("diff_tree says the element is gone when the step removed it", async () => {
    await out("checkpoint_tree", { rootSelector: "#promo" });
    await run("click_element", { role: "button", name: "Dismiss promo" });

    const res = await run("diff_tree");
    expect(res.isError).toBeFalsy();
    expect(textOf(res)).toMatch(
      /^The element the checkpoint is scoped to \(rootSelector "#promo"\) is no longer on the page/,
    );
    // Not consumed: asked again, the same answer.
    expect(await out("diff_tree")).toBe(textOf(res));
  });

  it("diff_tree says the page navigated when that is what happened", async () => {
    await out("checkpoint_tree", { rootSelector: "form" });
    await run("open_page", { url: THANKS });
    const text = await out("diff_tree");
    expect(text).toMatch(/navigated \(or reloaded\)/);
    expect(text).not.toMatch(/no longer on the page/);
  });

  it("checkpoint_findings and diff_findings compare the same element", async () => {
    const saved = await out("checkpoint_findings", {
      name: "promo",
      rootSelector: "#promo",
    });
    expect(saved).toMatch(/^Scoped to rootSelector "#promo"/);
    expect(saved).toMatch(/"promo" saved: 1 finding\(s\)/);

    const same = await out("diff_findings", { name: "promo" });
    expect(same).toMatch(/^Scoped to rootSelector "#promo"/);
    expect(same).toMatch(/0 new, 0 fixed/);
    // The header's unlabeled button is on the page and outside the root.
    expect(same).not.toMatch(/no-unlabeled-interactive/);
    expect(same).not.toMatch(/scope changed/);

    const artifact = JSON.parse(
      await out("export_checkpoint", { name: "promo" }),
    ) as { pages: { root: string; skipped?: { reason?: string }[] }[] };
    expect(artifact.pages[0]!.root).toBe("#promo");
    expect(artifact.pages[0]!.skipped?.map((s) => s.reason)).toEqual([
      "scoped",
      "scoped",
    ]);

    await run("click_element", { role: "button", name: "Dismiss promo" });
    const gone = await run("diff_findings", { name: "promo" });
    expect(gone.isError).toBe(true);
    expect(textOf(gone)).toMatch(
      /^Checkpoint "promo" is scoped to one element, and diff_findings reads the current page at the same root: rootSelector "#promo" matched no element on the page\./,
    );
  });
});
