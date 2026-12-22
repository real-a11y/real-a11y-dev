/**
 * End-to-end: the operator's init script (`REAL_A11Y_MCP_INIT_SCRIPT`, which
 * the stdio entry point reads with `readInitScript` and hands to every
 * session) as an agent meets it through the tools: a page in the state the
 * script set up, and an `open_page` that says so when the script failed
 * rather than hand the agent a page in its default state.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BrowserSession, readInitScript } from "@real-a11y-dev/browser";
import { afterAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";

const dir = mkdtempSync(join(tmpdir(), "mcp-init-script-"));
const sessions: BrowserSession[] = [];

function textOf(res: { content: { type: string; text?: string }[] }): string {
  return res.content.map((c) => c.text ?? "").join("");
}

/** A page whose heading says whether a script ran before its own. */
const PAGE =
  "data:text/html," +
  encodeURIComponent(
    `<main><h1 id="h">x</h1></main><script>document.getElementById("h").textContent = window.overlayHidden ? "Overlay hidden" : "Overlay shown";</script>`,
  );

async function clientWith(source: string): Promise<Client> {
  const path = join(dir, `script-${sessions.length}.js`);
  writeFileSync(path, source);
  const session = new BrowserSession({
    headless: true,
    initScripts: [readInitScript(path, "REAL_A11Y_MCP_INIT_SCRIPT (hide.js)")],
  });
  sessions.push(session);
  const server = buildServer(session);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "e2e", version: "0.0.0" });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  return client;
}

afterAll(async () => {
  await Promise.all(sessions.map((s) => s.close()));
});

describe("REAL_A11Y_MCP_INIT_SCRIPT", () => {
  it("reads every page in the state the script set up", async () => {
    const client = await clientWith("window.overlayHidden = true;");
    await client.callTool({ name: "open_page", arguments: { url: PAGE } });
    const tree = textOf(
      (await client.callTool({
        name: "get_semantic_tree",
        arguments: {},
      })) as { content: { type: string; text?: string }[] },
    );
    expect(tree).toContain('heading "Overlay hidden"');
  });

  it("refuses the page in open_page when the script threw", async () => {
    const client = await clientWith("mockLayer.configure();");
    const res = (await client.callTool({
      name: "open_page",
      arguments: { url: PAGE },
    })) as { isError?: boolean; content: { type: string; text?: string }[] };
    expect(res.isError).toBe(true);
    expect(textOf(res)).toContain(
      "Init script REAL_A11Y_MCP_INIT_SCRIPT (hide.js) did not run to its end in the page: mockLayer is not defined.",
    );
    // Nothing is left to read: a checkpoint saved now would capture a page
    // the script never set up (or a blank one) under the agent's name.
    const saved = (await client.callTool({
      name: "checkpoint_findings",
      arguments: { name: "orders" },
    })) as { isError?: boolean; content: { type: string; text?: string }[] };
    expect(saved.isError).toBe(true);
    expect(textOf(saved)).toContain("No page is open");
  });
});
