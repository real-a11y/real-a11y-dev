/**
 * End-to-end for authenticated auditing: a local fixture server whose /check
 * route renders "in" only when a session cookie is present, plus a /redirect
 * route that bounces to /check. Proves storage-state load, the logged-out
 * baseline, and — the security-critical one — that origin pinning refuses to
 * extract an authenticated page reached by a redirect off the audited origin.
 * And per-page sessions: a config whose `urls` entries carry their own
 * `storageState` reads each page in its own browser context.
 */

import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const BIN = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../dist/index.js",
);

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[]): Promise<RunResult> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [BIN, ...args],
      {
        env: {
          ...process.env,
          NO_COLOR: "1",
          FORCE_COLOR: "",
          GITHUB_ACTIONS: "",
          REAL_A11Y_MCP_ALLOW_FILE: "",
        },
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const code =
          error && typeof error.code === "number" ? error.code : error ? 2 : 0;
        resolvePromise({ code, stdout, stderr });
      },
    );
  });
}

let server: Server;
let base: string;
let host: string;
let stateFile: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/check" });
      res.end();
      return;
    }
    const cookie = req.headers.cookie ?? "";
    const authed = cookie.includes("session=ok");
    res.writeHead(200, {
      "content-type": "text/html",
      // Every response sets a cookie, so a context shared across pages would
      // carry it from one page to the next (see "no cookie crosses").
      "set-cookie": "seen=1; Path=/",
    });
    res.end(
      cookie.includes("session=customer")
        ? "<main><h1>customer view</h1></main>"
        : authed
          ? `<main><h1>welcome back</h1>${
              cookie.includes("seen=1") ? "<p>seen before</p>" : ""
            }</main>`
          : '<main><h1>please sign in</h1><a href="/login">Log in</a></main>',
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  host = `127.0.0.1:${port}`;
  base = `http://${host}`;

  const dir = mkdtempSync(join(tmpdir(), "real-a11y-auth-"));
  stateFile = join(dir, "auth.json");
  writeFileSync(stateFile, sessionState("ok"));
});

/** A Playwright storage state holding one `session` cookie for the fixture. */
function sessionState(value: string): string {
  return JSON.stringify({
    cookies: [
      {
        name: "session",
        value,
        domain: "127.0.0.1",
        path: "/",
        expires: -1,
        httpOnly: false,
        secure: false,
        sameSite: "Lax",
      },
    ],
    origins: [],
  });
}

afterAll(() => {
  server.close();
});

describe("authenticated auditing (built bin)", () => {
  it("renders the logged-out page without a session", async () => {
    const { code, stdout } = await runCli(["tree", `${base}/check`]);
    expect(code).toBe(0);
    expect(stdout).toContain("please sign in");
    expect(stdout).not.toContain("welcome back");
  });

  it("renders the authenticated page with --storage-state", async () => {
    const { code, stdout } = await runCli([
      "tree",
      `${base}/check`,
      "--storage-state",
      stateFile,
    ]);
    expect(code).toBe(0);
    expect(stdout).toContain("welcome back");
  });

  it("follows a same-origin redirect under the default allowlist", async () => {
    const { code, stdout } = await runCli([
      "tree",
      `${base}/redirect`,
      "--storage-state",
      stateFile,
    ]);
    expect(code).toBe(0);
    expect(stdout).toContain("welcome back");
  });

  it("REFUSES to extract when a redirect leaves the audited origin", async () => {
    // Point the audit at a different-port origin that 302s to the real host.
    const decoy = createServer((_req, res) => {
      res.writeHead(302, { Location: `${base}/check` });
      res.end();
    });
    await new Promise<void>((r) => decoy.listen(0, "127.0.0.1", () => r()));
    const decoyPort = (decoy.address() as { port: number }).port;
    try {
      const { code, stdout, stderr } = await runCli([
        "tree",
        `http://127.0.0.1:${decoyPort}/`,
        "--storage-state",
        stateFile,
      ]);
      expect(code).toBe(2);
      // The authenticated content must NOT have been extracted or printed.
      expect(stdout).not.toContain("welcome back");
      expect(stderr).toContain("not an allowed audit origin");
    } finally {
      decoy.close();
    }
  });

  it("allows the cross-origin landing when --audit-origin permits it", async () => {
    const decoy = createServer((_req, res) => {
      res.writeHead(302, { Location: `${base}/check` });
      res.end();
    });
    await new Promise<void>((r) => decoy.listen(0, "127.0.0.1", () => r()));
    const decoyPort = (decoy.address() as { port: number }).port;
    try {
      const { code, stdout } = await runCli([
        "tree",
        `http://127.0.0.1:${decoyPort}/`,
        "--storage-state",
        stateFile,
        "--audit-origin",
        base,
      ]);
      expect(code).toBe(0);
      expect(stdout).toContain("welcome back");
    } finally {
      decoy.close();
    }
  });

  it("rejects --storage-state combined with --cdp before launching", async () => {
    const { code, stderr } = await runCli([
      "tree",
      `${base}/check`,
      "--storage-state",
      stateFile,
      "--cdp",
      "http://localhost:9222",
    ]);
    expect(code).toBe(2);
    expect(stderr).toContain("can't be combined with --cdp");
  });

  it("errors clearly on a missing storage-state file", async () => {
    const { code, stderr } = await runCli([
      "tree",
      `${base}/check`,
      "--storage-state",
      join(tmpdir(), "does-not-exist-12345.json"),
    ]);
    expect(code).toBe(2);
    expect(stderr).toContain("storage state file not found");
    expect(stderr).toContain("real-a11y login");
  });

  it("login refuses to run non-interactively (piped stdin)", async () => {
    const { code, stderr } = await runCli([
      "login",
      `${base}/check`,
      "--save",
      join(tmpdir(), "should-not-write.json"),
    ]);
    expect(code).toBe(2);
    expect(stderr).toContain("login is interactive");
  });
});

