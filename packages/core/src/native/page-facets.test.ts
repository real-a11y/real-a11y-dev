import { describe, expect, it } from "vitest";

import { nativePropertyKey } from "../a11y-properties.js";
import { ariaCurrent } from "../extraction/aria-tokens.js";

import { nativeAXFacets } from "./ax-facets.js";
import {
  NATIVE_PAGE_ATTRIBUTES,
  nativePageAttributes,
  nativePageFacets,
} from "./page-facets.js";

const facets = (
  attributes: Record<string, string>,
  tag: string,
  role: string,
) => nativePageFacets(attributes, tag, role);

describe("nativePageAttributes", () => {
  it("keeps only the attributes the decoder reads, as CDP lists them", () => {
    expect(
      nativePageAttributes([
        "id",
        "x",
        "aria-current",
        "page",
        "value",
        "secret",
        "aria-sort",
        "ascending",
      ]),
    ).toEqual({ "aria-current": "page", "aria-sort": "ascending" });
    expect(
      nativePageAttributes(["id", "x", "value", "secret"]),
    ).toBeUndefined();
    expect(NATIVE_PAGE_ATTRIBUTES.has("value")).toBe(false);
  });
});

describe("nativePageFacets: current", () => {
  it.each(["page", "PAGE", "garbage", "false", "", "true", "step"])(
    "decodes aria-current=%j as ariaCurrent() does",
    (value) => {
      const expected = ariaCurrent(value);
      const { states } = facets({ "aria-current": value }, "a", "link");
      if (expected === null) expect(states).toEqual({});
      else expect(states).toEqual({ current: expected });
    },
  );

  it("carries no state when the attribute is absent", () => {
    expect(facets({}, "a", "link").states).toEqual({});
  });
});

describe("nativePageFacets: properties", () => {
  it("reads sort on a column or row header only, as a token", () => {
    expect(
      facets({ "aria-sort": " Ascending " }, "th", "columnheader").properties,
    ).toEqual({ sort: "ascending" });
    expect(
      facets({ "aria-sort": "other" }, "th", "rowheader").properties,
    ).toEqual({
      sort: "other",
    });
    expect(
      facets({ "aria-sort": "none" }, "th", "columnheader").properties,
    ).toEqual({});
    expect(
      facets({ "aria-sort": "ascending" }, "td", "cell").properties,
    ).toEqual({});
  });

  it("reads position and set size on the roles that support them", () => {
    const attrs = { "aria-posinset": "7", "aria-setsize": "20" };
    expect(facets(attrs, "li", "listitem").properties).toEqual({
      posinset: "7",
      setsize: "20",
    });
    expect(
      facets({ "aria-posinset": "4", "aria-setsize": "-1" }, "div", "option")
        .properties,
    ).toEqual({ posinset: "4", setsize: "-1" });
    expect(facets(attrs, "div", "button").properties).toEqual({});
    expect(
      facets({ "aria-posinset": "0", "aria-setsize": "x" }, "li", "listitem")
        .properties,
    ).toEqual({});
  });

  it("reads the index, count and span keys against their roles and minimums", () => {
    expect(
      facets({ "aria-colcount": "10", "aria-rowcount": "-1" }, "div", "grid")
        .properties,
    ).toEqual({ colcount: "10", rowcount: "-1" });
    expect(facets({ "aria-rowindex": "5" }, "div", "row").properties).toEqual({
      rowindex: "5",
    });
    expect(
      facets(
        { "aria-colindex": "3", "aria-colspan": "2", "aria-rowspan": "0" },
        "div",
        "gridcell",
      ).properties,
    ).toEqual({ colindex: "3", colspan: "2", rowspan: "0" });
    expect(
      facets({ "aria-colindex": "0" }, "div", "gridcell").properties,
    ).toEqual({});
    expect(facets({ "aria-colcount": "3" }, "div", "row").properties).toEqual(
      {},
    );
  });

  it("reads the placeholder: HTML attribute first, aria-placeholder on a textbox", () => {
    expect(
      facets(
        { placeholder: " html ph ", "aria-placeholder": "aria" },
        "input",
        "textbox",
      ).properties,
    ).toEqual({ placeholder: "html ph" });
    expect(
      facets({ "aria-placeholder": " aria ph " }, "div", "textbox").properties,
    ).toEqual({ placeholder: "aria ph" });
    expect(
      facets(
        { placeholder: "", "aria-placeholder": "aria ph" },
        "input",
        "textbox",
      ).properties,
    ).toEqual({ placeholder: "aria ph" });
    // The HTML attribute counts on <input> and <textarea> only.
    expect(facets({ placeholder: "x" }, "div", "textbox").properties).toEqual(
      {},
    );
    // aria-placeholder is for textbox and searchbox, not a combobox.
    expect(
      facets({ "aria-placeholder": "x" }, "div", "combobox").properties,
    ).toEqual({});
    expect(
      facets({ placeholder: "Search" }, "input", "searchbox").properties,
    ).toEqual({ placeholder: "Search" });
  });
});

describe("the key table", () => {
  it("never takes these keys from CDP, so only the page read counts", () => {
    for (const key of [
      "posinset",
      "setsize",
      "sort",
      "colindex",
      "colcount",
      "colspan",
      "rowindex",
      "rowcount",
      "rowspan",
      "placeholder",
      "captions",
    ]) {
      expect(nativePropertyKey(key)).toBeUndefined();
    }
  });

  it("ignores a raw AX node's setsize property", () => {
    const { properties } = nativeAXFacets({
      role: { value: "listitem" },
      properties: [
        { name: "setsize", value: { type: "integer", value: 9 } },
        { name: "sort", value: { type: "token", value: "ascending" } },
      ],
    });
    expect(properties).toEqual({});
  });
});
