import type { SkippedCheck } from "@real-a11y-dev/audit";
import type { SnapshotPage } from "@real-a11y-dev/snapshot";
import { describe, expect, it } from "vitest";

import { pagesPair } from "./checkpoints.js";
import { compareAcrossSkips } from "./skips.js";

const MISSING_H1 =
  "Missing <h1>: every document should have exactly one top-level heading.";
const SKIP_H1: SkippedCheck = {
  rule: "heading-order",
  message: "Not checked: Missing <h1> — a modal dialog is open.",
};

function page(id: string, url: string, missingH1: boolean): SnapshotPage {
  return {
    id,
    name: id,
    url,
    root: "body",
    status: "ok",
    findings: missingH1
      ? [
          {
            rule: "heading-order",
            severity: "warning",
            message: MISSING_H1,
            fingerprint: `v1:${id}`,
          },
        ]
      : [],
    tree: "",
    outline: "",
    tabs: "",
  } as SnapshotPage;
}

const sides = (paired: boolean) => ({ base: "a", head: "b", paired });

describe("compareAcrossSkips", () => {
  it("leaves a skipped check's finding out of two paired pages, and says so", () => {
    const base = page("/orders", "http://x.test/orders", true);
    const head = page("/orders", "http://x.test/orders", false);
    const out = compareAcrossSkips(
      { page: base },
      { page: head, skipped: [SKIP_H1] },
      sides(pagesPair(base, head, false)),
    );
    expect(out.base.findings).toEqual([]);
    expect(out.note).toMatch(
      /^Not compared: Missing <h1> — the check was skipped on b/,
    );
  });

  it.each([
    ["base", true],
    ["head", false],
  ] as const)(
    "keeps an unrelated route's finding when the %s side skipped the check",
    (skippedSide, baseHasModal) => {
      // /orders with a modal open, /settings really missing its <h1>.
      const orders = page("/orders", "http://x.test/orders", false);
      const settings = page("/settings", "http://x.test/settings", true);
      const [base, head] = baseHasModal
        ? [orders, settings]
        : [settings, orders];
      const out = compareAcrossSkips(
        {
          page: base,
          ...(skippedSide === "base" ? { skipped: [SKIP_H1] } : {}),
        },
        {
          page: head,
          ...(skippedSide === "head" ? { skipped: [SKIP_H1] } : {}),
        },
        sides(pagesPair(base, head, true)),
      );
      expect(out.base).toBe(base);
      expect(out.head).toBe(head);
      expect(out.note).toBeUndefined();
    },
  );

  it("pairs two routeless checkpoints by label only for diff_checkpoints", () => {
    const before = page("before-fix", "data:text/html,a", true);
    const after = page("after-fix", "data:text/html,b", false);
    expect(pagesPair(before, after, true)).toBe(true);
    expect(pagesPair(before, after, false)).toBe(false);
  });
});
