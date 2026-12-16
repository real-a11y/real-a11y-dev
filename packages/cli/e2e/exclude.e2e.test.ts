/**
 * End-to-end for `--exclude` and the config's `exclude`, through the built bin
 * (`pnpm build` first): what a selector matches is out of every read, every
 * output says what went, checks about the whole page still run, and an act
 * command refuses a target it was told to leave out.
 */

import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

let dir: string;

function runCli(
  args: string[],
  env: Record<string, string> = {},
): Promise<RunResult> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [BIN, ...args],
      {
        cwd: dir,
        env: {
          ...process.env,
          NO_COLOR: "1",
          FORCE_COLOR: "",
          GITHUB_ACTIONS: "",
          GITHUB_STEP_SUMMARY: "",
          A11Y_PAGES: "",
          ...env,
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

function config(obj: unknown): void {
  writeFileSync(join(dir, "a11y.config.json"), JSON.stringify(obj));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "real-a11y-exclude-e2e-"));
});

/** An app, and a dev overlay a tool mounted next to it: a second landmark,
 *  a heading before its level, a control with no name and a tab stop. */
const HTML = `<!doctype html><html lang="en"><title>Orders</title><body>
<div id="app">
  <header><a href="/">Home</a></header>
  <main><h1>Orders</h1><button type="button">New order</button></main>
  <footer><a href="/privacy">Privacy</a></footer>
</div>
<aside id="dev-overlay" aria-label="Dev tools">
  <h2>Mock responses</h2>
  <button type="button">Switch variant</button>
  <button type="button"></button>
</aside></body></html>`;
const dataUrl = (html: string): string =>
  `data:text/html,${encodeURIComponent(html)}`;
const PAGE = dataUrl(HTML);
const NO_H1 = dataUrl(HTML.replace("<h1>Orders</h1>", ""));
const OUT = ["--exclude", "#dev-overlay"];
const SAID = "Excluded: #dev-overlay (1 element)\n";

interface Report {
  pages: {
    exclude?: { selector: string; elements: number }[];
    tree?: string;
    diff?: string;
    findings: { rule: string }[];
  }[];
}
const report = async (args: string[], env?: Record<string, string>) =>
  JSON.parse(
    (await runCli([...args, "--format", "json", "-q"], env)).stdout,
  ) as Report;

