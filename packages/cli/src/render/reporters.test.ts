import { resolve } from "node:path";

import type { Finding } from "@real-a11y-dev/audit";

import {
  buildArtifact,
  fingerprintFindings,
  pageIdOf,
  type SnapshotPage,
} from "@real-a11y-dev/snapshot";
import { describe, expect, it } from "vitest";

import { renderJsonl } from "./jsonl.js";
import { renderJUnit } from "./junit.js";
import { renderSnapshotMarkdown } from "./md.js";
import { renderSarif } from "./sarif.js";

const finding = (over: Partial<Finding> = {}): Finding =>
  ({
    rule: "no-unlabeled-interactive",
    severity: "error",
    message: 'Unlabeled interactive element: button <button> with "<quotes>"',
    role: "button",
    tagName: "button",
    locator: "#nav > button",
    context: "",
    ...over,
  }) as Finding;

function page(
  name: string,
  findings: Finding[],
  over: Partial<SnapshotPage> = {},
): SnapshotPage {
  // Identity comes from the URL, exactly as production does it — a fixture that
  // hardcoded an id could drift from `pageIdOf` without anything noticing.
  const url = `http://localhost/${name}`;
  const id = pageIdOf(url) ?? name;
  return {
    id,
    name,
    url,
    root: "body",
    status: "ok",
    findings: fingerprintFindings(id, findings),
    tree: "",
    outline: "",
    tabs: "",
    ...over,
  };
}

const meta = { toolName: "@real-a11y-dev/cli", toolVersion: "1.2.3" };

describe("renderSarif", () => {
  // Real, platform-absolute paths so `relative()` shortens them on Windows AND
  // Linux (a hardcoded "C:/repo" isn't absolute on POSIX).
  const rootDir = resolve("repo-fixture");
  const ctx = { configPath: resolve(rootDir, "a11y.config.json"), rootDir };

  it("emits a valid 2.1.0 skeleton with per-rule metadata", () => {
    const artifact = buildArtifact([page("Home", [finding()])], meta);
    const sarif = JSON.parse(renderSarif(artifact, ctx));
    expect(sarif.version).toBe("2.1.0");
    const driver = sarif.runs[0].tool.driver;
    expect(driver.name).toBe("real-a11y");
    expect(driver.version).toBe("1.2.3");
    expect(driver.rules).toHaveLength(7);
    const rule = driver.rules.find(
      (r: { id: string }) => r.id === "no-unlabeled-interactive",
    );
    expect(rule.defaultConfiguration.level).toBe("error");
    const headings = driver.rules.find(
      (r: { id: string }) => r.id === "heading-order",
    );
    expect(headings.defaultConfiguration.level).toBe("warning");
    const titleOnly = driver.rules.find(
      (r: { id: string }) => r.id === "label-title-only",
    );
    expect(titleOnly.defaultConfiguration.level).toBe("warning");
    const uniqueNames = driver.rules.find(
      (r: { id: string }) => r.id === "unique-interactive-names",
    );
    expect(uniqueNames.defaultConfiguration.level).toBe("warning");
    expect(uniqueNames.shortDescription.text).not.toBe(
      "unique-interactive-names",
    );
  });

  it("anchors results to sourcePath, else the config file — never the URL", () => {
    const artifact = buildArtifact(
      [
        page("Home", [finding()], { sourcePath: "src/pages/home.tsx" }),
        page("Other", [finding()]),
      ],
      meta,
    );
    const sarif = JSON.parse(renderSarif(artifact, ctx));
    const uris = sarif.runs[0].results.map(
      (r: {
        locations: {
          physicalLocation: { artifactLocation: { uri: string } };
        }[];
      }) => r.locations[0].physicalLocation.artifactLocation.uri,
    );
    expect(uris).toEqual(["src/pages/home.tsx", "a11y.config.json"]);
    for (const uri of uris) expect(uri).not.toMatch(/^https?:/);
  });

  it("supplies the v1 fingerprint as primaryLocationLineHash", () => {
    const artifact = buildArtifact([page("Home", [finding()])], meta);
    const sarif = JSON.parse(renderSarif(artifact, ctx));
    const fp = sarif.runs[0].results[0].partialFingerprints;
    expect(fp.primaryLocationLineHash).toMatch(/^v1:[0-9a-f]{16}$/);
  });

  it("excludes baseline-suppressed findings", () => {
    const p = page("Home", [finding(), finding({ locator: "#x > button" })]);
    p.findings[0].suppressed = true;
    const artifact = buildArtifact([p], meta);
    const sarif = JSON.parse(renderSarif(artifact, ctx));
    expect(sarif.runs[0].results).toHaveLength(1);
  });

  it("scopes automationDetails to the config, and caps messages", () => {
    const long = finding({ message: "x".repeat(2000) });
    const artifact = buildArtifact([page("Home", [long])], meta);
    const sarif = JSON.parse(renderSarif(artifact, ctx));
    expect(sarif.runs[0].automationDetails.id).toBe("real-a11y/a11y.config");
    expect(sarif.runs[0].results[0].message.text.length).toBeLessThanOrEqual(
      1000,
    );
  });
});

