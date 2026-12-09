import { describe, expect, it } from "vitest";

import { listNavIndex } from "./listNavKeys.js";

describe("listNavIndex", () => {
  it("steps one row with the arrows, clamped at both ends", () => {
    expect(listNavIndex("ArrowDown", 0, 3)).toBe(1);
    expect(listNavIndex("ArrowDown", 2, 3)).toBe(2);
    expect(listNavIndex("ArrowUp", 2, 3)).toBe(1);
    expect(listNavIndex("ArrowUp", 0, 3)).toBe(0);
  });

  it("goes to the first row on Home and the last on End", () => {
    expect(listNavIndex("Home", 2, 3)).toBe(0);
    expect(listNavIndex("End", 0, 3)).toBe(2);
  });

  it("gives -1 for ArrowDown and End on an empty list", () => {
    expect(listNavIndex("ArrowDown", 0, 0)).toBe(-1);
    expect(listNavIndex("End", 0, 0)).toBe(-1);
    expect(listNavIndex("ArrowUp", 0, 0)).toBe(0);
    expect(listNavIndex("Home", 0, 0)).toBe(0);
  });

  it("leaves every other key to the list", () => {
    for (const key of ["Enter", "/", "a", "ArrowLeft", "PageDown"]) {
      expect(listNavIndex(key, 1, 3)).toBeNull();
    }
  });
});
