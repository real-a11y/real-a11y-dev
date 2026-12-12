/**
 * End-to-end for the `a11y.config.json` `defaults` layer through the built bin:
 * a config in the cwd seeds any flag a command doesn't pass, an explicit flag
 * wins, and `--no-config` opts out. `format` is validated per command.
 */

import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it } from "vitest";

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
      { cwd, env: { ...process.env, NO_COLOR: "1" }, windowsHide: true },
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
// An unlabeled button trips `no-unlabeled-interactive` (error), but NOT
// `image-alt` — so a config that narrows rules to image-alt makes it pass.
const UNLABELED = dataUrl("<main><h1>Hi</h1><button></button></main>");
// A clean page — no findings — so a run's exit code reflects flag handling, not
// violations (snapshot's fail-on defaults to `never` regardless).
const CLEAN = dataUrl("<main><h1>Hi</h1></main>");
// Clean inside `main`, an unlabeled button in the header: which root a run
// read shows in its findings.
const SCOPED = dataUrl(
  "<header><button></button></header><main><h1>Hi</h1></main>",
);

let dir: string;
function config(obj: unknown): void {
  writeFileSync(join(dir, "a11y.config.json"), JSON.stringify(obj));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "real-a11y-cfg-e2e-"));
});

describe("a11y.config.json defaults (built bin)", () => {
  it("audit picks up defaults.rules from the cwd config", async () => {
    config({
      defaults: { rules: ["image-alt"] },
    });
    // no-unlabeled-interactive is filtered out by the config → clean → exit 0.
    const { code } = await runCli(["audit", UNLABELED, "-q"], dir);
    expect(code).toBe(0);
  });

  it("--no-config ignores it (the unlabeled button gates again)", async () => {
    config({
      defaults: { rules: ["image-alt"] },
    });
    const { code } = await runCli(
      ["audit", UNLABELED, "--no-config", "-q"],
      dir,
    );
    expect(code).toBe(1); // default rules run → the button is an error
  });

  it("an explicit flag overrides the config default", async () => {
    config({
      defaults: { rules: ["image-alt"] },
    });
    const { code } = await runCli(
      ["audit", UNLABELED, "--rules", "no-unlabeled-interactive", "-q"],
      dir,
    );
    expect(code).toBe(1); // the flag wins over defaults.rules
  });

  it("defaults.format is validated per command (sarif is snapshot-only)", async () => {
    config({
      defaults: { format: "sarif" },
    });
    const { code, stderr } = await runCli(["audit", UNLABELED, "-q"], dir);
    expect(code).toBe(2);
    expect(stderr).toMatch(/--format expects pretty \| json/);
  });

  it("a mistyped defaults value fails closed at load", async () => {
    config({
      defaults: { failOn: "sometimes" },
    });
    const { code, stderr } = await runCli(["audit", UNLABELED, "-q"], dir);
    expect(code).toBe(2);
    expect(stderr).toMatch(/defaults.failOn must be/);
  });

  it("an explicit --md wins over a config defaults.format (no conflict)", async () => {
    // Before the command-scoping/suppression fix, defaults.format seeded
    // values.format and snapshot's --md/--format guard hard-errored (exit 2),
    // blaming a --format the user never typed. --md must win.
    config({
      defaults: { format: "json" },
    });
    const out = join(dir, "out.md");
    const { code, stderr } = await runCli(
      ["snapshot", CLEAN, "--md", "-o", out, "-q"],
      dir,
    );
    expect(stderr).not.toMatch(/conflicts with/);
    expect(code).toBe(0); // clean page + snapshot fail-on `never`
  });

  it("a config defaults.device doesn't defeat an explicit --cdp", async () => {
    // The cdp/emulation guard must not fire on a config-seeded device — the run
    // gets past arg-parsing and fails only at the (unreachable) CDP endpoint.
    config({
      defaults: { device: "iPhone 13" },
    });
    const { stderr } = await runCli(
      ["audit", CLEAN, "--cdp", "http://127.0.0.1:9", "-q"],
      dir,
    );
    // The fix: the mutual-exclusivity guard no longer trips on a config default.
    expect(stderr).not.toMatch(/can't be combined with/);
    // …and the default it dropped is named, not lost silently — even under -q.
    const warning =
      "real-a11y: warning: --cdp ignores `device` from a11y.config.json — it uses the attached browser's own window.";
    expect(stderr.split(warning).length - 1).toBe(1); // exactly once
    expect(stderr).not.toMatch(/logged-out page/); // no session was dropped
  });

  it("says when --cdp drops a config storageState", async () => {
    // The silent version of this ran a "logged in, on a phone" config as a
    // logged-out desktop audit and exited 0: an attached browser that isn't
    // signed in (a fresh remote one) has no session to fall back on.
    config({
      defaults: { device: "iPhone 13", storageState: "./auth.json" },
    });
    const { stderr } = await runCli(
      ["audit", CLEAN, "--cdp", "http://127.0.0.1:9", "-q"],
      dir,
    );
    expect(stderr).toContain(
      "real-a11y: warning: --cdp ignores `device` and `storageState` from a11y.config.json — it uses the attached browser's own window and session.\n" +
        "  a browser that isn't signed in (a fresh remote one, say) audits the logged-out page.\n",
    );
  });

  it("names the config file --config pointed at, and a top-level device", async () => {
    // The legacy top-level `device` folds into defaults; the warning names the
    // key as the user wrote it, not as `defaults.device`.
    writeFileSync(
      join(dir, "ci.config.json"),
      JSON.stringify({ device: "iPhone 13" }),
    );
    const { stderr } = await runCli(
      [
        "audit",
        CLEAN,
        "--config",
        "ci.config.json",
        "--cdp",
        "http://127.0.0.1:9",
        "-q",
      ],
      dir,
    );
    expect(stderr).toContain("--cdp ignores `device` from ci.config.json");
  });

  it("warns about nothing when --cdp drops no config default", async () => {
    config({ defaults: { waitUntil: "load" } });
    const { stderr } = await runCli(
      ["audit", CLEAN, "--cdp", "http://127.0.0.1:9", "-q"],
      dir,
    );
    expect(stderr).not.toMatch(/--cdp ignores/);
  });

  it("doesn't warn in front of the error for a flag refused beside --cdp", async () => {
    // The run is refused, so there's no run for a warning to describe.
    config({ defaults: { device: "iPhone 13" } });
    for (const extra of [["--headful"], ["--chrome-path", "/usr/bin/chrome"]]) {
      const { code, stderr } = await runCli(
        ["audit", CLEAN, "--cdp", "http://127.0.0.1:9", ...extra, "-q"],
        dir,
      );
      expect(code, extra[0]).toBe(2);
      expect(stderr, extra[0]).toMatch(
        new RegExp(`can't be combined with .*${extra[0]}`),
      );
      expect(stderr, extra[0]).not.toMatch(/--cdp ignores/);
    }
  });

  it("refuses an empty --cdp instead of auditing in a fresh browser", async () => {
    // `--cdp "$UNSET"`: the flag used to drop the config's device and
    // storageState, then the session read "" as no --cdp and launched a fresh
    // local browser — a logged-out desktop audit at exit 0.
    config({
      defaults: { device: "iPhone 13", storageState: "./auth.json" },
    });
    const { code, stdout, stderr } = await runCli(
      ["audit", CLEAN, "--cdp", "", "-q"],
      dir,
    );
    expect(code).toBe(2);
    expect(stderr).toContain(
      "--cdp needs an endpoint, and got an empty value.",
    );
    expect(stderr).not.toMatch(/--cdp ignores/);
    expect(stdout).toBe("");
  });

  it("audit with no URL falls back to the config `urls` list", async () => {
    // The headline fix: list your routes once (here as a bare string), then run
    // `real-a11y audit` with no positional — no re-typing the URL.
    config({ urls: [CLEAN] });
    const { code } = await runCli(["audit", "-q"], dir);
    expect(code).toBe(0); // CLEAN has no findings
  });

  it("audit with no URL and no config list errors clearly", async () => {
    config({ defaults: { device: "iPhone 13" } }); // defaults only, no `urls`
    const { code, stderr } = await runCli(["audit", "-q"], dir);
    expect(code).toBe(2);
    expect(stderr).toMatch(/no URL given/);
  });

  it("snapshot reads a page with no rootSelector at the config's defaults.root", async () => {
    // `defaults.root` is every page's fallback, under its own selector, for
    // `snapshot` as for `audit`: one route is read at one root by both.
    config({ defaults: { root: "main" } });
    const out = join(dir, "out.json");
    const { code, stderr } = await runCli(
      ["snapshot", SCOPED, "-o", out, "-q"],
      dir,
    );
    expect(stderr).not.toMatch(/warning/);
    expect(code).toBe(0);
    const [page] = (
      JSON.parse(readFileSync(out, "utf8")) as {
        pages: {
          id: string;
          root: string;
          tree: string;
          findings: unknown[];
        }[];
      }
    ).pages;
    expect(page.root).toBe("main");
    expect(page.id.endsWith("#⟨main⟩")).toBe(true);
    expect(page.tree.split("\n")[0]).toBe("main");
    // The unlabeled button is in the header, outside the root.
    expect(page.findings).toEqual([]);
  });
});

describe("--root on the commands that read a page (built bin)", () => {
  it("snapshot refuses a typed --root, naming what scopes it instead", async () => {
    // One selector across a page set would re-key every page: its id, the
    // fingerprint of each finding on it, and a committed baseline.
    const out = join(dir, "out.json");
    const { code, stderr } = await runCli(
      ["snapshot", CLEAN, "--root", "main", "-o", out, "-q"],
      dir,
    );
    expect(code).toBe(2);
    expect(stderr).toMatch(/can't apply one --root across the set/);
    expect(stderr).toMatch(/"rootSelector"/);
    expect(stderr).toMatch(/defaults\.root/);
    // …and points at the one-off scoped run.
    expect(stderr).toMatch(/audit --root/);
  });

  it("an act command refuses it, naming the reason rather than 'Unknown option'", async () => {
    for (const command of ["click", "type", "focus", "interact"]) {
      const { code, stderr } = await runCli(
        [command, SCOPED, "--root", "main", "-q"],
        dir,
      );
      expect(code, command).toBe(2);
      expect(stderr, command).toMatch(/acts on the whole page/);
      expect(stderr, command).toMatch(/--nth/);
      expect(stderr, command).not.toMatch(/Unknown option/);
    }
  });

  it("audit takes it, and a typed one beats the config's", async () => {
    // The unlabeled button is in the header.
    const main = await runCli(["audit", SCOPED, "--root", "main", "-q"], dir);
    expect(main.code).toBe(0);
    const header = await runCli(
      ["audit", SCOPED, "--root", "header", "-q"],
      dir,
    );
    expect(header.code).toBe(1);
    expect(header.stdout).toMatch(/no-unlabeled-interactive/);

    config({ defaults: { root: "main" } });
    // The config's root, with no warning about it…
    const seeded = await runCli(["audit", SCOPED, "-q"], dir);
    expect(seeded.code).toBe(0);
    expect(seeded.stderr).not.toMatch(/warning/);
    // …a typed one over it, and `--no-config` back to the whole page.
    const typed = await runCli(
      ["audit", SCOPED, "--root", "header", "-q"],
      dir,
    );
    expect(typed.code).toBe(1);
    const whole = await runCli(["audit", SCOPED, "--no-config", "-q"], dir);
    expect(whole.code).toBe(1);
  });

  it("a page's own rootSelector beats defaults.root, and --root beats both", async () => {
    config({
      defaults: { root: "main" },
      urls: [
        { name: "fallback", url: SCOPED },
        { name: "own", url: SCOPED, rootSelector: "header" },
      ],
    });
    const rootsOf = async (args: string[]): Promise<(string | undefined)[]> => {
      const { stdout } = await runCli(
        ["audit", "--format", "json", "--fail-on", "never", "-q", ...args],
        dir,
      );
      return (JSON.parse(stdout) as { pages: { root?: string }[] }).pages.map(
        (p) => p.root,
      );
    };
    expect(await rootsOf([])).toEqual(["main", "header"]);
    expect(await rootsOf(["--root", "h1"])).toEqual(["h1", "h1"]);
  });

  it("the single-page reads take defaults.root as their --root", async () => {
    config({ defaults: { root: "main" } });
    const tree = await runCli(["tree", SCOPED, "-q"], dir);
    expect(tree.stdout).toBe('main\n  heading "Hi" (level 1)\n');
    const typed = await runCli(["tree", SCOPED, "--root", "header", "-q"], dir);
    expect(typed.stdout).toBe("banner\n  button\n");
    // Every single-page native read, not only `tree`.
    const outline = await runCli(["outline", SCOPED, "-q"], dir);
    expect(outline.stdout).toBe("h1 Hi\n");
    const buttons = await runCli(["list", "button", SCOPED, "-q"], dir);
    expect(buttons.stdout).toMatch(/^\(none/);
    const inspect = JSON.parse(
      (
        await runCli(
          ["inspect", SCOPED, "--format", "json", "--fail-on", "never", "-q"],
          dir,
        )
      ).stdout,
    ) as { pages: { root?: string; tree?: string }[] };
    expect(inspect.pages[0].root).toBe("main");
    expect(inspect.pages[0].tree).toBe('main\n  heading "Hi" (level 1)');
  });

  it("still accepts it on `tabs`, the in-page read", async () => {
    const { code, stdout } = await runCli(
      ["tabs", CLEAN, "--root", "body", "-q"],
      dir,
    );
    expect(code).toBe(0);
    expect(stdout.length).toBeGreaterThan(0);
  });

  it("stays silent on the commands that never open a page", async () => {
    config({ defaults: { root: "#app" } });
    const { stderr } = await runCli(["diff", "a.json", "b.json"], dir);
    expect(stderr).not.toMatch(/defaults\.root/);
  });

  it("advertises --root in the help of each command that takes it, and no other", async () => {
    for (const command of [
      "tabs",
      "audit",
      "inspect",
      "tree",
      "outline",
      "list",
    ]) {
      const { stdout } = await runCli([command, "--help"], dir);
      expect(stdout, `${command} --help doesn't list --root`).toMatch(
        /--root <selector>/,
      );
    }
    // These may MENTION it ("these commands take no --root"). What they must
    // not do is list it as an accepted flag.
    for (const command of ["snapshot", "interact", "click", "type", "focus"]) {
      const { stdout } = await runCli([command, "--help"], dir);
      expect(stdout, `${command} --help lists --root`).not.toMatch(
        /--root <selector>/,
      );
    }
  });
});

describe("--verbose says where the config came from (built bin)", () => {
  // The reported confusion: a config that exists, a command run from a
  // subdirectory, and no indication that discovery never looked there.
  it("names the exact path it checked, the rule, and the way out", async () => {
    config({ defaults: { rules: ["image-alt"] } });
    const nested = join(dir, "nested");
    mkdirSync(nested);

    const { stderr } = await runCli(
      ["audit", CLEAN, "-q", "--verbose"],
      nested,
    );
    expect(stderr).toContain(join(nested, "a11y.config.json"));
    expect(stderr).toMatch(/does not walk upward/);
    expect(stderr).toMatch(/--config <file>/);
    // And it must not claim to have found the parent's config.
    expect(stderr).not.toContain(join(dir, "a11y.config.json"));
  });

  it("prints exactly once when the page list comes from the config", async () => {
    // `resolveConfig` runs twice on this path — once for the defaults merge, and
    // again inside the page-list resolution, which is only reached when NO url
    // positional was given. Printing from inside `resolveConfig` (the obvious
    // place) doubles the line here; measured, and the reason it prints from the
    // dispatcher instead. A positional url does NOT exercise this, because the
    // second call never happens.
    config({ urls: [CLEAN], defaults: { rules: ["image-alt"] } });
    const { stderr } = await runCli(["audit", "-q", "--verbose"], dir);
    const lines = stderr.split("\n").filter((l) => l.startsWith("config:"));
    expect(lines).toHaveLength(1);
  });

  it("reports a discovered config, and stays silent without --verbose", async () => {
    config({ defaults: { rules: ["image-alt"] } });
    const loud = await runCli(["audit", CLEAN, "-q", "--verbose"], dir);
    expect(loud.stderr).toContain(join(dir, "a11y.config.json"));
    expect(loud.stderr).toMatch(/auto-discovered/);

    const quiet = await runCli(["audit", CLEAN, "-q"], dir);
    expect(quiet.stderr).not.toMatch(/^config:/m);
  });

  it("survives -q, while progress lines do not", async () => {
    // `-q` suppresses PROGRESS ("auditing …", the per-page timing); a
    // `--verbose` diagnostic describing what the run is using survives it, the
    // same as the resolved Chrome binary and the browser cache directory.
    // `-q --verbose` is a deliberate pair — drop the narration, keep the facts —
    // and a reviewer read it as a bug, so it is pinned rather than described.
    config({ defaults: { rules: ["image-alt"] } });
    const { stderr } = await runCli(["audit", CLEAN, "-q", "--verbose"], dir);
    expect(stderr).toMatch(/^config:/m);
    expect(stderr).not.toMatch(/auditing /);
    expect(stderr).not.toMatch(/done in \d+ms/);

    // …and without -q the progress lines are back, so the assertion above is
    // about -q rather than about them never being printed.
    const loud = await runCli(["audit", CLEAN, "--verbose"], dir);
    expect(loud.stderr).toMatch(/auditing /);
    expect(loud.stderr).toMatch(/done in \d+ms/);
  });

  it("distinguishes --no-config from --config", async () => {
    config({ defaults: { rules: ["image-alt"] } });
    const skipped = await runCli(
      ["audit", CLEAN, "-q", "--verbose", "--no-config"],
      dir,
    );
    expect(skipped.stderr).toMatch(/skipped \(--no-config\)/);

    const named = await runCli(
      ["audit", CLEAN, "-q", "--verbose", "--config", "a11y.config.json"],
      dir,
    );
    expect(named.stderr).toMatch(/from --config/);
  });
});
