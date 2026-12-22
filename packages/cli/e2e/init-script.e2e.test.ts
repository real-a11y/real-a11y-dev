/**
 * End-to-end for `--init-script` and `initScript` in a11y.config.json: a local
 * fixture server whose pages render from a flag a dev-only layer would read
 * as the page loads. Only a script that runs before the page's own can set it,
 * so the tree shows whether the script ran, on which page, and on a page a
 * step navigated to.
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

function runCli(args: string[], cwd?: string): Promise<RunResult> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [BIN, ...args],
      {
        ...(cwd ? { cwd } : {}),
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

/** Each page's heading says what its own script found as the page loaded. */
const APP_JS = `const h = document.querySelector("h1");
h.textContent = h.dataset.page + ": " +
  (window.overlayHidden ? "overlay hidden" : "overlay shown") +
  (sessionStorage.getItem("orders") === "empty" ? ", no orders" : "");`;

let server: Server;
let base: string;
let dir: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/app.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end(APP_JS);
      return;
    }
    const page = path === "/" ? "home" : path.slice(1);
    res.writeHead(200, { "content-type": "text/html" });
    res.end(
      `<!doctype html><title>${page}</title><main><h1 data-page="${page}"></h1>` +
        `<a href="/next">Next</a></main><script src="/app.js"></script>`,
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  base = `http://127.0.0.1:${addr.port}`;

  dir = mkdtempSync(join(tmpdir(), "real-a11y-init-script-"));
  mkdirSync(join(dir, "a11y"));
  writeFileSync(
    join(dir, "a11y", "hide-dev-overlay.js"),
    "window.overlayHidden = true;\n",
  );
  writeFileSync(
    join(dir, "a11y", "orders-empty.js"),
    `sessionStorage.setItem("orders", "empty");\n`,
  );
  writeFileSync(
    join(dir, "a11y", "broken.js"),
    "mockLayer.configure({ empty: true });\n",
  );
  writeFileSync(join(dir, "a11y", "unparsable.js"), "if (\n");
}, 30_000);

afterAll(async () => {
  await new Promise((done) => server.close(done));
});

describe("--init-script", () => {
  it("runs before the page's own scripts", async () => {
    const r = await runCli(
      ["inspect", `${base}/`, "--init-script", "a11y/hide-dev-overlay.js"],
      dir,
    );
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('heading "home: overlay hidden"');
  }, 60_000);

  it("leaves the page in its default state without one", async () => {
    const r = await runCli(["inspect", `${base}/`], dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('heading "home: overlay shown"');
  }, 60_000);

  it("runs again on a page a step navigates to", async () => {
    // `interact` prints no diff across a navigation, so a session keeps the
    // tab, and `tree` reads where the step landed without reloading it.
    const session = ["--session", "init-script-nav", "--no-config", "-q"];
    const script = ["--init-script", "a11y/hide-dev-overlay.js"];
    try {
      const step = await runCli(
        [
          "interact",
          `${base}/`,
          ...script,
          ...session,
          "--step",
          'click link "Next"',
        ],
        dir,
      );
      expect(step.code).toBe(0);
      const tree = await runCli(
        ["tree", `${base}/next`, ...script, ...session],
        dir,
      );
      expect(tree.code).toBe(0);
      expect(tree.stdout).toContain('heading "next: overlay hidden"');

      // A run that brings another script can't reuse the session.
      const other = await runCli(
        [
          "tree",
          `${base}/next`,
          "--init-script",
          "a11y/orders-empty.js",
          ...session,
        ],
        dir,
      );
      expect(other.code).not.toBe(0);
      expect(other.stderr).toContain(
        "was created with different browser flags",
      );
    } finally {
      await runCli(
        ["session", "stop", "init-script-nav", "--quiet", "--no-config"],
        dir,
      );
    }
  }, 90_000);

  it("refuses the page when the script throws, and names the script", async () => {
    const r = await runCli(
      ["inspect", `${base}/`, "--init-script", "a11y/broken.js"],
      dir,
    );
    expect(r.code).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain(
      "Init script a11y/broken.js did not run to its end in the page: mockLayer is not defined.",
    );
    expect(r.stderr).toContain("the page was not read");
  }, 60_000);

  it("fails before launch on a missing or unparsable script", async () => {
    const missing = await runCli(
      ["inspect", `${base}/`, "--init-script", "a11y/nope.js"],
      dir,
    );
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain("init script not found: a11y/nope.js");

    const unparsable = await runCli(
      ["inspect", `${base}/`, "--init-script", "a11y/unparsable.js"],
      dir,
    );
    expect(unparsable.code).toBe(2);
    expect(unparsable.stderr).toContain(
      "init script does not parse: a11y/unparsable.js",
    );
  }, 60_000);
});

describe("initScript in a11y.config.json", () => {
  function config(name: string, body: unknown): string {
    const file = join(dir, name);
    writeFileSync(file, JSON.stringify(body));
    return file;
  }

  /** Each page's heading, from `snapshot --format json`. */
  async function headings(args: string[]): Promise<Record<string, string>> {
    const r = await runCli(["snapshot", ...args, "--format", "json"], dir);
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout) as {
      pages: { name: string; tree: string }[];
    };
    return Object.fromEntries(
      out.pages.map((p) => [p.name, /heading "([^"]*)"/.exec(p.tree)?.[1]]),
    );
  }

  it("runs the default's script, then the page's own; null leaves the default out", async () => {
    const file = config("pages.config.json", {
      defaults: { initScript: "a11y/hide-dev-overlay.js" },
      urls: [
        { name: "home", url: `${base}/` },
        {
          name: "orders",
          url: `${base}/orders`,
          initScript: "a11y/orders-empty.js",
        },
        { name: "raw", url: `${base}/raw`, initScript: null },
      ],
    });
    expect(await headings(["--config", file])).toEqual({
      home: "home: overlay hidden",
      orders: "orders: overlay hidden, no orders",
      raw: "raw: overlay shown",
    });
  }, 90_000);

  it("refuses a page's own initScript under --session", async () => {
    const file = config("session.config.json", {
      urls: [
        { name: "orders", url: `${base}/orders`, initScript: "a11y/x.js" },
      ],
    });
    const r = await runCli(
      ["snapshot", "--config", file, "--session", "init-script-e2e"],
      dir,
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(
      'page "orders" sets its own initScript, which --session can\'t honour.',
    );
  }, 60_000);
});
