import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Finding } from "@real-a11y-dev/audit";
import { fingerprintFindings } from "@real-a11y-dev/snapshot";
import { afterEach, describe, expect, it, vi } from "vitest";

import { appendStepSummary, emitAnnotations } from "./annotations.js";
import { colorEnabled, palette } from "./color.js";
import { renderJson, summarize, type PageReport } from "./json.js";
import { renderPretty } from "./pretty.js";

const findings: Finding[] = [
  {
    rule: "no-unlabeled-interactive",
    severity: "error",
    message: "Unlabeled interactive element: button <button>",
    role: "button",
    tagName: "button",
    locator: "body > main > button",
    context: "in <main>",
  },
  {
    rule: "no-unlabeled-interactive",
    severity: "error",
    message: "Unlabeled interactive element: button <button>",
    role: "button",
    tagName: "button",
    locator: "body > main > button:nth-of-type(2)",
    context: "in <main>",
  },
  {
    rule: "image-alt",
    severity: "warning",
    message: "Image has no accessible name: <img> — add alt text.",
    role: "img",
    tagName: "img",
    locator: "img",
  },
];

const page = (over: Partial<PageReport> = {}): PageReport => ({
  name: "https://example.com/",
  url: "https://example.com/",
  findings: fingerprintFindings("https://example.com/", findings),
  ...over,
});

describe("renderPretty", () => {
  it("groups findings, errors first, summary LAST", () => {
    expect(renderPretty([page()], { color: false })).toMatchInlineSnapshot(`
      "  [error] no-unlabeled-interactive: Unlabeled interactive element: button <button> (×2)
            body > main > button  in <main>
            body > main > button:nth-of-type(2)  in <main>
        [warning] image-alt: Image has no accessible name: <img> — add alt text.
            img

      3 issues — 2 error(s), 1 warning(s)
      "
    `);
  });

  it("renders a clean run as the fixed no-issues line", () => {
    expect(renderPretty([page({ findings: [] })], { color: false })).toBe(
      "No accessibility issues found.\n",
    );
  });

  it("names the root of a page read at one, before its issues", () => {
    const out = renderPretty([page({ root: "main" })], { color: false });
    expect(out.split("\n")[0]).toBe("  Root: main");
    expect(out).toContain("[error] no-unlabeled-interactive");
    // A whole-page report carries no such line.
    expect(renderPretty([page()], { color: false })).not.toContain("Root:");
  });

  it("a scoped page with no issues says which element has none", () => {
    // "No accessibility issues found." alone would read as the page's.
    const out = renderPretty([page({ root: "#app", findings: [] })], {
      color: false,
    });
    expect(out).toBe("  Root: #app\n\nNo accessibility issues found.\n");
  });

  it("keeps a root on one line, with no control characters", () => {
    const out = renderPretty(
      [page({ root: "main\n  [error] forged: line\u001b[2J", findings: [] })],
      { color: false },
    );
    const rootLines = out.split("\n").filter((l) => l.includes("Root:"));
    expect(rootLines).toHaveLength(1);
    expect(out).not.toContain("\u001b");
    expect(out).not.toMatch(/^ {2}\[error\] forged/m);
  });

  it("says what a page left out, after its root, a selector that matched nothing too", () => {
    const out = renderPretty(
      [
        page({
          root: "#app",
          exclude: [
            { selector: "#dev-overlay", elements: 1 },
            { selector: ".chat\n  [error] forged", elements: 0 },
          ],
          findings: [],
        }),
      ],
      { color: false },
    );
    expect(out).toBe(
      "  Root: #app\n" +
        "  Excluded: #dev-overlay (1 element)\n" +
        "  Excluded: .chat   [error] forged (0 elements)\n" +
        "\nNo accessibility issues found.\n",
    );
  });

  it("renders page errors and keeps other pages reporting", () => {
    const out = renderPretty(
      [page(), page({ name: "b", findings: [], error: "could not open b" })],
      { color: false },
    );
    expect(out).toContain("== https://example.com/");
    expect(out).toContain("[error] page failed: could not open b");
    expect(out.trimEnd().split("\n").at(-1)).toMatch(
      /^3 issues .* · 1 page\(s\) failed to load$/,
    );
  });

  it("a failed page NEVER reads as a clean bill of health", () => {
    const out = renderPretty(
      [page({ findings: [], error: "could not open" })],
      { color: false },
    );
    expect(out).not.toContain("No accessibility issues found.");
    expect(out.trimEnd().split("\n").at(-1)).toBe(
      "1 page(s) failed to load — nothing was audited",
    );
  });

  it("conveys severity by text tag even with color on", () => {
    const out = renderPretty([page()], { color: true });
    expect(out).toContain("[error]");
    expect(out).toContain("[warning]");
  });

  describe("the summary line", () => {
    const lastLine = (out: string): string | undefined =>
      out.trimEnd().split("\n").at(-1);
    const warningOnly = fingerprintFindings(
      "https://example.com/",
      findings.slice(2),
    );

    it("says 'issue' for exactly one finding", () => {
      const out = renderPretty([page({ findings: warningOnly })], {
        color: false,
      });
      expect(lastLine(out)).toBe("1 issue — 0 error(s), 1 warning(s)");
    });

    it("is bold red when there is an error", () => {
      const c = palette(true);
      expect(lastLine(renderPretty([page()], { color: true }))).toBe(
        c.bold(c.red("3 issues — 2 error(s), 1 warning(s)")),
      );
    });

    it("is bold yellow when there are only warnings", () => {
      const c = palette(true);
      const out = renderPretty([page({ findings: warningOnly })], {
        color: true,
      });
      expect(lastLine(out)).toBe(
        c.bold(c.yellow("1 issue — 0 error(s), 1 warning(s)")),
      );
    });

    it("is bold red when a page failed, even with only warnings", () => {
      const c = palette(true);
      const out = renderPretty(
        [
          page({ findings: warningOnly }),
          page({ name: "b", findings: [], error: "could not open b" }),
        ],
        { color: true },
      );
      expect(lastLine(out)).toBe(
        c.bold(
          c.red(
            "1 issue — 0 error(s), 1 warning(s) · 1 page(s) failed to load",
          ),
        ),
      );
    });

    it("follows a blank line after per-page output, and is plain when clean", () => {
      const out = renderPretty(
        [page({ findings: [] }), page({ name: "b", findings: [] })],
        { color: true },
      );
      const c = palette(true);
      expect(out).toBe(
        [
          c.bold("== https://example.com/"),
          `  ${c.dim("no issues")}`,
          "",
          c.bold("== b"),
          `  ${c.dim("no issues")}`,
          "",
          "No accessibility issues found.",
          "",
        ].join("\n"),
      );
    });
  });
});

