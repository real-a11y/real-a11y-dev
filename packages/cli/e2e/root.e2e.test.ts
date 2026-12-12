/**
 * End-to-end for `--root` on the commands that read Chromium's accessibility
 * tree, through the built bin (`pnpm build` first): the scoped tree is the
 * whole tree's rows for that element, findings outside it are out, a report
 * says which root it read, and a selector that names nothing fails by name.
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

function runCli(args: string[]): Promise<RunResult> {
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
  dir = mkdtempSync(join(tmpdir(), "real-a11y-root-e2e-"));
});

const dataUrl = (html: string): string =>
  `data:text/html,${encodeURIComponent(html)}`;

/**
 * An unlabeled button in the header, a skipped heading level in `main`, an
 * image with no name in the footer, and `#plain`: a bare `<div>`, which
 * Chromium's tree keeps no row for.
 */
const PAGE = dataUrl(
  "<!doctype html><html lang='en'><title>Shop</title>" +
    "<header><a href='#home'>Home</a><button></button></header>" +
    "<main><h1>Checkout</h1><h3>Payment</h3>" +
    "<form aria-label='Card'><label>Name <input></label>" +
    "<button>Pay</button></form></main>" +
    "<div id='plain'><p>Fine print</p><a href='#terms'>Terms</a></div>" +
    "<footer><img src='data:image/gif;base64,R0lGODlhAQABAAAAACw='></footer>" +
    "</html>",
);

const MAIN_TREE = [
  "main",
  '  heading "Checkout" (level 1)',
  '  heading "Payment" (level 3)',
  '  form "Card"',
  '    textbox "Name"',
  '    button "Pay"',
  "",
].join("\n");

interface JsonReport {
  pages: {
    name: string;
    root?: string;
    tree?: string;
    error?: string;
    findings: { rule: string; fingerprint: string }[];
  }[];
}

describe("--root on the native reads (built bin)", () => {
  it("tree prints the element's row and what it holds", async () => {
    const whole = await runCli(["tree", PAGE, "-q"]);
    const scoped = await runCli(["tree", PAGE, "--root", "main", "-q"]);
    expect(scoped.code).toBe(0);
    expect(scoped.stdout).toBe(MAIN_TREE);
    // Every line is the line the whole tree prints for that node, less the
    // indentation of what the root sat under.
    for (const line of MAIN_TREE.trimEnd().split("\n")) {
      expect(whole.stdout).toContain(`  ${line}\n`);
    }
    expect(whole.stdout).toContain("banner");
    expect(scoped.stdout).not.toContain("banner");
  });

  it("an element with no row of its own prints what it holds, from the margin", async () => {
    const { stdout } = await runCli(["tree", PAGE, "--root", "#plain", "-q"]);
    expect(stdout).toBe('paragraph "Fine print"\nlink "Terms"\n');
  });

  it("`body` is the whole document, as no --root is", async () => {
    const whole = await runCli(["tree", PAGE, "-q"]);
    const body = await runCli(["tree", PAGE, "--root", "body", "-q"]);
    expect(body.stdout).toBe(whole.stdout);
    const json = JSON.parse(
      (await runCli(["tree", PAGE, "--root", "body", "--format", "json", "-q"]))
        .stdout,
    ) as JsonReport;
    expect(json.pages[0]).not.toHaveProperty("root");
  });

  it("outline and list keep what is inside the root", async () => {
    const outline = await runCli(["outline", PAGE, "--root", "main", "-q"]);
    expect(outline.stdout).toBe("h1 Checkout\n    h3 Payment\n");
    const links = await runCli([
      "list",
      "link",
      PAGE,
      "--root",
      "#plain",
      "-q",
    ]);
    expect(links.stdout).toMatch(/^link "Terms"/);
    expect(links.stdout).not.toContain("Home");
    const buttons = await runCli([
      "list",
      "button",
      PAGE,
      "--root",
      "main",
      "-q",
    ]);
    expect(buttons.stdout.trimEnd().split("\n")).toHaveLength(1);
    expect(buttons.stdout).toMatch(/^button "Pay"/);
  });

  it("audit reports the root's findings, and says which root it read", async () => {
    const whole = await runCli(["audit", PAGE, "-q"]);
    expect(whole.code).toBe(1);
    expect(whole.stdout).toMatch(/no-unlabeled-interactive/);
    expect(whole.stdout).toMatch(/image-alt/);
    expect(whole.stdout).not.toMatch(/Root:/);

    const scoped = await runCli(["audit", PAGE, "--root", "main", "-q"]);
    // The header's error is outside the root: only the warning is left.
    expect(scoped.code).toBe(0);
    expect(scoped.stdout.split("\n")[0]).toBe("  Root: main");
    expect(scoped.stdout).toMatch(/heading-order/);
    expect(scoped.stdout).not.toMatch(/no-unlabeled-interactive|image-alt/);
    expect(scoped.stdout.trimEnd().split("\n").at(-1)).toBe(
      "1 issue — 0 error(s), 1 warning(s)",
    );
  });

  it("a scoped report carries its root, and a finding in it a scoped identity", async () => {
    const report = async (args: string[]): Promise<JsonReport> =>
      JSON.parse(
        (await runCli(["audit", PAGE, "--format", "json", "-q", ...args]))
          .stdout,
      ) as JsonReport;
    const whole = await report([]);
    const scoped = await report(["--root", "main"]);
    expect(whole.pages[0]).not.toHaveProperty("root");
    expect(scoped.pages[0].root).toBe("main");
    const headingOrder = (r: JsonReport) =>
      r.pages[0].findings.find((f) => f.rule === "heading-order");
    expect(scoped.pages[0].findings).toHaveLength(1);
    // A different capture of the page, so not the whole-page finding's id:
    // a baseline taken of one never silently accepts the other.
    expect(headingOrder(scoped)?.fingerprint).toMatch(/^v1:/);
    expect(headingOrder(scoped)?.fingerprint).not.toBe(
      headingOrder(whole)?.fingerprint,
    );
    // …and stable from run to run.
    expect(headingOrder(await report(["--root", "main"]))?.fingerprint).toBe(
      headingOrder(scoped)?.fingerprint,
    );
  });

  it("inspect scopes its findings and its tree together", async () => {
    const { code, stdout } = await runCli([
      "inspect",
      PAGE,
      "--root",
      "footer",
      "--fail-on",
      "never",
      "-q",
    ]);
    expect(code).toBe(0);
    expect(stdout).toMatch(/image-alt/);
    expect(stdout).not.toMatch(/no-unlabeled-interactive/);
    expect(stdout).toContain("contentinfo\n  img");
    expect(stdout).not.toContain("banner");
  });

  it("tabs --root reports its root in json too", async () => {
    const json = JSON.parse(
      (await runCli(["tabs", PAGE, "--root", "main", "--format", "json", "-q"]))
        .stdout,
    ) as { pages: { root?: string; tabs?: string }[] };
    expect(json.pages[0].root).toBe("main");
    expect(json.pages[0].tabs).toBe('textbox "Name"\nbutton "Pay"');
  });
});