describe("--exclude on the reads (built bin)", () => {
  it("leaves the element and all it holds out of every view, and says so", async () => {
    const tree = await runCli(["tree", PAGE, ...OUT, "-q"]);
    expect(tree.code).toBe(0);
    expect(tree.stdout.startsWith(`${SAID}\n`)).toBe(true);
    expect(tree.stdout).toContain('button "New order"');
    expect(tree.stdout).not.toMatch(/Dev tools|Mock responses|Switch variant/);

    const outline = await runCli(["outline", PAGE, ...OUT, "-q"]);
    expect(outline.stdout).toBe(`${SAID}\nh1 Orders\n`);

    const buttons = await runCli(["list", "button", PAGE, ...OUT, "-q"]);
    expect(buttons.stdout).toMatch(
      /^Excluded: #dev-overlay \(1 element\)\n\nbutton "New order"[^\n]*\n$/,
    );

    // The in-page walk, and the one view with numbers: no gap where the
    // overlay's stops were.
    const tabs = await runCli(["tabs", PAGE, ...OUT, "-q"]);
    expect(tabs.stdout).toBe(
      `${SAID}\n01. link "Home"\n02. button "New order"\n03. link "Privacy"\n`,
    );
  });

  it("adds nothing to a read that was asked to leave nothing out", async () => {
    const tree = await runCli(["tree", PAGE, "-q"]);
    expect(tree.stdout).not.toContain("Excluded:");
    expect(tree.stdout).toContain('button "Switch variant"');
    expect((await report(["tree", PAGE])).pages[0]).not.toHaveProperty(
      "exclude",
    );
  });

  it("repeats, and reports a selector that matched nothing as 0", async () => {
    const args = ["tree", PAGE, ...OUT, "--exclude", ".gone", "-q"];
    const { code, stdout } = await runCli(args);
    expect(code).toBe(0);
    expect(stdout.startsWith(`${SAID}Excluded: .gone (0 elements)\n\n`)).toBe(
      true,
    );
    expect((await report(args.slice(0, -1))).pages[0].exclude).toEqual([
      { selector: "#dev-overlay", elements: 1 },
      { selector: ".gone", elements: 0 },
    ]);
  });

  it("audits the page as if the element weren't there, page-level checks included", async () => {
    expect((await runCli(["audit", PAGE, "-q"])).code).toBe(1);
    const clean = await runCli(["audit", PAGE, ...OUT, "-q"]);
    expect(clean.code).toBe(0);
    expect(clean.stdout).toBe(`  ${SAID}\nNo accessibility issues found.\n`);

    // Unlike `--root`, which can't speak for the page and skips the check.
    const missing = await runCli(["audit", NO_H1, ...OUT, "-q"]);
    expect(missing.stdout).toContain(`  ${SAID}`);
    expect(missing.stdout).toContain("Missing <h1>");
    expect(missing.stdout).not.toContain("Skipped:");

    const inspect = await runCli(["inspect", PAGE, ...OUT, "-q"]);
    expect(inspect.code).toBe(0);
    expect(inspect.stdout).toContain(`  ${SAID}`);
    expect(inspect.stdout).not.toContain("Switch variant");
  });

  it("applies inside a root, and refuses a root inside what it leaves out", async () => {
    const scoped = await runCli([
      "tree",
      PAGE,
      "--root",
      "main",
      "--exclude",
      "main button",
      "-q",
    ]);
    expect(scoped.stdout).toBe(
      'Excluded: main button (1 element)\n\nmain\n  heading "Orders" (level 1)\n',
    );
    for (const command of ["tree", "tabs"]) {
      const { code, stdout, stderr } = await runCli([
        command,
        PAGE,
        "--root",
        "#dev-overlay h2",
        ...OUT,
        "-q",
      ]);
      expect(code, command).toBe(2);
      expect(stdout, command).toBe("");
      expect(stderr, command).toContain(
        '--root "#dev-overlay h2" names an element inside what exclude leaves out',
      );
    }
  });

  it("matches from the document in both producers, when it checks the root too", async () => {
    // `:scope` is `<html>` here, never the root.
    for (const command of ["tree", "tabs"]) {
      const kept = await runCli([
        ...[command, PAGE, "--root", "main"],
        ...["--exclude", ":scope:has(> main)", "-q"],
      ]);
      expect(kept.code, command).toBe(0);
      expect(kept.stdout, command).toContain("(0 elements)");
      expect(kept.stdout, command).toContain('button "New order"');
      const refused = await runCli([
        ...[command, PAGE, "--root", "#dev-overlay h2"],
        ...["--exclude", ":scope > body > #dev-overlay", "-q"],
      ]);
      expect(refused.code, command).toBe(2);
      expect(refused.stderr, command).toContain("names an element inside");
    }
  });

  it("gives a radio group no other stop when the one Tab lands on is out", async () => {
    const radios = dataUrl(
      `<!doctype html><html lang="en"><title>T</title><body><main>
        <label id="standard"><input type="radio" name="d" checked>Standard</label>
        <label id="express"><input type="radio" name="d">Express</label>
        <button>Go</button></main></body></html>`,
    );
    const without = async (selector: string) =>
      (await runCli(["tabs", radios, "--exclude", selector, "-q"])).stdout
        .split("\n\n")[1]
        .trimEnd();
    expect(await without("#standard")).toBe('01. button "Go"');
    expect(await without("#express")).toBe(
      '01. radio "Standard" {checked}\n02. button "Go"',
    );
  });

  it("refuses a selector that is not one, from either producer", async () => {
    for (const command of ["tree", "tabs"]) {
      const { code, stderr } = await runCli([
        command,
        PAGE,
        "--exclude",
        "((",
        "-q",
      ]);
      expect(code, command).toBe(2);
      expect(stderr, command).toContain(
        'exclude "((" is not a valid CSS selector',
      );
    }
  });

  it("leaves this project's own panels out of both producers' trees, unasked", async () => {
    const marked = dataUrl(
      HTML.replace('id="dev-overlay"', "data-real-a11y-panel"),
    );
    for (const command of ["tree", "tabs"]) {
      const { stdout } = await runCli([command, marked, "-q"]);
      expect(stdout, command).toContain("New order");
      expect(stdout, command).not.toContain("Switch variant");
      expect(stdout, command).not.toContain("Excluded:");
    }
  });
});

