import type { Finding } from "@real-a11y-dev/audit";
import { describe, expect, it } from "vitest";

import { fingerprintFindings } from "../fingerprint.js";

import { diffFindings, summarize, type DiffEntry } from "./findings-diff.js";

const button = (over: Partial<Finding> = {}): Finding => ({
  rule: "no-unlabeled-interactive",
  severity: "error",
  message: "Unlabeled interactive element: button <button>",
  role: "button",
  tagName: "button",
  locator: "body > main > button",
  context: "in <main>",
  ...over,
});

const doc = (message: string, over: Partial<Finding> = {}): Finding => ({
  rule: "landmark-structure",
  severity: "warning",
  message,
  ...over,
});

/** Fingerprint both sides under the same page, then diff. */
function diff(base: Finding[], pr: Finding[]): DiffEntry[] {
  return diffFindings(
    fingerprintFindings("Home", base),
    fingerprintFindings("Home", pr),
  );
}

describe("diffFindings — tier 1 (exact)", () => {
  it("classifies identical findings as unchanged", () => {
    const entries = diff(
      [button(), button({ role: "link" })],
      [button(), button({ role: "link" })],
    );
    expect(summarize(entries)).toMatchObject({
      new: 0,
      removed: 0,
      changed: 0,
    });
  });

  it("a finding only in the PR is NEW; only in base is REMOVED", () => {
    expect(summarize(diff([], [button()]))).toMatchObject({ new: 1 });
    expect(summarize(diff([button()], []))).toMatchObject({ removed: 1 });
  });

  it("is churn-stable: a re-numbered :nth-of-type locator stays unchanged", () => {
    const entries = diff(
      [button({ locator: "body > main > button:nth-of-type(1)" })],
      [button({ locator: "body > main > button:nth-of-type(3)" })],
    );
    expect(summarize(entries)).toMatchObject({ unchanged: 1, new: 0 });
  });

  it("an inserted duplicate sibling reads as one NEW, not all-changed", () => {
    // Base: one unlabeled button. PR: two identical ones.
    const entries = diff([button()], [button(), button()]);
    const s = summarize(entries);
    expect(s.new).toBe(1);
    expect(s.unchanged).toBe(1);
    expect(s.removed).toBe(0);
  });
});

describe("diffFindings — unique-interactive-names keeps the name in its identity", () => {
  // Four id-less buttons in identical rows: the locators and contexts are the
  // same, so the name is all that tells one duplicate from another.
  const dup = (name: string, nth: number): Finding => ({
    rule: "unique-interactive-names",
    severity: "warning",
    message: `Duplicate accessible name: another button is also named "${name}".`,
    role: "button",
    name,
    tagName: "button",
    locator: `body > main > ul > li:nth-of-type(${nth}) > button`,
    context: "in <main>",
  });

  it("reads a fixed duplicate and a new one as removed and new, not changed", () => {
    const entries = diff(
      [dup("Accept", 1), dup("Accept", 2)],
      [dup("Edit", 3), dup("Edit", 4)],
    );
    expect(summarize(entries)).toMatchObject({
      new: 2,
      changed: 0,
      removed: 2,
    });
  });

  it("still matches a duplicate whose name only changed case or spacing", () => {
    const entries = diff(
      [dup("Accept", 1), dup("Accept", 2)],
      [dup("accept ", 1), dup(" ACCEPT", 2)],
    );
    expect(summarize(entries)).toMatchObject({ new: 0, removed: 0 });
  });

  it("leaves other rules' fingerprints without a name", () => {
    const [plain] = fingerprintFindings("Home", [button({ name: "Go" })]);
    const [named] = fingerprintFindings("Home", [dup("Go", 1)]);
    expect(plain!.id).toHaveLength(8);
    expect(named!.id).toHaveLength(9);
    expect(named!.id[7]).toBe("go");
  });
});

