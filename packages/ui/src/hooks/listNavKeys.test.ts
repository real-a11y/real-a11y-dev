import type { ActionType, DomSemanticNode } from "@real-a11y-dev/core";
import { describe, expect, it, vi } from "vitest";

import {
  activateListRow,
  listNavIndex,
  typeAheadRowIndex,
} from "./listNavKeys.js";
import { createTypeAheadBuffer } from "./typeAhead.js";

/** A row with just the fields the helpers read. */
function row(
  id: string,
  fields: {
    name?: string;
    text?: string;
    role?: string;
    actions?: ActionType[];
  } = {},
): DomSemanticNode {
  return {
    id,
    a11y: { role: fields.role ?? "", name: fields.name ?? "" },
    dom: { textContent: fields.text ?? "" },
    interaction: { actions: fields.actions ?? [] },
  } as unknown as DomSemanticNode;
}

function key(k: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent("keydown", { key: k, cancelable: true, ...init });
}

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

describe("activateListRow", () => {
  function enter(target: DomSemanticNode, init: KeyboardEventInit = {}) {
    const onActivate = vi.fn();
    const onSelect = vi.fn();
    activateListRow(key("Enter", init), target, onActivate, onSelect);
    return { onActivate, onSelect };
  }

  it("activates a row that has an action, naming none", () => {
    const { onActivate, onSelect } = enter(row("a", { actions: ["click"] }));
    expect(onActivate).toHaveBeenCalledExactlyOnceWith("a", undefined);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("names the step down on Shift+Enter for a row that has one", () => {
    const slider = row("s", { actions: ["increment", "decrement"] });
    expect(
      enter(slider, { shiftKey: true }).onActivate,
    ).toHaveBeenCalledExactlyOnceWith("s", "decrement");
    expect(enter(slider).onActivate).toHaveBeenCalledExactlyOnceWith(
      "s",
      undefined,
    );
    // No step down to name: Shift+Enter is a plain Enter.
    expect(
      enter(row("b", { actions: ["click"] }), { shiftKey: true }).onActivate,
    ).toHaveBeenCalledExactlyOnceWith("b", undefined);
  });

  it("selects a row with nothing to do", () => {
    const { onActivate, onSelect } = enter(row("a"));
    expect(onActivate).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("a");
  });
});

describe("typeAheadRowIndex", () => {
  const rows = [
    row("a", { name: "Alpha" }),
    row("b", { text: "  Beta " }),
    row("c", { role: "combobox" }),
    row("d"),
  ];

  it("matches a row's name, else its trimmed text, else its role", () => {
    for (const [letter, index] of [
      ["a", 0],
      ["b", 1],
      ["c", 2],
    ] as const) {
      const e = key(letter);
      expect(typeAheadRowIndex(e, createTypeAheadBuffer(), rows, -1)).toBe(
        index,
      );
      expect(e.defaultPrevented).toBe(true);
    }
  });

  it("claims and buffers a type-ahead key that matches no row", () => {
    const buffer = createTypeAheadBuffer();
    const e = key("z");
    expect(typeAheadRowIndex(e, buffer, rows, 0)).toBe(-1);
    expect(e.defaultPrevented).toBe(true);
    expect(buffer.get()).toBe("z");
    buffer.clear();
  });

  it("leaves a key that isn't type-ahead, and any key on an empty list", () => {
    const buffer = createTypeAheadBuffer();
    for (const e of [key("a", { ctrlKey: true }), key("/"), key("Tab")]) {
      expect(typeAheadRowIndex(e, buffer, rows, 0)).toBe(-1);
      expect(e.defaultPrevented).toBe(false);
    }
    const onEmpty = key("a");
    expect(typeAheadRowIndex(onEmpty, buffer, [], 0)).toBe(-1);
    expect(onEmpty.defaultPrevented).toBe(false);
    expect(buffer.get()).toBe("");
  });

  it("searches on from the current row", () => {
    const twoBs = [row("x", { name: "Beta" }), row("y", { name: "Blue" })];
    expect(typeAheadRowIndex(key("b"), createTypeAheadBuffer(), twoBs, 0)).toBe(
      1,
    );
  });
});
