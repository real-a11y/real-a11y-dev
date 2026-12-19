// Leaving parts of the page out of a native tree: the matcher and the cut, on
// scripted CDP answers and hand-built `getFullAXTree` payloads. What Chromium
// really answers is pinned in `e2e/native-exclude.e2e.test.ts`.

import { serializeTree } from "@real-a11y-dev/serialize";
import { describe, expect, it } from "vitest";

import type { DomNode } from "./dom-document.js";
import {
  captureNativeCheckpoint,
  diffNativeCheckpoint,
} from "./native-checkpoint.js";
import {
  matchExcluded,
  nativeExclude,
  NativeExcludeError,
} from "./native-exclude.js";
import {
  buildNativeTree,
  type NativeBuildOptions,
  type NativeDomInfo,
} from "./native-tree.js";

type RawNodes = Parameters<typeof buildNativeTree>[0];
type RawNode = RawNodes[number];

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

/** The DOM walk's record of each element in `ids`. */
const walked = (
  ids: number[],
  panels: number[] = [],
): Map<number, NativeDomInfo> =>
  new Map(
    ids.map((id) => [
      id,
      {
        tagName: "div",
        attributes: {},
        ...(panels.includes(id) ? { panel: true as const } : {}),
      },
    ]),
  );

/**
 *     <main><h1>Orders</h1></main>                         10, 11
 *     <aside><button>Switch</button><iframe></aside>       20, 21, 22
 *     <footer><button>Support</button></footer>            30, 31
 */
const PAGE = linked([
  ax(1, "RootWebArea", "Page", [10, 20, 30]),
  ax(10, "main", "", [11]),
  ax(11, "heading", "Orders"),
  ax(20, "complementary", "Dev tools", [21, 22]),
  ax(21, "button", "Switch"),
  ax(22, "Iframe", "Chat"),
  ax(30, "contentinfo", "", [31]),
  ax(31, "button", "Support"),
]);
const ALL = [1, 10, 11, 20, 21, 22, 30, 31];

const excluding = (...ids: number[]): NativeBuildOptions => ({
  exclude: {
    matched: [{ selector: "#x", elements: 1 }],
    ids: new Set(ids),
    document: { children: [] },
  },
});

const text = (
  raw: RawNodes,
  dom: Map<number, NativeDomInfo>,
  options: NativeBuildOptions,
) => serializeTree(buildNativeTree(raw, dom, "159", options));

