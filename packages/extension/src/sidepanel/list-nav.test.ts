import { describe, it, expect } from "vitest";

import { listNavIndex } from "./list-nav.js";

describe("listNavIndex", () => {
  it("steps one row with the arrows, clamped at either end", () => {
    expect(listNavIndex("ArrowDown", 0, 3)).toBe(1);
    expect(listNavIndex("ArrowDown", 2, 3)).toBe(2);
    expect(listNavIndex("ArrowUp", 2, 3)).toBe(1);
    expect(listNavIndex("ArrowUp", 0, 3)).toBe(0);
  });

  it("goes to the first and last row with Home and End", () => {
    expect(listNavIndex("Home", 2, 3)).toBe(0);
    expect(listNavIndex("End", 0, 3)).toBe(2);
  });

  it("gives -1 for ArrowDown and End in an empty list, which selects no row", () => {
    expect(listNavIndex("ArrowDown", 0, 0)).toBe(-1);
    expect(listNavIndex("End", 0, 0)).toBe(-1);
    expect(listNavIndex("ArrowUp", 0, 0)).toBe(0);
    expect(listNavIndex("Home", 0, 0)).toBe(0);
  });

  it("leaves every other key to the list", () => {
    for (const key of ["Enter", "/", "a", "PageDown", "Tab"]) {
      expect(listNavIndex(key, 1, 3)).toBeNull();
    }
  });
});
