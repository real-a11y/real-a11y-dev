import type { Finding } from "@real-a11y-dev/audit";

import {
  buildArtifact,
  fingerprintFindings,
  pageIdOf,
  type SnapshotPage,
} from "@real-a11y-dev/snapshot";
import { describe, expect, it } from "vitest";

import { renderSnapshotMarkdown } from "./md.js";

const button: Finding = {
  rule: "no-unlabeled-interactive",
  severity: "error",
  message: "Unlabeled interactive element: button <button>",
  locator: "#save",
};

function page(name: string, findings: Finding[]): SnapshotPage {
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
    tree: 'main\n  button "Save"',
    outline: "h1 Home",
    tabs: '01. button "Save"',
  };
}

const artifact = buildArtifact([page("Home", [button])], {
  toolName: "cli",
  toolVersion: "0",
});

describe("renderSnapshotMarkdown", () => {
  it("renders findings and all three views by default", () => {
    const out = renderSnapshotMarkdown(artifact);
    expect(out).toContain("1 issue(s) — 1 error(s), 0 warning(s)");
    expect(out).toContain("- [error] `no-unlabeled-interactive`");
    expect(out).toContain("### Semantic tree");
    expect(out).toContain("### Heading outline");
    expect(out).toContain("### Tab order");
  });

  it("names the root of a page read at one, under its heading", () => {
    const scoped = buildArtifact(
      [{ ...page("Home", [button]), root: "#app > main" }],
      { toolName: "cli", toolVersion: "0" },
    );
    const lines = renderSnapshotMarkdown(scoped).split("\n");
    const heading = lines.indexOf("## Home");
    expect(lines.slice(heading, heading + 4)).toEqual([
      "## Home",
      "",
      "Root: `#app > main`",
      "",
    ]);
    // …under either filter, and never for a whole-page capture.
    expect(renderSnapshotMarkdown(scoped, "views")).toContain("Root: `");
    expect(renderSnapshotMarkdown(scoped, "findings")).toContain("Root: `");
    expect(renderSnapshotMarkdown(artifact)).not.toContain("Root:");
  });

  it("says what a page left out, one paragraph a selector, under either filter", () => {
    const left = buildArtifact(
      [
        {
          ...page("Home", [button]),
          root: "#app",
          exclude: [
            { selector: "#dev-overlay", elements: 1 },
            { selector: "a`\n# Injected", elements: 0 },
          ],
        },
      ],
      { toolName: "cli", toolVersion: "0" },
    );
    for (const only of [undefined, "views", "findings"] as const) {
      expect(renderSnapshotMarkdown(left, only)).toContain(
        "Root: `#app`\n\nExcluded: `#dev-overlay` (1 element)\n\n" +
          "Excluded: `a' # Injected` (0 elements)\n",
      );
    }
    expect(renderSnapshotMarkdown(artifact)).not.toContain("Excluded:");
  });

  it("keeps a root inside its code span, on one line", () => {
    const hostile = buildArtifact(
      [{ ...page("Home", []), root: "a`\n# Injected heading\n`b" }],
      { toolName: "cli", toolVersion: "0" },
    );
    const out = renderSnapshotMarkdown(hostile);
    expect(out).not.toMatch(/^# Injected heading/m);
    const root = out.split("\n").find((l) => l.startsWith("Root: "));
    // One opening and one closing backtick: the span can't be closed early.
    expect(root?.match(/`/g)).toHaveLength(2);
  });

  it("--findings-only drops the view sections, keeps the findings", () => {
    const out = renderSnapshotMarkdown(artifact, "findings");
    expect(out).toContain("- [error] `no-unlabeled-interactive`");
    expect(out).not.toContain("### Semantic tree");
    expect(out).not.toContain("### Heading outline");
    expect(out).not.toContain("### Tab order");
  });

  it("--only views is a pure structure export — no finding bullets, no issue count", () => {
    const out = renderSnapshotMarkdown(artifact, "views");
    expect(out).not.toContain("issue(s)");
    expect(out).not.toContain("- [error]");
    expect(out).toContain("### Semantic tree");
    expect(out).toContain('button "Save"');
    // (A --fail-on exit is explained on stderr by the snapshot command.)
  });

  it("errored pages render their failure note under either filter", () => {
    const broken = buildArtifact(
      [{ ...page("Home", []), status: "error", error: "boom" }],
      { toolName: "cli", toolVersion: "0" },
    );
    for (const only of ["findings", "views"] as const) {
      expect(renderSnapshotMarkdown(broken, only)).toContain(
        "> Snapshot failed: boom",
      );
    }
  });
});
