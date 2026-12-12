// `cutTextRuns` on trees built by hand, for what `buildNativeTree` never
// produces: a run whose pieces can't be worked out. The cut's ordinary cases
// run through the builder, in native-scope.test.ts.

import type { SemanticNode } from "@real-a11y-dev/core";
import { describe, expect, it } from "vitest";

import { cutTextRuns, type TextRunScope } from "./native-scope-text.js";

type Raw = TextRunScope["rawNodes"][number];

const raw = (
  id: number,
  role: string,
  name: string,
  parent?: number,
  childIds: number[] = [],
): Raw =>
  ({
    nodeId: String(id),
    backendDOMNodeId: id,
    role: { value: role },
    name: { value: name },
    childIds: childIds.map(String),
    ...(parent === undefined ? {} : { parentId: String(parent) }),
  }) as Raw;

const row = (
  id: number,
  role: string,
  name: string,
  parent: number | null,
  childIds: number[] = [],
): SemanticNode => ({
  id: `ax-dom-${id}`,
  parentId: parent === null ? null : `ax-dom-${parent}`,
  childIds: childIds.map((child) => `ax-dom-${child}`),
  depth: 0,
  a11y: {
    role,
    name,
    description: "",
    states: {},
    properties: {},
    isExposedToAT: true,
  },
});

const idOf = (node: Raw) => `ax-dom-${node.backendDOMNodeId}`;

// <p><b>Bold</b> text. <a>Details</a></p>, with the run's row keyed to the
// <b>'s text (7).
const RAW = [
  raw(2, "paragraph", "", undefined, [7, 8, 9]),
  raw(7, "StaticText", "Bold", 2),
  raw(8, "StaticText", " text. ", 2),
  raw(9, "link", "Details", 2),
];

const tree = (runName: string): Map<string, SemanticNode> =>
  new Map(
    [
      row(2, "paragraph", "", null, [7, 9]),
      row(7, "text", runName, 2),
      row(9, "link", "Details", 2),
    ].map((node) => [node.id, node]),
  );

const cuts = (
  nodes: Map<string, SemanticNode>,
  inside: string[],
  rawNodes: Raw[] = RAW,
) => cutTextRuns({ nodes, inside: new Set(inside), rawNodes, idOf });

describe("cutTextRuns", () => {
  it("cuts a run to the pieces inside the root", () => {
    const cut = cuts(tree("Bold text."), ["ax-dom-7"]).get("ax-dom-7");
    expect(cut).toMatchObject({ id: "ax-dom-7", a11y: { name: "Bold" } });
  });

  it("leaves out a run whose name is not its pieces joined, when its parent is outside", () => {
    // Something renamed the row since it was joined: its pieces are no
    // longer known to be what it shows.
    const result = cuts(tree("[redacted]"), ["ax-dom-7"]);
    expect([...result]).toEqual([["ax-dom-7", null]]);
  });

  it("takes the same run as it is when its parent is inside the root", () => {
    expect(cuts(tree("[redacted]"), ["ax-dom-2", "ax-dom-7"]).size).toBe(0);
  });

  it("leaves out a run it can't place among its parent's children", () => {
    // The row after the run comes from no node under the paragraph.
    const nodes = tree("Bold text.");
    nodes.get("ax-dom-2")!.childIds = ["ax-dom-7", "ax-dom-404"];
    expect([...cuts(nodes, ["ax-dom-7"])]).toEqual([["ax-dom-7", null]]);
  });

  it("has nothing to say about a run wholly inside, wholly outside, or from a frame", () => {
    expect(cuts(tree("Bold text."), ["ax-dom-7", "ax-dom-8"]).size).toBe(0);
    expect(cuts(tree("Bold text."), ["ax-dom-9"]).size).toBe(0);
    // A frame's rows are not the page's raw nodes.
    expect(cuts(tree("Bold text."), ["ax-dom-7"], []).size).toBe(0);
  });

  it("takes the row as it is when only white space fell outside", () => {
    // <p><b>Bold</b> <a>Details</a></p>: the space after the <b> is the
    // paragraph's, and the run reads the same without it.
    const spaced = [
      raw(2, "paragraph", "", undefined, [7, 8, 9]),
      raw(7, "StaticText", "Bold", 2),
      raw(8, "StaticText", " ", 2),
      raw(9, "link", "Details", 2),
    ];
    expect(cuts(tree("Bold"), ["ax-dom-7"], spaced).size).toBe(0);
  });

  it("gives a cut row the run's role and its own text, and nothing else", () => {
    const nodes = tree("Bold text.");
    const run = nodes.get("ax-dom-7")!;
    run.a11y.description = "from the first piece";
    run.dom = {
      tagName: "p",
      attributes: { title: "outside" },
      textContent: null,
      descendantText: "",
      isHidden: false,
    };
    // The root holds the second piece only.
    expect(cuts(nodes, ["ax-dom-8"]).get("ax-dom-7")).toEqual({
      id: "ax-dom-8",
      parentId: "ax-dom-2",
      childIds: [],
      depth: 0,
      a11y: {
        role: "text",
        name: "text.",
        description: "",
        states: {},
        properties: {},
        isExposedToAT: true,
      },
    });
  });

  it("survives a payload whose parents loop", () => {
    const looped = [
      raw(2, "paragraph", "", undefined, [7, 8, 9]),
      raw(7, "StaticText", "Bold", 2),
      raw(8, "StaticText", " text. ", 2),
      raw(9, "link", "Details", 30),
      raw(30, "generic", "", 31),
      raw(31, "generic", "", 30),
    ];
    expect([...cuts(tree("Bold text."), ["ax-dom-7"], looped)]).toEqual([
      ["ax-dom-7", null],
    ]);
  });
});