describe("renderJson", () => {
  it("emits the stable envelope with fingerprints", () => {
    const parsed = JSON.parse(renderJson("audit", [page()])) as {
      schemaVersion: number;
      command: string;
      summary: { total: number; errors: number; warnings: number };
      pages: {
        summary: { total: number };
        findings: { fingerprint: string; id: unknown[] }[];
      }[];
    };
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.command).toBe("audit");
    expect(parsed.summary).toEqual({ total: 3, errors: 2, warnings: 1 });
    expect(parsed.pages[0].findings[0].fingerprint).toMatch(/^v1:/);
    expect(Array.isArray(parsed.pages[0].findings[0].id)).toBe(true);
  });

  it("carries what a page left out, and nothing for one that left nothing out", () => {
    const exclude = [{ selector: "#dev-overlay", elements: 0 }];
    const { pages } = JSON.parse(
      renderJson("audit", [page({ exclude }), page()]),
    );
    expect(pages[0].exclude).toEqual(exclude);
    expect(pages[1]).not.toHaveProperty("exclude");
  });

  it("carries a scoped page's root, and nothing for the whole document", () => {
    const [scoped, whole] = (
      JSON.parse(renderJson("audit", [page({ root: "main" }), page()])) as {
        pages: Record<string, unknown>[];
      }
    ).pages;
    expect(scoped.root).toBe("main");
    // After `url`, where a reader looks for what was read.
    expect(Object.keys(scoped).slice(0, 3)).toEqual(["name", "url", "root"]);
    expect(whole).not.toHaveProperty("root");
  });

  it("summarize counts severities", () => {
    expect(summarize(findings)).toEqual({ total: 3, errors: 2, warnings: 1 });
  });
});