describe("buildNativeTree — with exclude", () => {
  it("takes out the rows of what was matched, and keeps the order of the rest", () => {
    const tree = buildNativeTree(
      PAGE,
      walked(ALL),
      "159",
      excluding(20, 21, 22),
    );
    expect(serializeTree(tree)).toBe(
      [
        "document",
        "  main",
        '    heading "Orders"',
        "  contentinfo",
        '    button "Support"',
      ].join("\n"),
    );
    expect(tree.source).toMatchObject({
      producer: "native",
      exclude: [{ selector: "#x", elements: 1 }],
    });
    expect(tree.source).not.toHaveProperty("behindModal");
    for (const node of tree.nodes.values()) {
      for (const child of node.childIds) {
        expect(tree.nodes.get(child)?.parentId).toBe(node.id);
      }
    }
  });

  it("needs no root of its own for a page left with one", () => {
    const tree = buildNativeTree(
      PAGE,
      walked(ALL),
      "159",
      excluding(20, 21, 22, 30, 31),
    );
    expect(tree.rootId).toBe("ax-dom-10");
    expect(tree.nodes.get(tree.rootId)).toMatchObject({
      parentId: null,
      depth: 0,
    });
  });

  it("is an empty tree when everything went", () => {
    const tree = buildNativeTree(PAGE, walked(ALL), "159", excluding(...ALL));
    expect(tree.nodes.size).toBe(0);
    expect(tree.rootId).toBe("");
  });

  it("takes a node the DOM walk never saw with the nearest one it did", () => {
    // 21 was replaced between the two reads: no record of it, and none of its
    // replacement in this tree.
    const dom = walked(ALL.filter((id) => id !== 21));
    expect(text(PAGE, dom, excluding(20, 22))).not.toContain("Switch");
    expect(text(PAGE, dom, excluding(10, 11))).toContain("Switch");
  });

  it("keeps a row that only hung from one that went, under the next one up", () => {
    // <div role="listbox" aria-owns="31"> holds the page's own button.
    const owns = linked([
      ax(1, "RootWebArea", "Page", [10]),
      ax(10, "main", "", [20, 11]),
      ax(20, "group", "Tools", [21, 31]),
      ax(21, "button", "Switch"),
      ax(31, "button", "Support"),
      ax(11, "heading", "Orders"),
    ]);
    const tree = buildNativeTree(owns, walked(ALL), "159", excluding(20, 21));
    expect(serializeTree(tree)).toBe(
      ["main", '  button "Support"', '  heading "Orders"'].join("\n"),
    );
    expect(tree.nodes.get("ax-dom-31")?.parentId).toBe("ax-dom-10");
  });

  it("takes a frame with its <iframe>, whichever process it ran in", () => {
    const inFrame = linked([
      ax(1, "RootWebArea", "", [20]),
      ax(20, "button", "In frame"),
    ]);
    for (const suffix of ["", "-f1"]) {
      const frames = [
        {
          ownerId: "ax-dom-22",
          rawNodes: inFrame.map((raw) =>
            suffix
              ? raw
              : {
                  ...raw,
                  nodeId: `f${raw.nodeId}`,
                  parentId: raw.parentId && `f${raw.parentId}`,
                  childIds: raw.childIds?.map((id) => `f${id}`),
                  backendDOMNodeId: raw.backendDOMNodeId! + 100,
                },
          ),
          ...(suffix ? { suffix, enrichment: walked([1, 20]) } : {}),
        },
      ];
      const dom = walked([...ALL, 101, 120]);
      expect(text(PAGE, dom, { frames, ...excluding(22) })).not.toContain(
        "In frame",
      );
      // Backend ids restart in another process: 20 there is not 20 here.
      const kept = text(PAGE, dom, { frames, ...excluding(21) });
      expect(kept).toContain("In frame");
      const other = text(PAGE, dom, { frames, ...excluding(31) });
      expect(other).toContain("In frame");
    }
  });

  it("drops focus with the row that had it", () => {
    const focused = PAGE.map((raw) =>
      raw.nodeId === "21"
        ? {
            ...raw,
            properties: [
              { name: "focused", value: { type: "boolean", value: true } },
            ],
          }
        : raw,
    );
    expect(buildNativeTree(focused, walked(ALL), "159").focusedId).toBe(
      "ax-dom-21",
    );
    expect(
      buildNativeTree(focused, walked(ALL), "159", excluding(20, 21, 22)),
    ).not.toHaveProperty("focusedId");
  });

  it("tells focus on what it left out from no focus, for a diff", () => {
    const focusOn = (id: number): RawNodes =>
      PAGE.map((raw) =>
        raw.nodeId === String(id)
          ? {
              ...raw,
              properties: [
                { name: "focused", value: { type: "boolean", value: true } },
              ],
            }
          : raw,
      );
    const read = (raw: RawNodes) =>
      buildNativeTree(raw, walked(ALL), "159", excluding(20, 21, 22));
    const inside = read(focusOn(21));
    expect(inside.source?.focusLeftOut).toBe(true);
    expect(read(PAGE).source).not.toHaveProperty("focusLeftOut");
    const move = (before: typeof inside, after: typeof inside) =>
      diffNativeCheckpoint(captureNativeCheckpoint(before, ""), after, "");
    const lost = '~ button "Support": a11y.states.focused true → (unset)';
    // Where it went is not in the tree, so the diff names no place for it.
    expect(move(read(focusOn(31)), inside)).toMatchObject({ rendered: lost });
    // Dropped to the page: that one went nowhere.
    expect(move(read(focusOn(31)), read(PAGE))).toMatchObject({
      rendered: `${lost}\nfocus: button "Support" → (none)`,
    });
  });

  it("takes out this project's own panels without being asked, unless the root is in one", () => {
    const dom = walked(ALL, [20, 21, 22]);
    const tree = buildNativeTree(PAGE, dom, "159");
    expect(serializeTree(tree)).not.toContain("Dev tools");
    expect(tree.source).not.toHaveProperty("exclude");
    expect(
      text(PAGE, dom, { root: { backendNodeId: 20, selector: "aside" } }),
    ).toContain("Switch");
  });

  describe("and an open modal dialog", () => {
    const modal = {
      properties: [{ name: "modal", value: { type: "boolean", value: true } }],
    };
    const behind = linked([
      ax(1, "RootWebArea", "Page", [20]),
      ax(20, "group", "Tools", [21]),
      ax(21, "dialog", "Settings", [31], modal),
      ax(31, "button", "Close"),
    ]);
    /** An element of the DOM walk. */
    const el = (
      backendNodeId: number,
      nodeName: string,
      attributes: string[] = [],
      children: DomNode[] = [],
    ): DomNode => ({
      backendNodeId,
      nodeType: 1,
      nodeName,
      attributes,
      children,
    });

    it("says the page was behind it when it was all there was", () => {
      const tree = buildNativeTree(
        behind,
        walked(ALL),
        "159",
        excluding(21, 31),
      );
      expect(tree.source?.behindModal).toBe(true);
    });

    it("says nothing while the dialog is still there", () => {
      const tree = buildNativeTree(behind, walked(ALL), "159", excluding(31));
      expect(tree.source).not.toHaveProperty("behindModal");
    });

    describe("with the page beside it", () => {
      const beside = linked([
        ax(1, "RootWebArea", "Page", [10, 21]),
        ax(10, "main", "", [11]),
        ax(11, "heading", "Orders"),
        ax(21, "dialog", "Cookies", [], modal),
      ]);
      /** What the read says with `ids` left out, and `elements` in the DOM. */
      const said = (
        ids: number[],
        elements: DomNode[] = [],
        panels: number[] = [],
      ) => {
        const document = { children: [el(2, "HTML", [], elements)] };
        const { exclude } = excluding(...ids);
        return buildNativeTree(beside, walked(ALL, panels), "159", {
          exclude: { ...exclude!, document },
        }).source?.behindModal;
      };

      it("says nothing while a row of the page's shows it", () => {
        for (const id of [21, 11, 99]) expect(said([id])).toBeUndefined();
      });

      it("says the page wasn't hidden when that is what it left out", () => {
        expect(said([10, 11])).toBe(false);
        for (const beside of [
          el(50, "svg", ["aria-hidden", "true"]),
          // Hidden, but in the dialog, and in what was left out.
          el(21, "DIV", [], [el(51, "H1", ["aria-hidden", "true"])]),
          el(10, "DIV", ["inert", ""], [el(11, "H1")]),
        ]) {
          expect(said([10, 11], [beside])).toBe(false);
          expect(said([10, 11, 21], [beside])).toBeUndefined();
        }
      });

      it("leaves it to the dialog when the app behind it is hidden", () => {
        // A dev overlay an app's `inert` doesn't reach: without it, the rows
        // are the ones a page behind a dialog has, as they should be.
        const app = el(50, "DIV", ["inert", ""], [el(51, "H1")]);
        expect(said([10, 11], [app])).toBeUndefined();
        // With the dialog gone too, nothing in the rows says it.
        expect(said([10, 11, 21], [app])).toBe(true);
        expect(said([10, 11, 21])).toBeUndefined();
      });

      it("takes no account of this project's own panel", () => {
        expect(said([99], [], [10, 11])).toBeUndefined();
        expect(said([21], [], [10, 11])).toBe(true);
      });
    });

    describe("with nothing beside it", () => {
      const alone = linked([
        ax(1, "RootWebArea", "Page", [21]),
        ax(21, "dialog", "Cookies", [31], modal),
        ax(31, "button", "OK"),
      ]);
      /** An app the page hides behind its dialog, as element 50. */
      const app = (...inside: DomNode[]) =>
        el(50, "DIV", ["inert", ""], inside);
      const said = (ids: number[], elements: DomNode[], rows = alone) => {
        const document = { children: [el(2, "HTML", [], elements)] };
        const { exclude } = excluding(...ids);
        return buildNativeTree(rows, walked(ALL), "159", {
          exclude: { ...exclude!, document },
        }).source?.behindModal;
      };

      it("says the page wasn't hidden when the hidden page is what it left out", () => {
        const page = [app(el(51, "MAIN", [], [el(52, "H1")]))];
        expect(said([50, 51, 52], page)).toBe(false);
        // With the dialog gone too, the rows show no dialog: nothing to say.
        expect(said([50, 51, 52, 21, 31], page)).toBeUndefined();
      });

      it("leaves it to the dialog while any of the hidden page is the page's", () => {
        const page = [app(el(51, "MAIN"), el(52, "H1"))];
        expect(said([52], page)).toBeUndefined();
        expect(said([99], page)).toBeUndefined();
        expect(said([52, 21, 31], page)).toBe(true);
      });

      it("reads a page that hides neither as it does with no list", () => {
        // A page can be its dialog alone, for all the document says.
        const page = [el(50, "DIV", [], [el(51, "MAIN", [], [el(52, "H1")])])];
        expect(said([50, 51, 52], page)).toBeUndefined();
        expect(said([50, 51, 52, 21, 31], page)).toBe(true);
        expect(said([60], [app(el(60, "P"))])).toBeUndefined();
      });

      it("keeps a page behind a showModal() dialog hidden, whatever went", () => {
        // Chromium's own reason on what the dialog blocks. Such a dialog hides
        // the page with no mark on it, so a hidden overlay left out is no
        // sign that nothing else is behind it.
        const blocked = linked([
          ax(1, "RootWebArea", "Page", [2]),
          ax(2, "none", "", [21], {
            ignored: true,
            ignoredReasons: [{ name: "activeModalDialog" }],
          } as Partial<RawNode>),
          ax(21, "dialog", "Cookies", [31], modal),
          ax(31, "button", "OK"),
        ]);
        const page = [
          el(50, "DIV", [], [el(51, "MAIN")]),
          el(60, "ASIDE", ["aria-hidden", "true"], [el(61, "H1")]),
        ];
        expect(said([60, 61], page, blocked)).toBeUndefined();
        expect(said([60, 61, 21, 31], page, blocked)).toBe(true);
        // The same rows from a dialog the app marked: only the overlay hid one.
        expect(said([60, 61], page)).toBe(false);
      });
    });
  });
});

