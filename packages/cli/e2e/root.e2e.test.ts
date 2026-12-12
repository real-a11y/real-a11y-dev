/**
 * End-to-end for `--root` on the commands that read Chromium's accessibility
 * tree, through the built bin (`pnpm build` first): the scoped tree is the
 * whole tree's rows for that element, findings outside it are out, a report
 * says which root it read, and a selector that names nothing fails by name.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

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
  dir = mkdtempSync(join(tmpdir(), "real-a11y-root-e2e-"));
});

const dataUrl = (html: string): string =>
  `data:text/html,${encodeURIComponent(html)}`;

/**
 * An unlabeled button in the header, a skipped heading level in `main`, an
 * image with no name in the footer, and `#plain`: a bare `<div>`, which
 * Chromium's tree keeps no row for.
 */
const PAGE_HTML =
  "<!doctype html><html lang='en'><title>Shop</title>" +
  "<header><a href='#home'>Home</a><button></button></header>" +
  "<main><h1>Checkout</h1><h3>Payment</h3>" +
  "<form aria-label='Card'><label>Name <input></label>" +
  "<button>Pay</button></form></main>" +
  "<div id='plain'><p>Fine print</p><a href='#terms'>Terms</a></div>" +
  "<footer><img src='data:image/gif;base64,R0lGODlhAQABAAAAACw='></footer>" +
  "</html>";
const PAGE = dataUrl(PAGE_HTML);

/**
 * The same page at a real route. A `data:` URL has no path, so its page id
 * falls back to the page's name; only a served page shows the id a route
 * gets (`/shop`), which is the one a baseline and a diff key on.
 */
let server: Server;
let SHOP: string;
/**
 * The page again, with a class on its `<body>` that a test can move: the
 * selector `body.app` names the document's own `<body>` until it does.
 */
let APP: string;
let appBodyClass = "app";

beforeAll(async () => {
  server = createServer((req, res) => {
    if ((req.url ?? "").startsWith("/shop")) {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(PAGE_HTML);
    } else if ((req.url ?? "").startsWith("/bare")) {
      // A page with no <h1> and no <main> anywhere.
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<!doctype html><html lang='en'><title>Bare</title><p>Bare</p>");
    } else if ((req.url ?? "").startsWith("/app")) {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        PAGE_HTML.replace("<header>", `<body class='${appBodyClass}'><header>`),
      );
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  const origin = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  SHOP = `${origin}/shop`;
  APP = `${origin}/app`;
});

beforeEach(() => {
  appBodyClass = "app";
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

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
    const { code, stderr } = await runCli([
      "tree",
      PAGE,
      "--root",
      "#a\n::error::forged\u001b[2J",
      "-q",
    ]);
    expect(code).toBe(2);
    // The refusal names the selector, so the test is of that line: the
    // newline is a space and the escape byte is spelled out.
    const refusal = stderr
      .split("\n")
      .find((line) => line.startsWith("real-a11y: error:"));
    expect(refusal).toContain('--root "#a ::error::forged');
    expect(refusal).toContain("is not a valid CSS selector");
    expect(stderr).not.toContain("\u001b");
    expect(stderr).not.toMatch(/^::error::forged/m);
  });
});

