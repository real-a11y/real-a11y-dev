import {
  buildArtifact,
  scopeId,
  type SnapshotArtifact,
  type SnapshotPage,
} from "@real-a11y-dev/snapshot";
import { describe, expect, it } from "vitest";

import { excludeMismatchNote, rootMismatchNotes } from "./diff.js";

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

/** A page keyed as `snapshot` keys one with no explicit `id`: by its route,
 *  with the root it was read at. */
const derived = (route: string, root: string, name = route): SnapshotPage =>
  page(scopeId(route, root), root, name);

const artifact = (...pages: SnapshotPage[]): SnapshotArtifact =>
  buildArtifact(pages, { toolName: "cli", toolVersion: "0" });

describe("rootMismatchNotes", () => {
  it("says nothing when every joined page was read at one root", () => {
    expect(
      rootMismatchNotes(
        artifact(page("home", "body"), page("docs", "main")),
        artifact(page("home", "body"), page("docs", "main")),
      ),
    ).toEqual([]);
  });

  it("names a joined page captured at a different root on each side", () => {
    // Joined with an explicit `id` on both sides: a derived id carries its
    // root, so such a pair would not have joined.
    const notes = rootMismatchNotes(
      artifact(page("home", "body", "Home")),
      artifact(page("home", "main", "Home")),
    );
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^A page was captured at a different root/);
    expect(notes[0]).toContain("Home (body → main)");
    expect(notes[0]).toMatch(/findings\s+included/);
    expect(notes[0]).not.toContain("different pages");
  });

  it("names a pair a root change split into two pages", () => {
    // What adding `defaults.root` to a config does to the next diff: the
    // base's `/shop` and the PR's `/shop#⟨main⟩` no longer join.
    const notes = rootMismatchNotes(
      artifact(derived("/shop", "body", "Shop")),
      artifact(derived("/shop", "main", "Shop")),
    );
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("compared as different pages");
    expect(notes[0]).toContain("Shop (body → main)");
    expect(notes[0]).toContain("removed");
    expect(notes[0]).toContain("added");
  });

  it("finds the split pair from one scoped root to another, and back to the whole page", () => {
    expect(
      rootMismatchNotes(
        artifact(derived("/shop", "main", "Shop")),
        artifact(derived("/shop", "#app", "Shop")),
      )[0],
    ).toContain("Shop (main → #app)");
    expect(
      rootMismatchNotes(
        artifact(derived("/shop", "main", "Shop")),
        artifact(derived("/shop", "body", "Shop")),
      )[0],
    ).toContain("Shop (main → body)");
  });

  it("gives one note for each kind when a diff has both", () => {
    const notes = rootMismatchNotes(
      artifact(page("home", "body", "Home"), derived("/shop", "body", "Shop")),
      artifact(page("home", "main", "Home"), derived("/shop", "main", "Shop")),
    );
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain("Home (body → main)");
    expect(notes[1]).toContain("Shop (body → main)");
  });

  it("says nothing about a pair with a failed capture", () => {
    // The diff joins the failed read to the route's last good capture and
    // reports it as incomparable, so nothing reads as removed or added.
    const broken: SnapshotPage = {
      ...derived("/shop", "body.app", "Shop"),
      status: "error",
      error: 'rootSelector "body.app" matched no element on the page',
    };
    expect(
      rootMismatchNotes(
        artifact(derived("/shop", "body", "Shop")),
        artifact(broken),
      ),
    ).toEqual([]);
    // With an explicit id on both sides too.
    expect(
      rootMismatchNotes(
        artifact(page("shop", "body", "Shop")),
        artifact({ ...broken, id: "shop" }),
      ),
    ).toEqual([]);
  });

  it("ignores pages only one side has", () => {
    expect(
      rootMismatchNotes(
        artifact(page("home", "body")),
        artifact(page("home", "body"), page("new", "main")),
      ),
    ).toEqual([]);
  });

  it("does not pair two routes that only look alike", () => {
    // `/shop#⟨main⟩` on one side and a different route on the other: neither
    // a root change nor a split.
    expect(
      rootMismatchNotes(
        artifact(derived("/shop", "main")),
        artifact(derived("/shopping", "body")),
      ),
    ).toEqual([]);
  });

  it("leaves a page that still joins out of the split pairs", () => {
    // One URL captured at two roots on both sides: each joins its own twin,
    // and nothing was split.
    expect(
      rootMismatchNotes(
        artifact(derived("/shop", "body"), derived("/shop", "main")),
        artifact(derived("/shop", "body"), derived("/shop", "main")),
      ),
    ).toEqual([]);
  });

  it("reads a root-less page as the whole document", () => {
    // An artifact from before pages recorded a root, or a hand-built one.
    const legacy = { ...page("home", "body") } as Partial<SnapshotPage>;
    delete legacy.root;
    expect(
      rootMismatchNotes(
        artifact(legacy as SnapshotPage),
        artifact(page("home", "body")),
      ),
    ).toEqual([]);
  });

  it("names three and counts the rest", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const [note] = rootMismatchNotes(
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
    const notes = rootMismatchNotes(
      artifact(
        page("home", "body", "Home\n::error::forged"),
        derived("/shop", "body", "Shop\n::error::forged"),
      ),
      artifact(
        page("home", "main\n## Injected", "Home\n::error::forged"),
        derived("/shop", "main\n## Injected", "Shop\n::error::forged"),
      ),
    );
    expect(notes).toHaveLength(2);
    for (const note of notes) expect(note.split("\n")).toHaveLength(1);
  });
});

describe("excludeMismatchNote", () => {
  /** A page that left out `selectors`, each matching `elements`. */
  const leaving = (
    name: string,
    selectors: string[],
    elements = 1,
  ): SnapshotPage => ({
    ...page(name, "body"),
    ...(selectors.length > 0
      ? { exclude: selectors.map((selector) => ({ selector, elements })) }
      : {}),
  });

  it("says nothing when both sides left out the same selectors", () => {
    expect(
      excludeMismatchNote(
        artifact(leaving("home", []), leaving("shop", ["#a", "#b"], 1)),
        // In another order, matching more: the page changed, not the capture.
        artifact(leaving("home", []), leaving("shop", ["#b", "#a"], 3)),
      ),
    ).toBeUndefined();
  });

  it("names a page whose captures left out different things", () => {
    const note = excludeMismatchNote(
      artifact(leaving("home", []), leaving("shop", ["#a"])),
      artifact(leaving("home", ["#dev-overlay"]), leaving("shop", ["#b"])),
    );
    expect(note).toMatch(
      /^2 pages were captured with different content excluded on each side: /,
    );
    expect(note).toContain("home (nothing → #dev-overlay), shop (#a → #b)");
    expect(note).toMatch(/findings included/);
  });

  it("is silent for a page either side could not read", () => {
    const failed: SnapshotPage = { ...leaving("home", []), status: "error" };
    const read = leaving("home", ["#dev-overlay"]);
    for (const [base, pr] of [
      [failed, read],
      [read, failed],
    ]) {
      expect(excludeMismatchNote(artifact(base), artifact(pr))).toBeUndefined();
    }
  });

  it("stays on one line whatever the artifact says", () => {
    const note = excludeMismatchNote(
      artifact(leaving("home", [])),
      artifact(leaving("home", ["#a\n::error::forged"])),
    );
    expect(note?.split("\n")).toHaveLength(1);
  });
});
