// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  focusFromTree,
  isFocusable,
  isFocusingFromTree,
} from "./element-focus.js";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("focusFromTree", () => {
  it("focuses through the prototype when a form's control shadows focus()", () => {
    document.body.innerHTML = `<form id="f" tabindex="0"><input type="hidden" name="focus"></form>`;
    const form = document.getElementById("f") as HTMLFormElement;
    // What a browser's named-property access does to `form.focus`.
    Object.defineProperty(form, "focus", {
      value: form.firstElementChild,
    });
    expect(typeof form.focus).not.toBe("function");
    expect(() => focusFromTree(form)).not.toThrow();
    expect(document.activeElement).toBe(form);
    expect(isFocusingFromTree()).toBe(false);
  });

  it("clears the flag when focusing throws", () => {
    const el = document.createElement("div");
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(() => {
      throw new Error("boom");
    });
    expect(() => focusFromTree(el)).toThrow("boom");
    expect(isFocusingFromTree()).toBe(false);
  });
});

describe("isFocusable", () => {
  it("falls through to the scroller rule for an <a> with no href", () => {
    const a = document.createElement("a");
    document.body.append(a);
    Object.defineProperty(a, "scrollHeight", { value: 400 });
    Object.defineProperty(a, "clientHeight", { value: 40 });
    a.style.overflowY = "auto";
    expect(isFocusable(a)).toBe(true);
  });

  it("still leaves out a plain <a> with no href", () => {
    const a = document.createElement("a");
    document.body.append(a);
    expect(isFocusable(a)).toBe(false);
  });
});