describe("a storageState per config page (built bin)", () => {
  /** A config beside `.auth/member.json` and `.auth/customer.json`. */
  function writeConfig(config: unknown): string {
    const dir = mkdtempSync(join(tmpdir(), "real-a11y-per-page-"));
    mkdirSync(join(dir, ".auth"));
    writeFileSync(join(dir, ".auth", "member.json"), sessionState("ok"));
    writeFileSync(
      join(dir, ".auth", "customer.json"),
      sessionState("customer"),
    );
    const file = join(dir, "a11y.config.json");
    writeFileSync(file, JSON.stringify(config));
    return file;
  }

  const config = () =>
    writeConfig({
      defaults: { storageState: ".auth/member.json" },
      urls: [
        { name: "dashboard", url: `${base}/dashboard` },
        { name: "sign-in", url: `${base}/login`, storageState: null },
        {
          name: "customer",
          url: `${base}/account`,
          storageState: ".auth/customer.json",
        },
        { name: "settings", url: `${base}/settings` },
      ],
    });

  const treeOf = (artifact: string, name: string): string => {
    const pages = (
      JSON.parse(artifact) as { pages: { name: string; tree: string }[] }
    ).pages;
    return pages.find((p) => p.name === name)?.tree ?? "";
  };

  it("snapshot reads each page with its own session, in config order", async () => {
    const { code, stdout, stderr } = await runCli([
      "snapshot",
      "--config",
      config(),
      "--format",
      "json",
    ]);
    expect(stderr).not.toContain("error");
    expect(code).toBe(0);
    const names = (JSON.parse(stdout) as { pages: { name: string }[] }).pages;
    expect(names.map((p) => p.name)).toEqual([
      "dashboard",
      "sign-in",
      "customer",
      "settings",
    ]);
    expect(treeOf(stdout, "dashboard")).toContain("welcome back");
    expect(treeOf(stdout, "sign-in")).toContain("please sign in");
    expect(treeOf(stdout, "customer")).toContain("customer view");
    expect(treeOf(stdout, "settings")).toContain("welcome back");
  });

  it("no cookie crosses from one session to another", async () => {
    const { stdout } = await runCli([
      "snapshot",
      "--config",
      config(),
      "--format",
      "json",
    ]);
    // `settings` shares the member session with `dashboard`, so it carries the
    // cookie `dashboard` was given; the signed-out page, read in its own
    // context, never had the member's session cookie to begin with.
    expect(treeOf(stdout, "settings")).toContain("seen before");
    expect(treeOf(stdout, "sign-in")).not.toContain("welcome back");
  });

  it("audit reads the same pages the same way", async () => {
    const { code, stdout } = await runCli([
      "audit",
      "--config",
      config(),
      "--format",
      "json",
    ]);
    expect(code).toBe(0);
    const pages = (
      JSON.parse(stdout) as { pages: { name: string; error?: string }[] }
    ).pages;
    expect(pages.map((p) => [p.name, p.error])).toEqual([
      ["dashboard", undefined],
      ["sign-in", undefined],
      ["customer", undefined],
      ["settings", undefined],
    ]);
  });

  it("a typed --storage-state overrides every page for the run", async () => {
    const { stdout } = await runCli([
      "snapshot",
      "--config",
      config(),
      "--format",
      "json",
      "--storage-state",
      stateFile,
    ]);
    expect(treeOf(stdout, "sign-in")).toContain("welcome back");
    expect(treeOf(stdout, "customer")).toContain("welcome back");
  });

  it("refuses a page's own storageState beside --cdp, before launching", async () => {
    const { code, stderr } = await runCli([
      "snapshot",
      "--config",
      config(),
      "--cdp",
      "http://localhost:9222",
    ]);
    expect(code).toBe(2);
    expect(stderr).toContain(
      'page "sign-in" sets its own storageState, which --cdp can\'t honour.',
    );
  });

  it("leaves a signed-out first page unpinned, though the default sets a session", async () => {
    // A signed-out page has no session to protect, so it isn't pinned: a
    // redirect off its origin is followed, as it is with no session at all.
    const decoy = createServer((_req, res) => {
      res.writeHead(302, { Location: `${base}/check` });
      res.end();
    });
    await new Promise<void>((r) => decoy.listen(0, "127.0.0.1", () => r()));
    const decoyPort = (decoy.address() as { port: number }).port;
    try {
      const file = writeConfig({
        defaults: { storageState: ".auth/member.json" },
        urls: [
          {
            name: "sign-in",
            url: `http://127.0.0.1:${decoyPort}/`,
            storageState: null,
          },
          { name: "dashboard", url: `${base}/dashboard` },
        ],
      });
      const { code, stdout, stderr } = await runCli([
        "snapshot",
        "--config",
        file,
        "--format",
        "json",
      ]);
      expect(stderr).not.toContain("not an allowed audit origin");
      expect(stderr).not.toContain("storage state");
      expect(code).toBe(0);
      expect(treeOf(stdout, "sign-in")).toContain("please sign in");
      expect(treeOf(stdout, "dashboard")).toContain("welcome back");
    } finally {
      decoy.close();
    }
  });

  it("names a missing per-page file before any browser launches", async () => {
    const file = writeConfig({
      urls: [{ url: `${base}/a`, storageState: ".auth/missing.json" }],
    });
    const { code, stderr } = await runCli(["audit", "--config", file]);
    expect(code).toBe(2);
    expect(stderr).toContain("storage state file not found");
    expect(stderr).toContain("missing.json");
  });
});
