/**
 * End-to-end for `--base-url` / `defaults.baseUrl`: one config whose `urls`
 * are relative (`/orders`) runs against two servers on two ports, and `diff`
 * pairs the two artifacts page by page. Each server says which one it is, so
 * a page read from the wrong origin shows up in the tree.
 */

import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

function runCli(args: string[], cwd: string): Promise<RunResult> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [BIN, ...args],
      {
        cwd,
        env: {
          ...process.env,
          NO_COLOR: "1",
          FORCE_COLOR: "",
          GITHUB_ACTIONS: "",
          REAL_A11Y_MCP_ALLOW_FILE: "",
          A11Y_PAGES: "",
          A11Y_SNAPSHOT_OUT: "",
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

async function serve(label: string): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(
      `<main><h1>${req.url} on ${label}</h1>` +
        (label === "pr" ? '<button type="button">Retry</button>' : "") +
        "</main>",
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { server, url: `http://127.0.0.1:${port}` };
}

let main: { server: Server; url: string };
let pr: { server: Server; url: string };
let dir: string;

beforeAll(async () => {
  main = await serve("main");
  pr = await serve("pr");
  dir = mkdtempSync(join(tmpdir(), "real-a11y-base-url-"));
  writeFileSync(
    join(dir, "a11y.config.json"),
    JSON.stringify({
      defaults: { baseUrl: main.url },
      urls: [{ name: "orders", url: "/orders" }, "/cart"],
    }),
  );
});

afterAll(async () => {
  await Promise.all(
    [main, pr].map(
      ({ server }) => new Promise<void>((r) => server.close(() => r())),
    ),
  );
});

describe("a base URL", () => {
  it("reads each relative url from defaults.baseUrl, and a typed --base-url wins", async () => {
    const base = await runCli(["snapshot", "-o", "base.json", "--quiet"], dir);
    expect(base.code).toBe(0);
    const head = await runCli(
      ["snapshot", "--base-url", pr.url, "-o", "head.json", "--quiet"],
      dir,
    );
    expect(head.code).toBe(0);

    const read = (file: string) =>
      JSON.parse(readFileSync(join(dir, file), "utf8")) as {
        pages: { id: string; name: string; url: string; tree: string }[];
      };
    const before = read("base.json").pages;
    const after = read("head.json").pages;
    expect(before.map((p) => p.url)).toEqual([
      `${main.url}/orders`,
      `${main.url}/cart`,
    ]);
    expect(after.map((p) => p.url)).toEqual([
      `${pr.url}/orders`,
      `${pr.url}/cart`,
    ]);
    expect(before[0].tree).toContain('"/orders on main"');
    expect(after[0].tree).toContain('"/orders on pr"');
    // One identity and one label per page, whichever server it came from.
    expect(after.map((p) => p.id)).toEqual(before.map((p) => p.id));
    expect(after.map((p) => p.name)).toEqual(["orders", "/cart"]);

    const diff = await runCli(["diff", "base.json", "head.json"], dir);
    expect(diff.stdout).toContain('button "Retry"');
    expect(diff.stdout).not.toMatch(/page (added|removed)/i);
  });

  it("resolves a positional target too", async () => {
    const tree = await runCli(
      ["tree", "/orders", "--base-url", pr.url, "--no-config"],
      dir,
    );
    expect(tree.code).toBe(0);
    expect(tree.stdout).toContain('heading "/orders on pr"');
  });

  it("refuses a base URL that isn't http(s), before a browser launches", async () => {
    const bad = await runCli(
      ["audit", "--base-url", "localhost:4100", "--quiet"],
      dir,
    );
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain(
      '--base-url expects an http(s) URL like http://localhost:3000 — got "localhost:4100"',
    );
  });

  it("refuses a typed path that names a local file rather than fetch it from the base", async () => {
    const res = await runCli(["tree", "a11y.config.json"], dir);
    expect(res.code).toBe(2);
    expect(res.stderr).toContain('"a11y.config.json" is a local file');
    expect(res.stderr).toContain("file://");
  });

  it("is refused by diff, which opens no page", async () => {
    const res = await runCli(
      ["diff", "base.json", "head.json", "--base-url", pr.url],
      dir,
    );
    expect(res.code).toBe(2);
    expect(res.stderr).toContain("--base-url");
  });
});
