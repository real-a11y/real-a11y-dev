/**
 * Init scripts (`BrowserSessionOptions.initScripts`) in real Chromium.
 *
 * The case they exist for: an app whose dev-only layer reads `sessionStorage`
 * as it loads, which a storage-state file can't seed. Each page here renders
 * from a key the init script sets, so the native tree shows whether the script
 * ran before the page's own.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e init-script`
 */

import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BrowserSession,
  InitScriptError,
  readInitScript,
  type InitScript,
} from "@real-a11y-dev/browser";
import { chromium, type Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

/** A page whose heading says what its script found in `sessionStorage`. */
const APP = `<!doctype html><title>Orders</title>
<main><h1 id="h">loading</h1></main>
<script src="/app.js"></script>`;
const APP_JS = `document.getElementById("h").textContent =
  sessionStorage.getItem("overlay-hidden") === "true" ? "Overlay hidden" : "Overlay shown";`;

let server: Server;
let origin: string;
let dir: string;
/** The `Cookie` header of the last page request, to see what a context kept. */
let lastCookie = "";
const sessions: BrowserSession[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path !== "/app.js") lastCookie = req.headers.cookie ?? "";
    if (path === "/app.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end(APP_JS);
      return;
    }
    const headers: Record<string, string> = { "content-type": "text/html" };
    if (path === "/login") headers["set-cookie"] = "signed-in=1; Path=/";
    // A CSP strict enough to block every inline script and `eval`: the page's
    // own script is same-origin, so it still runs.
    if (path === "/strict")
      headers["content-security-policy"] = "script-src 'self'";
    res.writeHead(200, headers);
    if (path === "/framed") {
      res.end(
        `<main><h1>Top</h1><iframe src="/frame" title="Ad"></iframe></main>`,
      );
    } else if (path === "/frame") {
      res.end(`<p>frame</p>`);
    } else {
      res.end(APP);
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(tmpdir(), "init-script-e2e-"));
});

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
});

/** A script file in the temp dir, read as the CLI and MCP read one. */
function script(name: string, source: string): InitScript {
  const path = join(dir, name);
  writeFileSync(path, source);
  return readInitScript(path, name);
}

const HIDE = `sessionStorage.setItem("overlay-hidden", "true");`;

function session(initScripts: InitScript[], cdpEndpoint?: string) {
  const s = new BrowserSession({
    initScripts,
    ...(cdpEndpoint ? { cdpEndpoint } : {}),
  });
  sessions.push(s);
  return s;
}

async function heading(s: BrowserSession): Promise<string | undefined> {
  const tree = await s.nativeTree();
  return [...tree.nodes.values()].find((n) => n.a11y.role === "heading")?.a11y
    .name;
}

describe("init scripts", () => {
  it("run before the page's own scripts", async () => {
    const s = session([script("hide.js", HIDE)]);
    await s.open(`${origin}/`);
    expect(await heading(s)).toBe("Overlay hidden");
  });

  it("leave the page as it is without one", async () => {
    const s = session([]);
    await s.open(`${origin}/`);
    expect(await heading(s)).toBe("Overlay shown");
  });

  it("run under a CSP that blocks inline script", async () => {
    const s = session([script("hide.js", HIDE)]);
    await s.open(`${origin}/strict`);
    expect(await heading(s)).toBe("Overlay hidden");
  });

  it("run in order, each in its own scope", async () => {
    // Playwright evaluates each script in a function of its own, so not even a
    // top-level `var` reaches the next: two scripts share state through the
    // page's globals or its storage.
    const s = session([
      script("one.js", `var local = "false"; window.flag = "true";`),
      script(
        "two.js",
        `sessionStorage.setItem("overlay-hidden", typeof local === "undefined" ? window.flag : local);`,
      ),
    ]);
    await s.open(`${origin}/`);
    expect(await heading(s)).toBe("Overlay hidden");
  });

  it("run again on the next page the session opens", async () => {
    const s = session([script("hide.js", HIDE)]);
    await s.open(`${origin}/`);
    await s.open(`${origin}/strict`);
    expect(await heading(s)).toBe("Overlay hidden");
  });

  it("refuse a page whose script threw, naming the script and the error", async () => {
    const s = session([
      script("hide.js", HIDE),
      script("broken.js", `mockLayer.configure({ empty: true });`),
    ]);
    const opened = s.open(`${origin}/`);
    await expect(opened).rejects.toBeInstanceOf(InitScriptError);
    await expect(opened).rejects.toThrow(
      "Init script broken.js did not run to its end in the page: mockLayer is not defined.",
    );
    // The refused page's tab is closed, so no later read takes it, or a
    // blank tab, for the page the script was meant to set up.
    expect(s.currentUrl()).toBeUndefined();
    await expect(s.nativeTree()).rejects.toThrow("No page is open");
  });

  it("open a fresh tab after a refused page", async () => {
    const s = session([
      script(
        "picky.js",
        `if (!location.search.includes("ready")) throw new Error("not ready");\n${HIDE}`,
      ),
    ]);
    // A cookie the run gathered before the refusal…
    await s.open(`${origin}/login?ready`);
    await expect(s.open(`${origin}/?early`)).rejects.toThrow("not ready");
    await s.open(`${origin}/?ready`);
    expect(await heading(s)).toBe("Overlay hidden");
    // …survives it: the fresh tab is in the same browser context.
    expect(lastCookie).toContain("signed-in=1");
  });

  it("run a script whose first line is a hashbang", async () => {
    const s = session([script("hashbang.js", `#!/usr/bin/env node\n${HIDE}`)]);
    await s.open(`${origin}/`);
    expect(await heading(s)).toBe("Overlay hidden");
  });

  it("don't refuse a page when the script throws only in a frame", async () => {
    const s = session([
      script(
        "top-only.js",
        `if (window !== window.top) throw new Error("not in a frame");`,
      ),
    ]);
    await expect(s.open(`${origin}/framed`)).resolves.toMatchObject({
      url: `${origin}/framed`,
    });
  });
});

describe("init scripts over CDP", () => {
  let browser: Browser;
  let endpoint: string;

  beforeAll(async () => {
    const port = 9300 + Math.floor(Math.random() * 600);
    browser = await chromium.launch({
      args: [`--remote-debugging-port=${port}`],
    });
    endpoint = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await browser.close();
  });

  it("run in the tab the session opens, and in none of the user's", async () => {
    const s = session([script("hide.js", HIDE)], endpoint);
    await s.open(`${origin}/`);
    expect(await heading(s)).toBe("Overlay hidden");

    // A tab of the user's, in the same browser context the session attached
    // to, loads the same page untouched.
    const user = await chromium.connectOverCDP(endpoint);
    const theirs = await user.contexts()[0]!.newPage();
    await theirs.goto(`${origin}/`);
    expect(await theirs.locator("h1").textContent()).toBe("Overlay shown");
    await user.close();
  });
});