describe("a --root that names the document itself (built bin)", () => {
  // The browser reads the document's own <body> and <html> whole, whatever
  // selector named them. The report has to say what was read: labelled
  // scoped, the same tree would carry a second identity, and a baseline of
  // the whole page would stop matching its own findings.
  const BODY_PAGE = dataUrl(
    "<!doctype html><html lang='en'><title>T</title><body class='app'>" +
      "<header><button></button></header><main><h1>Hi</h1></main></body></html>",
  );
  const report = async (args: string[]): Promise<JsonReport> =>
    JSON.parse(
      (await runCli(["audit", BODY_PAGE, "--format", "json", "-q", ...args]))
        .stdout,
    ) as JsonReport;

  it("reports a whole-document read, under the whole page's identity", async () => {
    const whole = await report([]);
    expect(whole.pages[0].findings.length).toBeGreaterThan(0);
    for (const root of ["html", ":root", "body.app"]) {
      const named = await report(["--root", root]);
      expect(named.pages[0], root).not.toHaveProperty("root");
      expect(
        named.pages[0].findings.map((f) => f.fingerprint),
        root,
      ).toEqual(whole.pages[0].findings.map((f) => f.fingerprint));
    }
    const pretty = await runCli(["audit", BODY_PAGE, "--root", "html", "-q"]);
    expect(pretty.stdout).not.toContain("Root:");
  });

  it("is the whole tree for every read", async () => {
    const whole = await runCli(["tree", BODY_PAGE, "-q"]);
    const named = await runCli(["tree", BODY_PAGE, "--root", ":root", "-q"]);
    expect(named.stdout).toBe(whole.stdout);
    const list = JSON.parse(
      (
        await runCli([
          "list",
          "button",
          BODY_PAGE,
          "--root",
          "html",
          "--format",
          "json",
          "-q",
        ])
      ).stdout,
    ) as JsonReport;
    expect(list.pages[0]).not.toHaveProperty("root");
  });
});

describe("a --root with nothing in the accessibility tree (built bin)", () => {
  // An empty scoped read is the true answer for a hidden element, and for a
  // mount point read before its app rendered. An audit over it has nothing
  // inside the root to judge, so the run says why on stderr.
  const EMPTY_PAGE = dataUrl(
    "<!doctype html><html lang='en'><title>T</title>" +
      "<main><h1>Hi</h1><button class='pay'>Pay</button></main>" +
      "<div id='hid' hidden><button></button></div>" +
      "<div id='app'></div><div id='plain'><p>Text</p></div></html>",
  );
  const MODAL_PAGE = dataUrl(
    "<!doctype html><html lang='en'><title>T</title>" +
      "<main><h1>Under</h1><button></button></main>" +
      "<dialog id='d' aria-label='Confirm'><button>Close</button></dialog>" +
      "<script>document.getElementById('d').showModal()</script></html>",
  );
  const WARNING =
    /real-a11y: warning: --root "([^"]+)" has nothing in the accessibility tree \(the element is empty, hidden, inert, or behind an open modal dialog\), so nothing was read\./;

  it("warns for a hidden root and for an empty one, and still exits as it would", async () => {
    for (const root of ["#hid", "#app"]) {
      const tree = await runCli(["tree", EMPTY_PAGE, "--root", root, "-q"]);
      expect(tree.code, root).toBe(0);
      expect(tree.stdout, root).toBe("\n");
      expect(tree.stderr.match(WARNING)?.[1], root).toBe(root);
    }
    // The hidden root's unlabeled button is not in Chromium's tree, so it is
    // not a finding: the exit code is the audit's own, and the reason is on
    // stderr rather than a silent pass. Nor is the <h1> or <main> the empty
    // root lacks: the warning is the whole result, at any --fail-on.
    const audit = await runCli([
      "audit",
      EMPTY_PAGE,
      "--root",
      "#hid",
      "--fail-on",
      "warning",
      "-q",
    ]);
    expect(audit.code).toBe(0);
    expect(audit.stdout).not.toContain("no-unlabeled-interactive");
    expect(audit.stdout).toContain("No accessibility issues found.");
    expect(audit.stderr.match(WARNING)?.[1]).toBe("#hid");
  });

  it("warns behind an open modal dialog, where the scoped tree is empty", async () => {
    const audit = await runCli(["audit", MODAL_PAGE, "--root", "main", "-q"]);
    expect(audit.stderr.match(WARNING)?.[1]).toBe("main");
    expect(audit.stdout).not.toContain("no-unlabeled-interactive");
    // The dialog itself is what there is to read.
    const dialog = await runCli(["tree", MODAL_PAGE, "--root", "#d", "-q"]);
    expect(dialog.stderr).not.toMatch(WARNING);
    expect(dialog.stdout).toContain('button "Close"');
  });

  it("says nothing for a root that has rows, or is one", async () => {
    for (const root of ["main", "#plain", "button.pay"]) {
      const tree = await runCli(["tree", EMPTY_PAGE, "--root", root, "-q"]);
      expect(tree.stderr, root).not.toContain("real-a11y:");
      expect(tree.stdout.trim().length, root).toBeGreaterThan(0);
    }
    const whole = await runCli(["tree", EMPTY_PAGE, "-q"]);
    expect(whole.stderr).not.toContain("real-a11y:");
  });
});

