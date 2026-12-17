import { describe, expect, it } from "vitest";

import {
  excludedAcross,
  excludedCounts,
  excludedLines,
  excludedList,
} from "./exclude.js";

describe("how a read says what it left out", () => {
  it("is one printable line per selector, with its count", () => {
    const lines = excludedLines([
      { selector: "#dev-overlay", elements: 1 },
      { selector: ".ad\n\u001b[2Jforged", elements: 3 },
      { selector: ".gone", elements: 0 },
    ]);
    expect(lines).toEqual([
      "Excluded: #dev-overlay (1 element)",
      expect.stringMatching(/^Excluded: \.ad .*forged \(3 elements\)$/),
      "Excluded: .gone (0 elements)",
    ]);
    expect(lines.join("")).not.toContain("\n");
    expect(lines.join("")).not.toContain("\u001b");
    expect(excludedLines(undefined)).toEqual([]);
  });

  it("names the selectors alone, in one order and each once", () => {
    expect(
      excludedList([
        { selector: ".b", elements: 3 },
        { selector: "#a", elements: 0 },
        { selector: ".b", elements: 1 },
      ]),
    ).toBe("#a, .b");
    expect(excludedList([])).toBe("nothing");
    expect(excludedList(undefined)).toBe("nothing");
  });

  it("counts a selector across two reads by the larger of the two", () => {
    expect(
      excludedAcross(
        [
          { selector: "#a", elements: 1 },
          { selector: "#b", elements: 2 },
        ],
        [
          { selector: "#a", elements: 3 },
          { selector: "#b", elements: 0 },
        ],
      ),
    ).toEqual([
      { selector: "#a", elements: 3 },
      { selector: "#b", elements: 2 },
    ]);
    expect(excludedAcross(undefined, undefined)).toEqual([]);
  });

  it("takes only the counts from what a page reports", () => {
    const reported = [
      { selector: "#a", elements: 2 },
      { selector: "#forged", elements: 9 },
      { selector: "#b", elements: -1 },
      null,
    ];
    expect(excludedCounts(["#a", "#b"], reported)).toEqual([
      { selector: "#a", elements: 2 },
      { selector: "#b", elements: 0 },
    ]);
    expect(excludedCounts(["#a"], "nothing")).toEqual([
      { selector: "#a", elements: 0 },
    ]);
    expect(excludedCounts([], reported)).toEqual([]);
  });
});
