/**
 * End-to-end for the CI product: `snapshot` writes a diffable artifact and
 * `diff` classifies two artifacts through the built bin. Snapshot drives real
 * Chromium via data: URLs; diff is pure and never launches a browser.
 */

import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ARTIFACT_SCHEMA_VERSION } from "@real-a11y-dev/snapshot";
import { beforeAll, describe, expect, it } from "vitest";

const BIN = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../dist/index.js",
);

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(
  args: string[],
  env: NodeJS.ProcessEnv = {},
  cwd?: string,
): Promise<RunResult> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [BIN, ...args],
      {
        env: { ...process.env, NO_COLOR: "1", GITHUB_ACTIONS: "", ...env },
        windowsHide: true,
        ...(cwd ? { cwd } : {}),
      },
      (error, stdout, stderr) => {
        const code =
          error && typeof error.code === "number" ? error.code : error ? 2 : 0;
        resolvePromise({ code, stdout, stderr });
      },
    );
  });
}

const dataUrl = (html: string): string =>
  `data:text/html,${encodeURIComponent(html)}`;
const pages = (html: string): string =>
  JSON.stringify([{ name: "Home", url: dataUrl(html) }]);

let dir: string;
let base: string;
let more: string;
let clean: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "real-a11y-p2-"));
  base = join(dir, "base.json");
  more = join(dir, "more.json");
  clean = join(dir, "clean.json");
  await runCli(["snapshot", "-o", base, "-q"], {
    A11Y_PAGES: pages("<main><h1>Hi</h1><button></button></main>"),
  });
  await runCli(["snapshot", "-o", more, "-q"], {
    A11Y_PAGES: pages(
      "<main><h1>Hi</h1><button></button><button></button></main>",
    ),
  });
  await runCli(["snapshot", "-o", clean, "-q"], {
    A11Y_PAGES: pages(
      '<main><h1>Hi</h1><button aria-label="Go">x</button></main>',
    ),
  });
}, 60_000);

describe("snapshot", () => {
  it("writes a versioned artifact with fingerprinted findings", () => {
    const artifact = JSON.parse(readFileSync(base, "utf8")) as {
      schemaVersion: number;
      pages: {
        name: string;
        findings: { fingerprint: string }[];
        tree: string;
      }[];
    };
    expect(artifact.schemaVersion).toBe(ARTIFACT_SCHEMA_VERSION);
    expect(artifact.pages[0].name).toBe("Home");
    expect(artifact.pages[0].findings[0].fingerprint).toMatch(/^v1:/);
    expect(artifact.pages[0].tree).toContain("button");
  });

  it("errors (exit 2) when given no URLs", async () => {
    const { code, stderr } = await runCli(["snapshot"], { A11Y_PAGES: "" });
    expect(code).toBe(2);
    expect(stderr).toContain("needs URLs");
  });

  it("takes a positional URL like every other command (config optional)", async () => {
    const url = dataUrl("<main><h1>Hi</h1><button></button></main>");
    const { code, stdout } = await runCli(["snapshot", url, "-q"], {
      // No A11Y_PAGES and no config — the positional is the only page source.
      A11Y_PAGES: "",
    });
    expect(code).toBe(0);
    const artifact = JSON.parse(stdout) as {
      schemaVersion: number;
      pages: { name: string; url: string; findings: unknown[] }[];
    };
    expect(artifact.schemaVersion).toBe(ARTIFACT_SCHEMA_VERSION);
    expect(artifact.pages).toHaveLength(1);
    // Page name defaults to the URL, matching `audit`/`tree`.
    expect(artifact.pages[0].name).toBe(artifact.pages[0].url);
    expect(artifact.pages[0].findings).toHaveLength(1);
  });

  it("snapshots several positional URLs into one artifact", async () => {
    const a = dataUrl("<main><h1>A</h1></main>");
    const b = dataUrl("<main><h1>B</h1><button></button></main>");
    const { code, stdout } = await runCli(["snapshot", a, b, "-q"], {
      A11Y_PAGES: "",
    });
    expect(code).toBe(0);
    const artifact = JSON.parse(stdout) as { pages: unknown[] };
    expect(artifact.pages).toHaveLength(2);
  });

  it("keeps a secret out of the artifact when the page FAILS to open", async () => {
    // The error branch builds its page by hand rather than through
    // `buildSnapshotPage`, so it has its own chance to get redaction wrong —
    // and it did: the id was derived from the raw url while `url` beside it was
    // redacted, writing `?token=…` into the artifact, every fingerprint tuple
    // and the committed baseline. A failed navigation is if anything the
    // LIKELIER carrier of a token-bearing preview url, so it is tested here and
    // not left to the healthy path's coverage.
    //
    // Port 1 is privileged and unbound: the connection is refused promptly, so
    // this exercises the CliError branch without waiting on a timeout.
    const url = "http://127.0.0.1:1/callback?token=hunter2SECRET";
    const { stdout } = await runCli(["snapshot", url, "-q"], {
      A11Y_PAGES: "",
    });
    const artifact = JSON.parse(stdout) as {
      pages: { id: string; url: string; status: string }[];
    };
    const page = artifact.pages[0];
    expect(page.status).toBe("error");
    // The whole document, not just the fields we thought to check.
    expect(stdout).not.toContain("hunter2SECRET");
    expect(page.id).not.toContain("hunter2SECRET");
    // And the id still derives from the same redacted url as `url` does, so a
    // failed capture joins its healthy self in the base artifact — which is the
    // entire reason a broken page carries an id at all.
    expect(page.id).toBe("/callback?token=%5BREDACTED%5D");
  });
});

