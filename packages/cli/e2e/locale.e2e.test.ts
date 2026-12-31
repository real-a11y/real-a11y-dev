/**
 * End-to-end for `--locale` / `--timezone-id` and their config defaults: a
 * page that formats a date in the browser, and says which language and time
 * zone it ran in, reads in the reader's language and time zone rather than the
 * machine's. The server echoes the `Accept-Language` it was sent, so the
 * header is checked as well as `navigator.language`.
 */

import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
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

const page = (acceptLanguage: string) => `<!doctype html>
<title>Appointment</title>
<main><h1>Appointment</h1><p id="when"></p><p>Sent: ${acceptLanguage.replace(/[^\w,;=.\- ]/g, "")}</p></main>
<script>
const at = new Date(Date.UTC(2026, 0, 15, 17, 30));
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
document.getElementById("when").textContent =
  "Starts " + at.toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" }) +
  " (" + tz + ", " + navigator.language + ")";
</script>`;

let server: Server;
let url: string;
let dir: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(String(req.headers["accept-language"] ?? "")));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  url = `http://127.0.0.1:${port}/`;
  dir = mkdtempSync(join(tmpdir(), "real-a11y-locale-"));
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

const FRENCH_TOKYO =
  'paragraph "Starts 16 janvier 2026 à 02:30 (Asia/Tokyo, fr-FR)"';

describe("--locale / --timezone-id", () => {
  it("reads the page in the language and time zone it was asked for", async () => {
    const { code, stdout } = await runCli(
      [
        "tree",
        url,
        "--locale",
        "fr-FR",
        "--timezone-id",
        "Asia/Tokyo",
        "--no-config",
        "--quiet",
      ],
      dir,
    );
    expect(code).toBe(0);
    expect(stdout).toContain(FRENCH_TOKYO);
    expect(stdout).toMatch(/paragraph "Sent: fr-FR/);
  });

  it("takes both from a config's defaults", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "real-a11y-locale-config-"));
    writeFileSync(
      join(cwd, "a11y.config.json"),
      JSON.stringify({
        defaults: { locale: "fr-FR", timezoneId: "Asia/Tokyo" },
      }),
    );
    const { code, stdout } = await runCli(["tree", url, "--quiet"], cwd);
    expect(code).toBe(0);
    expect(stdout).toContain(FRENCH_TOKYO);
  });

  it("leaves the page in the browser's language and the machine's time zone without them", async () => {
    const { code, stdout } = await runCli(
      ["tree", url, "--no-config", "--quiet"],
      dir,
    );
    expect(code).toBe(0);
    expect(stdout).not.toContain("janvier");
    expect(stdout).not.toContain("Asia/Tokyo");
  });

  it.each([
    [
      ["--timezone-id", "Mars/Base"],
      'Unknown time zone "Mars/Base". Use an IANA time zone name such as "Europe/Paris", "Asia/Tokyo", or "America/New_York".',
    ],
    [
      ["--locale", "fr_FR"],
      'Invalid locale "fr_FR". Use a BCP 47 language tag such as "fr-FR", "de-DE", or "ja-JP".',
    ],
  ])("refuses %j with exit 2, saying what to pass", async (flags, message) => {
    const { code, stdout, stderr } = await runCli(
      ["tree", url, ...flags, "--no-config", "--quiet"],
      dir,
    );
    expect(code).toBe(2);
    expect(stderr).toContain(message);
    expect(stdout).toBe("");
  });

  it("refuses either beside --cdp before connecting", async () => {
    const { code, stderr } = await runCli(
      [
        "tree",
        url,
        "--cdp",
        "http://127.0.0.1:9",
        "--locale",
        "fr-FR",
        "--no-config",
      ],
      dir,
    );
    expect(code).toBe(2);
    expect(stderr).toContain(
      "--cdp reuses a running browser — it can't be combined with --headful, --device, --viewport, --locale, or --timezone-id.",
    );
  });
});
