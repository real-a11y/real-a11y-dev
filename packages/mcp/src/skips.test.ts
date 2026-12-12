import { buildArtifact, diffArtifacts } from "@real-a11y-dev/snapshot";
import type { SnapshotPage } from "@real-a11y-dev/snapshot";
import { describe, expect, it } from "vitest";

import { notComparedNote } from "./skips.js";

const page = (over: Partial<SnapshotPage> = {}): SnapshotPage => ({
  id: "/orders",
  name: "Orders",
  url: "http://x.test/orders",
  root: "body",
  status: "ok",
  findings: [],
  tree: "",
  outline: "",
  ...over,
});
const art = (p: SnapshotPage) =>
  buildArtifact([p], { toolName: "t", toolVersion: "1" });

describe("notComparedNote", () => {
  it("words each check a side skipped with the tools' own side names", () => {
    const result = diffArtifacts(
      art(page()),
      art(
        page({
          skipped: [
            { rule: "heading-order", message: "Not checked: Missing <h1>" },
          ],
        }),
      ),
    );
    expect(
      notComparedNote(result, {
        base: 'checkpoint "a"',
        head: "the current page",
      }),
    ).toBe(
      "Not compared: Missing <h1> — the check was skipped on the current page (a modal dialog was open), so it reads as neither fixed nor new.",
    );
  });

  it("says a read scoped to one element is why, when that is why", () => {
    const skipped = [
      {
        rule: "heading-order" as const,
        message: "Not checked: Missing <h1>",
        reason: "scoped" as const,
      },
    ];
    const sides = { base: 'checkpoint "a"', head: "the current page" };
    expect(
      notComparedNote(
        diffArtifacts(art(page()), art(page({ skipped }))),
        sides,
      ),
    ).toBe(
      "Not compared: Missing <h1> — the check was skipped on the current page (the read was scoped to one element), so it reads as neither fixed nor new.",
    );
    // Both sides read at the root: nothing was left out of either.
    expect(
      notComparedNote(
        diffArtifacts(art(page({ skipped })), art(page({ skipped }))),
        sides,
      ),
    ).toBeUndefined();
  });

  it("is undefined when no side skipped anything", () => {
    const result = diffArtifacts(art(page()), art(page()));
    expect(notComparedNote(result, { base: "a", head: "b" })).toBeUndefined();
  });
});