describe("--exclude on the act commands (built bin)", () => {
  /** "Save" reports in the app, and the overlay logs every click. */
  const ACTS = dataUrl(
    `<!doctype html><html lang="en"><title>T</title><body><main>
      <button onclick="note.textContent='Saved';log.insertAdjacentHTML('beforeend','<li>click</li>')">Save</button>
      <p id="note">Draft</p></main>
      <aside id="dev-overlay" aria-label="Dev tools"><ul id="log"></ul>
      <button>Save</button><button>Switch variant</button></aside></body></html>`,
  );
  const click = (...args: string[]) =>
    runCli(["click", ACTS, "--role", "button", ...args, "-q"]);

  it("targets and diffs the page without the element", async () => {
    // Two buttons are named "Save" until the overlay's is out.
    const both = await click("--name", "Save");
    expect(both.code).toBe(2);
    expect(both.stderr).toContain("2 nodes match");

    const { code, stdout } = await click("--name", "Save", ...OUT);
    expect(code).toBe(0);
    expect(stdout.startsWith(`${SAID}\n`)).toBe(true);
    expect(stdout).toContain("Saved");
    expect(stdout).not.toContain("listitem");

    const json = await report([
      "click",
      ACTS,
      "--role",
      "button",
      "--name",
      "Save",
      ...OUT,
    ]);
    expect(json.pages[0].exclude).toEqual([
      { selector: "#dev-overlay", elements: 1 },
    ]);
    expect(json.pages[0].diff).not.toContain("listitem");
  });

  it("says a step navigated when all the next page shows is left out", async () => {
    writeFileSync(
      join(dir, "help.html"),
      `<!doctype html><html lang="en"><title>Help</title><body><div id="help"><p>Help</p></div></body></html>`,
    );
    writeFileSync(
      join(dir, "start.html"),
      `<!doctype html><html lang="en"><title>Start</title><body><main><h1>Start</h1><a href="help.html">Help</a>
        <button onclick="document.querySelector('main').id='help'">Hide</button></main></body></html>`,
    );
    const act = (...args: string[]) =>
      runCli([
        ...["click", "./start.html", ...args],
        ...["--exclude", "#help", "--settle", "500", "-q"],
      ]);
    const away = await act("--role", "link");
    expect(away.code).toBe(0);
    expect(away.stdout).toContain("A step navigated");
    // The same document, with nothing left to show, is still a diff.
    const here = await act("--role", "button");
    expect(here.stdout).not.toContain("A step navigated");
    expect(here.stdout).toContain('- heading "Start"');
  });

  it("doesn't hand a click on a row to a control inside it", async () => {
    // A click on a row goes to the first control the row holds.
    const row = dataUrl(
      `<!doctype html><html lang="en"><title>T</title><body><main>
        <div role="table" aria-label="Orders"><div role="row" aria-label="Order 1">
        <span role="cell" class="tools"><button onclick="note.textContent='Mocked'">Mock</button></span>
        <span role="cell"><button onclick="note.textContent='Opened'">Open</button></span>
        </div></div><p id="note">Idle</p></main></body></html>`,
    );
    const args = ["click", row, "--role", "row", "--name", "Order 1", "-q"];
    expect((await runCli(args)).stdout).toContain("Mocked");
    const { code, stdout } = await runCli([...args, "--exclude", ".tools"]);
    expect(code).toBe(0);
    expect(stdout).toContain("Opened");
    expect(stdout).not.toContain("Mocked");
  });

  it("refuses a target inside it, and says why", async () => {
    const inside = await click("--name", "Switch variant", ...OUT);
    expect(inside.code).toBe(2);
    expect(inside.stderr).toContain(
      'button "Switch variant" is inside what --exclude leaves out',
    );
    // A control the page never had is still just missing.
    const missing = await click("--name", "Nope", ...OUT);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain('no button "Nope" in the page');
    expect(missing.stderr).not.toContain("leaves out");
  });
});