describe("diffFindings — tier 2 (fuzzy)", () => {
  it("a changed tag on the same element reads as CHANGED, not new+removed", () => {
    const entries = diff(
      [button()],
      [
        button({
          tagName: "a",
          message: "Unlabeled interactive element: button <a>",
        }),
      ],
    );
    const s = summarize(entries);
    expect(s.changed).toBe(1);
    expect(s.new).toBe(0);
    expect(s.removed).toBe(0);
    const changed = entries.find((e) => e.kind === "changed");
    expect(changed?.changes?.some((c) => /tag <button> → <a>/.test(c))).toBe(
      true,
    );
  });

  it("two unrelated buttons with different locators don't pair (new + removed)", () => {
    const entries = diff(
      [button({ locator: "#save", context: undefined })],
      [button({ locator: "#cancel", context: undefined })],
    );
    const s = summarize(entries);
    expect(s.new).toBe(1);
    expect(s.removed).toBe(1);
    expect(s.changed).toBe(0);
  });

  it("context alone can't pair two different-id buttons below threshold", () => {
    // Different bare #id → locatorSim 0; tag equal → 0.5; context equal → 1;
    // total 1.5 < 2, so they stay new + removed.
    const entries = diff(
      [button({ locator: "#a" })],
      [button({ locator: "#b" })],
    );
    expect(summarize(entries)).toMatchObject({ new: 1, removed: 1 });
  });

  // Inside a shadow root or a frame a locator starts with its host's, then
  // ` >>> `. Two ids behind one long host path must still compare as ids:
  // the shared host segments are no evidence they are the same control.
  it("doesn't pair two different ids behind the same shadow host", () => {
    const host = "#app > section > article > ul > li > div > x-card";
    const entries = diff(
      [button({ locator: `${host} >>> #old` })],
      [button({ locator: `${host} >>> #new` })],
    );
    expect(summarize(entries)).toMatchObject({ new: 1, removed: 1 });
  });

  it("pairs one id behind one host, and not the same id behind another", () => {
    const same = diff(
      [button({ locator: "#card >>> #go", severity: "warning" })],
      [button({ locator: "#card >>> #go" })],
    );
    expect(summarize(same)).toMatchObject({ changed: 1 });
    const moved = diff(
      [button({ locator: "#card >>> #go", context: undefined })],
      [button({ locator: "#other >>> #go", context: undefined })],
    );
    expect(summarize(moved)).toMatchObject({ new: 1, removed: 1 });
  });

  it("still pairs one id when a wrapper moves its host", () => {
    const entries = diff(
      [
        button({
          locator: "body > main > section > article > iframe >>> #save",
          context: undefined,
        }),
      ],
      [
        button({
          locator: "body > main > section > article > div > iframe >>> #save",
          context: undefined,
        }),
      ],
    );
    expect(summarize(entries)).toMatchObject({ unchanged: 1 });
  });

  // Ids are local to their frame or shadow root, so the host each scope is
  // reached through tells two `#save`s apart: matching outer hosts never
  // outvote one that differs.
  it("doesn't pair one id behind a different nested host", () => {
    const entries = diff(
      [
        button({
          locator: "#app >>> #layout >>> #workspace >>> #billing >>> #save",
          context: undefined,
        }),
      ],
      [
        button({
          locator: "#app >>> #layout >>> #workspace >>> #profile >>> #save",
          context: undefined,
        }),
      ],
    );
    expect(summarize(entries)).toMatchObject({ new: 1, removed: 1 });
  });

  it("doesn't pair one id behind a frame and behind a shadow host in its place", () => {
    const slot = "body > main > section > article > aside > div";
    const entries = diff(
      [button({ locator: `${slot} > iframe >>> #save`, context: undefined })],
      [
        button({
          locator: `${slot} > x-profile >>> #save`,
          context: undefined,
        }),
      ],
    );
    expect(summarize(entries)).toMatchObject({ new: 1, removed: 1 });
  });
});

describe("diffFindings — doc-scoped findings", () => {
  it("a changed count on a doc finding reads as CHANGED", () => {
    const entries = diff(
      [doc("Expected exactly one <main> landmark, found 2.")],
      [doc("Expected exactly one <main> landmark, found 3.")],
    );
    expect(summarize(entries)).toMatchObject({ changed: 1, new: 0 });
    const changed = entries.find((e) => e.kind === "changed");
    expect(changed?.changes?.some((c) => /found 2.*found 3/.test(c))).toBe(
      true,
    );
  });

  it("distinguishes skipped-level findings by heading name (not one CHANGED)", () => {
    const entries = diff(
      [
        doc('Heading level skipped: "Details" is h4…', {
          rule: "heading-order",
          name: "Details",
        }),
      ],
      [
        doc('Heading level skipped: "Pricing" is h4…', {
          rule: "heading-order",
          name: "Pricing",
        }),
      ],
    );
    expect(summarize(entries)).toMatchObject({
      new: 1,
      removed: 1,
      changed: 0,
    });
  });

  it("re-occurring skipped-level (occ shift) matches by kind+name", () => {
    // Same skipped-level name, but a sibling insert bumped its occ — tier 2
    // pairs them by (kind, name), so it's not new+removed.
    const base = fingerprintFindings("Home", [
      doc('Heading level skipped: "X"', { rule: "heading-order", name: "X" }),
    ]);
    const pr = fingerprintFindings("Home", [
      doc("unrelated", { rule: "heading-order", name: "Y" }),
      doc('Heading level skipped: "X"', { rule: "heading-order", name: "X" }),
    ]);
    // The "X" findings share a fingerprint (occ 0 both) → tier 1 unchanged.
    const s = summarize(diffFindings(base, pr));
    expect(s.unchanged).toBe(1);
    expect(s.new).toBe(1); // the "Y" finding
  });
});

describe("determinism", () => {
  it("produces the same classification regardless of input order stability", () => {
    const a = diff([button(), button({ role: "link" })], [button()]);
    const b = diff([button({ role: "link" }), button()], [button()]);
    expect(summarize(a)).toEqual(summarize(b));
  });
});
