import { describe, expect, it } from "vitest";

import {
  excludedAcross,
  excludedHeader,
  excludeField,
  excludeList,
  excludeOf,
} from "./exclude.js";

describe("what a read leaves out", () => {
  it("is --exclude, then the page's own list, each selector once", () => {
    expect(excludeOf({})).toEqual([]);
    expect(excludeOf({ exclude: ["#a", "#b"] }, { exclude: ["#b", "#c"] }))
      // `--exclude` is what was typed, or what `defaults.exclude` seeded.
      .toEqual(["#a", "#b", "#c"]);
    expect(excludeOf({}, { exclude: ["#c"] })).toEqual(["#c"]);
    expect(excludeOf({ exclude: "#a" })).toEqual(["#a"]);
    expect(excludeList(undefined, ["#a"], undefined)).toEqual(["#a"]);
  });
});

describe("how a read says what it left out", () => {
  it("opens a view on one line per selector, and a blank one", () => {
    const header = excludedHeader([
      { selector: "#dev-overlay", elements: 1 },
      { selector: ".ad\n\u001b[2Jforged", elements: 3 },
      { selector: ".gone", elements: 0 },
    ]);
    expect(header.split("\n")).toEqual([
      "Excluded: #dev-overlay (1 element)",
      expect.stringMatching(/^Excluded: \.ad .*forged \(3 elements\)$/),
      "Excluded: .gone (0 elements)",
      "",
      "",
    ]);
    expect(header).not.toContain("\u001b");
  });

  it("is nothing for a read that was asked to leave nothing out", () => {
    expect(excludedHeader(undefined)).toBe("");
    expect(excludedHeader([])).toBe("");
    expect(excludeField([])).toEqual({});
    expect(excludeField(undefined)).toEqual({});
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
});
