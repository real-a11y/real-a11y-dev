// The keys CDP never sends (`aria-current`, `aria-sort`, position/index/count/
// span, placeholder), read from the DOM walk and decoded by core's
// `nativePageFacets`, next to the `aria-valuetext` walk case in
// native-tree.test.ts.

import type { CDPSession } from "playwright";
import { describe, expect, it } from "vitest";

import { enrichFromDom } from "./native-dom.js";
import { buildNativeTree, type NativeDomInfo } from "./native-tree.js";

type RawNodes = Parameters<typeof buildNativeTree>[0];

/** A CDP client whose `DOM.getDocument` answers `root` (the flat read fails). */
function clientFor(root: unknown): CDPSession {
  return {
    send: async (method: string) => {
      if (method === "DOM.getDocument") return { root };
      throw new Error(`no ${method}`);
    },
  } as unknown as CDPSession;
}

const el = (
  backendNodeId: number,
  nodeName: string,
  attributes: string[],
  children: unknown[] = [],
) => ({ nodeId: backendNodeId, backendNodeId, nodeName, attributes, children });

const rawOf = (role: string, backendDOMNodeId: number, name = "x") =>
  [
    { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      role: { value: role },
      name: { value: name },
      backendDOMNodeId,
    },
  ] as RawNodes;

async function read(
  nodeName: string,
  attributes: string[],
  role: string,
  extra: string[] = [],
) {
  const root = {
    nodeId: 1,
    backendNodeId: 1,
    nodeName: "#document",
    nodeType: 9,
    children: [el(5, nodeName, [...attributes, ...extra])],
  };
  const { info } = await enrichFromDom(clientFor(root));
  const tree = buildNativeTree(rawOf(role, 5), info);
  return { info, node: tree.nodes.get("ax-dom-5")! };
}

describe("page keys on a native tree, from the DOM walk", () => {
  // What core's `ariaCurrent()` gives each value, as the DOM producer writes it.
  it.each([
    ["page", "page"],
    ["PAGE", "page"],
    ["garbage", true],
    ["false", false],
    ["true", true],
    ["", undefined],
  ])("gives aria-current=%j the state %j", async (value, expected) => {
    const { node } = await read(
      "A",
      ["href", "/", "aria-current", value],
      "link",
    );
    expect(node.a11y.states["current"]).toBe(expected);
    expect(node.a11y.role).toBe("link");
  });

  it("records the attributes in the a11y-bound record, never on the dom facet", async () => {
    const { info, node } = await read(
      "TH",
      ["aria-sort", "ascending", "value", "secret"],
      "columnheader",
    );
    expect(info.get(5)?.pageAttributes).toEqual({ "aria-sort": "ascending" });
    expect(node.a11y.properties["sort"]).toBe("ascending");
    expect(node.dom?.attributes).not.toHaveProperty("aria-sort");
    expect(node.dom?.attributes).not.toHaveProperty("value");
  });

  it("reads position, set size, the six index keys and the placeholder", async () => {
    const li = await read(
      "LI",
      ["aria-posinset", "7", "aria-setsize", "20"],
      "listitem",
    );
    expect(li.node.a11y.properties).toMatchObject({
      posinset: "7",
      setsize: "20",
    });
    const cell = await read(
      "DIV",
      ["aria-colindex", "3", "aria-colspan", "2", "aria-rowspan", "0"],
      "gridcell",
    );
    expect(cell.node.a11y.properties).toMatchObject({
      colindex: "3",
      colspan: "2",
      rowspan: "0",
    });
    const grid = await read(
      "DIV",
      ["aria-colcount", "10", "aria-rowcount", "-1"],
      "grid",
    );
    expect(grid.node.a11y.properties).toMatchObject({
      colcount: "10",
      rowcount: "-1",
    });
    const row = await read("DIV", ["aria-rowindex", "5"], "row");
    expect(row.node.a11y.properties["rowindex"]).toBe("5");
    const input = await read("INPUT", ["placeholder", "html ph"], "textbox");
    expect(input.node.a11y.properties["placeholder"]).toBe("html ph");
    const aria = await read("DIV", ["aria-placeholder", "aria ph"], "textbox");
    expect(aria.node.a11y.properties["placeholder"]).toBe("aria ph");
  });

  it("decodes against the printed role: no sort on a cell", async () => {
    const { node } = await read("TH", ["aria-sort", "ascending"], "cell");
    expect(node.a11y.properties["sort"]).toBeUndefined();
  });

  it("withholds a sensitive popup option marked only by aria-current", () => {
    const raw = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "combobox" },
        name: { value: "Card" },
        backendDOMNodeId: 80,
      },
      {
        nodeId: "3",
        parentId: "2",
        childIds: ["4"],
        role: { value: "listbox" },
        name: { value: "Months" },
        backendDOMNodeId: 81,
      },
      {
        nodeId: "4",
        parentId: "3",
        role: { value: "option" },
        name: { value: "March" },
        backendDOMNodeId: 82,
      },
    ] as RawNodes;
    const dom = new Map<number, NativeDomInfo>([
      [80, { tagName: "input", attributes: { autocomplete: "cc-exp-month" } }],
      [81, { tagName: "div", attributes: { role: "listbox" } }],
      [
        82,
        {
          tagName: "div",
          attributes: { role: "option" },
          pageAttributes: { "aria-current": "true" },
        },
      ],
    ]);
    // The same page with a field that is not sensitive keeps the state, so the
    // withholding above is the policy at work, not a missing read.
    const plain = new Map(dom);
    plain.set(80, { tagName: "input", attributes: { autocomplete: "off" } });
    expect(
      buildNativeTree(raw, plain).nodes.get("ax-dom-82")?.a11y.states[
        "current"
      ],
    ).toBe(true);
    const tree = buildNativeTree(raw, dom);
    expect(tree.nodes.get("ax-dom-82")?.a11y.states["current"]).toBeUndefined();
  });
});