describe("snapshot --update-baseline", () => {
  const html = "<main><h1>Hi</h1><button></button></main>";

  it("rejects -o before the browser opens and points at --baseline (exit 2)", async () => {
    const run = mkdtempSync(join(tmpdir(), "real-a11y-ub-"));
    const out = join(run, "base.json");
    const { code, stderr } = await runCli(
      ["snapshot", "--update-baseline", "-o", out],
      { A11Y_PAGES: pages(html) },
      run,
    );
    expect(code).toBe(2);
    expect(stderr).toContain(
      "--update-baseline writes the baseline, not a report",
    );
    expect(stderr).toContain("--baseline");
    expect(stderr).not.toContain("snapshotting");
    expect(existsSync(out)).toBe(false);
    expect(existsSync(join(run, ".a11y-baseline.json"))).toBe(false);
  });

  it("rejects -o alongside --baseline too, rather than dropping it", async () => {
    const run = mkdtempSync(join(tmpdir(), "real-a11y-ub-"));
    const { code, stderr } = await runCli(
      [
        "snapshot",
        "--update-baseline",
        "--baseline",
        join(run, "b.json"),
        "-o",
        join(run, "o.json"),
      ],
      { A11Y_PAGES: pages(html) },
      run,
    );
    expect(code).toBe(2);
    expect(stderr).toContain("--baseline");
    expect(existsSync(join(run, "b.json"))).toBe(false);
  });

  it.each([
    [["--format", "json"], "--format json"],
    [["--md"], "--md"],
    [["--only", "findings"], "--only findings"],
  ])(
    "rejects %j before the browser opens, rather than ignoring it (exit 2)",
    async (extra, named) => {
      const run = mkdtempSync(join(tmpdir(), "real-a11y-ub-"));
      const { code, stderr } = await runCli(
        ["snapshot", "--update-baseline", ...extra],
        { A11Y_PAGES: pages(html) },
        run,
      );
      expect(code).toBe(2);
      expect(stderr).toContain(
        `--update-baseline writes the baseline, not a report — ${named} has nothing to shape`,
      );
      expect(stderr).toContain("drop it");
      expect(stderr).not.toContain("snapshotting");
      expect(existsSync(join(run, ".a11y-baseline.json"))).toBe(false);
    },
  );

  it("names every report flag at once", async () => {
    const run = mkdtempSync(join(tmpdir(), "real-a11y-ub-"));
    const { code, stderr } = await runCli(
      ["snapshot", "--update-baseline", "--md", "--only", "findings"],
      { A11Y_PAGES: pages(html) },
      run,
    );
    expect(code).toBe(2);
    expect(stderr).toContain(
      "— --md and --only findings have nothing to shape",
    );
    expect(stderr).toContain("drop them");
  });

  it("still runs beside a config that sets defaults.format", async () => {
    const run = mkdtempSync(join(tmpdir(), "real-a11y-ub-"));
    writeFileSync(
      join(run, "a11y.config.json"),
      JSON.stringify({ defaults: { format: "json" } }),
    );
    const { code, stderr } = await runCli(
      ["snapshot", "--update-baseline"],
      { A11Y_PAGES: pages(html) },
      run,
    );
    expect(code, stderr).toBe(0);
    expect(existsSync(join(run, ".a11y-baseline.json"))).toBe(true);
  });

  it("writes .a11y-baseline.json in the working directory, naming the absolute path once", async () => {
    const run = mkdtempSync(join(tmpdir(), "real-a11y-ub-"));
    const { code, stderr } = await runCli(
      ["snapshot", "--update-baseline"],
      { A11Y_PAGES: pages(html) },
      run,
    );
    expect(code).toBe(0);
    const written = join(run, ".a11y-baseline.json");
    expect(existsSync(written)).toBe(true);
    expect(stderr).not.toContain("report written to");
    expect(stderr).toMatch(
      /^baseline .*\.a11y-baseline\.json: \+1 new, -0 stale$/m,
    );
    expect(stderr).toContain(written);
  });

  it("warns that A11Y_SNAPSHOT_OUT doesn't apply, and writes only the baseline", async () => {
    const run = mkdtempSync(join(tmpdir(), "real-a11y-ub-"));
    mkdirSync(join(run, "out"));
    const envOut = join(run, "out", "env.json");
    const { code, stderr } = await runCli(
      ["snapshot", "--update-baseline", "--baseline", "b.json"],
      { A11Y_PAGES: pages(html), A11Y_SNAPSHOT_OUT: envOut },
      run,
    );
    expect(code).toBe(0);
    expect(stderr).toContain(
      "real-a11y: warning: A11Y_SNAPSHOT_OUT is not used by --update-baseline",
    );
    expect(existsSync(join(run, "b.json"))).toBe(true);
    expect(existsSync(envOut)).toBe(false);
  });

  it("replaces a baseline it can't read, warning that its notes are lost", async () => {
    const run = mkdtempSync(join(tmpdir(), "real-a11y-ub-"));
    writeFileSync(join(run, "b.json"), "not json");
    const { code, stderr } = await runCli(
      ["snapshot", "--update-baseline", "--baseline", "b.json"],
      { A11Y_PAGES: pages(html) },
      run,
    );
    expect(code, stderr).toBe(0);
    expect(stderr).toContain(
      "real-a11y: warning: the existing baseline could not be read",
    );
    expect(stderr).toContain("baseline is not valid JSON");
    expect(stderr).toMatch(/^baseline .*b\.json: \+1 new, -0 stale$/m);
    expect(
      JSON.parse(readFileSync(join(run, "b.json"), "utf8")).entries,
    ).toHaveLength(1);
  });
});

