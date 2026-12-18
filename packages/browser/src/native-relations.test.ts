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
