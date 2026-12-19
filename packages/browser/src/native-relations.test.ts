// `a11y.relations` on the native producer, built from hand-written raw AX
// nodes shaped as Chromium sends them (`relatedNodes` on an idref property).
import { describe, expect, it } from "vitest";

import { buildNativeTree } from "./native-tree.js";

type RawNodes = Parameters<typeof buildNativeTree>[0];

const idref = (...backendIds: number[]) => ({
  type: "idrefList",
  relatedNodes: backendIds.map((backendDOMNodeId) => ({ backendDOMNodeId })),
});

/** A document holding `button "Details"` with `properties`, and a panel. */
function page(
  properties: Array<{ name: string; value: unknown }>,
  panelRole = "generic",
  panelName = "",
): RawNodes {
  return [
    {
      nodeId: "1",
      role: { value: "RootWebArea" },
      childIds: ["2", "3"],
      backendDOMNodeId: 1,
    },
    {
      nodeId: "2",
      parentId: "1",
      role: { value: "button" },
      name: { value: "Details" },
      backendDOMNodeId: 10,
      properties,
    },
    {
      nodeId: "3",
      parentId: "1",
      role: { value: panelRole },
      name: { value: panelName },
      childIds: ["4"],
      backendDOMNodeId: 11,
    },
    {
      nodeId: "4",
      parentId: "3",
      role: { value: "button" },
      name: { value: "Inner" },
      backendDOMNodeId: 12,
    },
  ] as RawNodes;
}

const rowsOf = (raw: RawNodes) => {
  const tree = buildNativeTree(raw);
  const byBackend = new Map(
    [...tree.nodes.values()].map((n) => [n.id, n] as const),
  );
  return { tree, byBackend };
};

describe("a11y.relations (native producer)", () => {
  it("names the targets by tree-node id, in author order, duplicates kept", () => {
    const { tree } = rowsOf(
      page([
        { name: "controls", value: idref(11, 10, 11) },
        { name: "flowto", value: idref(11) },
      ]),
    );
    const button = tree.nodes.get("ax-dom-10")!;
    expect(button.a11y.relations).toEqual({
      controls: ["ax-dom-11", "ax-dom-10", "ax-dom-11"],
      flowto: ["ax-dom-11"],
    });
  });

  it("keeps a generic a relation names, as a row", () => {
    const { tree } = rowsOf(page([{ name: "controls", value: idref(11) }]));
    expect(tree.nodes.get("ax-dom-11")?.a11y.role).toBe("generic");
  });

  it("folds the same generic when nothing names it", () => {
    const { tree } = rowsOf(page([]));
    expect(tree.nodes.has("ax-dom-11")).toBe(false);
  });

  it("drops a target the tree does not hold, and sets no empty list", () => {
    const { tree } = rowsOf(page([{ name: "controls", value: idref(99) }]));
    expect(tree.nodes.get("ax-dom-10")!.a11y.relations).toBeUndefined();
  });

  it("holds activedescendant to one id, from a relatedNodes-only property", () => {
    const { tree } = rowsOf(
      page([{ name: "activedescendant", value: idref(11) }], "option", "Spain"),
    );
    expect(tree.nodes.get("ax-dom-10")!.a11y.relations).toEqual({
      activedescendant: ["ax-dom-11"],
    });
  });

  it("every id it names is a key of the same tree's nodes", () => {
    const { tree } = rowsOf(
      page([{ name: "details", value: idref(11, 12, 99) }]),
    );
    for (const node of tree.nodes.values()) {
      for (const ids of Object.values(node.a11y.relations ?? {})) {
        for (const id of ids) expect(tree.nodes.has(id)).toBe(true);
      }
    }
  });
});

describe("a link to one item of a withheld choice (native producer)", () => {
  const raw = (controls: number[]) =>
    [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "combobox" },
        name: { value: "Expiry month" },
        value: { value: "04" },
        backendDOMNodeId: 20,
        properties: [{ name: "controls", value: idref(...controls) }],
      },
      {
        nodeId: "3",
        parentId: "2",
        childIds: ["4", "5"],
        role: { value: "listbox" },
        name: { value: "Months" },
        backendDOMNodeId: 21,
      },
      ...["01", "04"].map((label, i) => ({
        nodeId: String(4 + i),
        parentId: "3",
        role: { value: "option" },
        name: { value: label },
        properties: [{ name: "selected", value: { value: label === "04" } }],
        backendDOMNodeId: 22 + i,
      })),
    ] as RawNodes;
  const dom = (tagName: string, attributes: Record<string, string> = {}) => ({
    tagName,
    attributes,
  });
  const enrichment = (autocomplete?: string) =>
    new Map([
      [20, dom("select", autocomplete ? { autocomplete } : {})],
      [21, dom("div")],
      [22, dom("option")],
      [23, dom("option")],
    ]);
  const controlsOf = (controls: number[], autocomplete?: string) =>
    buildNativeTree(raw(controls), enrichment(autocomplete)).nodes.get(
      "ax-dom-20",
    )?.a11y.relations?.controls;

  it("is dropped when a sensitive field names the chosen option, so the link does not say which is chosen", () => {
    expect(controlsOf([23], "cc-exp-month")).toBeUndefined();
    expect(controlsOf([22], "cc-exp-month")).toBeUndefined();
  });

  it("still names the popup around the items", () => {
    expect(controlsOf([21], "cc-exp-month")).toEqual(["ax-dom-21"]);
  });

  it("keeps the link on an ordinary field", () => {
    expect(controlsOf([23])).toEqual(["ax-dom-23"]);
  });
});

describe("a link to a cell of a withheld grid choice (native producer)", () => {
  const raw = (target: number) =>
    [
      { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        role: { value: "combobox" },
        name: { value: "Expiry" },
        value: { value: "04" },
        backendDOMNodeId: 20,
        properties: [
          { name: "activedescendant", value: idref(target) },
          { name: "controls", value: idref(21) },
        ],
      },
      {
        nodeId: "3",
        parentId: "1",
        childIds: ["4"],
        role: { value: "grid" },
        name: { value: "Months" },
        backendDOMNodeId: 21,
      },
      // A cell carrying no state of its own: nothing to withhold, and still
      // the one a link would single out.
      {
        nodeId: "4",
        parentId: "3",
        role: { value: "gridcell" },
        name: { value: "04" },
        backendDOMNodeId: 22,
      },
    ] as RawNodes;
  const dom = (tagName: string, attributes: Record<string, string> = {}) => ({
    tagName,
    attributes,
  });
  const read = (autocomplete?: string) =>
    buildNativeTree(
      raw(22),
      new Map([
        [20, dom("input", autocomplete ? { autocomplete } : {})],
        [21, dom("div")],
        [22, dom("div")],
      ]),
    ).nodes.get("ax-dom-20")?.a11y.relations;

  it("drops the link to the cell and keeps the one to the grid", () => {
    expect(read("cc-exp")).toEqual({ controls: ["ax-dom-21"] });
  });

  it("keeps both on an ordinary field", () => {
    expect(read()).toEqual({
      controls: ["ax-dom-21"],
      activedescendant: ["ax-dom-22"],
    });
  });
});