describe("a modal dialog open on load", () => {
  // The page has an <h1> and a <main>; the dialog opened on load takes them
  // out of Chromium's tree.
  const modal =
    '<main><h1>Orders</h1></main><dialog id="d" aria-label="Edit order"><button>Save</button></dialog><script>d.showModal()</script>';
  const reason =
    "a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.";
  const H1 = `Not checked: Missing <h1> — ${reason}`;
  const MAIN = `Not checked: Missing <main> — ${reason}`;

  it("audit prints the skips, counts no issue, and exits 0 under --fail-on warning", async () => {
    const { code, stdout } = await runCli(
      ["audit", dataUrl(modal), "--fail-on", "warning"],
      { A11Y_PAGES: "" },
    );
    expect(code).toBe(0);
    expect(stdout).toBe(
      `  Skipped: ${H1}\n  Skipped: ${MAIN}\n\nNo accessibility issues found.\n`,
    );
    const json = await runCli(["audit", dataUrl(modal), "--format", "json"], {
      A11Y_PAGES: "",
    });
    const parsed = JSON.parse(json.stdout) as {
      summary: { total: number };
      pages: { skipped: { rule: string; message: string; reason: string }[] }[];
    };
    expect(parsed.summary.total).toBe(0);
    expect(parsed.pages[0].skipped).toEqual([
      { rule: "heading-order", message: H1, reason: "modal" },
      { rule: "landmark-structure", message: MAIN, reason: "modal" },
    ]);
  });

  it("inspect lists them under its findings", async () => {
    const { code, stdout } = await runCli(["inspect", dataUrl(modal)], {
      A11Y_PAGES: "",
    });
    expect(code).toBe(0);
    expect(stdout).toContain(`  Skipped: ${H1}\n  Skipped: ${MAIN}\n`);
  });

  it("snapshot records them in the artifact and in every format", async () => {
    const env = {
      A11Y_PAGES: JSON.stringify([{ name: "Orders", url: dataUrl(modal) }]),
    };
    const json = await runCli(["snapshot", "-q", "--fail-on", "warning"], env);
    expect(json.code).toBe(0);
    const artifact = JSON.parse(json.stdout) as {
      pages: { findings: unknown[]; skipped: unknown[] }[];
    };
    expect(artifact.pages[0].findings).toEqual([]);
    expect(artifact.pages[0].skipped).toHaveLength(2);

    const junit = await runCli(["snapshot", "-q", "-f", "junit"], env);
    expect(junit.stdout).toContain('failures="0" errors="0" skipped="2"');
    const jsonl = await runCli(["snapshot", "-q", "-f", "jsonl"], env);
    expect(
      jsonl.stdout
        .trim()
        .split("\n")
        .map((l) => (JSON.parse(l) as { skipped?: boolean }).skipped),
    ).toEqual([true, true]);
    const md = await runCli(["snapshot", "-q", "--md"], env);
    // `<` escaped, so a rendered report still names the check.
    const esc = (m: string) => m.replaceAll("<", "\\<");
    expect(md.stdout).toContain(
      `- Skipped: ${esc(H1)}\n- Skipped: ${esc(MAIN)}\n`,
    );
  });

  it("diff doesn't read a check the PR skipped as fixed, and exits 0", async () => {
    const run = mkdtempSync(join(tmpdir(), "real-a11y-modal-"));
    // The base page really lacks an <h1> and a <main>.
    const plain = '<div><h2>Orders</h2><button id="e">Edit</button></div>';
    const opened = `${plain}<dialog id="d" aria-label="Edit order"><button>Save</button></dialog><script>d.showModal()</script>`;
    const as = (html: string) =>
      JSON.stringify([{ name: "Orders", url: dataUrl(html) }]);
    await runCli(["snapshot", "-o", join(run, "base.json"), "-q"], {
      A11Y_PAGES: as(plain),
    });
    await runCli(["snapshot", "-o", join(run, "pr.json"), "-q"], {
      A11Y_PAGES: as(opened),
    });
    const { code, stdout } = await runCli([
      "diff",
      join(run, "base.json"),
      join(run, "pr.json"),
      "--fail-on",
      "warning",
    ]);
    expect(code).toBe(0);
    expect(stdout).toContain(
      "not compared: Missing <h1> — the check was skipped on the PR (a modal dialog was open), so it reads as neither fixed nor new",
    );
    expect(stdout).toContain("not compared: Missing <main>");
    expect(stdout).toContain("findings: 0 new · 0 changed · 0 fixed");
  });

  it("diff --baseline doesn't call an entry stale when the PR skipped its check", async () => {
    const run = mkdtempSync(join(tmpdir(), "real-a11y-modal-bl-"));
    const plain = '<div><h2>Orders</h2><button id="e">Edit</button></div>';
    const opened = `${plain}<dialog id="d" aria-label="Edit order"><button>Save</button></dialog><script>d.showModal()</script>`;
    // One route for both captures, so the baseline's entries key on it.
    const as = (html: string) =>
      JSON.stringify([{ id: "orders", name: "Orders", url: dataUrl(html) }]);
    const baseline = join(run, "baseline.json");
    // Accept the page's real Missing <h1> and Missing <main>.
    const built = await runCli(
      ["snapshot", "--update-baseline", "--baseline", baseline, "-q"],
      { A11Y_PAGES: as(plain) },
      run,
    );
    expect(built.stderr).toMatch(/\+2 new, -0 stale/);
    await runCli(["snapshot", "-o", join(run, "base.json"), "-q"], {
      A11Y_PAGES: as(plain),
    });
    await runCli(["snapshot", "-o", join(run, "pr.json"), "-q"], {
      A11Y_PAGES: as(opened),
    });
    const { code, stderr } = await runCli([
      "diff",
      join(run, "base.json"),
      join(run, "pr.json"),
      "--baseline",
      baseline,
    ]);
    expect(code).toBe(0);
    // The dialog hid the page: the two findings are not gone, so neither
    // entry is stale. `snapshot --baseline` says the same of this capture.
    expect(stderr).not.toContain("no longer match");
    const gated = await runCli(
      ["snapshot", "--baseline", baseline, "-q", "-o", join(run, "g.json")],
      { A11Y_PAGES: as(opened) },
      run,
    );
    expect(gated.stderr).not.toContain("no longer match");
  });
});