describe("a --root that names no element (built bin)", () => {
  it("fails a read by name, with where to look", async () => {
    for (const command of ["tree", "outline", "inspect"]) {
      const { code, stdout, stderr } = await runCli([
        command,
        PAGE,
        "--root",
        "#nope",
        "-q",
      ]);
      expect(code, command).toBe(2);
      expect(stdout, command).toBe("");
      expect(stderr, command).toContain(
        'no element matches --root "#nope" on the page',
      );
      expect(stderr, command).toContain("real-a11y tree <url>");
    }
    const list = await runCli(["list", "link", PAGE, "--root", "#nope", "-q"]);
    expect(list.code).toBe(2);
    expect(list.stderr).toContain('no element matches --root "#nope"');
  });

  it("fails that page of an audit, never as a clean one", async () => {
    const { code, stdout } = await runCli([
      "audit",
      PAGE,
      "--root",
      "#nope",
      "-q",
    ]);
    expect(code).toBe(2);
    expect(stdout).toContain('no element matches --root "#nope" on the page');
    expect(stdout).not.toContain("No accessibility issues found.");
  });

  it("says so for a selector that is not one", async () => {
    const { code, stderr } = await runCli([
      "tree",
      PAGE,
      "--root",
      "(((",
      "-q",
    ]);
    expect(code).toBe(2);
    expect(stderr).toContain('--root "(((" is not a valid CSS selector');
  });

  it("prints a selector on one line, with no escape sequences", async () => {
    const { stderr } = await runCli([
      "tree",
      PAGE,
      "--root",
      "#a\n::error::forged\u001b[2J",
      "-q",
    ]);
    expect(stderr).not.toContain("\u001b");
    expect(stderr).not.toMatch(/^::error::forged/m);
  });
});

