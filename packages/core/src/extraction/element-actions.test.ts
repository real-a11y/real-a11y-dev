import { describe, it, expect } from "vitest";

import { getActions } from "./element-actions.js";

function make(html: string): Element {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.appendChild(host);
  return host.firstElementChild!;
}

describe("getActions", () => {
  it("lets a tag's empty answer stand over the role", () => {
    expect(getActions(make('<input type="hidden" role="button">'))).toEqual([]);
  });

  it("falls through to the role when a link is not live", () => {
    expect(getActions(make('<a role="button">x</a>'))).toEqual(["click"]);
  });

  it("types into an editable combobox and clicks a select-only one", () => {
    expect(
      getActions(make('<div role="combobox" contenteditable="true"></div>')),
    ).toEqual(["focus", "type"]);
    expect(getActions(make('<div role="combobox"></div>'))).toEqual(["click"]);
  });

  it("offers submit on a submit input and stepping on a number input", () => {
    expect(getActions(make('<input type="submit">'))).toEqual([
      "click",
      "submit",
    ]);
    expect(getActions(make('<input type="number">'))).toEqual([
      "focus",
      "type",
      "increment",
      "decrement",
    ]);
  });

  it("falls back to type for a bare editing host and click for tabindex", () => {
    expect(getActions(make('<div contenteditable="true"></div>'))).toEqual([
      "focus",
      "type",
    ]);
    expect(getActions(make('<div tabindex="0"></div>'))).toEqual(["click"]);
  });

  it("gives a negative tabindex focusability, not a click", () => {
    // tabindex="-1" makes an element a script focus target (an error alert,
    // a status, a heading a page moves focus to), not a tab stop and not a
    // control. Chromium exposes only `focusable` for it.
    for (const html of [
      '<div tabindex="-1"></div>',
      '<div role="alert" tabindex="-1">Could not save.</div>',
      '<p role="status" tabindex="-1">Saved.</p>',
      '<h2 tabindex="-1">Step 2</h2>',
      '<div tabindex="-5"></div>',
    ]) {
      expect(getActions(make(html)), html).toEqual([]);
    }
  });

  it("reads tabindex as HTML parses it", () => {
    // HTML's integer parsing: leading whitespace and trailing junk are fine,
    // and a value with no integer is ignored, as if absent.
    expect(getActions(make('<div tabindex=" 0px"></div>'))).toEqual(["click"]);
    expect(getActions(make('<div tabindex="-1px"></div>'))).toEqual([]);
    expect(getActions(make('<div tabindex="abc"></div>'))).toEqual([]);
    expect(getActions(make('<div tabindex=""></div>'))).toEqual([]);
  });

  it("keeps the click a negative tabindex can't take from a widget", () => {
    // A roving-tabindex item is still the widget its role says.
    expect(
      getActions(make('<div role="menuitem" tabindex="-1">Copy</div>')),
    ).toEqual(["click"]);
    expect(
      getActions(make('<span role="link" tabindex="-1">Help</span>')),
    ).toEqual(["click"]);
    expect(
      getActions(make('<div tabindex="-1" onclick="go()">Go</div>')),
    ).toEqual(["click"]);
    // The role the tree shows decides, implicit or explicit: a grid's cells
    // and header cells carry no role attribute.
    const grid = make(`<table role="grid"><tr>
      <th id="h" tabindex="-1">Name</th><th id="r" scope="row" tabindex="-1">Ada</th>
      <td id="c" tabindex="-1">Admin</td></tr></table>`);
    for (const id of ["h", "r", "c"]) {
      expect(getActions(grid.querySelector(`#${id}`)!), id).toEqual(["click"]);
    }
    // A presentational role a focusable cell can't take: the tree shows the
    // gridcell, and so does its action.
    const none = make(`<table role="grid"><tr>
      <td id="n" role="none" tabindex="-1">Archived</td></tr></table>`);
    expect(getActions(none.querySelector("#n")!)).toEqual(["click"]);
    // A plain table's header cells and rows are not controls.
    const table = make(`<table><tr id="tr" tabindex="-1">
      <th id="th" tabindex="-1">Name</th><td id="td" tabindex="-1">Ada</td></tr></table>`);
    for (const id of ["tr", "th", "td"]) {
      expect(getActions(table.querySelector(`#${id}`)!), id).toEqual([]);
    }
    expect(
      getActions(make('<button type="button" tabindex="-1">Close</button>')),
    ).toEqual(["click"]);
  });

  it("gives a frame a focus action, with or without a tabindex", () => {
    expect(getActions(make("<iframe></iframe>"))).toEqual(["focus"]);
    expect(getActions(make('<iframe tabindex="0"></iframe>'))).toEqual([
      "focus",
    ]);
  });

  it("keeps an onclick frame's click and adds focus", () => {
    expect(getActions(make('<iframe onclick="x()"></iframe>'))).toEqual([
      "click",
      "focus",
    ]);
  });
});