describe("renderJUnit", () => {
  it("one suite per page; findings are failures; clean page passes", () => {
    const artifact = buildArtifact(
      [page("Bad", [finding()]), page("Clean", [])],
      meta,
    );
    const xml = renderJUnit(artifact);
    expect(xml).toContain('<testsuite name="Bad" tests="1" failures="1"');
    expect(xml).toContain('<testsuite name="Clean" tests="1" failures="0"');
    expect(xml).toContain('<testcase name="page audited" classname="Clean"/>');
  });

  it("escapes XML and marks suppressed findings as skipped", () => {
    const p = page("Home", [finding(), finding({ locator: "#x > button" })]);
    p.findings[1].suppressed = true;
    const artifact = buildArtifact([p], meta);
    const xml = renderJUnit(artifact);
    expect(xml).toContain("&lt;button&gt;");
    expect(xml).toContain("&quot;&lt;quotes&gt;&quot;");
    expect(xml).not.toContain('with "<quotes>"');
    expect(xml).toContain('skipped="1"');
    expect(xml).toContain("<skipped message=");
  });

  describe("--fail-on", () => {
    const mixed = () =>
      buildArtifact(
        [
          page("Mixed", [
            finding(),
            finding({
              rule: "heading-order",
              severity: "warning",
              message: "Missing <h1>",
              locator: "",
            }),
          ]),
        ],
        meta,
      );

    it("error: only an error fails; a warning is skipped as below the gate", () => {
      const xml = renderJUnit(mixed(), { failOn: "error" });
      expect(xml).toContain(
        '<testsuites name="real-a11y" tests="2" failures="1" errors="0" skipped="1">',
      );
      expect(xml).toContain(
        '<testsuite name="Mixed" tests="2" failures="1" errors="0" skipped="1">',
      );
      expect(xml).toContain('type="error"/>');
      expect(xml).not.toContain('type="warning"');
      expect(xml).toMatch(
        /<testcase name="heading-order" classname="Mixed">\n {6}<skipped message="below --fail-on error \(warning\): Missing &lt;h1&gt; \[v1:/,
      );
    });

    it("a warning page passes the report exactly when it passes the gate", () => {
      const warningOnly = buildArtifact(
        [
          page("Warn", [
            finding({ rule: "heading-order", severity: "warning" }),
          ]),
        ],
        meta,
      );
      expect(renderJUnit(warningOnly, { failOn: "error" })).toContain(
        'failures="0" errors="0" skipped="1">\n  <testsuite',
      );
      expect(renderJUnit(warningOnly, { failOn: "warning" })).toContain(
        '<failure message="Unlabeled',
      );
    });

    it("warning: every unsuppressed finding fails, as before", () => {
      const xml = renderJUnit(mixed(), { failOn: "warning" });
      expect(xml).toContain('failures="2" errors="0" skipped="0"');
      expect(xml).toContain('type="warning"/>');
    });

    it("never (no gate): the report is the only verdict, so every finding fails", () => {
      expect(renderJUnit(mixed(), { failOn: "never" })).toBe(
        renderJUnit(mixed()),
      );
      expect(renderJUnit(mixed())).toContain('failures="2" errors="0"');
    });

    it("a baselined finding stays baselined, whatever its severity", () => {
      const a = mixed();
      a.pages[0].findings[0].suppressed = true;
      const xml = renderJUnit(a, { failOn: "error" });
      expect(xml).toContain('failures="0" errors="0" skipped="2"');
      expect(xml).toContain('<skipped message="baselined: Unlabeled');
    });
  });

  it("a failed page is an <error>", () => {
    const artifact = buildArtifact(
      [page("Down", [], { status: "error", error: "nav timeout" })],
      meta,
    );
    const xml = renderJUnit(artifact);
    expect(xml).toContain('errors="1"');
    expect(xml).toContain('<error message="nav timeout"/>');
  });
});