describe("diff", () => {
  it("exits 1 on a NEW finding (default fail-on error)", async () => {
    const { code, stdout } = await runCli(["diff", base, more]);
    expect(code).toBe(1);
    expect(stdout).toContain("+ new");
    expect(stdout.trimEnd().split("\n").at(-1)).toMatch(/^findings: 1 new/);
  });

  it("exits 0 when a finding is FIXED (fixes never gate)", async () => {
    const { code, stdout } = await runCli(["diff", base, clean]);
    expect(code).toBe(0);
    expect(stdout).toContain("- fixed");
  });

  it("exits 0 for identical snapshots", async () => {
    const { code, stdout } = await runCli(["diff", base, base]);
    expect(code).toBe(0);
    expect(stdout).toContain("0 new · 0 changed · 0 fixed");
  });

  it("--format json emits a parseable diff envelope", async () => {
    const { stdout } = await runCli(["diff", base, more, "--format", "json"]);
    const parsed = JSON.parse(stdout) as {
      command: string;
      summary: { new: number };
    };
    expect(parsed.command).toBe("diff");
    expect(parsed.summary.new).toBe(1);
  });

  it("rejects a schema-version mismatch with a re-snapshot hint", async () => {
    const bad = join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ schemaVersion: 999, pages: [] }));
    const { code, stderr } = await runCli(["diff", bad, base]);
    expect(code).toBe(2);
    expect(stderr).toContain("schemaVersion 999");
  });

  it("is neutral by default (unified diff); --explain adds the summary", async () => {
    // more.json adds a second unlabeled button vs base — a new tree node.
    const neutral = await runCli(["diff", base, more, "--format", "md"]);
    // Neutral: a real unified diff (```diff + @@ hunk) + a hint, no statements.
    expect(neutral.stdout).toContain("```diff");
    expect(neutral.stdout).toContain("@@");
    expect(neutral.stdout).not.toContain("Interactive element added");
    expect(neutral.stdout).toContain("Run with `--explain`");

    const explained = await runCli([
      "diff",
      base,
      more,
      "--format",
      "md",
      "--explain",
    ]);
    expect(explained.stdout).toContain(
      "**Structure (advisory — never blocks merge):**",
    );
    expect(explained.stdout).toContain("Interactive element added: button");
    expect(explained.stdout).not.toContain("<details>");

    // JSON carries the full data regardless of --explain (machine surface).
    const json = await runCli(["diff", base, more, "--format", "json"]);
    const parsed = JSON.parse(json.stdout) as {
      skippedViews: string[];
      pages: { structural: { kind: string }[] }[];
    };
    expect(parsed.pages[0].structural.map((s) => s.kind)).toContain(
      "interactive-added",
    );
    // Neither artifact measured tab order (native carries none), so the diff
    // reports that axis as skipped rather than silently comparing "" to "".
    expect(parsed.skippedViews).toEqual(["tabs"]);
    // …and the note says why: `snapshot` never captures tab order, so it points
    // at the command that does instead of advising a re-capture that can't help.
    expect(neutral.stdout).toContain(
      "doesn't capture tab order, so neither side has one (check it with `real-a11y tabs <url>`)",
    );
    expect(neutral.stdout).not.toContain("re-capture");
    // LF-only output on every platform (byte-stable report promise).
    expect(json.stdout).not.toContain("\r");
  });

  it("--max-lines caps the diff with a pointer to the full diff", async () => {
    const { stdout } = await runCli([
      "diff",
      base,
      more,
      "--format",
      "md",
      "--max-lines",
      "1",
    ]);
    expect(stdout).toMatch(/… \d+ more diff line/);
    expect(stdout).toContain("see the full diff in the job log");
  });

  it("structural drift alone never gates (advisory contract)", async () => {
    const { code } = await runCli(["diff", clean, clean]);
    expect(code).toBe(0);
    // base→more adds a finding AND structure; --fail-on never stays 0.
    const never = await runCli(["diff", base, more, "--fail-on", "never"]);
    expect(never.code).toBe(0);
  });

  it("--ignore-view-line drops matching lines from views and statements", async () => {
    // The predicate sees the TRIMMED line. Tab-order lines are unnumbered now,
    // so a single `^button$` pattern covers the button in BOTH the tree and tabs
    // views (it used to need a second `^\d+\. button$` for the numbered tabs).
    const { stdout } = await runCli([
      "diff",
      base,
      more,
      "--format",
      "json",
      "--ignore-view-line",
      "^button$",
    ]);
    const parsed = JSON.parse(stdout) as {
      pages: {
        views: { tree: { added: string[] }; tabs: { added: string[] } };
        structural: { kind: string }[];
      }[];
    };
    expect(parsed.pages[0].views.tree.added).toEqual([]);
    expect(parsed.pages[0].views.tabs.added).toEqual([]);
    expect(parsed.pages[0].structural).toEqual([]);
  });

  it("rejects an invalid --ignore-view-line regex (exit 2)", async () => {
    const { code, stderr } = await runCli([
      "diff",
      base,
      more,
      "--ignore-view-line",
      "([",
    ]);
    expect(code).toBe(2);
    expect(stderr).toContain("valid regular expression");
  });
});
