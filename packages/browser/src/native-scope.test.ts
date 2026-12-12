// A native tree scoped to one element (`NativeBuildOptions.root`): the cut
// `buildNativeTree` makes once the whole document is read and classified.
// Hand-built `getFullAXTree` payloads, in the shape Chromium 159 answers with:
// a bare `<div>` is a `generic` node of its own, with its children under it.

import { serializeTree } from "@real-a11y-dev/serialize";
import { describe, expect, it } from "vitest";

import {
  buildNativeTree,
  type NativeDomInfo,
  type NativeFramePayload,
} from "./native-tree.js";

type RawNodes = Parameters<typeof buildNativeTree>[0];
type RawNode = RawNodes[number];

const PASSWORD_SECRET = "hunter2-SECRET";

/** One raw AX node whose DOM element has the same number. */
const ax = (
  id: number,
  role: string,
  name = "",
  childIds: number[] = [],
  extra: Partial<RawNode> = {},
): RawNode =>
  ({
    nodeId: String(id),
    backendDOMNodeId: id,
    role: { type: "role", value: role },
    name: { type: "computedString", value: name },
    childIds: childIds.map(String),
    ...extra,
  }) as RawNode;

/** `nodes` with each one's `parentId` filled in from the `childIds`. */
function linked(nodes: RawNode[]): RawNodes {
  const parentOf = new Map<string, string>();
  for (const n of nodes) {
    for (const c of n.childIds ?? []) parentOf.set(c, n.nodeId);
  }
  return nodes.map((n) => {
    const parentId = parentOf.get(n.nodeId);
    return parentId === undefined ? n : { ...n, parentId };
  });
}

const focused = {
  properties: [{ name: "focused", value: { type: "boolean", value: true } }],
};

/**
 * The page:
 *
 *     <header><button>Menu</button></header>
 *     <main>
 *       <div id="wrap">
 *         <h1>Title</h1> <button>Save</button> <iframe title="Help">
 *       </div>
 *       <input type="password" aria-label="Password" value="…">
 *     </main>
 *     <footer><button>Support</button> <iframe title="Ads"></footer>
 */
function page(focus: "menu" | "save" | "none" = "none"): RawNodes {
  return linked([
    ax(1, "RootWebArea", "Page", [2]),
    ax(2, "none", "", [3], { ignored: true }),
    ax(3, "none", "", [10, 20, 30], { ignored: true }),
    ax(10, "banner", "", [11]),
    ax(11, "button", "Menu", [], focus === "menu" ? focused : {}),
    ax(20, "main", "", [21, 25]),
    ax(21, "generic", "", [22, 23, 24]),
    ax(22, "heading", "Title"),
    ax(23, "button", "Save", [], focus === "save" ? focused : {}),
    ax(24, "Iframe", "Help"),
    ax(25, "textbox", "Password", [], { value: { value: PASSWORD_SECRET } }),
    ax(30, "contentinfo", "", [31, 32]),
    ax(31, "button", "Support"),
    ax(32, "Iframe", "Ads"),
  ]);
}

/** A same-process frame's document: backend ids go on from the page's. */
const frame = (
  ownerId: string,
  first: number,
  button: string,
): NativeFramePayload => ({
  ownerId,
  rawNodes: linked([
    ax(first, "RootWebArea", "", [first + 1]),
    ax(first + 1, "button", button),
  ]),
});

const frames = [
  frame("ax-dom-24", 100, "Inside frame"),
  frame("ax-dom-32", 200, "Outside frame"),
];

const dom = new Map<number, NativeDomInfo>([
  [20, { tagName: "main", attributes: {}, locator: "main" }],
  [21, { tagName: "div", attributes: { id: "wrap" }, locator: "#wrap" }],
  [25, { tagName: "input", attributes: { type: "password" } }],
  // In the document, and in no accessibility tree: `display: none`.
  [40, { tagName: "div", attributes: { id: "gone" }, locator: "#gone" }],
]);