describe("renderJsonl", () => {
  it("one parseable JSON object per finding, no framing records", () => {
    const artifact = buildArtifact(
      [
        page("A", [finding(), finding({ locator: "#x > button" })]),
        page("B", []),
      ],
      meta,
    );
    const lines = renderJsonl(artifact).trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]);
    expect(first.page).toBe("A");
    expect(first.rule).toBe("no-unlabeled-interactive");
    expect(first.fingerprint).toMatch(/^v1:/);
    expect(first).not.toHaveProperty("suppressed");
  });

  it("flags suppressed findings and renders empty for no findings", () => {
    const p = page("A", [finding()]);
    p.findings[0].suppressed = true;
    expect(
      JSON.parse(renderJsonl(buildArtifact([p], meta)).trim()).suppressed,
    ).toBe(true);
    expect(renderJsonl(buildArtifact([page("B", [])], meta))).toBe("");
  });
});

describe("the root a scoped page was read at, in the CI formats", () => {
  // None of these formats prints a page's id, and each names a page on one
  // line. Without the root, a route's `rootSelector: "main"` result reads as
  // the whole page's, and one URL at two roots as one page reported twice.
  const scoped = () =>
    buildArtifact(
      [
        page("Shop", [finding()], { id: "/Shop#⟨main⟩", root: "main" }),
        page("Shop", [finding()]),
      ],
      meta,
    );

  it("JUnit: the suite and its cases carry it, a whole page's don't", () => {
    const xml = renderJUnit(scoped());
    expect(xml).toContain('<testsuite name="Shop (root: main)"');
    expect(xml).toContain('classname="Shop (root: main)"');
    expect(xml).toContain('<testsuite name="Shop"');
    expect(xml).toContain('classname="Shop"');
  });

  it("JUnit: escapes a root for XML", () => {
    const xml = renderJUnit(
      buildArtifact(
        [page("Shop", [], { root: '[data-x="<a>"]', id: "shop-x" })],
        meta,
      ),
    );
    expect(xml).toContain("Shop (root: [data-x=&quot;&lt;a&gt;&quot;])");
    expect(xml).not.toContain('"<a>"');
  });

  it("SARIF: each result's message names it", () => {
    const rootDir = resolve("repo-fixture");
    const sarif = JSON.parse(
      renderSarif(scoped(), {
        configPath: resolve(rootDir, "a11y.config.json"),
        rootDir,
      }),
    );
    const messages = sarif.runs[0].results.map(
      (r: { message: { text: string } }) => r.message.text,
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain("[page: Shop (root: main), ");
    expect(messages[1]).toContain("[page: Shop, ");
  });

  it("JSON Lines: a `root` key on a scoped page's lines only", () => {
    const [first, second] = renderJsonl(scoped())
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(first.root).toBe("main");
    expect(first.page).toBe("Shop");
    expect(second).not.toHaveProperty("root");
  });
});

it("JSON Lines: an `exclude` key on the lines of a page that left something out", () => {
  const exclude = [{ selector: "#dev-overlay", elements: 2 }];
  const [first, second] = renderJsonl(
    buildArtifact(
      [page("Shop", [finding()], { exclude }), page("Cart", [finding()])],
      meta,
    ),
  )
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(first.exclude).toEqual(exclude);
  expect(second).not.toHaveProperty("exclude");
});

describe("snapshot formats with a skipped check", () => {
  const skip = {
    rule: "heading-order" as const,
    message: "Not checked: Missing <h1> — a modal dialog is open.",
  };
  const withSkip = () =>
    buildArtifact([page("Orders", [], { skipped: [skip] })], meta);

  it("junit: the check's testcase is <skipped>, not a failure, even under --fail-on warning; the rest of the page still passes", () => {
    const xml = renderJUnit(withSkip(), { failOn: "warning" });
    expect(xml).toContain(
      '<testsuite name="Orders" tests="2" failures="0" errors="0" skipped="1">',
    );
    expect(xml).toContain(
      '<testcase name="heading-order (not checked)" classname="Orders">\n      <skipped message="Not checked: Missing &lt;h1&gt; — a modal dialog is open."/>',
    );
    expect(xml).toContain('<testcase name="page audited" classname="Orders"/>');
  });

  it("junit: a skip's name stays apart from a locator-less finding of the same rule", () => {
    const gap = finding({
      rule: "heading-order",
      severity: "warning",
      message: "Heading level skipped: h2 → h4.",
      role: undefined,
      tagName: undefined,
      locator: undefined,
    });
    const xml = renderJUnit(
      buildArtifact([page("Orders", [gap], { skipped: [skip] })], meta),
    );
    const names = [...xml.matchAll(/<testcase name="([^"]*)"/g)].map(
      (m) => m[1],
    );
    expect(names).toEqual(["heading-order", "heading-order (not checked)"]);
  });

  it("sarif: a note-level tool execution notification tied to the rule, not a result", () => {
    const sarif = JSON.parse(
      renderSarif(withSkip(), { configPath: resolve("a11y.config.json") }),
    );
    expect(sarif.runs[0].results).toEqual([]);
    expect(sarif.runs[0].invocations).toEqual([
      {
        executionSuccessful: true,
        toolExecutionNotifications: [
          {
            level: "note",
            message: {
              text: "Not checked: Missing <h1> — a modal dialog is open. [page: Orders, http://localhost/Orders]",
            },
            associatedRule: { id: "heading-order" },
          },
        ],
      },
    ]);
    // A run with no skip carries no invocations at all, as before.
    const clean = JSON.parse(
      renderSarif(buildArtifact([page("Orders", [])], meta), {
        configPath: resolve("a11y.config.json"),
      }),
    );
    expect(clean.runs[0]).not.toHaveProperty("invocations");
  });

  it("jsonl: one line per skip, flagged and without severity", () => {
    expect(JSON.parse(renderJsonl(withSkip()).trim())).toEqual({
      page: "Orders",
      url: "http://localhost/Orders",
      rule: "heading-order",
      skipped: true,
      message: skip.message,
    });
  });

  it("jsonl: says why, when the capture recorded it", () => {
    const scoped = buildArtifact(
      [
        page("Card", [], {
          skipped: [{ ...skip, reason: "scoped" as const }],
        }),
      ],
      meta,
    );
    expect(JSON.parse(renderJsonl(scoped).trim())).toMatchObject({
      skipped: true,
      reason: "scoped",
    });
  });

  it("md: a Skipped line under the page", () => {
    expect(renderSnapshotMarkdown(withSkip())).toContain(
      "0 issue(s) — 0 error(s), 0 warning(s)\n\n- Skipped: Not checked: Missing \\<h1> — a modal dialog is open.\n",
    );
  });
});