describe("emitAnnotations", () => {
  it("groups one annotation per severity+rule and escapes newlines", () => {
    const evil: Finding = {
      rule: "dialog-labeled",
      severity: "error",
      message: "line1\n::error ::forged",
      role: "dialog",
      tagName: "div",
    };
    const lines: string[] = [];
    emitAnnotations(
      [page({ findings: fingerprintFindings("p", [...findings, evil]) })],
      (l) => lines.push(l),
    );
    expect(lines).toHaveLength(3);
    const forged = lines.find((l) => l.includes("dialog-labeled"))!;
    expect(forged).toContain("%0A");
    expect(forged.split("\n").filter(Boolean)).toHaveLength(1);
    expect(lines.every((l) => /^::(error|warning) title=/.test(l))).toBe(true);
  });

  it("keeps distinct messages under one rule in separate, correctly-counted groups", () => {
    const headings: Finding[] = [
      {
        rule: "heading-order",
        severity: "warning",
        message: "Missing <h1>: every document should have one.",
      },
      {
        rule: "heading-order",
        severity: "warning",
        message: 'Heading level skipped: "A" is h4 but the previous was h2.',
        name: "A",
      },
      {
        rule: "heading-order",
        severity: "warning",
        message: 'Heading level skipped: "B" is h4 but the previous was h2.',
        name: "B",
      },
    ];
    const lines: string[] = [];
    emitAnnotations(
      [page({ findings: fingerprintFindings("p", headings) })],
      (l) => lines.push(l),
    );
    expect(lines).toHaveLength(3);
    expect(lines.filter((l) => l.includes("1 ×"))).toHaveLength(3);
    expect(lines.some((l) => l.includes("3 ×"))).toBe(false);
  });

  it("annotates failed pages", () => {
    const lines: string[] = [];
    emitAnnotations([page({ findings: [], error: "could not open" })], (l) =>
      lines.push(l),
    );
    expect(lines[0]).toMatch(/^::error title=real-a11y::/);
  });

  it("names the root a scoped page was read at", () => {
    // An annotation is one line with nowhere else to say it: without the
    // root, a finding count for `main` reads as the page's.
    const scoped: string[] = [];
    emitAnnotations([page({ name: "Shop", root: "main" })], (l) =>
      scoped.push(l),
    );
    expect(scoped.length).toBeGreaterThan(0);
    for (const line of scoped) expect(line).toContain("Shop (root: main) — ");

    const whole: string[] = [];
    emitAnnotations([page({ name: "Shop" })], (l) => whole.push(l));
    for (const line of whole) {
      expect(line).toContain("Shop — ");
      expect(line).not.toContain("root:");
    }
  });

  it("names what the page left out, beside its root", () => {
    const lines: string[] = [];
    const exclude = [
      { selector: "#dev-overlay", elements: 1 },
      { selector: ".chat", elements: 0 },
    ];
    emitAnnotations(
      [
        page({ name: "Shop", exclude }),
        page({ name: "Cart", root: "main", exclude }),
      ],
      (l) => lines.push(l),
    );
    const shown = lines.join("");
    expect(shown).toContain("Shop (excluded: #dev-overlay, .chat) — ");
    expect(shown).toContain(
      "Cart (root: main; excluded: #dev-overlay, .chat) — ",
    );
  });

  it("keeps a root on the annotation's one line", () => {
    const lines: string[] = [];
    emitAnnotations(
      [page({ name: "Shop", root: "main\n::error ::forged" })],
      (l) => lines.push(l),
    );
    for (const line of lines) {
      expect(line.split("\n").filter(Boolean)).toHaveLength(1);
    }
  });
});