const whole = (focus?: "menu" | "save") =>
  buildNativeTree(page(focus), dom, "159", { frames });

const scoped = (
  backendNodeId: number,
  selector: string,
  focus?: "menu" | "save",
) =>
  buildNativeTree(page(focus), dom, "159", {
    frames,
    root: { backendNodeId, selector },
  });

describe("buildNativeTree — scoped to a root element", () => {
  it("roots the tree at the element's own row when the tree keeps one", () => {
    const tree = scoped(20, "main");
    expect(tree.rootId).toBe("ax-dom-20");
    expect(tree.nodes.get(tree.rootId)).toMatchObject({
      parentId: null,
      depth: 0,
      a11y: { role: "main" },
    });
    expect(serializeTree(tree)).toBe(
      [
        "main",
        '  heading "Title"',
        '  button "Save"',
        '  html-iframe "Help"',
        '    button "Inside frame"',
        '  textbox "Password"',
      ].join("\n"),
    );
  });

  it("holds nothing from outside the root", () => {
    const tree = scoped(20, "main");
    const names = [...tree.nodes.values()].map((n) => n.a11y.name);
    expect(names).not.toContain("Menu");
    expect(names).not.toContain("Support");
    expect(names).not.toContain("Outside frame");
    expect(tree.nodes.has("ax-dom-10")).toBe(false);
    expect(tree.nodes.has("ax-dom-30")).toBe(false);
  });

  it("gives an element the tree keeps no row for a generic row of its own", () => {
    const tree = scoped(21, "#wrap");
    expect(tree.rootId).toBe("ax-dom-21");
    expect(tree.nodes.get("ax-dom-21")).toStrictEqual({
      id: "ax-dom-21",
      parentId: null,
      childIds: ["ax-dom-22", "ax-dom-23", "ax-dom-24"],
      depth: 0,
      a11y: {
        role: "generic",
        name: "",
        description: "",
        states: {},
        properties: {},
        isExposedToAT: true,
      },
      dom: {
        tagName: "div",
        attributes: {},
        textContent: null,
        descendantText: "",
        isHidden: false,
        locator: "#wrap",
      },
    });
    // The serializers leave a `generic` out unless asked, so the default text
    // is what the element holds, from the left margin.
    expect(serializeTree(tree)).toBe(
      [
        'heading "Title"',
        'button "Save"',
        'html-iframe "Help"',
        '  button "Inside frame"',
      ].join("\n"),
    );
    expect(serializeTree(tree, { includeGeneric: true })).toBe(
      [
        "generic",
        '  heading "Title"',
        '  button "Save"',
        '  html-iframe "Help"',
        '    button "Inside frame"',
      ].join("\n"),
    );
  });

  it("leaves every row inside the root as the whole-document tree has it", () => {
    const all = whole();
    for (const backendNodeId of [20, 21]) {
      const tree = scoped(backendNodeId, "sel");
      for (const node of tree.nodes.values()) {
        const same = all.nodes.get(node.id);
        if (!same) {
          // Only the row made for a root the tree kept none for.
          expect(node.id).toBe(tree.rootId);
          continue;
        }
        expect(node.a11y).toStrictEqual(same.a11y);
        expect(node.dom).toStrictEqual(same.dom);
        if (node.id !== tree.rootId) {
          expect(node.childIds).toStrictEqual(same.childIds);
        }
      }
    }
  });

  it("counts every depth from the root", () => {
    const tree = scoped(21, "#wrap");
    for (const node of tree.nodes.values()) {
      const parent = node.parentId ? tree.nodes.get(node.parentId) : undefined;
      expect(node.depth).toBe(parent ? parent.depth + 1 : 0);
      if (node.id !== tree.rootId) expect(parent).toBeDefined();
    }
  });

  it("an element outside the accessibility tree leaves its own row and nothing under it", () => {
    const tree = scoped(40, "#gone");
    expect([...tree.nodes.keys()]).toEqual(["ax-dom-40"]);
    expect(tree.nodes.get("ax-dom-40")).toMatchObject({
      parentId: null,
      childIds: [],
      // Not in Chromium's tree, so not given to assistive technology.
      a11y: { role: "generic", name: "", isExposedToAT: false },
      dom: { tagName: "div", locator: "#gone" },
    });
    expect(serializeTree(tree)).toBe("");
  });

  it("an element with no node of its own holds the rows of what it holds in the DOM", () => {
    // `<div id="bare" role="presentation">` around the heading and the
    // button: Chromium's tree has no node for it, and hangs both from <main>.
    const tree = buildNativeTree(page(), dom, "159", {
      frames,
      root: {
        backendNodeId: 50,
        selector: "#bare",
        // Out of document order, and with a node the tree keeps no row for.
        within: new Set([23, 22, 99]),
      },
    });
    expect(tree.rootId).toBe("ax-dom-50");
    expect(tree.nodes.get("ax-dom-50")).toMatchObject({
      parentId: null,
      childIds: ["ax-dom-22", "ax-dom-23"],
      a11y: { role: "generic", name: "", isExposedToAT: false },
    });
    expect([...tree.nodes.keys()]).toEqual([
      "ax-dom-50",
      "ax-dom-22",
      "ax-dom-23",
    ]);
    expect(tree.nodes.get("ax-dom-22")).toMatchObject({
      parentId: "ax-dom-50",
      depth: 1,
    });
    expect(serializeTree(tree)).toBe(
      ['heading "Title"', 'button "Save"'].join("\n"),
    );
  });

  it("reads the DOM only for an element with no node: one with a node is cut at it", () => {
    // <main> has a node, so what it holds is what Chromium's tree puts under
    // it. A `within` naming the footer's button changes nothing.
    const tree = buildNativeTree(page(), dom, "159", {
      frames,
      root: { backendNodeId: 20, selector: "main", within: new Set([31]) },
    });
    expect(tree.nodes.has("ax-dom-31")).toBe(false);
    expect(serializeTree(tree)).toBe(serializeTree(scoped(20, "main")));
  });

  it("an element the DOM walk never saw still gets a row, with no dom facet", () => {
    const tree = scoped(41, "#late");
    expect([...tree.nodes.keys()]).toEqual(["ax-dom-41"]);
    expect(tree.nodes.get("ax-dom-41")?.dom).toBeUndefined();
  });

  it("keeps focus that is inside the root, and drops focus that is outside it", () => {
    expect(whole("menu").focusedId).toBe("ax-dom-11");
    expect(scoped(20, "main", "menu").focusedId).toBeUndefined();
    expect(scoped(20, "main", "save").focusedId).toBe("ax-dom-23");
    expect(scoped(21, "#wrap", "save").focusedId).toBe("ax-dom-23");
  });

  it("withholds a sensitive value exactly as the whole-document tree does", () => {
    expect(whole().nodes.get("ax-dom-25")?.a11y.value).toBe("[redacted]");
    for (const [backendNodeId, selector] of [
      [20, "main"],
      [25, "input"],
    ] as const) {
      const tree = scoped(backendNodeId, selector);
      expect(tree.nodes.get("ax-dom-25")?.a11y.value).toBe("[redacted]");
      expect(JSON.stringify([...tree.nodes.values()])).not.toContain(
        PASSWORD_SECRET,
      );
    }
    // Strict mode holds on a scoped tree too, and says so.
    const strict = buildNativeTree(page(), dom, "159", {
      redactInput: true,
      root: { backendNodeId: 25, selector: "input" },
    });
    expect(strict.nodes.get("ax-dom-25")?.a11y.value).toBeUndefined();
    expect(strict.source).toMatchObject({ redactInput: true, root: "input" });
  });

  it("stamps the selector on a scoped tree's source, and nothing on a whole one", () => {
    expect(scoped(21, "#wrap").source).toEqual({
      producer: "native",
      chrome: "159",
      root: "#wrap",
    });
    expect(whole().source).toEqual({ producer: "native", chrome: "159" });
  });
});