describe("what a scoped read cannot say about the page (built bin)", () => {
  // `#plain` holds no <h1> and no <main>. The page has both, outside it.
  const why =
    "the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.";
  const H1 = `Not checked: Missing <h1> — ${why}`;
  const MAIN = `Not checked: Missing <main> — ${why}`;

  it("audit skips the missing-h1 and missing-main checks, and passes at --fail-on warning", async () => {
    const audit = await runCli([
      "audit",
      PAGE,
      "--root",
      "#plain",
      "--fail-on",
      "warning",
      "-q",
    ]);
    expect(audit.code).toBe(0);
    expect(audit.stdout).toBe(
      `  Root: #plain\n  Skipped: ${H1}\n  Skipped: ${MAIN}\n\nNo accessibility issues found.\n`,
    );
  });

  it("the report carries each skip with its reason, and counts no issue", async () => {
    const report = JSON.parse(
      (
        await runCli([
          "audit",
          PAGE,
          "--root",
          "#plain",
          "--format",
          "json",
          "-q",
        ])
      ).stdout,
    ) as {
      summary: { total: number };
      pages: { findings: unknown[]; skipped: unknown[] }[];
    };
    expect(report.summary.total).toBe(0);
    expect(report.pages[0].findings).toEqual([]);
    expect(report.pages[0].skipped).toEqual([
      { rule: "heading-order", message: H1, reason: "scoped" },
      { rule: "landmark-structure", message: MAIN, reason: "scoped" },
    ]);
  });

  it("a root that holds an h1 and is the main skips nothing, and keeps its real finding", async () => {
    const audit = await runCli(["audit", PAGE, "--root", "main", "-q"]);
    expect(audit.stdout).not.toContain("Skipped:");
    expect(audit.stdout).toContain("Heading level skipped");
  });

  it("a finding inside the root is still reported, next to the skips", async () => {
    const audit = await runCli(["audit", PAGE, "--root", "footer", "-q"]);
    expect(audit.stdout).toContain("image-alt");
    expect(audit.stdout).toContain(`  Skipped: ${H1}\n  Skipped: ${MAIN}\n`);
    expect(audit.stdout.trimEnd().split("\n").at(-1)).toBe(
      "1 issue — 0 error(s), 1 warning(s)",
    );
  });

  it("the whole page is audited as it always was", async () => {
    const audit = await runCli(["audit", dataUrl("<p>Bare</p>"), "-q"]);
    expect(audit.stdout).toContain("Missing <h1>:");
    expect(audit.stdout).toContain("Missing <main>:");
    expect(audit.stdout).not.toContain("Skipped:");
  });

  it("diff says nothing about a check both captures skipped at the same root", async () => {
    config({ urls: [{ name: "Plain", url: SHOP, rootSelector: "#plain" }] });
    expect((await runCli(["snapshot", "-o", "base.json", "-q"])).code).toBe(0);
    expect((await runCli(["snapshot", "-o", "pr.json", "-q"])).code).toBe(0);
    const diff = await runCli(["diff", "base.json", "pr.json"]);
    expect(diff.code).toBe(0);
    expect(diff.stdout).not.toContain("not compared");
    expect(diff.stdout).not.toContain("== Plain");
  });

  it("diff does not call the page's missing <h1> fixed when a root is put on it", async () => {
    // An explicit id keeps the two captures one page across the root change.
    const bare = `${SHOP.replace("/shop", "/bare")}`;
    config({ urls: [{ id: "bare", name: "Bare", url: bare }] });
    expect((await runCli(["snapshot", "-o", "base.json", "-q"])).code).toBe(0);
    config({
      urls: [{ id: "bare", name: "Bare", url: bare, rootSelector: "p" }],
    });
    expect((await runCli(["snapshot", "-o", "pr.json", "-q"])).code).toBe(0);
    const diff = await runCli(["diff", "base.json", "pr.json"]);
    expect(diff.stdout).toContain(
      "not compared: Missing <h1> — the check was skipped on the PR (the read was scoped to one element), so it reads as neither fixed nor new",
    );
    expect(diff.stdout).not.toContain("- fixed [warning] heading-order");
    expect(diff.stdout).not.toContain("- fixed [warning] landmark-structure");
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

  it("every command gives one finding at one root one fingerprint", async () => {
    // A served page, so the id is the route's (`/shop#⟨main⟩`) on every
    // path: the config's entry, a typed `--root` on the bare URL, `inspect`.
    config({ urls: [{ name: "Shop", url: SHOP, rootSelector: "main" }] });
    await runCli(["snapshot", "-o", "out.json", "-q"]);
    const [stored] = readArtifact("out.json").pages;
    expect(stored.id).toBe("/shop#⟨main⟩");
    const expected = stored.findings.map((f) => f.fingerprint);
    expect(expected).toHaveLength(1);

    const fingerprints = async (args: string[]): Promise<string[]> => {
      const report = JSON.parse(
        (await runCli([...args, "--format", "json", "-q"])).stdout,
      ) as JsonReport;
      expect(report.pages[0].root, args.join(" ")).toBe("main");
      return report.pages[0].findings.map((f) => f.fingerprint);
    };
    expect(await fingerprints(["audit"])).toEqual(expected);
    expect(
      await fingerprints(["audit", SHOP, "--root", "main", "--no-config"]),
    ).toEqual(expected);
    expect(
      await fingerprints([
        "inspect",
        SHOP,
        "--root",
        "main",
        "--no-config",
        "--fail-on",
        "never",
      ]),
    ).toEqual(expected);

    // The whole page's capture of the same finding is another identity.
    const whole = JSON.parse(
      (await runCli(["audit", SHOP, "--no-config", "--format", "json", "-q"]))
        .stdout,
    ) as JsonReport;
    expect(whole.pages[0].findings.map((f) => f.fingerprint)).not.toContain(
      expected[0],
    );
  });

  it("one URL at two roots is two pages, each keyed on its root", async () => {
    config({
      urls: [
        { name: "Shop main", url: SHOP, rootSelector: "main" },
        { name: "Shop plain", url: SHOP, rootSelector: "#plain" },
        { name: "Shop whole", url: `${SHOP}?all=1` },
      ],
    });
    const { code, stderr } = await runCli(["snapshot", "-o", "out.json", "-q"]);
    expect(stderr).not.toMatch(/real-a11y: (warning|error)/);
    expect(code).toBe(0);
    expect(readArtifact("out.json").pages.map((p) => p.id)).toEqual([
      "/shop#⟨main⟩",
      "/shop#⟨#plain⟩",
      "/shop?all=1",
    ]);
  });

  it("a root that matches nothing fails its page, under the id it would have had", async () => {
    config({
      urls: [
        { name: "main", url: PAGE, rootSelector: "main" },
        { name: "gone", url: PAGE, rootSelector: "#gone" },
      ],
    });
    const { code, stderr } = await runCli(["snapshot", "-o", "out.json", "-q"]);
    const { pages } = readArtifact("out.json");
    expect(pages[0].status).toBe("ok");
    expect(pages[1].status).toBe("error");
    // By the key the user wrote it under: `snapshot` takes no `--root`.
    expect(pages[1].error).toContain(
      'no element matches rootSelector "#gone" on the page',
    );
    expect(pages[1].error).not.toContain("--root");
    expect(pages[1].root).toBe("#gone");
    expect(pages[1].id.endsWith("#⟨#gone⟩")).toBe(true);
    expect(code).toBe(2);
    expect(stderr).not.toContain("--root");
  });

  it("--update-baseline writes nothing when a root stops matching, and names the page", async () => {
    // The findings accepted on a page, and the notes written on them, are
    // only in the baseline. A run that could not read the page has nothing
    // to rebuild them from.
    const baseline = join(dir, ".a11y-baseline.json");
    config({
      urls: [
        { name: "Shop", url: SHOP, rootSelector: "main" },
        { name: "Footer", url: SHOP, rootSelector: "footer" },
      ],
    });
    const accepted = await runCli(["snapshot", "--update-baseline", "-q"]);
    expect(accepted.code).toBe(0);
    const before = readFileSync(baseline, "utf8");
    const entries = (
      JSON.parse(before) as { entries: { pageId: string }[] }
    ).entries.map((entry) => entry.pageId);
    expect(entries).toContain("/shop#⟨main⟩");
    expect(entries).toContain("/shop#⟨footer⟩");

    // The element is renamed in the page, and the config still names it.
    config({
      urls: [
        { name: "Shop", url: SHOP, rootSelector: "#payment" },
        { name: "Footer", url: SHOP, rootSelector: "footer" },
      ],
    });
    // A gated run fails on the page, and does not call the entries it could
    // not check stale, with advice to prune them.
    const gated = await runCli([
      "snapshot",
      "--baseline",
      ".a11y-baseline.json",
      "-o",
      "out.json",
      "-q",
    ]);
    expect(gated.code).toBe(2);
    expect(gated.stderr).not.toContain("no longer match");

    const refused = await runCli(["snapshot", "--update-baseline", "-q"]);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain(
      "error: --update-baseline wrote nothing: 1 of 2 pages could not be read",
    );
    expect(refused.stderr).toContain(
      '  Shop: no element matches rootSelector "#payment" on the page',
    );
    expect(refused.stderr).not.toMatch(/^baseline /m);
    expect(readFileSync(baseline, "utf8")).toBe(before);
  });

  it("--update-baseline writes no first baseline from a run with a failed page", async () => {
    config({ urls: [{ name: "Shop", url: SHOP, rootSelector: "#payment" }] });
    const refused = await runCli(["snapshot", "--update-baseline", "-q"]);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("1 of 1 page could not be read");
    expect(existsSync(join(dir, ".a11y-baseline.json"))).toBe(false);
  });

  it("a read that fails at a root is incomparable with the page's last good capture, not a fix", async () => {
    // `body.app` names the document's own <body>, so the page is read whole
    // and keyed `/app`. When the class moves, the same config matches
    // nothing, and the failed capture is keyed on the selector instead.
    config({ urls: [{ name: "App", url: APP, rootSelector: "body.app" }] });
    expect((await runCli(["snapshot", "-o", "base.json", "-q"])).code).toBe(0);
    expect((await runCli(["snapshot", "--update-baseline", "-q"])).code).toBe(
      0,
    );
    appBodyClass = "moved";
    expect((await runCli(["snapshot", "-o", "pr.json", "-q"])).code).toBe(2);
    const ids = (file: string) =>
      readArtifact(file).pages.map((page) => page.id);
    expect(ids("base.json")).toEqual(["/app"]);
    expect(ids("pr.json")).toEqual(["/app#⟨body.app⟩"]);

    const shown = await runCli(["diff", "base.json", "pr.json"]);
    expect(shown.stderr).not.toContain("different root");
    expect(shown.stderr).not.toContain("captured different routes");
    // The entries accepted on the page are not stale: nothing was read there.
    const gated = await runCli([
      "diff",
      "base.json",
      "pr.json",
      "--baseline",
      ".a11y-baseline.json",
    ]);
    expect(gated.stderr).not.toContain("no longer match");
    const json = JSON.parse(
      (await runCli(["diff", "base.json", "pr.json", "--format", "json", "-q"]))
        .stdout,
    ) as {
      pages: { status: string; note?: string }[];
      summary: { new: number; removed: number };
      notes: string[];
    };
    expect(json.pages.map((page) => page.status)).toEqual(["incomparable"]);
    expect(json.pages[0]!.note).toContain(
      'no element matches rootSelector "body.app" on the page',
    );
    expect(json.summary.removed).toBe(0);
    expect(json.summary.new).toBe(0);
    expect(json.notes).toEqual([]);
  });

  it("audit names a failing root by where it was set", async () => {
    config({ urls: [{ name: "gone", url: PAGE, rootSelector: "#gone" }] });
    const fromConfig = await runCli(["audit", "-q"]);
    expect(fromConfig.code).toBe(2);
    expect(fromConfig.stderr).toContain(
      'no element matches rootSelector "#gone" on the page',
    );
    expect(fromConfig.stderr).toContain('"rootSelector", or "defaults.root"');
    // A typed --root replaces the entry's, and is named as typed.
    const typed = await runCli(["audit", "--root", "#typed", "-q"]);
    expect(typed.code).toBe(2);
    expect(typed.stderr).toContain(
      'no element matches --root "#typed" on the page',
    );
    expect(typed.stderr).not.toContain("rootSelector");
  });

  it("A11Y_PAGES carries a page's rootSelector, as a config entry does", async () => {
    const env = {
      A11Y_PAGES: JSON.stringify([
        { name: "Shop", url: SHOP, rootSelector: "main" },
      ]),
    };
    const audit = JSON.parse(
      (await runCli(["audit", "--format", "json", "-q"], env)).stdout,
    ) as JsonReport;
    expect(audit.pages[0].root).toBe("main");
    expect(audit.pages[0].findings.map((f) => f.rule)).toEqual([
      "heading-order",
    ]);
    await runCli(["snapshot", "-o", "out.json", "-q"], env);
    const [stored] = readArtifact("out.json").pages;
    expect(stored.root).toBe("main");
    expect(stored.id).toBe("/shop#⟨main⟩");

    const bad = await runCli(["audit", "-q"], {
      A11Y_PAGES: JSON.stringify([
        { name: "Shop", url: SHOP, rootSelector: 5 },
      ]),
    });
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain(
      "A11Y_PAGES[0].rootSelector must be a non-empty string",
    );
  });

  it("the CI formats say which root a page was read at", async () => {
    config({
      urls: [
        { name: "Shop main", url: SHOP, rootSelector: "main" },
        { name: "Shop whole", url: `${SHOP}?all=1` },
      ],
    });
    const jsonl = (await runCli(["snapshot", "--format", "jsonl", "-q"])).stdout
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as { page: string; root?: string });
    expect(jsonl.find((l) => l.page === "Shop main")?.root).toBe("main");
    for (const line of jsonl.filter((l) => l.page === "Shop whole")) {
      expect(line).not.toHaveProperty("root");
    }
    const junit = await runCli(["snapshot", "--format", "junit", "-q"]);
    expect(junit.stdout).toContain('<testsuite name="Shop main (root: main)"');
    expect(junit.stdout).toContain('<testsuite name="Shop whole"');
    const sarif = await runCli(["snapshot", "--format", "sarif", "-q"]);
    expect(sarif.stdout).toContain("[page: Shop main (root: main), ");
    expect(sarif.stdout).toContain("[page: Shop whole, ");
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

  it("without an explicit id, a re-scoped page is a different page to diff, and diff says why", async () => {
    // What adding a `rootSelector` to a route does to the next diff against
    // the old baseline: `/shop` and `/shop#⟨main⟩` don't join.
    config({ urls: [{ name: "Shop", url: SHOP }] });
    await runCli(["snapshot", "-o", "base.json", "-q"]);
    config({ urls: [{ name: "Shop", url: SHOP, rootSelector: "main" }] });
    await runCli(["snapshot", "-o", "pr.json", "-q"]);
    const pretty = await runCli(["diff", "base.json", "pr.json"]);
    expect(pretty.stderr).toContain(
      "warning: a page was captured at a different root on each side, so the two captures are compared as different pages: Shop (body → main).",
    );
    // The routes are the same one: "different routes" would send the reader
    // to the wrong field of the config.
    expect(pretty.stderr).not.toContain("captured different routes");
    const json = JSON.parse(
      (await runCli(["diff", "base.json", "pr.json", "--format", "json", "-q"]))
        .stdout,
    ) as { pages: { status: string }[]; notes: string[] };
    expect(json.pages.map((p) => p.status).sort()).toEqual([
      "added",
      "removed",
    ]);
    expect(json.notes).toHaveLength(1);
    expect(json.notes[0]).toContain("Shop (body → main)");
    expect(json.notes[0]).toContain("removed");
  });
});