describe("exclude in the config (built bin)", () => {
  interface Artifact {
    pages: {
      id: string;
      tree: string;
      exclude?: { selector: string; elements: number }[];
    }[];
  }
  const artifact = (file: string): Artifact =>
    JSON.parse(readFileSync(join(dir, file), "utf8")) as Artifact;
  const selectors = (page: { exclude?: { selector: string }[] }) =>
    page.exclude?.map((entry) => entry.selector);

  it("a page's list adds to the default, and a typed --exclude replaces only the default", async () => {
    config({
      defaults: { exclude: ["#dev-overlay"] },
      urls: [
        { name: "a", url: PAGE },
        { name: "b", url: PAGE, exclude: ["footer"] },
      ],
    });
    const seeded = await report(["audit"]);
    expect(seeded.pages.map(selectors)).toEqual([
      ["#dev-overlay"],
      ["#dev-overlay", "footer"],
    ]);
    const typed = await report(["audit", "--exclude", "header"]);
    expect(typed.pages.map(selectors)).toEqual([
      ["header"],
      ["header", "footer"],
    ]);
    // The default reaches the single-page reads, and `--no-config` drops it.
    expect(selectors((await report(["tree", PAGE])).pages[0])).toEqual([
      "#dev-overlay",
    ]);
    expect(
      selectors((await report(["tree", PAGE, "--no-config"])).pages[0]),
    ).toBeUndefined();
  });

  it("A11Y_PAGES carries a page's exclude, as a config entry does", async () => {
    const env = {
      A11Y_PAGES: JSON.stringify([
        { name: "a", url: PAGE, exclude: ["#dev-overlay"] },
      ]),
    };
    expect(selectors((await report(["audit"], env)).pages[0])).toEqual([
      "#dev-overlay",
    ]);
  });

  it("snapshot records what each page left out, takes no --exclude, and keeps the page's id", async () => {
    config({ urls: [{ name: "Orders", url: PAGE }] });
    const refused = await runCli(["snapshot", ...OUT, "-q"]);
    expect(refused.code).toBe(2);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("snapshot takes no --exclude");
    expect(refused.stderr).toContain("`defaults.exclude`");

    await runCli(["snapshot", "-o", "base.json", "-q"]);
    config({
      defaults: { exclude: [".gone"] },
      urls: [{ name: "Orders", url: PAGE, exclude: ["#dev-overlay"] }],
    });
    const { code } = await runCli(["snapshot", "-o", "pr.json", "-q"]);
    expect(code).toBe(0);
    const [base] = artifact("base.json").pages;
    const [pr] = artifact("pr.json").pages;
    expect(base).not.toHaveProperty("exclude");
    expect(pr.exclude).toEqual([
      { selector: ".gone", elements: 0 },
      { selector: "#dev-overlay", elements: 1 },
    ]);
    expect(pr.tree).not.toContain("Dev tools");
    expect(pr.id).toBe(base.id);

    const md = await runCli(["snapshot", "--format", "md", "-q"]);
    expect(md.stdout).toContain(
      "## Orders\n\nExcluded: `.gone` (0 elements)\n\nExcluded: `#dev-overlay` (1 element)\n",
    );

    // What went reads as removed, so the diff says which side left it out.
    const diff = await runCli(["diff", "base.json", "pr.json"]);
    expect(diff.stderr).toContain(
      "warning: a page was captured with different content excluded on each side: Orders (nothing → #dev-overlay, .gone).",
    );
    const same = await runCli(["diff", "pr.json", "pr.json"]);
    expect(same.stderr).not.toContain("excluded");
  });
});