/** `<html><div><i>…</i>::before #shadow(<b>) <iframe>(<p>)</div><p></html>` */
const DOCUMENT: DomNode = {
  nodeId: 1,
  backendNodeId: 1,
  children: [
    {
      nodeId: 2,
      backendNodeId: 20,
      children: [
        { nodeId: 3, backendNodeId: 21 },
        {
          nodeId: 4,
          backendNodeId: 22,
          contentDocument: { nodeId: 8, backendNodeId: 80 },
        },
      ],
      pseudoElements: [{ nodeId: 5, backendNodeId: 23 }],
      shadowRoots: [
        {
          nodeId: 6,
          backendNodeId: 24,
          children: [{ nodeId: 7, backendNodeId: 25 }],
        },
      ],
    },
    { nodeId: 9, backendNodeId: 30 },
  ],
};

type Client = Parameters<typeof matchExcluded>[0];
const client = (send: (method: string, params: unknown) => unknown): Client =>
  ({
    send: async (method: string, params: unknown) => send(method, params),
  }) as unknown as Client;

describe("matchExcluded", () => {
  it("answers with backend ids, asking only for a node the walk didn't record", async () => {
    const described: unknown[] = [];
    const matches = await matchExcluded(
      client((method, params) => {
        if (method === "DOM.querySelectorAll") {
          const { selector } = params as { selector: string };
          return { nodeIds: selector === "i" ? [3, 99] : [] };
        }
        described.push(params);
        return { node: { backendNodeId: 990 } };
      }),
      ["i", ".none"],
      DOCUMENT,
    );
    expect(matches).toEqual([[21, 990], []]);
    expect(described).toEqual([{ nodeId: 99 }]);
  });

  it("asks nothing of the page for an empty list", async () => {
    const none = client(() => {
      throw new Error("asked");
    });
    await expect(matchExcluded(none, [])).resolves.toEqual([]);
  });

  it("names the selector Chromium can't parse, and passes on any other error", async () => {
    const failing = (message: string) =>
      matchExcluded(
        client(() => {
          throw new Error(message);
        }),
        ["##"],
        DOCUMENT,
      );
    await expect(failing("DOM Error while querying")).rejects.toThrow(
      NativeExcludeError,
    );
    await expect(failing("Session closed")).rejects.toThrow("Session closed");
  });
});

describe("nativeExclude", () => {
  it("is every node at or inside a match, but not a frame's document", () => {
    const { ids } = nativeExclude(["div"], [[20]], [[20]], DOCUMENT);
    expect([...ids].sort()).toEqual([20, 21, 22, 23, 24, 25]);
  });

  it("puts the matches before and after the read together, and counts an element once", () => {
    // 19 was replaced by 30 while the page was read.
    const { ids, matched } = nativeExclude(
      ["p", ".late", ".gone"],
      [[19], [], [18]],
      [[30], [21], []],
      DOCUMENT,
    );
    expect([...ids].sort()).toEqual([18, 19, 21, 30]);
    expect(matched).toEqual([
      { selector: "p", elements: 1 },
      { selector: ".late", elements: 1 },
      { selector: ".gone", elements: 1 },
    ]);
  });
});
