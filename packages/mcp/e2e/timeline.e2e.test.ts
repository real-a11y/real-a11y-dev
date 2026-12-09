/**
 * End-to-end: one timeline recording (ADR-0002) through the `BrowserSession`
 * the MCP server holds, in a real Chromium.
 *
 * The first case drives the session directly: this suite gates a merge and
 * the `browser` package's own e2e doesn't, so it is the one required check
 * that injects the timeline bundle into a real page, streams a run out
 * through the CDP binding, and stops it. The rest drive the MCP tools: each
 * act tool's own timeline, and `start_timeline` / `stop_timeline`.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BrowserSession } from "@real-a11y-dev/browser";
import { serializeTimeline } from "@real-a11y-dev/serialize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<main>
  <button id="save">Save</button>
  <p role="status" id="status"></p>
</main>
<script>
  document.getElementById("save").addEventListener("click", () => {
    document.getElementById("status").textContent = "Saved.";
  });
</script>
</body></html>`;

const session = new BrowserSession({ headless: true });

describe("timeline through the MCP's BrowserSession", () => {
  afterAll(async () => {
    await session.close();
  });

  it("injects the recorder, streams a run out, and stops it", async () => {
    await session.open(`data:text/html,${encodeURIComponent(PAGE)}`);
    const timeline = await session.startTimeline({
      root: "main",
      interactions: true,
    });
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    await page.click("#save");
    // Out of the page through the binding, before any stop.
    await expect
      .poll(() => timeline.events().some((e) => e.kind === "announce"))
      .toBe(true);
    const result = await timeline.stop();
    expect(result.end).toBe("stopped");
    expect(serializeTimeline(result.events)).toBe(
      [
        'focus     button "Save"',
        'click     button "Save"',
        'announce  status "Saved."',
      ].join("\n"),
    );
  });
});

/**
 * A draft list whose Delete drops focus to the page: the button removes its
 * own row. "Deleting…" shows at once; a moment later focus lands on "New
 * draft" and the status changes again. A before/after diff sees only where
 * focus ended up and what the status says last.
 */
const DRAFTS = `<!doctype html><html><head><meta charset="utf-8"><title>drafts</title></head><body>
<main>
  <ul><li>Draft A <button id="del">Delete draft</button></li></ul>
  <button id="new">New draft</button>
  <label>Email <input id="email"></label>
  <button id="reload" onclick="location.reload()">Reload</button>
  <p role="status" id="status"></p>
</main>
<script>
  const status = document.getElementById("status");
  document.getElementById("del").addEventListener("click", (e) => {
    e.currentTarget.closest("li").remove();
    status.textContent = "Deleting…";
    setTimeout(() => {
      document.getElementById("new").focus();
      status.textContent = "Draft deleted.";
    }, 50);
  });
  document.getElementById("email").addEventListener("input", (e) => {
    status.textContent = "Checking " + e.target.value;
  });
</script>
</body></html>`;

describe("the timeline tools, through an MCP client", () => {
  const toolSession = new BrowserSession({ headless: true });
  let client: Client;

  const callText = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      content: { text?: string }[];
      isError?: boolean;
    };
    const out = res.content.map((c) => c.text ?? "").join("");
    if (res.isError) throw new Error(`${name} failed: ${out}`);
    return out;
  };

  const open = () =>
    callText("open_page", {
      url: `data:text/html,${encodeURIComponent(DRAFTS)}`,
    });

  beforeAll(async () => {
    const server = buildServer(toolSession);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "e2e-timeline", version: "0.0.0" });
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
  });

  afterAll(async () => {
    await toolSession.close();
  });

  it("click_element returns the focus drop its click caused, after the line it always returned", async () => {
    await open();
    const focused = await callText("focus_element", {
      role: "button",
      name: "Delete draft",
    });
    expect(focused).toContain(
      'Timeline — what a keyboard and screen-reader user met during this focus, in order (up to when it returned):\nfocus     button "Delete draft"',
    );
    const clicked = await callText("click_element", {
      role: "button",
      name: "Delete draft",
    });
    expect(clicked.split("\n")[0]).toMatch(/^Clicked button "Delete draft"\./);
    // The click the page received, and then what it did. Where focus
    // started is not a move, and the later focus on "New draft" came after
    // the click returned.
    expect(clicked).toMatch(
      /in order \(up to when it returned\):\nclick {5}button "Delete draft"\nfocus {5}\(none\)\nannounce {2}status "Deleting…"$/,
    );
  });

  it("start_timeline / stop_timeline catch the drop and the status a before/after diff misses", async () => {
    await open();
    await callText("focus_element", { role: "button", name: "Delete draft" });
    await callText("checkpoint_tree");
    await callText("start_timeline", { rootSelector: "main" });
    const clicked = await callText("click_element", {
      role: "button",
      name: "Delete draft",
    });
    expect(clicked).toMatch(/what this click did comes with stop_timeline/);
    // Let the page's own timer move focus and change the status.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const diff = await callText("diff_tree");
    expect(diff).toContain("New draft");
    expect(diff).not.toContain("Deleting…");
    expect(await callText("stop_timeline")).toBe(
      [
        'focus     button "Delete draft"',
        'click     button "Delete draft"',
        "focus     (none)",
        'announce  status "Deleting…"',
        'focus     button "New draft"',
        'announce  status "Draft deleted."',
      ].join("\n"),
    );
  });

  it("type_text never echoes what it typed, even when a live region reads it back", async () => {
    await open();
    const typed = await callText("type_text", {
      role: "textbox",
      name: "Email",
      text: "jane@example.com",
    });
    // The field it typed into, then what the page said of it.
    expect(typed).toMatch(
      /\ntype {6}textbox "Email"\nannounce {2}status "Checking \[REDACTED\]"/,
    );
    expect(typed).not.toContain("jane@example.com");
  });

  it("a navigation ends a recording and keeps the lines before it", async () => {
    // A real origin: a `data:` page can't navigate its top frame.
    const http: Server = createServer((req, res) => {
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(
        req.url === "/next"
          ? "<!doctype html><title>next</title><main><p>Next page</p></main>"
          : "<!doctype html><title>start</title><main><button onclick=\"location.href='/next?token=s3cret'\">Go on</button></main>",
      );
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = http.address() as AddressInfo;
      await callText("open_page", { url: `http://127.0.0.1:${port}/` });
      await callText("start_timeline");
      await callText("focus_element", { role: "button", name: "Go on" });
      await callText("click_element", { role: "button", name: "Go on" });
      await expect.poll(() => toolSession.currentUrl()).toMatch(/\/next/);
      const out = await callText("stop_timeline", { events: true });
      expect(out).toMatch(
        /^focus {5}button "Go on"\nclick {5}button "Go on"\n\(a navigation ended the recording: the page moved to http:\/\/127\.0\.0\.1:\d+\/next\?token=/,
      );
      expect(out).not.toContain("s3cret");
      expect(out).toContain('"end": "navigated"');
    } finally {
      await new Promise((resolve) => http.close(resolve));
    }
  });
});
