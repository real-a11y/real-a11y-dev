import type { Finding } from "@real-a11y-dev/audit";

import {
  buildArtifact,
  diffArtifacts,
  fingerprintFindings,
  pageIdOf,
  type SnapshotArtifact,
  type SnapshotPage,
} from "@real-a11y-dev/snapshot";
import { describe, expect, it } from "vitest";

import {
  renderDiffJson,
  renderDiffMarkdown,
  renderDiffPretty,
} from "./diff.js";

const button: Finding = {
  rule: "no-unlabeled-interactive",
  severity: "error",
  message: "Unlabeled interactive element: button <button>",
  role: "button",
  tagName: "button",
  locator: "#save",
  context: "in <main>",
};

function page(
  name: string,
  findings: Finding[],
  views: Partial<Pick<SnapshotPage, "tree" | "outline" | "tabs">> = {},
): SnapshotPage {
  // Identity comes from the URL, exactly as production does it — a fixture that
  // hardcoded an id could drift from `pageIdOf` without anything noticing.
  const url = `http://x/${name}`;
  const id = pageIdOf(url) ?? name;
  return {
    id,
    name,
    url,
    root: "body",
    status: "ok",
    findings: fingerprintFindings(id, findings),
    tree: "main",
    outline: "",
    tabs: "",
    ...views,
  };
}

// Base clean, PR has one new finding.
const result = diffArtifacts(
  buildArtifact([page("Home", [])], { toolName: "cli", toolVersion: "0" }),
  buildArtifact([page("Home", [button])], {
    toolName: "cli",
    toolVersion: "0",
  }),
);

// One heading demotion + one added tab stop — structural drift, no findings.
const structural = diffArtifacts(
  buildArtifact(
    [
      page("Docs", [], {
        tree: 'main\n  heading "Setup" (level 2)',
        outline: "h2 Setup",
        tabs: '01. link "Home"',
      }),
    ],
    { toolName: "cli", toolVersion: "0" },
  ),
  buildArtifact(
    [
      page("Docs", [], {
        tree: 'main\n  heading "Setup" (level 3)\n  link "Skip"',
        outline: "h3 Setup",
        tabs: '01. link "Skip"\n02. link "Home"',
      }),
    ],
    { toolName: "cli", toolVersion: "0" },
  ),
);

// A pure tab reorder: EMPTY view diffs, but a structural statement.
const reorderOnly = diffArtifacts(
  buildArtifact([page("Docs", [], { tabs: '01. link "A"\n02. link "B"' })], {
    toolName: "cli",
    toolVersion: "0",
  }),
  buildArtifact([page("Docs", [], { tabs: '01. link "B"\n02. link "A"' })], {
    toolName: "cli",
    toolVersion: "0",
  }),
);

describe("renderDiffPretty", () => {
  it("shows NEW findings and puts the summary on the last line", () => {
    const out = renderDiffPretty(result, { color: false });
    expect(out).toContain("+ new [error] no-unlabeled-interactive");
    expect(out).toContain("#save");
    expect(out.trimEnd().split("\n").at(-1)).toBe(
      "findings: 1 new · 0 changed · 0 fixed",
    );
  });

  it("never conveys via color alone (text tags present with color on)", () => {
    const out = renderDiffPretty(result, { color: true });
    expect(out).toContain("+ new [error]");
  });

  it("is neutral by default: the unified diff, no statements, an --explain hint", () => {
    const out = renderDiffPretty(structural, { color: false });
    expect(out).toContain("== Docs");
    expect(out).toContain('heading "Setup" (level 3)'); // a + line in the diff
    expect(out).not.toContain("Heading level changed"); // no statement
    expect(out).toContain(
      "Run with --explain for a plain-language structural summary.",
    );
  });

  it("--explain adds the plain-language statements (and drops the hint)", () => {
    const out = renderDiffPretty(structural, { color: false, explain: true });
    expect(out).toContain('· Heading level changed: "Setup" h2 → h3');
    expect(out).toContain(
      '· Keyboard tab stop added: link "Skip" (now stop 1 of 2)',
    );
    expect(out).not.toContain("Run with --explain");
  });

  it("a reorder shows in both modes (unified diff catches it); --explain names it", () => {
    // The unified diff of the numbered tabs sees the reorder (the multiset
    // didn't), so the page is no longer invisible in neutral mode.
    const neutral = renderDiffPretty(reorderOnly, { color: false });
    expect(neutral).toContain("== Docs");
    expect(neutral).toContain("Run with --explain");
    const explained = renderDiffPretty(reorderOnly, {
      color: false,
      explain: true,
    });
    expect(explained).toContain("== Docs");
    expect(explained).toContain("Keyboard tab order changed");
  });

  it("caps with --max-lines and --max-pages", () => {
    const capped = renderDiffPretty(structural, {
      color: false,
      maxLines: 2,
    });
    expect(capped).toMatch(/… \d+ more diff line/);
  });
});

