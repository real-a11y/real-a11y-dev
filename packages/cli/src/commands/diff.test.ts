import {
  buildArtifact,
  type SnapshotArtifact,
  type SnapshotPage,
} from "@real-a11y-dev/snapshot";
import { describe, expect, it } from "vitest";

import { rootMismatchNote } from "./diff.js";

function page(id: string, root: string, name = id): SnapshotPage {
  return {
    id,
    name,
    url: `https://example.com/${id}`,
    root,
    status: "ok",
    findings: [],
    tree: "main",
    outline: "",
  };
}

const artifact = (...pages: SnapshotPage[]): SnapshotArtifact =>
  buildArtifact(pages, { toolName: "cli", toolVersion: "0" });

describe("rootMismatchNote", () => {
  it("says nothing when every joined page was read at one root", () => {
    expect(
      rootMismatchNote(
        artifact(page("home", "body"), page("docs", "main")),
        artifact(page("home", "body"), page("docs", "main")),
      ),
    ).toBeUndefined();
  });

  it("names a page captured at a different root on each side", () => {
    // Reachable with an explicit `id` on both sides: a derived id carries its
    // root, so such a pair would not have joined.
    const note = rootMismatchNote(
      artifact(page("home", "body", "Home")),
      artifact(page("home", "main", "Home")),
    );
    expect(note).toMatch(/^A page was captured at a different root/);
    expect(note).toContain("Home (body → main)");
    expect(note).toMatch(/findings\s+included/);
  });

  it("ignores pages only one side has", () => {
    expect(
      rootMismatchNote(
        artifact(page("home", "body")),
        artifact(page("home", "body"), page("new", "main")),
      ),
    ).toBeUndefined();
  });

  it("reads a root-less page as the whole document", () => {
    // An artifact from before pages recorded a root, or a hand-built one.
    const legacy = { ...page("home", "body") } as Partial<SnapshotPage>;
    delete legacy.root;
    expect(
      rootMismatchNote(
        artifact(legacy as SnapshotPage),
        artifact(page("home", "body")),
      ),
    ).toBeUndefined();
  });

  it("names three and counts the rest", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const note = rootMismatchNote(
      artifact(...ids.map((id) => page(id, "body"))),
      artifact(...ids.map((id) => page(id, "main"))),
    );
    expect(note).toMatch(/^5 pages were captured at a different root/);
    expect(note).toContain("a (body → main), b (body → main), c (body → main)");
    expect(note).toContain(", and 2 more.");
    expect(note).not.toContain("d (body");
  });

  it("keeps a page's name and root on one line", () => {
    // Both come from an artifact file, which a diff may be handed by a fork's
    // CI run. The note is printed to stderr and into a PR comment.
    const note = rootMismatchNote(
      artifact(page("home", "body", "Home\n::error::forged")),
      artifact(page("home", "main\n## Injected", "Home\n::error::forged")),
    );
    expect(note?.split("\n")).toHaveLength(1);
  });
});
