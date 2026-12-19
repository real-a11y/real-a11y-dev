import { describe, expect, it } from "vitest";

import { normalizeNativeAX, type RawNativeAXNode } from "./ax-normalize.js";
import { nativeAXRelatedIds, nativeAXRelations } from "./ax-relations.js";

const idref = (...ids: number[]) => ({
  type: "idrefList",
  relatedNodes: ids.map((backendDOMNodeId) => ({ backendDOMNodeId })),
});
const idOf = (backend: number) => `ax-dom-${backend}`;

describe("nativeAXRelations", () => {
  it("reads each relation's targets in order, duplicates kept", () => {
    expect(
      nativeAXRelations(
        {
          properties: [
            { name: "controls", value: idref(2, 3, 2) },
            { name: "errormessage", value: idref(4) },
            { name: "level", value: { type: "integer", value: 2 } },
          ],
        },
        idOf,
        () => true,
      ),
    ).toEqual({
      controls: ["ax-dom-2", "ax-dom-3", "ax-dom-2"],
      errormessage: ["ax-dom-4"],
    });
  });

  it("drops a target the tree lacks, and returns nothing when none is left", () => {
    expect(
      nativeAXRelations(
        { properties: [{ name: "details", value: idref(2) }] },
        idOf,
        () => false,
      ),
    ).toBeUndefined();
  });

  it("holds activedescendant to one id", () => {
    expect(
      nativeAXRelations(
        { properties: [{ name: "activedescendant", value: idref(5, 6) }] },
        idOf,
        () => true,
      ),
    ).toEqual({ activedescendant: ["ax-dom-5"] });
  });

  it("does not read owns, labelledby or describedby", () => {
    expect(
      nativeAXRelations(
        {
          properties: [
            { name: "owns", value: idref(2) },
            { name: "labelledby", value: idref(2) },
            { name: "describedby", value: idref(2) },
          ],
        },
        idOf,
        () => true,
      ),
    ).toBeUndefined();
  });
});

describe("a generic a relation resolves", () => {
  const raw = (withRelation: boolean): RawNativeAXNode[] => [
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
      name: { value: "More" },
      backendDOMNodeId: 10,
      ...(withRelation
        ? { properties: [{ name: "controls", value: idref(11) }] }
        : {}),
    } as RawNativeAXNode,
    {
      nodeId: "3",
      parentId: "1",
      role: { value: "generic" },
      backendDOMNodeId: 11,
      childIds: ["4"],
    },
    {
      nodeId: "4",
      parentId: "3",
      role: { value: "button" },
      name: { value: "Inner" },
      backendDOMNodeId: 12,
    },
  ];

  it("names the source and the target as related", () => {
    expect([...nativeAXRelatedIds(raw(true))].sort()).toEqual(["2", "3"]);
    expect(nativeAXRelatedIds(raw(false)).size).toBe(0);
  });

  it("is kept by the normalizer, and folded without the relation", () => {
    const kept = normalizeNativeAX(raw(true)).map((n) => n.id);
    expect(kept).toContain("ax-dom-11");
    expect(normalizeNativeAX(raw(false)).map((n) => n.id)).not.toContain(
      "ax-dom-11",
    );
  });

  it("ignores an ignored target", () => {
    const nodes = raw(true);
    nodes[2] = { ...nodes[2]!, ignored: true };
    expect(nativeAXRelatedIds(nodes).size).toBe(0);
  });
});

describe("a generic a relation resolves, and what it hides from the nodes around it", () => {
  const idrefs = (...ids: number[]) => ({
    type: "idrefList",
    relatedNodes: ids.map((backendDOMNodeId) => ({ backendDOMNodeId })),
  });

  it("keeps an unnamed form a relation names, as it keeps an unnamed generic", () => {
    const raw: RawNativeAXNode[] = [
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
        name: { value: "More" },
        backendDOMNodeId: 10,
        properties: [{ name: "controls", value: idrefs(11) }],
      } as RawNativeAXNode,
      {
        nodeId: "3",
        parentId: "1",
        role: { value: "form" },
        name: { value: "" },
        backendDOMNodeId: 11,
        childIds: ["4"],
      },
      {
        nodeId: "4",
        parentId: "3",
        role: { value: "button" },
        name: { value: "Go" },
        backendDOMNodeId: 12,
      },
    ];
    expect(normalizeNativeAX(raw).map((n) => [n.id, n.role])).toContainEqual([
      "ax-dom-11",
      "generic",
    ]);
  });

  it("still names a list item from the text of the wrapper a relation keeps", () => {
    const raw = (withRelation: boolean): RawNativeAXNode[] => [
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
        name: { value: "More" },
        backendDOMNodeId: 10,
        ...(withRelation
          ? { properties: [{ name: "controls", value: idrefs(12) }] }
          : {}),
      } as RawNativeAXNode,
      {
        nodeId: "3",
        parentId: "1",
        role: { value: "listitem" },
        name: { value: "" },
        backendDOMNodeId: 11,
        childIds: ["4"],
      },
      {
        nodeId: "4",
        parentId: "3",
        role: { value: "generic" },
        name: { value: "" },
        backendDOMNodeId: 12,
        childIds: ["5"],
      },
      {
        nodeId: "5",
        parentId: "4",
        role: { value: "StaticText" },
        name: { value: "Alpha" },
        backendDOMNodeId: 13,
      },
    ];
    const item = (withRelation: boolean) =>
      normalizeNativeAX(raw(withRelation)).find((n) => n.role === "listitem");
    expect(item(false)?.name).toBe("Alpha");
    expect(item(true)?.name).toBe("Alpha");
    // The wrapper is still a row the relation can name.
    expect(normalizeNativeAX(raw(true)).map((n) => n.id)).toContain(
      "ax-dom-12",
    );
  });
});