describe("only-filters (--findings-only / --views-only)", () => {
  // One page with BOTH a new finding and a structural change — each filter
  // must isolate its half.
  const both = diffArtifacts(
    buildArtifact([page("Home", [], { tree: "main" })], {
      toolName: "cli",
      toolVersion: "0",
    }),
    buildArtifact([page("Home", [button], { tree: 'main\n  link "Skip"' })], {
      toolName: "cli",
      toolVersion: "0",
    }),
  );

  it("pretty --findings-only: findings, no unified diff, no --explain hint", () => {
    const out = renderDiffPretty(both, { color: false, only: "findings" });
    expect(out).toContain("+ new [error] no-unlabeled-interactive");
    expect(out).not.toContain("@@"); // no hunks
    expect(out).not.toContain("Run with --explain");
    expect(out).toContain("findings: 1 new"); // summary always
  });

  it("pretty --views-only: unified diff, no finding entries, summary kept (explains the exit code)", () => {
    const out = renderDiffPretty(both, { color: false, only: "views" });
    expect(out).not.toContain("+ new [error]");
    expect(out).toContain("@@");
    expect(out).toContain('+  link "Skip"');
    // The one-line findings summary stays — a --views-only CI run can exit 1
    // and the output must say why.
    expect(out).toContain("findings: 1 new · 0 changed · 0 fixed");
  });

  it("pretty filters page RELEVANCE too: a views-only-changed page vanishes under --findings-only", () => {
    const out = renderDiffPretty(structural, {
      color: false,
      only: "findings",
    });
    expect(out).not.toContain("== Docs"); // page had no finding changes
  });

  it("--explain is inert under --findings-only (like --max-lines: nothing left to modify)", () => {
    // The filter removes the whole structure axis, so its modifiers have
    // nothing to apply to — no statements, no hint, and no error. This is
    // what lets a config `defaults: { explain: true }` coexist with an
    // explicit --findings-only.
    const out = renderDiffPretty(both, {
      color: false,
      only: "findings",
      explain: true,
    });
    expect(out).toContain("+ new [error]");
    expect(out).not.toContain("structure changed (advisory):");
    expect(out).not.toContain("Run with --explain");
  });

  it("json --findings-only omits views/structural, keeps new + structuralDiff + summary", () => {
    const parsed = JSON.parse(renderDiffJson(both, "findings")) as {
      summary: { new: number };
      pages: Record<string, unknown>[];
    };
    expect(parsed.summary.new).toBe(1);
    expect(parsed.pages[0]).toHaveProperty("new");
    expect(parsed.pages[0]).not.toHaveProperty("views");
    expect(parsed.pages[0]).not.toHaveProperty("structural");
    expect(parsed.pages[0]).toHaveProperty("structuralDiff", true);
  });

  it("json --views-only omits the finding arrays, keeps views/structural + summary", () => {
    const parsed = JSON.parse(renderDiffJson(both, "views")) as {
      summary: { new: number };
      pages: Record<string, unknown>[];
    };
    expect(parsed.summary.new).toBe(1); // headline stays
    expect(parsed.pages[0]).not.toHaveProperty("new");
    expect(parsed.pages[0]).not.toHaveProperty("changed");
    expect(parsed.pages[0]).not.toHaveProperty("removed");
    expect(parsed.pages[0]).toHaveProperty("views");
    expect(parsed.pages[0]).toHaveProperty("structural");
  });

  it("md --findings-only: bullets without the diff fence or structure hint; both header axes stay", () => {
    const out = renderDiffMarkdown(both, { only: "findings" });
    expect(out).toContain("**Findings** (gate CI): 1 new");
    expect(out).toContain("**Structure** (advisory):"); // headline always
    expect(out).toMatch(/\*\*new\*\* `no-unlabeled-interactive`/);
    expect(out).not.toContain("```diff");
    expect(out).not.toContain("Run with `--explain`");
  });

  it("md --views-only: the diff fence without finding bullets", () => {
    const out = renderDiffMarkdown(both, { only: "views" });
    expect(out).toContain("```diff");
    expect(out).not.toMatch(/\*\*new\*\* `/);
    expect(out).toContain("**Findings** (gate CI): 1 new"); // headline always
  });

  it("incomparable pages show under either filter (an errored side matters to both axes)", () => {
    const broken = diffArtifacts(
      buildArtifact([page("Home", [])], { toolName: "c", toolVersion: "0" }),
      buildArtifact([{ ...page("Home", []), status: "error", error: "boom" }], {
        toolName: "c",
        toolVersion: "0",
      }),
    );
    for (const only of ["findings", "views"] as const) {
      const out = renderDiffPretty(broken, { color: false, only });
      expect(out).toContain("incomparable");
    }
  });
});

describe("renderDiffJson", () => {
  it("emits a stable envelope with new/changed/removed per page", () => {
    const parsed = JSON.parse(renderDiffJson(result)) as {
      schemaVersion: number;
      command: string;
      summary: { new: number };
      pages: { name: string; new: unknown[]; views: unknown }[];
    };
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.command).toBe("diff");
    expect(parsed.summary.new).toBe(1);
    expect(parsed.pages[0].new).toHaveLength(1);
  });

  it("carries pages[].structural additively — schemaVersion stays 1", () => {
    const parsed = JSON.parse(renderDiffJson(structural)) as {
      schemaVersion: number;
      pages: {
        views: { tree: { added: string[] } };
        structural: { kind: string; message: string }[];
      }[];
    };
    expect(parsed.schemaVersion).toBe(1);
    // `views` is untouched — the workflow reads it defensively; a rename
    // would silently drop the structural section from PR comments.
    expect(parsed.pages[0].views.tree.added).toEqual([
      'heading "Setup" (level 3)',
      'link "Skip"',
    ]);
    expect(parsed.pages[0].structural.map((s) => s.kind)).toEqual([
      "heading-level-changed",
      "focus-stop-added",
    ]);
    // Clean pages carry an empty array, not a missing key.
    const clean = diffArtifacts(
      buildArtifact([page("Home", [])], { toolName: "c", toolVersion: "0" }),
      buildArtifact([page("Home", [])], { toolName: "c", toolVersion: "0" }),
    );
    const cleanParsed = JSON.parse(renderDiffJson(clean)) as {
      pages: { structural: unknown[] }[];
    };
    expect(cleanParsed.pages[0].structural).toEqual([]);
  });

  it("is deterministic — double render is byte-equal", () => {
    expect(renderDiffJson(structural)).toBe(renderDiffJson(structural));
  });

  it("adds structuralDiff — true for a pure tree reorder that statements miss", () => {
    // Two landmarks swap order: the multiset diff is empty and there's no
    // tree-reorder statement pass, so `structural` is []. But the unified diff
    // catches it — structuralDiff is the honest per-page "structure changed".
    const reorder = diffArtifacts(
      buildArtifact(
        [
          page("Home", [], {
            tree: 'main\n  navigation "A"\n  navigation "B"',
          }),
        ],
        { toolName: "c", toolVersion: "0" },
      ),
      buildArtifact(
        [
          page("Home", [], {
            tree: 'main\n  navigation "B"\n  navigation "A"',
          }),
        ],
        { toolName: "c", toolVersion: "0" },
      ),
    );
    const parsed = JSON.parse(renderDiffJson(reorder)) as {
      pages: { structural: unknown[]; structuralDiff: boolean }[];
    };
    expect(parsed.pages[0].structural).toEqual([]);
    expect(parsed.pages[0].structuralDiff).toBe(true);
    // A genuinely clean page reports structuralDiff: false.
    const clean = diffArtifacts(
      buildArtifact([page("Home", [])], { toolName: "c", toolVersion: "0" }),
      buildArtifact([page("Home", [])], { toolName: "c", toolVersion: "0" }),
    );
    expect(
      (
        JSON.parse(renderDiffJson(clean)) as {
          pages: { structuralDiff: boolean }[];
        }
      ).pages[0].structuralDiff,
    ).toBe(false);
  });
});

describe("renderDiffMarkdown", () => {
  it("renders a PR-comment-ready summary", () => {
    const out = renderDiffMarkdown(result);
    expect(out.split("\n")[0]).toBe("### Accessibility diff");
    expect(out).toContain(
      "**Findings** (gate CI): 1 new · 0 changed · 0 fixed",
    );
    expect(out).toMatch(/\*\*new\*\* `no-unlabeled-interactive`/);
  });

  it("lists new, changed and fixed findings as bullets under the page", () => {
    const gone: Finding = { ...button, rule: "image-alt", locator: "#gone" };
    const worse: Finding = { ...button, rule: "dialog-labeled", locator: "#w" };
    const out = renderDiffMarkdown(
      diffArtifacts(
        buildArtifact([page("Home", [gone, worse])], {
          toolName: "c",
          toolVersion: "0",
        }),
        buildArtifact(
          [page("Home", [{ ...worse, severity: "warning" }, button])],
          { toolName: "c", toolVersion: "0" },
        ),
      ),
    );
    const bullets = out.split("\n").filter((l) => l.startsWith("- "));
    expect(bullets).toMatchInlineSnapshot(`
      [
        "- ❌ **new** \`no-unlabeled-interactive\`: Unlabeled interactive element: button <button>",
        "- 🔁 **changed** \`dialog-labeled\`: severity error → warning",
        "- ✅ **fixed** \`image-alt\`: Unlabeled interactive element: button <button>",
      ]
    `);
  });

  it("says so when nothing changed", () => {
    const clean = diffArtifacts(
      buildArtifact([page("Home", [])], { toolName: "c", toolVersion: "0" }),
      buildArtifact([page("Home", [])], { toolName: "c", toolVersion: "0" }),
    );
    const out = renderDiffMarkdown(clean);
    // Both axes are reported, each labeled — findings gate, structure is advisory.
    expect(out).toContain(
      "**Findings** (gate CI): 0 new · 0 changed · 0 fixed — none changed",
    );
    expect(out).toContain("**Structure** (advisory): unchanged");
  });

  it("is neutral by default: the unified diff, no statements, header names the drift", () => {
    const out = renderDiffMarkdown(structural);
    // Findings and structure are separate labeled lines, so an all-zero findings
    // triplet next to a structure change no longer reads as a contradiction.
    expect(out.split("\n")[0]).toBe("### Accessibility diff");
    expect(out).toContain(
      "**Findings** (gate CI): 0 new · 0 changed · 0 fixed — none changed",
    );
    expect(out).toContain(
      "**Structure** (advisory): changed on 1 page — new or reordered headings, landmarks, or tab stops",
    );
    expect(out).toContain("#### Docs");
    // No per-page structural statements section in neutral mode.
    expect(out).not.toContain("never blocks merge");
    expect(out).not.toContain("Heading level changed");
    expect(out).toContain("_tree_");
    expect(out).toContain("```diff");
    expect(out).toContain("@@");
    expect(out).toContain('-  heading "Setup" (level 2)'); // tag + indented text
    expect(out).toContain('+  heading "Setup" (level 3)');
    expect(out).not.toContain("<details>");
    expect(out).toContain(
      "_Run with `--explain` for a plain-language summary of the structural changes._",
    );
  });

  it("--explain: statements before the unified diff; header names the drift", () => {
    const out = renderDiffMarkdown(structural, { explain: true });
    expect(out.split("\n")[0]).toBe("### Accessibility diff");
    expect(out).toContain(
      "**Findings** (gate CI): 0 new · 0 changed · 0 fixed — none changed",
    );
    expect(out).toContain(
      "**Structure** (advisory): changed on 1 page — new or reordered headings, landmarks, or tab stops",
    );
    expect(out).toContain("**Structure (advisory — never blocks merge):**");
    expect(out).toContain('- Heading level changed: "Setup" h2 → h3');
    // Statements come BEFORE the unified diff.
    expect(out.indexOf("Heading level changed")).toBeLessThan(
      out.indexOf("```diff"),
    );
    expect(out).toContain('-  heading "Setup" (level 2)');
    expect(out).toContain(
      "_Structural notes are advisory and never fail the check; container/nesting moves are not tracked._",
    );
  });

  it("reports structure unchanged when nothing structural moved", () => {
    // `result` has a finding but identical tree/outline/tabs → no structural.
    const out = renderDiffMarkdown(result, { explain: true });
    expect(out).toContain(
      "**Findings** (gate CI): 1 new · 0 changed · 0 fixed",
    );
    expect(out).toContain("**Structure** (advisory): unchanged");
  });

  it("a reorder shows in both modes; --explain names it", () => {
    const neutral = renderDiffMarkdown(reorderOnly);
    expect(neutral).toContain("#### Docs"); // unified diff catches the reorder
    expect(neutral).toContain("```diff");
    const explained = renderDiffMarkdown(reorderOnly, { explain: true });
    expect(explained).toContain("Keyboard tab order changed");
  });

  it("lists changed routes and caps with --max-pages / --max-lines", () => {
    const two = diffArtifacts(
      buildArtifact(
        [page("A", [], { tree: "main" }), page("B", [], { tree: "main" })],
        { toolName: "c", toolVersion: "0" },
      ),
      buildArtifact(
        [
          page("A", [], { tree: 'main\n  link "x"' }),
          page("B", [], { tree: 'main\n  link "y"' }),
        ],
        { toolName: "c", toolVersion: "0" },
      ),
    );
    const out = renderDiffMarkdown(two, { maxPages: 1 });
    expect(out).toContain("**Pages with a11y changes (2):** `A`, `B`");
    expect(out).toContain("#### A");
    expect(out).not.toContain("#### B"); // capped; listed in the overflow note
    expect(out).toContain("and 1 more page with changes: `B`");
  });

  it("escapes hostile accessible names in --explain statements; the diff keeps them verbatim", () => {
    const hostile = diffArtifacts(
      buildArtifact([page("Home", [], { tree: "main" })], {
        toolName: "c",
        toolVersion: "0",
      }),
      buildArtifact(
        [
          page("Home", [], {
            tree: 'main\n  navigation "</details>**bold** `tick`"',
          }),
        ],
        { toolName: "c", toolVersion: "0" },
      ),
    );
    const out = renderDiffMarkdown(hostile, { explain: true });
    // The statement bullet must not leak raw HTML/markdown structure…
    const bullet = out.split("\n").find((l) => l.startsWith("- New landmark"));
    expect(bullet).toBeDefined();
    expect(bullet).not.toContain("</details>");
    expect(bullet).toContain("&lt;/details&gt;");
    expect(bullet).toContain("\\*\\*bold\\*\\*");
    // …while the unified diff keeps the line verbatim inside its fence.
    const diffLine = out
      .split("\n")
      .find((l) => l.startsWith("+") && l.includes("navigation"));
    expect(diffLine).toContain("</details>**bold**");
  });

  it("escapes hostile page names in the heading and route index", () => {
    // Page names come from config — a backtick or `<` must not break the
    // comment. Two changed pages so the route index renders.
    const hostile = diffArtifacts(
      buildArtifact(
        [
          page("a`b", [], { tree: "main" }),
          page("<img>", [], { tree: "main" }),
        ],
        { toolName: "c", toolVersion: "0" },
      ),
      buildArtifact(
        [
          page("a`b", [], { tree: 'main\n  link "x"' }),
          page("<img>", [], { tree: 'main\n  link "y"' }),
        ],
        { toolName: "c", toolVersion: "0" },
      ),
    );
    const out = renderDiffMarkdown(hostile);
    // Route index wraps names in a backtick-run-safe code span.
    expect(out).toContain("Pages with a11y changes (2):");
    expect(out).toContain("``a`b``"); // fenced past the embedded backtick
    // The `####` heading escapes `<` so it can't inject HTML.
    expect(out).toContain("#### &lt;img&gt;");
    expect(out).not.toContain("#### <img>");
  });
});

describe("the not-compared note says why the view was skipped", () => {
  /** A current snapshot: native, so it measures no tab order and says so. */
  const native = () =>
    buildArtifact([page("Home", [], { tabs: undefined })], {
      toolName: "cli",
      toolVersion: "0",
      views: ["tree", "outline"],
    });
  /** A DOM-era artifact: no `meta.views`, so it measured all three. */
  const domEra = () =>
    buildArtifact([page("Home", [], { tabs: 'link "Home"' })], {
      toolName: "cli",
      toolVersion: "0",
    });

  // Every diff of two current snapshots lands here: re-capturing changes
  // nothing, so the note must not advise it.
  const neither = diffArtifacts(native(), native());
  const onlyBase = diffArtifacts(domEra(), native());
  const onlyPr = diffArtifacts(native(), domEra());

  it("pretty: neither side measured tabs → points at the tabs command", () => {
    const out = renderDiffPretty(neither, { color: false });
    expect(out).toContain(
      "Not compared: the tabs view — 'real-a11y snapshot' doesn't capture tab " +
        "order, so neither side has one (check it with 'real-a11y tabs <url>').",
    );
    expect(out).not.toContain("re-capture");
  });

  it("pretty: one side measured tabs → names it and keeps the re-capture advice", () => {
    const base = renderDiffPretty(onlyBase, { color: false });
    expect(base).toContain(
      "Not compared: the tabs view — only the base snapshot measured it " +
        "(re-capture both sides with the same version so they measure the same views).",
    );
    expect(base).not.toContain("real-a11y tabs");
    expect(renderDiffPretty(onlyPr, { color: false })).toContain(
      "only the PR snapshot measured it",
    );
  });

  it("md: neither side measured tabs → commands as code spans, so `<url>` stays literal", () => {
    const out = renderDiffMarkdown(neither);
    expect(out).toContain(
      "_Not compared: the tabs view — `real-a11y snapshot` doesn't capture tab " +
        "order, so neither side has one (check it with `real-a11y tabs <url>`)._",
    );
    expect(out).not.toContain("re-capture");
  });

  it("md: one side measured tabs → keeps the re-capture advice", () => {
    const out = renderDiffMarkdown(onlyBase);
    expect(out).toContain(
      "_Not compared: the tabs view — only the base snapshot measured it " +
        "(re-capture both sides with the same version so they measure the same views)._",
    );
  });

  it("a non-tabs view neither side measured gets the generic reason", () => {
    const outlineless = () =>
      buildArtifact([page("Home", [], { tabs: undefined })], {
        toolName: "cli",
        toolVersion: "0",
        views: ["tree"],
      });
    const out = renderDiffPretty(diffArtifacts(outlineless(), outlineless()), {
      color: false,
    });
    expect(out).toContain(
      "Not compared: the outline view — neither snapshot measured it.",
    );
    // One line per view, each with its own reason.
    expect(out).toContain("Not compared: the tabs view — 'real-a11y snapshot'");
  });

  it("is absent when both sides measured every view, and under --findings-only", () => {
    expect(
      renderDiffPretty(diffArtifacts(domEra(), domEra()), { color: false }),
    ).not.toContain("Not compared");
    expect(
      renderDiffPretty(neither, { color: false, only: "findings" }),
    ).not.toContain("Not compared");
    expect(renderDiffMarkdown(neither, { only: "findings" })).not.toContain(
      "Not compared",
    );
  });
});

describe("mixed-pair notes ride the report", () => {
  const notes = ["Only the PR snapshot carries field values, so lines churn."];

  it("pretty prints them, markdown italicises them, json lists them", () => {
    expect(renderDiffPretty(result, { color: false, notes })).toContain(
      notes[0],
    );
    expect(renderDiffMarkdown(result, { notes })).toContain(`_${notes[0]}_`);
    const parsed = JSON.parse(renderDiffJson(result, undefined, notes)) as {
      notes: string[];
    };
    expect(parsed.notes).toEqual(notes);
  });

  it("a like-for-like pair carries none", () => {
    expect(renderDiffPretty(result, { color: false })).not.toContain(
      "Only the",
    );
    expect(renderDiffMarkdown(result)).not.toContain("Only the");
    const parsed = JSON.parse(renderDiffJson(result)) as { notes: string[] };
    expect(parsed.notes).toEqual([]);
  });

  it("escapes a note in markdown, as a page's heading is", () => {
    // The root-mismatch note names pages and their roots, which a diff reads
    // from an artifact file. Raw, a name could close the emphasis and open a
    // tag in a PR comment.
    const hostile = [
      "A page was captured at a different root on each side: " +
        "Home_ <img src=x> (body → #app > *).",
    ];
    const md = renderDiffMarkdown(result, { notes: hostile });
    expect(md).not.toContain("<img");
    expect(md).toContain("Home\\_ &lt;img src=x&gt; (body → \\#app &gt; \\*).");
  });
});

describe("a check one side skipped", () => {
  const missingH1: Finding = {
    rule: "heading-order",
    severity: "warning",
    message:
      "Missing <h1>: every document should have exactly one top-level heading.",
  };
  const skipped = diffArtifacts(
    buildArtifact([page("Orders", [missingH1])], {
      toolName: "t",
      toolVersion: "1",
    }),
    buildArtifact(
      [
        {
          ...page("Orders", []),
          skipped: [
            {
              rule: "heading-order",
              message: "Not checked: Missing <h1> — a modal dialog is open.",
            },
          ],
        },
      ],
      { toolName: "t", toolVersion: "1" },
    ),
  );
  const line =
    "not compared: Missing <h1> — the check was skipped on the PR (a modal dialog was open), so it reads as neither fixed nor new";

  it("pretty: listed as not compared, not fixed, and the count stays zero", () => {
    const out = renderDiffPretty(skipped, { color: false });
    expect(out).toContain(`== Orders\n  ${line}`);
    expect(out).not.toContain("fixed [warning]");
    expect(out).toContain("findings: 0 new · 0 changed · 0 fixed");
  });

  it("md and json say the same", () => {
    expect(renderDiffMarkdown(skipped)).toContain(
      `- ${line.replace("Missing <h1>", "`Missing <h1>`")}`,
    );
    expect(JSON.parse(renderDiffJson(skipped)).pages[0].notCompared).toEqual([
      {
        rule: "heading-order",
        check: "Missing <h1>",
        side: "pr",
        reason: "modal",
      },
    ]);
  });

  const withSkip = (
    reason: "modal" | "scoped",
    findings: Finding[] = [],
  ): SnapshotArtifact =>
    buildArtifact(
      [
        {
          ...page("Card", findings),
          skipped: [
            {
              rule: "heading-order",
              message: "Not checked: Missing <h1>",
              reason,
            },
          ],
        },
      ],
      { toolName: "t", toolVersion: "1" },
    );
  const reported = buildArtifact([page("Card", [missingH1])], {
    toolName: "t",
    toolVersion: "1",
  });

  it("says a read scoped to one element is why, when that is why", () => {
    const out = renderDiffPretty(diffArtifacts(reported, withSkip("scoped")), {
      color: false,
    });
    expect(out).toContain(
      "not compared: Missing <h1> — the check was skipped on the PR (the read was scoped to one element), so it reads as neither fixed nor new",
    );
    expect(out).toContain("findings: 0 new · 0 changed · 0 fixed");
  });

  it("lists nothing for a page both sides read at a root", () => {
    const result = diffArtifacts(withSkip("scoped"), withSkip("scoped"));
    expect(renderDiffPretty(result, { color: false })).not.toContain(
      "not compared",
    );
    expect(renderDiffMarkdown(result)).not.toContain("not compared");
  });

  it("gives no reason when the two sides skipped it for different ones", () => {
    const out = renderDiffPretty(
      diffArtifacts(withSkip("modal"), withSkip("scoped")),
      { color: false },
    );
    expect(out).toContain(
      "not compared: Missing <h1> — the check was skipped on both sides, so it reads as neither fixed nor new",
    );
  });
});
