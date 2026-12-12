// A native tree scoped to one element (`NativeBuildOptions.root`): the cut
// `buildNativeTree` makes once the whole document is read and classified.
// Hand-built `getFullAXTree` payloads, in the shape Chromium 159 answers with:
// a bare `<div>` is a `generic` node of its own, with its children under it.

import { serializeTree } from "@real-a11y-dev/serialize";
import { describe, expect, it } from "vitest";

import { scopedTreeIsEmpty } from "./native-scope.js";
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

  describe("a root with no node, inside a run of text", () => {
    // `<p>…<a>Details</a></p>`, with an inline element Chromium has no node
    // for (`<b>`, DOM node 50): its text is the paragraph's own, in one run
    // with the text around it. `texts` are the paragraph's text nodes.
    const paragraph = (
      children: Array<[id: number, role: string, name?: string]>,
      extra: RawNode[] = [],
    ): RawNodes =>
      linked([
        ax(1, "RootWebArea", "Page", [2]),
        ax(
          2,
          "paragraph",
          "",
          children.map(([id]) => id),
        ),
        ...children.map(([id, role, name]) => ax(id, role, name)),
        ...extra,
      ]);
    const cut = (nodes: RawNodes, within: number[], redactInput = false) =>
      buildNativeTree(nodes, new Map(), "159", {
        redactInput,
        root: { backendNodeId: 50, selector: "b", within: new Set(within) },
      });
    const LINK: [number, string, string] = [9, "link", "Details"];

    it("keeps only the root's part of a run that starts outside it", () => {
      // <p>Pure <b>bold</b> text. <a>Details</a></p>
      const nodes = paragraph([
        [5, "StaticText", "Pure "],
        [7, "StaticText", "bold"],
        [8, "StaticText", " text. "],
        LINK,
      ]);
      expect(serializeTree(buildNativeTree(nodes, new Map(), "159"))).toBe(
        ["paragraph", '  text "Pure bold text."', '  link "Details"'].join(
          "\n",
        ),
      );
      const tree = cut(nodes, [7]);
      expect(serializeTree(tree)).toBe('text "bold"');
      // A row of its own, under the root, with the id of its first text.
      expect(tree.nodes.get("ax-dom-7")).toMatchObject({
        parentId: "ax-dom-50",
        childIds: [],
        depth: 1,
        a11y: { role: "text", name: "bold" },
      });
      expect(tree.nodes.has("ax-dom-5")).toBe(false);
    });

    it("keeps none of the text after the root in a run that starts inside it", () => {
      // <p><b>Bold</b> text. <a>Details</a></p>
      const nodes = paragraph([
        [7, "StaticText", "Bold"],
        [8, "StaticText", " text. "],
        LINK,
      ]);
      expect(serializeTree(cut(nodes, [7]))).toBe('text "Bold"');
    });

    it("cuts each run the root crosses, and keeps the rows between them", () => {
      // <p>One <i>two <a>Details</a> three</i> four</p>
      const nodes = paragraph([
        [5, "StaticText", "One "],
        [6, "StaticText", "two "],
        LINK,
        [10, "StaticText", " three"],
        [11, "StaticText", " four"],
      ]);
      expect(serializeTree(cut(nodes, [6, 9, 10]))).toBe(
        ['text "two"', 'link "Details"', 'text "three"'].join("\n"),
      );
    });

    it("takes a run that is wholly inside as the whole tree's own row", () => {
      // <p><b>Bold</b><a>Details</a> after</p>
      const nodes = paragraph([
        [7, "StaticText", "Bold"],
        LINK,
        [10, "StaticText", " after"],
      ]);
      const tree = cut(nodes, [7]);
      expect(serializeTree(tree)).toBe('text "Bold"');
      const own = buildNativeTree(nodes, new Map(), "159").nodes.get(
        "ax-dom-7",
      );
      expect(tree.nodes.get("ax-dom-7")).toEqual({
        ...own,
        parentId: "ax-dom-50",
        depth: 1,
      });
    });

    it("reads a line break inside the root as the space the run gave it", () => {
      // <p>a <b>b<br>c</b> d <a>Details</a></p>
      const nodes = paragraph([
        [5, "StaticText", "a "],
        [6, "StaticText", "b"],
        [7, "LineBreak", "\n"],
        [8, "StaticText", "c"],
        [10, "StaticText", " d "],
        LINK,
      ]);
      expect(serializeTree(cut(nodes, [6, 7, 8]))).toBe('text "b c"');
    });

    it("leaves out a root that holds only white space", () => {
      const nodes = paragraph([
        [6, "StaticText", " "],
        [8, "StaticText", "text "],
        LINK,
      ]);
      expect(serializeTree(cut(nodes, [6]))).toBe("");
    });

    it("has no run to cut where strict mode withholds an editor's text", () => {
      // Strict mode blanks an editor's content before the rows are made, so
      // the paragraph prints no `text` row at all, whole or scoped. A row
      // renamed after it was joined is native-scope-text.test.ts's case.
      const nodes = linked([
        ax(1, "RootWebArea", "Page", [2]),
        ax(2, "paragraph", "", [5, 7, 8, 9], {
          properties: [
            { name: "editable", value: { type: "token", value: "richtext" } },
          ],
        }),
        ax(5, "StaticText", "Dear "),
        ax(7, "StaticText", "SECRET-NAME"),
        ax(8, "StaticText", ", hello "),
        ax(9, "link", "Details"),
      ]);
      expect(serializeTree(cut(nodes, [7]))).toBe('text "SECRET-NAME"');
      const strict = serializeTree(
        buildNativeTree(nodes, new Map(), "159", { redactInput: true }),
      );
      expect(strict).toBe(["paragraph", '  link "[redacted]"'].join("\n"));
      expect(serializeTree(cut(nodes, [7], true))).toBe("");
    });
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

  describe("scopedTreeIsEmpty", () => {
    it("is true for a root that holds nothing: one outside the tree, and an empty one", () => {
      // `display: none`: no node in Chromium's tree, and nothing under it.
      expect(scopedTreeIsEmpty(scoped(40, "#gone"))).toBe(true);
      // An empty mount point: a `generic` node of its own, with no children.
      const empty = buildNativeTree(
        linked([ax(1, "RootWebArea", "Page", [2]), ax(2, "generic", "", [])]),
        new Map<number, NativeDomInfo>([
          [2, { tagName: "div", attributes: { id: "app" }, locator: "#app" }],
        ]),
        "159",
        { root: { backendNodeId: 2, selector: "#app" } },
      );
      expect(scopedTreeIsEmpty(empty)).toBe(true);
    });

    it("is false for a root that holds a row, or is one", () => {
      expect(scopedTreeIsEmpty(scoped(21, "#wrap"))).toBe(false);
      expect(scopedTreeIsEmpty(scoped(20, "main"))).toBe(false);
      // One row of its own and nothing under it: a button is not empty.
      expect(scopedTreeIsEmpty(scoped(23, "button"))).toBe(false);
    });

    it("is false for a whole-document tree, whatever it holds", () => {
      expect(scopedTreeIsEmpty(whole())).toBe(false);
      const blank = buildNativeTree(
        linked([ax(1, "RootWebArea", "", [])]),
        new Map(),
        "159",
      );
      expect(scopedTreeIsEmpty(blank)).toBe(false);
    });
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