describe("a page set read at each page's own root (built bin)", () => {
  interface Artifact {
    pages: {
      id: string;
      name: string;
      root: string;
      status: string;
      error?: string;
      tree: string;
      findings: { rule: string; fingerprint: string }[];
    }[];
  }
  const readArtifact = (file: string): Artifact =>
    JSON.parse(readFileSync(join(dir, file), "utf8")) as Artifact;

  it("snapshot records each page's root, and keys the page on it", async () => {
    config({
      urls: [
        { name: "whole", url: PAGE },
        { name: "main", url: PAGE, rootSelector: "main" },
        { name: "plain", url: PAGE, rootSelector: "#plain" },
      ],
    });
    const { code, stderr } = await runCli(["snapshot", "-o", "out.json", "-q"]);
    expect(stderr).not.toMatch(/real-a11y: (warning|error)/);
    expect(code).toBe(0);
    const { pages } = readArtifact("out.json");
    expect(pages.map((p) => p.root)).toEqual(["body", "main", "#plain"]);
    // The root is part of what was captured, so part of the page's id. (A
    // `data:` URL has no path to key on: the id starts from the name.)
    expect(pages.map((p) => p.id)).toEqual([
      "whole",
      "main#⟨main⟩",
      "plain#⟨#plain⟩",
    ]);
    expect(pages[1].tree).toBe(MAIN_TREE.trimEnd());
    expect(pages[2].tree).toBe('paragraph "Fine print"\nlink "Terms"');
    expect(pages[0].findings.map((f) => f.rule).sort()).toEqual([
      "heading-order",
      "image-alt",
      "no-unlabeled-interactive",
    ]);
    expect(pages[1].findings.map((f) => f.rule)).toEqual(["heading-order"]);

    const md = await runCli(["snapshot", "--format", "md", "-q"]);
    expect(md.stdout).toContain("## main\n\nRoot: `main`\n");
    expect(md.stdout).not.toContain("## whole\n\nRoot:");
  });

  it("audit and snapshot give one finding one fingerprint", async () => {
    config({ urls: [{ name: "main", url: PAGE, rootSelector: "main" }] });
    await runCli(["snapshot", "-o", "out.json", "-q"]);
    const audit = JSON.parse(
      (await runCli(["audit", "--format", "json", "-q"])).stdout,
    ) as JsonReport;
    expect(audit.pages[0].root).toBe("main");
    expect(audit.pages[0].findings.map((f) => f.fingerprint)).toEqual(
      readArtifact("out.json").pages[0].findings.map((f) => f.fingerprint),
    );
    // A one-off `audit --root main` of the bare URL names the page by its
    // URL, not by the config's name, but reads the same element.
    const typed = JSON.parse(
      (
        await runCli([
          "audit",
          PAGE,
          "--root",
          "main",
          "--no-config",
          "--format",
          "json",
          "-q",
        ])
      ).stdout,
    ) as JsonReport;
    expect(typed.pages[0].findings.map((f) => f.rule)).toEqual([
      "heading-order",
    ]);
  });

  it("a root that matches nothing fails its page, under the id it would have had", async () => {
    config({
      urls: [
        { name: "main", url: PAGE, rootSelector: "main" },
        { name: "gone", url: PAGE, rootSelector: "#gone" },
      ],
    });
    const { code } = await runCli(["snapshot", "-o", "out.json", "-q"]);
    const { pages } = readArtifact("out.json");
    expect(pages[0].status).toBe("ok");
    expect(pages[1].status).toBe("error");
    expect(pages[1].error).toContain('no element matches --root "#gone"');
    expect(pages[1].root).toBe("#gone");
    expect(pages[1].id.endsWith("#⟨#gone⟩")).toBe(true);
    expect(code).not.toBe(0);
  });

  it("diff says when a joined page was captured at a different root on each side", async () => {
    // An explicit id joins the two captures; a derived one would not have.
    config({ urls: [{ id: "shop", name: "Shop", url: PAGE }] });
    await runCli(["snapshot", "-o", "base.json", "-q"]);
    config({
      urls: [{ id: "shop", name: "Shop", url: PAGE, rootSelector: "main" }],
    });
    await runCli(["snapshot", "-o", "pr.json", "-q"]);

    const pretty = await runCli(["diff", "base.json", "pr.json"]);
    expect(pretty.stderr).toContain(
      "warning: a page was captured at a different root on each side: Shop (body → main).",
    );
    const json = JSON.parse(
      (await runCli(["diff", "base.json", "pr.json", "--format", "json", "-q"]))
        .stdout,
    ) as { notes: string[] };
    expect(json.notes).toHaveLength(1);
    expect(json.notes[0]).toContain("Shop (body → main)");

    // Like for like: no note.
    const same = JSON.parse(
      (await runCli(["diff", "pr.json", "pr.json", "--format", "json", "-q"]))
        .stdout,
    ) as { notes: string[] };
    expect(same.notes).toEqual([]);
  });

  it("without an explicit id, a re-scoped page is a different page to diff", async () => {
    config({ urls: [{ name: "Shop", url: PAGE }] });
    await runCli(["snapshot", "-o", "base.json", "-q"]);
    config({ urls: [{ name: "Shop", url: PAGE, rootSelector: "main" }] });
    await runCli(["snapshot", "-o", "pr.json", "-q"]);
    const json = JSON.parse(
      (await runCli(["diff", "base.json", "pr.json", "--format", "json", "-q"]))
        .stdout,
    ) as { pages: { status: string }[]; notes: string[] };
    expect(json.pages.map((p) => p.status).sort()).toEqual([
      "added",
      "removed",
    ]);
    expect(json.notes).toEqual([]);
  });
});