describe("appendStepSummary", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("writes one line per severity+rule+message group with sample locators", () => {
    const dir = mkdtempSync(join(tmpdir(), "real-a11y-summary-"));
    const file = join(dir, "summary.md");
    try {
      vi.stubEnv("GITHUB_STEP_SUMMARY", file);
      appendStepSummary("audit", [
        page({ findings: fingerprintFindings("p", findings) }),
      ]);
      const body = readFileSync(file, "utf8");
      expect(body).toContain("### real-a11y audit");
      expect(body).toContain("3 issue(s): 2 error(s), 1 warning(s)");
      expect(body).toContain(
        "[error] no-unlabeled-interactive: 2 × Unlabeled interactive element: button <button> — body > main > button, body > main > button:nth-of-type(2)",
      );
      expect(body).toContain(
        "[warning] image-alt: 1 × Image has no accessible name: <img> — add alt text. — img",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names the root beside a scoped page's count, and not beside a whole page's", () => {
    // One URL read at two roots is two lines here, and "0 issue(s)" for a
    // root is not the page being clean.
    const dir = mkdtempSync(join(tmpdir(), "real-a11y-summary-"));
    const file = join(dir, "summary.md");
    try {
      vi.stubEnv("GITHUB_STEP_SUMMARY", file);
      appendStepSummary("audit", [
        page({ name: "Shop", root: "main", findings: [] }),
        page({ name: "Shop", findings: [] }),
        page({ name: "Broken", root: "#app", findings: [], error: "no" }),
      ]);
      const body = readFileSync(file, "utf8");
      expect(body).toContain("Shop (root: main) — 0 issue(s)");
      expect(body).toContain("Shop — 0 issue(s)");
      expect(body).toContain("Broken (root: #app)\nfailed: no");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("colorEnabled", () => {
  afterEach(() => vi.unstubAllEnvs());

  const tty = { isTTY: true };
  const pipe = { isTTY: false };

  it("follows FORCE_COLOR > NO_COLOR > TTY/GITHUB_ACTIONS", () => {
    vi.stubEnv("FORCE_COLOR", "1");
    vi.stubEnv("NO_COLOR", "1");
    expect(colorEnabled(pipe)).toBe(true);

    vi.unstubAllEnvs();
    vi.stubEnv("NO_COLOR", "1");
    vi.stubEnv("GITHUB_ACTIONS", "true");
    expect(colorEnabled(tty)).toBe(false);

    vi.unstubAllEnvs();
    vi.stubEnv("FORCE_COLOR", "");
    vi.stubEnv("NO_COLOR", "");
    vi.stubEnv("GITHUB_ACTIONS", "");
    expect(colorEnabled(tty)).toBe(true);
    expect(colorEnabled(pipe)).toBe(false);

    vi.stubEnv("GITHUB_ACTIONS", "true");
    expect(colorEnabled(pipe)).toBe(true);
  });
});

describe("a check the audit skipped", () => {
  const skipped = [
    {
      rule: "heading-order" as const,
      message:
        "Not checked: Missing <h1> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.",
    },
  ];

  it("pretty: a Skipped line under the page, never counted", () => {
    expect(
      renderPretty([page({ findings: [], skipped })], { color: false }),
    ).toBe(
      `  Skipped: ${skipped[0].message}\n\nNo accessibility issues found.\n`,
    );
    // Among several pages, under that page's own heading.
    const multi = renderPretty(
      [page({ findings: [], skipped }), page({ name: "b", findings: [] })],
      { color: false },
    );
    expect(multi).toContain(
      `  no issues\n  Skipped: ${skipped[0].message}\n\n== b`,
    );
  });

  it("json: a skipped array on the page only when there is one, outside the summary", () => {
    const parsed = JSON.parse(
      renderJson("audit", [page({ findings: [], skipped }), page()]),
    );
    expect(parsed.pages[0].skipped).toEqual(skipped);
    expect(parsed.pages[0].summary.total).toBe(0);
    expect(parsed.pages[1]).not.toHaveProperty("skipped");
  });

  it("annotations: a ::notice, never ::error or ::warning", () => {
    const lines: string[] = [];
    emitAnnotations([page({ findings: [], skipped })], (l) => lines.push(l));
    expect(lines).toEqual([
      `::notice title=heading-order::https://example.com/ — ${skipped[0].message}\n`,
    ]);
  });
});
