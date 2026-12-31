/**
 * End-to-end: the built server's startup banner names the browser and the
 * audit origins on every start, and the pin it names is the one enforced,
 * with or without a storage state.
 */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserSession } from "@real-a11y-dev/browser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const emptyCache = mkdtempSync(join(tmpdir(), "mcp-banner-cache-"));

/** Start the built server, close its stdin, and return what it wrote to stderr. */
function bannerWith(env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN], {
      env: {
        ...process.env,
        REAL_A11Y_CHROME_PATH: "",
        REAL_A11Y_MCP_CDP: "",
        REAL_A11Y_MCP_ALLOWED_ORIGINS: "",
        REAL_A11Y_MCP_STORAGE_STATE: "",
        REAL_A11Y_BROWSERS_DIR: emptyCache,
        ...env,
      },
      stdio: ["pipe", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
      // The banner is written once the transport is up; then end stdin.
      if (/audit origins: .*\n/.test(stderr)) child.stdin.end();
    });
    child.on("error", reject);
    child.on("exit", () => resolve(stderr));
    setTimeout(() => child.kill(), 15_000).unref();
  });
}

describe("startup banner", () => {
  it("names the pin and Playwright's fallback Chromium with no storage state", async () => {
    const stderr = await bannerWith({
      REAL_A11Y_MCP_ALLOWED_ORIGINS: "http://127.0.0.1:4542",
    });
    expect(stderr).toMatch(
      new RegExp(
        `^real-a11y MCP server running on stdio\\n  browser: Playwright [^ ]+'s own Chromium headless shell \\(no real-a11y install in ${emptyCache.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}\\)\\n  audit origins: http://127\\.0\\.0\\.1:4542\\n$`,
      ),
    );
  });

  it("says any origin when the pin's variable isn't set, as when it's misspelled", async () => {
    const stderr = await bannerWith({
      REAL_A11Y_MCP_ALLOWED_ORIGIN: "http://127.0.0.1:4542",
    });
    expect(stderr).toContain(
      "  audit origins: any (REAL_A11Y_MCP_ALLOWED_ORIGINS not set)\n",
    );
  });

  it("says it attached over CDP and never prints the endpoint", async () => {
    const stderr = await bannerWith({
      REAL_A11Y_MCP_CDP: "http://user:secret@127.0.0.1:9",
    });
    expect(stderr).toContain(
      "  browser: the one already running, attached over REAL_A11Y_MCP_CDP (no binary chosen)\n",
    );
    expect(stderr).not.toContain("secret");
  });
});

describe("the pin the banner names", () => {
  let server: Server;
  let port: number;
  const sessions: BrowserSession[] = [];

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.setHeader("content-type", "text/html");
      res.end("<main><h1>Pinned</h1></main>");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await Promise.all(sessions.map((s) => s.close()));
    await new Promise((done) => server.close(done));
  });

  it("refuses another origin with no storage state, without claiming a signed-in session", async () => {
    const session = new BrowserSession({
      headless: true,
      allowedOrigins: [`http://127.0.0.1:${port}`],
    });
    sessions.push(session);
    await session.open(`http://127.0.0.1:${port}/`);
    await expect(session.open(`http://localhost:${port}/`)).rejects.toThrow(
      `Refusing to audit http://localhost:${port}: not an allowed audit origin (a redirect may have left the intended site).`,
    );
  });
});
