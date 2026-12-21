import { getTabSequence, type SemanticNode } from "@real-a11y-dev/core";
import { describe, it, expect } from "vitest";

import {
  type FrameInfo,
  type FrameTree,
  asFrameMarks,
  buildFrameInfoMap,
  frameVisibility,
  mergeFrameTrees,
  unplacedFrames,
} from "./frame-merger.js";

// ---- Fixture helpers ----------------------------------------------------

function makeNode(
  id: string,
  partial: Partial<SemanticNode> & {
    tagName?: string;
    attrs?: Record<string, string>;
  } = {},
): SemanticNode {
  return {
    id,
    parentId: partial.parentId ?? null,
    childIds: partial.childIds ?? [],
    depth: partial.depth ?? 0,
    dom: {
      tagName: partial.tagName ?? "div",
      attributes: partial.attrs ?? {},
      textContent: null,
      descendantText: "",
      isHidden: false,
    },
    a11y: {
      role: "generic",
      name: "",
      description: "",
      states: {},
      properties: {},
      isExposedToAT: true,
    },
    interaction: {
      isInteractive: false,
      actions: [],
      isFocusable: false,
      isEditable: false,
    },
    ui: {
      expanded: false,
      highlighted: false,
      matchesFilter: false,
      selected: false,
    },
  };
}

function makeFrame(
  frameId: number,
  url: string,
  nodes: Array<[string, SemanticNode]>,
  rootId = nodes[0]?.[0] ?? "root",
): FrameTree {
  return { frameId, frameUrl: url, pageTitle: "", nodes, rootId };
}

// ---- Tests --------------------------------------------------------------

describe("mergeFrameTrees", () => {
  it("returns null when no top frame has been announced", () => {
    const result = mergeFrameTrees({
      frames: new Map([
        [5, makeFrame(5, "https://child.test", [["x", makeNode("x")]])],
      ]),
      frameInfoMap: new Map(),
    });
    expect(result).toBeNull();
  });

  it("returns the top frame's nodes unchanged when there are no children", () => {
    const root = makeNode("root", { childIds: ["a"] });
    const a = makeNode("a", { parentId: "root", depth: 1 });
    const top = makeFrame(0, "https://top.test", [
      ["root", root],
      ["a", a],
    ]);

    const result = mergeFrameTrees({
      frames: new Map([[0, top]]),
      frameInfoMap: new Map(),
    });

    expect(result).not.toBeNull();
    expect(result!.nodes.size).toBe(2);
    expect(result!.nodes.get("root")!.childIds).toEqual(["a"]);
    expect(result!.nodeToFrame.get("root")).toBe(0);
    expect(result!.nodeToFrame.get("a")).toBe(0);
  });

  it("attaches a child frame's root under the matching <iframe> via src URL match", () => {
    const iframeNode = makeNode("ifr", {
      tagName: "iframe",
      attrs: { src: "https://child.test/" },
      depth: 1,
    });
    const top = makeFrame(0, "https://top.test", [
      ["root", makeNode("root", { childIds: ["ifr"] })],
      ["ifr", iframeNode],
    ]);

    const child = makeFrame(5, "https://child.test/", [
      ["c-root", makeNode("c-root", { childIds: ["c-1"] })],
      ["c-1", makeNode("c-1", { parentId: "c-root", depth: 1 })],
    ]);

    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, child],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://child.test/" }],
      ]),
    });

    expect(result).not.toBeNull();
    // Top-frame ids stay unprefixed.
    expect(result!.nodes.has("ifr")).toBe(true);
    // Child-frame ids get the f<frameId>- prefix.
    expect(result!.nodes.has("f5-c-root")).toBe(true);
    expect(result!.nodes.has("f5-c-1")).toBe(true);
    // Child root is reparented onto the iframe node.
    expect(result!.nodes.get("f5-c-root")!.parentId).toBe("ifr");
    // The iframe gains a child pointer to the new root.
    expect(result!.nodes.get("ifr")!.childIds).toContain("f5-c-root");
    // Depth offsets stack: iframe is depth 1, child root sits at depth 2.
    expect(result!.nodes.get("f5-c-root")!.depth).toBe(2);
    expect(result!.nodes.get("f5-c-1")!.depth).toBe(3);
    // Routing map identifies frame ownership.
    expect(result!.nodeToFrame.get("ifr")).toBe(0);
    expect(result!.nodeToFrame.get("f5-c-root")).toBe(5);
  });

  it("keeps radios of the same name in two frames as two groups", () => {
    const radio = (id: string, parentId: string): SemanticNode => {
      const n = makeNode(id, { parentId, depth: 1, attrs: { tabindex: "0" } });
      n.a11y.role = "radio";
      n.interaction = {
        isInteractive: true,
        actions: ["click"],
        isFocusable: true,
        isEditable: false,
        radioGroup: "||r",
      };
      return n;
    };
    const top = makeFrame(0, "https://top.test", [
      ["root", makeNode("root", { childIds: ["a1", "a2", "ifr"] })],
      ["a1", radio("a1", "root")],
      ["a2", radio("a2", "root")],
      [
        "ifr",
        makeNode("ifr", {
          tagName: "iframe",
          attrs: { src: "https://child.test/" },
          parentId: "root",
          depth: 1,
        }),
      ],
    ]);
    const child = makeFrame(5, "https://child.test/", [
      ["c-root", makeNode("c-root", { childIds: ["b1", "b2"] })],
      ["b1", radio("b1", "c-root")],
      ["b2", radio("b2", "c-root")],
    ]);
    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, child],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://child.test/" }],
      ]),
    });
    const stops = getTabSequence({ nodes: result!.nodes, rootId: "root" });
    // One stop per group: the top frame's first radio, and the child's.
    expect(stops.map((n) => n.id)).toEqual(["a1", "f5-b1"]);
    expect(result!.nodes.get("a1")!.interaction!.radioGroup).toBe("||r");
  });

  it("prefixes the ids a child frame's relations name, so they stay keys of the merged tree", () => {
    const top = makeFrame(0, "https://top.test", [
      ["root", makeNode("root", { childIds: ["ifr"] })],
      [
        "ifr",
        makeNode("ifr", {
          tagName: "iframe",
          attrs: { src: "https://child.test/" },
          parentId: "root",
          depth: 1,
        }),
      ],
    ]);
    const trigger = makeNode("c-1", { parentId: "c-root", depth: 1 });
    trigger.a11y.relations = { controls: ["c-2", "c-2"], flowto: ["c-2"] };
    const child = makeFrame(5, "https://child.test/", [
      ["c-root", makeNode("c-root", { childIds: ["c-1", "c-2"] })],
      ["c-1", trigger],
      ["c-2", makeNode("c-2", { parentId: "c-root", depth: 1 })],
    ]);
    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, child],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://child.test/" }],
      ]),
    });
    const merged = result!.nodes.get("f5-c-1")!;
    expect(merged.a11y.relations).toEqual({
      controls: ["f5-c-2", "f5-c-2"],
      flowto: ["f5-c-2"],
    });
    for (const ids of Object.values(merged.a11y.relations!)) {
      for (const id of ids) expect(result!.nodes.has(id)).toBe(true);
    }
    // The child frame's own tree is untouched.
    expect(trigger.a11y.relations!.controls).toEqual(["c-2", "c-2"]);
  });

  it("matches relative iframe `src` against the parent frame URL", () => {
    const iframeNode = makeNode("ifr", {
      tagName: "iframe",
      attrs: { src: "/embedded" },
      depth: 0,
    });
    const top = makeFrame(0, "https://app.test/page", [["ifr", iframeNode]]);
    const child = makeFrame(5, "https://app.test/embedded", [
      ["c-root", makeNode("c-root")],
    ]);

    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, child],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://app.test/embedded" }],
      ]),
    });

    expect(result!.nodes.get("f5-c-root")!.parentId).toBe("ifr");
  });

  it("does not duplicate the child-root pointer when called twice", () => {
    const iframeNode = makeNode("ifr", {
      tagName: "iframe",
      attrs: { src: "https://child.test/" },
    });
    const top = makeFrame(0, "https://top.test", [["ifr", iframeNode]]);
    const child = makeFrame(5, "https://child.test/", [
      ["c-root", makeNode("c-root")],
    ]);

    const args = {
      frames: new Map([
        [0, top],
        [5, child],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://child.test/" }],
      ]),
    };

    const a = mergeFrameTrees(args);
    const b = mergeFrameTrees(args);

    const childIdsA = a!.nodes
      .get("ifr")!
      .childIds.filter((id) => id === "f5-c-root");
    const childIdsB = b!.nodes
      .get("ifr")!
      .childIds.filter((id) => id === "f5-c-root");
    expect(childIdsA).toHaveLength(1);
    expect(childIdsB).toHaveLength(1);
  });

  it("uses the empty-childIds <iframe> fallback when URL match fails", () => {
    // src is empty (e.g. injected dynamically), so urlsMatch returns false;
    // the fallback should still attach the child to the lone iframe.
    const iframeNode = makeNode("ifr", {
      tagName: "iframe",
      attrs: { src: "" },
    });
    const top = makeFrame(0, "https://top.test", [["ifr", iframeNode]]);
    const child = makeFrame(5, "https://about-blank.test", [
      ["c-root", makeNode("c-root")],
    ]);

    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, child],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://about-blank.test" }],
      ]),
    });

    expect(result!.nodes.get("f5-c-root")!.parentId).toBe("ifr");
    expect(result!.nodes.get("ifr")!.childIds).toContain("f5-c-root");
  });

  describe("multiple same-path <iframe>s in one parent", () => {
    // Ad units, YouTube consent frames and social widgets are routinely
    // embedded several times on a page, differing only by query string — or
    // not at all. Each frame must land under its OWN iframe.

    it("distinguishes sibling frames whose urls differ only by query string", () => {
      const top = makeFrame(0, "https://top.test/", [
        ["root", makeNode("root", { childIds: ["ifr-1", "ifr-2"] })],
        [
          "ifr-1",
          makeNode("ifr-1", {
            tagName: "iframe",
            attrs: { src: "https://embed.test/e?id=1" },
            parentId: "root",
            depth: 1,
          }),
        ],
        [
          "ifr-2",
          makeNode("ifr-2", {
            tagName: "iframe",
            attrs: { src: "https://embed.test/e?id=2" },
            parentId: "root",
            depth: 1,
          }),
        ],
      ]);
      const frameOne = makeFrame(5, "https://embed.test/e?id=1", [
        ["c-root", makeNode("c-root")],
      ]);
      const frameTwo = makeFrame(6, "https://embed.test/e?id=2", [
        ["c-root", makeNode("c-root")],
      ]);

      const result = mergeFrameTrees({
        frames: new Map([
          [0, top],
          [5, frameOne],
          [6, frameTwo],
        ]),
        frameInfoMap: new Map<number, FrameInfo>([
          [5, { parentFrameId: 0, url: "https://embed.test/e?id=1" }],
          [6, { parentFrameId: 0, url: "https://embed.test/e?id=2" }],
        ]),
      });

      // The query string is what tells the two embeds apart, so each frame
      // must attach to the iframe whose src carries ITS id.
      expect(result!.nodes.get("f5-c-root")!.parentId).toBe("ifr-1");
      expect(result!.nodes.get("f6-c-root")!.parentId).toBe("ifr-2");
      expect(result!.nodes.get("ifr-1")!.childIds).toEqual(["f5-c-root"]);
      expect(result!.nodes.get("ifr-2")!.childIds).toEqual(["f6-c-root"]);
    });

    it("does not attach two frames to the same <iframe> when srcs are identical", () => {
      // Same ad unit embedded twice with a byte-identical src: nothing in the
      // url can tell them apart, so the merge must at least hand each frame a
      // distinct, not-yet-claimed iframe rather than piling both onto the first.
      const top = makeFrame(0, "https://top.test/", [
        ["root", makeNode("root", { childIds: ["ifr-1", "ifr-2"] })],
        [
          "ifr-1",
          makeNode("ifr-1", {
            tagName: "iframe",
            attrs: { src: "https://ads.test/unit" },
            parentId: "root",
            depth: 1,
          }),
        ],
        [
          "ifr-2",
          makeNode("ifr-2", {
            tagName: "iframe",
            attrs: { src: "https://ads.test/unit" },
            parentId: "root",
            depth: 1,
          }),
        ],
      ]);
      const frameOne = makeFrame(5, "https://ads.test/unit", [
        ["c-root", makeNode("c-root")],
      ]);
      const frameTwo = makeFrame(6, "https://ads.test/unit", [
        ["c-root", makeNode("c-root")],
      ]);

      const result = mergeFrameTrees({
        frames: new Map([
          [0, top],
          [5, frameOne],
          [6, frameTwo],
        ]),
        frameInfoMap: new Map<number, FrameInfo>([
          [5, { parentFrameId: 0, url: "https://ads.test/unit" }],
          [6, { parentFrameId: 0, url: "https://ads.test/unit" }],
        ]),
      });

      expect(result!.nodes.get("ifr-1")!.childIds).toEqual(["f5-c-root"]);
      expect(result!.nodes.get("ifr-2")!.childIds).toEqual(["f6-c-root"]);
      expect(result!.nodes.get("f5-c-root")!.parentId).toBe("ifr-1");
      expect(result!.nodes.get("f6-c-root")!.parentId).toBe("ifr-2");
    });
  });

  it("lets the live frame claim the <iframe> when a stale tree for the same url lingers", () => {
    // The caller's `frames` map is not pruned when an <iframe> ELEMENT is
    // removed: the background only drops a frame when it navigates, and a
    // deleted iframe never navigates. So after a page swaps an embed out for
    // an equal-src one (ad refresh, widget re-mount), a dead frame tree sits
    // alongside the live one, and only the live frame appears in
    // `frameInfoMap` (which is built from Chrome's getAllFrames).
    //
    // The dead frame must not be the one that claims the iframe: it has no
    // frameInfo, so frameHierarchyDepth walks a chain it isn't in and returns
    // 0, which would otherwise sort it ahead of every live child frame.
    const top = makeFrame(0, "https://top.test/", [
      ["root", makeNode("root", { childIds: ["ifr"] })],
      [
        "ifr",
        makeNode("ifr", {
          tagName: "iframe",
          attrs: { src: "https://ads.test/unit" },
          parentId: "root",
          depth: 1,
        }),
      ],
    ]);
    const staleFrame = makeFrame(5, "https://ads.test/unit", [
      ["c-root", makeNode("c-root")],
    ]);
    const liveFrame = makeFrame(9, "https://ads.test/unit", [
      ["c-root", makeNode("c-root")],
    ]);

    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, staleFrame],
        [9, liveFrame],
      ]),
      // Only frame 9 is still reported by Chrome.
      frameInfoMap: new Map<number, FrameInfo>([
        [9, { parentFrameId: 0, url: "https://ads.test/unit" }],
      ]),
    });

    // The live frame's content is what the user must see under the iframe.
    expect(result!.nodes.get("ifr")!.childIds).toEqual(["f9-c-root"]);
    expect(result!.nodes.get("f9-c-root")!.parentId).toBe("ifr");
    // The stale subtree stays addressable for routing but hangs off nothing.
    expect(result!.nodes.get("f5-c-root")!.parentId).toBeNull();
  });

  describe("every frame's URL matched before any frame is guessed an <iframe>", () => {
    // A hidden tracker's or ad's <iframe> (`display: none`) has no node in the
    // a11y view, so no `src` in the tree names its frame's URL exactly: it is
    // matched without the query string, or by the last-resort guess. Such a
    // frame routinely announces before the embeds the page shows, and the
    // looser match must not hand it an <iframe> whose `src` names a frame
    // that announced after it more closely.

    /** A top frame of `<iframe>`s, each `[id, src]`. */
    const topOf = (...iframes: Array<[string, string]>): FrameTree =>
      makeFrame(0, "https://top.test/", [
        ["root", makeNode("root", { childIds: iframes.map(([id]) => id) })],
        ...iframes.map(
          ([id, src]) =>
            [
              id,
              makeNode(id, {
                tagName: "iframe",
                attrs: { src },
                parentId: "root",
                depth: 1,
              }),
            ] as [string, SemanticNode],
        ),
      ]);
    /** The frame `frameId` at `url`, as Chrome lists it: in the top frame. */
    const listedAt = (frameId: number, url: string): [number, FrameInfo] => [
      frameId,
      { parentFrameId: 0, url },
    ];

    it("leaves the <iframe> a frame's URL names to it, though a frame with none announced first", () => {
      const result = mergeFrameTrees({
        frames: new Map([
          [0, topOf(["ifr-video", "https://video.test/embed/1"])],
          [
            9,
            makeFrame(9, "https://tracker.test/px", [
              ["t-root", makeNode("t-root")],
            ]),
          ],
          [
            5,
            makeFrame(5, "https://video.test/embed/1", [
              ["v-root", makeNode("v-root")],
            ]),
          ],
        ]),
        frameInfoMap: new Map([
          listedAt(9, "https://tracker.test/px"),
          listedAt(5, "https://video.test/embed/1"),
        ]),
      })!;

      expect(result.nodes.get("f5-v-root")!.parentId).toBe("ifr-video");
      expect(result.nodes.get("ifr-video")!.childIds).toEqual(["f5-v-root"]);
      // The tracker's <iframe> is none the tree has a node for, so its
      // content hangs off nothing rather than off the video's.
      expect(result.nodes.get("f9-t-root")!.parentId).toBeNull();
    });

    it("leaves the <iframe> a frame's URL names exactly to it, though a frame that names it but for the query announced first", () => {
      // Two slots of one ad server, the first hidden. Its URL names the shown
      // slot's <iframe> but for the query string, and it announced first:
      // matched without the query before the shown slot's frame was matched
      // with it, it took that <iframe>.
      const result = mergeFrameTrees({
        frames: new Map([
          [0, topOf(["ifr-shown", "https://ads.test/slot?id=2"])],
          [
            9,
            makeFrame(9, "https://ads.test/slot?id=1", [
              ["h-root", makeNode("h-root")],
            ]),
          ],
          [
            5,
            makeFrame(5, "https://ads.test/slot?id=2", [
              ["s-root", makeNode("s-root")],
            ]),
          ],
        ]),
        frameInfoMap: new Map([
          listedAt(9, "https://ads.test/slot?id=1"),
          listedAt(5, "https://ads.test/slot?id=2"),
        ]),
      })!;

      expect(result.nodes.get("f5-s-root")!.parentId).toBe("ifr-shown");
      expect(result.nodes.get("ifr-shown")!.childIds).toEqual(["f5-s-root"]);
      expect(result.nodes.get("f9-h-root")!.parentId).toBeNull();
    });

    it("still guesses a frame whose URL names no <iframe> the one no frame's URL names", () => {
      // The ad's frame redirected away from its `src`, so its URL names no
      // <iframe> either. It announced first and the video's <iframe> comes
      // first, yet the guess hands it the one left once the video's frame
      // has the <iframe> its URL names.
      const result = mergeFrameTrees({
        frames: new Map([
          [
            0,
            topOf(
              ["ifr-video", "https://video.test/embed/1"],
              ["ifr-ad", "https://ads.test/slot"],
            ),
          ],
          [
            9,
            makeFrame(9, "https://ads-cdn.test/creative", [
              ["a-root", makeNode("a-root")],
            ]),
          ],
          [
            5,
            makeFrame(5, "https://video.test/embed/1", [
              ["v-root", makeNode("v-root")],
            ]),
          ],
        ]),
        frameInfoMap: new Map([
          listedAt(9, "https://ads-cdn.test/creative"),
          listedAt(5, "https://video.test/embed/1"),
        ]),
      })!;

      expect(result.nodes.get("f9-a-root")!.parentId).toBe("ifr-ad");
      expect(result.nodes.get("ifr-ad")!.childIds).toEqual(["f9-a-root"]);
      expect(result.nodes.get("f5-v-root")!.parentId).toBe("ifr-video");
      expect(result.nodes.get("ifr-video")!.childIds).toEqual(["f5-v-root"]);
    });

    it("nests a frame matched by URL under its <iframe> as merged, though the frame around it was guessed its place", () => {
      // Frame 5 redirected away from its `src`, so it is guessed the <iframe>;
      // frame 9, inside it, is matched by URL before frame 5 is merged, and
      // announced first. Its depth comes from frame 5's <iframe> as merged.
      const result = mergeFrameTrees({
        frames: new Map([
          [0, topOf(["ifr-a", "https://a.test/"])],
          [
            9,
            makeFrame(9, "https://b.test/", [["b-root", makeNode("b-root")]]),
          ],
          [
            5,
            makeFrame(5, "https://a2.test/", [
              ["a-root", makeNode("a-root", { childIds: ["a-ifr"] })],
              [
                "a-ifr",
                makeNode("a-ifr", {
                  tagName: "iframe",
                  attrs: { src: "https://b.test/" },
                  parentId: "a-root",
                  depth: 1,
                }),
              ],
            ]),
          ],
        ]),
        frameInfoMap: new Map<number, FrameInfo>([
          listedAt(5, "https://a2.test/"),
          [9, { parentFrameId: 5, url: "https://b.test/" }],
        ]),
      })!;

      expect(result.nodes.get("f5-a-root")!.parentId).toBe("ifr-a");
      expect(result.nodes.get("f9-b-root")!.parentId).toBe("f5-a-ifr");
      // ifr-a(1) → f5-a-root(2) → f5-a-ifr(3) → f9-b-root(4).
      expect(result.nodes.get("f5-a-ifr")!.depth).toBe(3);
      expect(result.nodes.get("f9-b-root")!.depth).toBe(4);
    });

    it("guesses a live frame its <iframe> before a stale tree's URL can take it", () => {
      // The page swapped an ad's <iframe> for an equal-src one, and the new
      // frame has since navigated off that `src`. The dead frame's tree
      // lingers with the URL that does match, and Chrome lists only the live
      // frame: a stale tree takes no <iframe> before a live frame has picked,
      // by its URL or by the guess.
      const result = mergeFrameTrees({
        frames: new Map([
          [0, topOf(["ifr", "https://ads.test/unit"])],
          [
            5,
            makeFrame(5, "https://ads.test/unit", [
              ["c-root", makeNode("c-root")],
            ]),
          ],
          [
            9,
            makeFrame(9, "https://ads.test/unit/next", [
              ["c-root", makeNode("c-root")],
            ]),
          ],
        ]),
        frameInfoMap: new Map([listedAt(9, "https://ads.test/unit/next")]),
      })!;

      expect(result.nodes.get("ifr")!.childIds).toEqual(["f9-c-root"]);
      expect(result.nodes.get("f5-c-root")!.parentId).toBeNull();
    });
  });

  it("keeps an unattached subframe's nodes in the result with parentId=null on root", () => {
    // Top frame has no <iframe> at all — degenerate case where Chrome
    // reports a subframe but the DOM walker missed it. We still return the
    // child's nodes (so action routing can find them) but the root has no
    // parent in the merged tree.
    const top = makeFrame(0, "https://top.test", [["root", makeNode("root")]]);
    const child = makeFrame(5, "https://child.test/", [
      ["c-root", makeNode("c-root")],
    ]);

    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, child],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://child.test/" }],
      ]),
    });

    expect(result!.nodes.has("f5-c-root")).toBe(true);
    expect(result!.nodes.get("f5-c-root")!.parentId).toBeNull();
    expect(result!.nodeToFrame.get("f5-c-root")).toBe(5);
  });

  it("attaches a nested grandchild frame even when it announces before its parent", () => {
    // Two levels of nesting: top(0) → A(5) → B(9). All content scripts run
    // independently at document_idle, so the light grandchild B routinely
    // announces before the heavier parent A. Reproduce that by inserting B
    // into the frames map BEFORE A. The merge must still link B under A.
    const top = makeFrame(0, "https://top.test/", [
      ["root", makeNode("root", { childIds: ["ifr-a"] })],
      [
        "ifr-a",
        makeNode("ifr-a", {
          tagName: "iframe",
          attrs: { src: "https://a.test/" },
          parentId: "root",
          depth: 1,
        }),
      ],
    ]);

    const frameA = makeFrame(5, "https://a.test/", [
      ["a-root", makeNode("a-root", { childIds: ["a-ifr"] })],
      [
        "a-ifr",
        makeNode("a-ifr", {
          tagName: "iframe",
          attrs: { src: "https://b.test/" },
          parentId: "a-root",
          depth: 1,
        }),
      ],
    ]);

    const frameB = makeFrame(9, "https://b.test/", [
      ["b-root", makeNode("b-root", { childIds: ["b-1"] })],
      ["b-1", makeNode("b-1", { parentId: "b-root", depth: 1 })],
    ]);

    // Insertion order [0, 9, 5]: grandchild B announced before parent A.
    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [9, frameB],
        [5, frameA],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://a.test/" }],
        [9, { parentFrameId: 5, url: "https://b.test/" }],
      ]),
    });

    expect(result).not.toBeNull();

    // A's root hangs under the top frame's iframe.
    expect(result!.nodes.get("f5-a-root")!.parentId).toBe("ifr-a");
    expect(result!.nodes.get("ifr-a")!.childIds).toContain("f5-a-root");

    // B's root hangs under A's iframe — the case that used to be dropped.
    expect(result!.nodes.get("f9-b-root")!.parentId).toBe("f5-a-ifr");
    expect(result!.nodes.get("f5-a-ifr")!.childIds).toContain("f9-b-root");

    // Depths stack across both levels: ifr-a(1) → f5-a-root(2) → f5-a-ifr(3)
    // → f9-b-root(4) → f9-b-1(5). A frame-local fallback would have made
    // f9-b-root depth 1 instead.
    expect(result!.nodes.get("f5-a-root")!.depth).toBe(2);
    expect(result!.nodes.get("f5-a-ifr")!.depth).toBe(3);
    expect(result!.nodes.get("f9-b-root")!.depth).toBe(4);
    expect(result!.nodes.get("f9-b-1")!.depth).toBe(5);

    // Routing map still identifies frame ownership at every level.
    expect(result!.nodeToFrame.get("f5-a-ifr")).toBe(5);
    expect(result!.nodeToFrame.get("f9-b-root")).toBe(9);
  });

  it("expanded UI state is set true for nodes within the first three depth levels", () => {
    const iframeNode = makeNode("ifr", {
      tagName: "iframe",
      attrs: { src: "https://child.test/" },
      depth: 1,
    });
    const top = makeFrame(0, "https://top.test", [["ifr", iframeNode]]);
    const child = makeFrame(5, "https://child.test/", [
      ["c-root", makeNode("c-root", { childIds: ["c-deep"] })],
      ["c-deep", makeNode("c-deep", { parentId: "c-root", depth: 2 })],
    ]);

    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, child],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://child.test/" }],
      ]),
    });

    // c-root sits at merged depth 2 → expanded.
    expect(result!.nodes.get("f5-c-root")!.ui!.expanded).toBe(true);
    // c-deep sits at merged depth 4 → collapsed.
    expect(result!.nodes.get("f5-c-deep")!.ui!.expanded).toBe(false);
  });
});

describe("mergeFrameTrees: frames placed by the mark on their element", () => {
  // Frames a page makes with no URL of their own all show `about:blank` or
  // `about:srcdoc`, and their <iframe>s carry no `src`: nothing in a URL
  // says which frame is in which. Each frame's script marks the element
  // holding it instead, and the tree of the document around it says which
  // of its nodes bears which mark.

  const blankIframe = (id: string) =>
    [id, makeNode(id, { tagName: "iframe", parentId: "root", depth: 1 })] as [
      string,
      SemanticNode,
    ];
  /** A top frame of three blank <iframe>s, bearing `marks` by node id. */
  const topOf = (marks: Array<[string, string]>): FrameTree => ({
    ...makeFrame(0, "https://top.test/", [
      ["root", makeNode("root", { childIds: ["ifr-1", "ifr-2", "ifr-3"] })],
      blankIframe("ifr-1"),
      blankIframe("ifr-2"),
      blankIframe("ifr-3"),
    ]),
    embeds: marks,
  });
  const blankFrame = (
    frameId: number,
    owner?: string,
    url = "about:blank",
  ): FrameTree => ({
    ...makeFrame(frameId, url, [["c-root", makeNode("c-root")]]),
    ...(owner !== undefined ? { owner } : {}),
  });
  const listed = (...frameIds: number[]) =>
    new Map<number, FrameInfo>(
      frameIds.map((id) => [id, { parentFrameId: 0, url: "about:blank" }]),
    );

  it("puts each blank frame under its own <iframe>, whatever order they announced in", () => {
    // Frame 7 is in the first <iframe> and frame 5 in the third, and they
    // announced in neither order.
    const result = mergeFrameTrees({
      frames: new Map([
        [6, blankFrame(6, "mark-2")],
        [5, blankFrame(5, "mark-3", "about:srcdoc")],
        [
          0,
          topOf([
            ["ifr-1", "mark-1"],
            ["ifr-2", "mark-2"],
            ["ifr-3", "mark-3"],
          ]),
        ],
        [7, blankFrame(7, "mark-1")],
      ]),
      frameInfoMap: listed(5, 6, 7),
    })!;

    expect(result.nodes.get("f7-c-root")!.parentId).toBe("ifr-1");
    expect(result.nodes.get("f6-c-root")!.parentId).toBe("ifr-2");
    expect(result.nodes.get("f5-c-root")!.parentId).toBe("ifr-3");
    expect(result.nodes.get("ifr-1")!.childIds).toEqual(["f7-c-root"]);
    expect(result.nodes.get("ifr-2")!.childIds).toEqual(["f6-c-root"]);
    expect(result.nodes.get("ifr-3")!.childIds).toEqual(["f5-c-root"]);
    // Under the <iframe>, at depth 1: its root at 2.
    expect(result.nodes.get("f7-c-root")!.depth).toBe(2);
    expect(result.unplaced).toEqual([]);
  });

  it("puts a frame a script wrote into under its <iframe>, though its URL is the page's", () => {
    // `document.open()` gives the frame's document the URL of the one that
    // wrote it, which matches no <iframe>'s `src`.
    const result = mergeFrameTrees({
      frames: new Map([
        [0, topOf([["ifr-2", "mark-w"]])],
        [5, blankFrame(5, "mark-w", "https://top.test/")],
      ]),
      frameInfoMap: listed(5),
    })!;
    expect(result.nodes.get("f5-c-root")!.parentId).toBe("ifr-2");
  });

  it("keeps a marked frame's <iframe> for it: no other frame is put there by the last-resort guess", () => {
    // Frame 9 marked nothing (another origin's, say) and matches no `src`.
    // The first childless <iframe> is frame 5's by its mark, whenever frame
    // 5's tree is merged, so the guess goes past it.
    const frames = new Map([
      [0, topOf([["ifr-1", "mark-1"]])],
      [9, blankFrame(9, undefined, "https://other.test/redirected")],
      [5, blankFrame(5, "mark-1")],
    ]);
    const result = mergeFrameTrees({ frames, frameInfoMap: listed(9, 5) })!;
    expect(result.nodes.get("f5-c-root")!.parentId).toBe("ifr-1");
    expect(result.nodes.get("f9-c-root")!.parentId).toBe("ifr-2");
  });

  it("guesses no <iframe> for a marked frame whose mark no tree bears yet, and says it is unplaced", () => {
    // The top frame's tree was read before frame 5's script marked its
    // element. Guessing would put it under the first childless <iframe>,
    // which may be another frame's.
    const result = mergeFrameTrees({
      frames: new Map([
        [0, topOf([])],
        [5, blankFrame(5, "mark-late")],
      ]),
      frameInfoMap: listed(5),
    })!;
    expect(result.nodes.get("f5-c-root")!.parentId).toBeNull();
    for (const id of ["ifr-1", "ifr-2", "ifr-3"]) {
      expect(result.nodes.get(id)!.childIds, id).toEqual([]);
    }
    expect(result.unplaced).toEqual([5]);
    // Its nodes are still there, for actions to route by.
    expect(result.nodeToFrame.get("f5-c-root")).toBe(5);
  });

  it("guesses an <iframe> for no frame under a parent that holds an unplaced marked frame", () => {
    // Frame 5 marked its element, and the top frame's tree doesn't bear the
    // mark yet. Frame 9 marked nothing and matches no `src`: the guess would
    // hand it the first empty <iframe>, which may be the one frame 5 is in,
    // and its content would show, and be acted on, under the wrong frame.
    const frames = new Map([
      [0, topOf([])],
      [9, blankFrame(9, undefined, "https://other.test/redirected")],
      [5, blankFrame(5, "mark-late")],
    ]);
    const result = mergeFrameTrees({ frames, frameInfoMap: listed(9, 5) })!;
    expect(result.nodes.get("f9-c-root")!.parentId).toBeNull();
    expect(result.nodes.get("f5-c-root")!.parentId).toBeNull();
    for (const id of ["ifr-1", "ifr-2", "ifr-3"]) {
      expect(result.nodes.get(id)!.childIds, id).toEqual([]);
    }
    expect(result.unplaced).toEqual([5]);

    // Once the top frame's tree bears the mark, the guess is taken again,
    // past the marked frame's <iframe>.
    frames.set(0, topOf([["ifr-1", "mark-late"]]));
    const placed = mergeFrameTrees({ frames, frameInfoMap: listed(9, 5) })!;
    expect(placed.nodes.get("f5-c-root")!.parentId).toBe("ifr-1");
    expect(placed.nodes.get("f9-c-root")!.parentId).toBe("ifr-2");
  });

  it("takes the guess again once a waiting frame is known to have no place in the tree", () => {
    // A hidden blank <iframe> inside a shadow root: its frame marked it, the
    // tree has no node for it, and the document's own look for marked
    // elements doesn't reach into shadow roots. No tree will ever bear the
    // mark, so holding the guess back would keep frame 9 out for good.
    const frames = new Map([
      [0, topOf([])],
      [9, blankFrame(9, undefined, "https://other.test/redirected")],
      [5, blankFrame(5, "mark-hidden")],
    ]);
    const waiting = mergeFrameTrees({ frames, frameInfoMap: listed(9, 5) })!;
    expect(waiting.nodes.get("f9-c-root")!.parentId).toBeNull();

    // The document around them has been read again since, and still bears
    // no such mark: frame 5 has no place, and holds nothing back.
    const result = mergeFrameTrees({
      frames,
      frameInfoMap: listed(9, 5),
      unplaceable: new Set([5]),
    })!;
    expect(result.nodes.get("f9-c-root")!.parentId).toBe("ifr-1");
    expect(result.nodes.get("f5-c-root")!.parentId).toBeNull();
    expect(result.unplaced).toEqual([5]);
  });

  it("holds the guess back for no frame Chrome has stopped listing", () => {
    // The stale tree of a frame whose <iframe> is gone still carries its
    // mark, which no tree will ever bear.
    const result = mergeFrameTrees({
      frames: new Map([
        [0, topOf([])],
        [5, blankFrame(5, "mark-gone")],
        [9, blankFrame(9, undefined, "https://other.test/redirected")],
      ]),
      frameInfoMap: listed(9),
    })!;
    expect(result.nodes.get("f9-c-root")!.parentId).toBe("ifr-1");
  });

  it("still places a marked frame by its URL while its mark is in no tree", () => {
    const top: FrameTree = makeFrame(0, "https://top.test/", [
      ["root", makeNode("root", { childIds: ["ifr"] })],
      [
        "ifr",
        makeNode("ifr", {
          tagName: "iframe",
          attrs: { src: "/widget" },
          parentId: "root",
          depth: 1,
        }),
      ],
    ]);
    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, blankFrame(5, "mark-late", "https://top.test/widget")],
      ]),
      frameInfoMap: listed(5),
    })!;
    expect(result.nodes.get("f5-c-root")!.parentId).toBe("ifr");
    // Its place by mark is still unknown, and worth asking after.
    expect(result.unplaced).toEqual([5]);
  });

  it("leaves a frame whose element the tree has no node for out of the tree, and doesn't call it unplaced", () => {
    // A hidden <iframe>, which the a11y view has no node for: the document
    // around it reports the mark with an empty node id. The frame's place
    // is known, so nobody is asked, and it is nowhere in this tree, so it
    // goes under nothing: not under the first empty <iframe> either.
    const result = mergeFrameTrees({
      frames: new Map([
        [0, topOf([["", "mark-hidden"]])],
        [5, blankFrame(5, "mark-hidden")],
      ]),
      frameInfoMap: listed(5),
    })!;
    expect(result.unplaced).toEqual([]);
    expect(result.nodes.get("f5-c-root")!.parentId).toBeNull();
    for (const id of ["ifr-1", "ifr-2", "ifr-3"]) {
      expect(result.nodes.get(id)!.childIds, id).toEqual([]);
    }
  });

  it("names the unplaced frames without merging anything", () => {
    const frames = new Map([
      [0, topOf([["ifr-1", "mark-1"]])],
      [5, blankFrame(5, "mark-1")],
      [6, blankFrame(6, "mark-late")],
      // Marked nothing: placed by URL or not at all, never by a mark.
      [7, blankFrame(7)],
    ]);
    expect(unplacedFrames(frames)).toEqual([6]);
    expect(unplacedFrames(frames)).toEqual(
      mergeFrameTrees({ frames, frameInfoMap: listed(5, 6, 7) })!.unplaced,
    );
  });

  it("takes a mark two nodes bear, or a frame's own tree bears, for no place", () => {
    const twice = mergeFrameTrees({
      frames: new Map([
        [
          0,
          topOf([
            ["ifr-1", "mark-1"],
            ["ifr-2", "mark-1"],
          ]),
        ],
        [5, blankFrame(5, "mark-1")],
      ]),
      frameInfoMap: listed(5),
    })!;
    expect(twice.nodes.get("f5-c-root")!.parentId).toBeNull();
    expect(twice.unplaced).toEqual([5]);

    const own: FrameTree = {
      ...blankFrame(5, "mark-1"),
      embeds: [["c-root", "mark-1"]],
    };
    const self = mergeFrameTrees({
      frames: new Map([
        [0, topOf([])],
        [5, own],
      ]),
      frameInfoMap: listed(5),
    })!;
    expect(self.nodes.get("f5-c-root")!.parentId).toBeNull();
  });

  it("places a frame Chrome doesn't list, and one inside it, by their marks", () => {
    // A `javascript:` frame runs the content script and is in no list of
    // the tab's frames: its parent, and that it is live at all, are known
    // by its mark alone. A frame inside it announced first.
    const outer: FrameTree = {
      ...makeFrame(5, "about:blank", [
        ["c-root", makeNode("c-root", { childIds: ["c-ifr"] })],
        [
          "c-ifr",
          makeNode("c-ifr", {
            tagName: "iframe",
            parentId: "c-root",
            depth: 1,
          }),
        ],
      ]),
      owner: "mark-outer",
      embeds: [["c-ifr", "mark-inner"]],
    };
    const result = mergeFrameTrees({
      frames: new Map([
        [8, blankFrame(8, "mark-inner")],
        [5, outer],
        [0, topOf([["ifr-3", "mark-outer"]])],
      ]),
      frameInfoMap: new Map(),
    })!;
    expect(result.nodes.get("f5-c-root")!.parentId).toBe("ifr-3");
    expect(result.nodes.get("f8-c-root")!.parentId).toBe("f5-c-ifr");
    expect(result.nodes.get("f5-c-ifr")!.childIds).toEqual(["f8-c-root"]);
    // ifr-3 at depth 1, the outer root at 2, its <iframe> at 3.
    expect(result.nodes.get("f8-c-root")!.depth).toBe(4);
  });

  it("lets a marked frame take its <iframe> from a stale tree left at the same place", () => {
    // The page swapped a blank frame for another in the same slot. The dead
    // frame's tree lingers with the mark of an element that is gone; the
    // live one's mark is on the element there now.
    const result = mergeFrameTrees({
      frames: new Map([
        [5, blankFrame(5, "mark-gone")],
        [0, topOf([["ifr-1", "mark-new"]])],
        [6, blankFrame(6, "mark-new")],
      ]),
      frameInfoMap: listed(6),
    })!;
    expect(result.nodes.get("ifr-1")!.childIds).toEqual(["f6-c-root"]);
    expect(result.nodes.get("f5-c-root")!.parentId).toBeNull();
  });

  it("holds a frame by the element's node, whatever element that is", () => {
    const top: FrameTree = {
      ...makeFrame(0, "https://top.test/", [
        ["root", makeNode("root", { childIds: ["obj"] })],
        ["obj", makeNode("obj", { tagName: "object", parentId: "root" })],
      ]),
      embeds: [["obj", "mark-1"]],
    };
    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, blankFrame(5, "mark-1", "https://top.test/doc.html")],
      ]),
      frameInfoMap: listed(5),
    })!;
    expect(result.nodes.get("f5-c-root")!.parentId).toBe("obj");
  });
});

describe("asFrameMarks", () => {
  it("takes a frame's mark and the marks its tree bears", () => {
    expect(
      asFrameMarks({
        owner: "mark-a",
        embeds: [
          ["sn-4", "mark-b"],
          ["sn-9", "mark-c"],
        ],
      }),
    ).toEqual({
      owner: "mark-a",
      embeds: [
        ["sn-4", "mark-b"],
        ["sn-9", "mark-c"],
      ],
    });
  });

  it("keeps only what is well formed: the message comes from the page's process", () => {
    expect(asFrameMarks({})).toEqual({});
    expect(asFrameMarks({ owner: 5, embeds: "x" })).toEqual({});
    expect(asFrameMarks({ owner: "", embeds: [] })).toEqual({});
    expect(asFrameMarks({ owner: "m".repeat(65) })).toEqual({});
    expect(
      asFrameMarks({
        embeds: [
          ["sn-1", "mark-a"],
          [2, "mark-b"],
          ["sn-3", 9],
          ["sn-4"],
          null,
          ["sn-5", "m".repeat(65)],
        ],
      }),
    ).toEqual({ embeds: [["sn-1", "mark-a"]] });
    const many = Array.from({ length: 600 }, (_, i) => [`sn-${i}`, `m-${i}`]);
    expect(asFrameMarks({ embeds: many }).embeds).toHaveLength(512);
    // A marked element with no node in the tree comes with an empty id.
    expect(asFrameMarks({ embeds: [["", "mark-a"]] })).toEqual({
      embeds: [["", "mark-a"]],
    });
  });
});

describe("buildFrameInfoMap", () => {
  it("builds a frameId-keyed map preserving parent and url", () => {
    const map = buildFrameInfoMap([
      { frameId: 0, parentFrameId: -1, url: "https://top.test" },
      { frameId: 5, parentFrameId: 0, url: "https://child.test" },
    ]);
    expect(map.get(0)).toEqual({ parentFrameId: -1, url: "https://top.test" });
    expect(map.get(5)).toEqual({ parentFrameId: 0, url: "https://child.test" });
  });

  it("returns an empty map for an empty input", () => {
    expect(buildFrameInfoMap([]).size).toBe(0);
  });
});

describe("frameVisibility", () => {
  /**
   * The page's tree with frame 5 under its `<iframe>`, and frame 7 under an
   * `<iframe>` of frame 5's; `hidden` names the `<iframe>`s hidden from
   * assistive technology.
   */
  function merged(hidden: string[] = []) {
    const iframe = (
      id: string,
      src: string,
      parentId: string,
      depth: number,
    ) => {
      const node = makeNode(id, {
        tagName: "iframe",
        attrs: { src },
        parentId,
        depth,
      });
      node.a11y.isExposedToAT = !hidden.includes(id);
      return node;
    };
    const frames = new Map([
      [
        0,
        makeFrame(0, "https://top.test/", [
          ["root", makeNode("root", { childIds: ["ifr"] })],
          ["ifr", iframe("ifr", "https://child.test/", "root", 1)],
        ]),
      ],
      [
        5,
        makeFrame(5, "https://child.test/", [
          ["c-root", makeNode("c-root", { childIds: ["c-ifr"] })],
          ["c-ifr", iframe("c-ifr", "https://deep.test/", "c-root", 1)],
        ]),
      ],
      [7, makeFrame(7, "https://deep.test/", [["d-root", makeNode("d-root")]])],
    ]);
    const result = mergeFrameTrees({
      frames,
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://child.test/" }],
        [7, { parentFrameId: 5, url: "https://deep.test/" }],
      ]),
    })!;
    return (frameId: number, rootId: string) =>
      frameVisibility(result.nodes, { frameId, rootId }, "root");
  }

  it("shows the top frame, and every frame under an <iframe> the page exposes, however deep", () => {
    const where = merged();
    expect(where(0, "root")).toBe("shown");
    expect(where(5, "c-root")).toBe("shown");
    expect(where(7, "d-root")).toBe("shown");
  });

  it("hides every frame under an <iframe> hidden from assistive technology, however deep", () => {
    const where = merged(["ifr"]);
    expect(where(5, "c-root")).toBe("hidden");
    expect(where(7, "d-root")).toBe("hidden");
    // Hidden deeper down: the frame above it still shows.
    const deeper = merged(["c-ifr"]);
    expect(deeper(5, "c-root")).toBe("shown");
    expect(deeper(7, "d-root")).toBe("hidden");
  });

  it("has a frame inside one with no place in the tree yet unplaced too", () => {
    // Frame 5's <iframe> isn't in the page's tree as it was read.
    const frames = new Map([
      [0, makeFrame(0, "https://top.test/", [["root", makeNode("root")]])],
      [
        5,
        makeFrame(5, "https://child.test/", [
          ["c-root", makeNode("c-root", { childIds: ["c-ifr"] })],
          [
            "c-ifr",
            makeNode("c-ifr", {
              tagName: "iframe",
              attrs: { src: "https://deep.test/" },
              parentId: "c-root",
              depth: 1,
            }),
          ],
        ]),
      ],
      [7, makeFrame(7, "https://deep.test/", [["d-root", makeNode("d-root")]])],
    ]);
    const result = mergeFrameTrees({
      frames,
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://child.test/" }],
        [7, { parentFrameId: 5, url: "https://deep.test/" }],
      ]),
    })!;
    expect(
      frameVisibility(result.nodes, { frameId: 5, rootId: "c-root" }, "root"),
    ).toBe("unplaced");
    expect(
      frameVisibility(result.nodes, { frameId: 7, rootId: "d-root" }, "root"),
    ).toBe("unplaced");
  });

  it("has a frame the tree has no place for yet unplaced", () => {
    const top = makeFrame(0, "https://top.test/", [["root", makeNode("root")]]);
    const lost = makeFrame(9, "https://lost.test/", [
      ["l-root", makeNode("l-root")],
    ]);
    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [9, lost],
      ]),
      frameInfoMap: new Map(),
    })!;
    expect(
      frameVisibility(result.nodes, { frameId: 9, rootId: "l-root" }, "root"),
    ).toBe("unplaced");
  });

  it("shows the embed a hidden frame announced before, and not the hidden frame", () => {
    // A tracker's <iframe> (`display: none`) has no node in the page's tree,
    // and its frame announced before the video's. The video's frame keeps
    // the <iframe> its URL names, so its changes are the page's, and the
    // tracker's, under no <iframe> the tree has, are none Chrome's tree
    // follows.
    const result = mergeFrameTrees({
      frames: new Map([
        [
          0,
          makeFrame(0, "https://top.test/", [
            ["root", makeNode("root", { childIds: ["ifr-video"] })],
            [
              "ifr-video",
              makeNode("ifr-video", {
                tagName: "iframe",
                attrs: { src: "https://video.test/embed/1" },
                parentId: "root",
                depth: 1,
              }),
            ],
          ]),
        ],
        [
          9,
          makeFrame(9, "https://tracker.test/px", [
            ["t-root", makeNode("t-root")],
          ]),
        ],
        [
          5,
          makeFrame(5, "https://video.test/embed/1", [
            ["v-root", makeNode("v-root")],
          ]),
        ],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [9, { parentFrameId: 0, url: "https://tracker.test/px" }],
        [5, { parentFrameId: 0, url: "https://video.test/embed/1" }],
      ]),
    })!;
    const where = (frameId: number, rootId: string) =>
      frameVisibility(result.nodes, { frameId, rootId }, "root");
    expect(where(5, "v-root")).toBe("shown");
    expect(where(9, "t-root")).toBe("unplaced");
  });

  it("ends on a tree whose parents loop", () => {
    const a = makeNode("f5-a", { parentId: "f5-b" });
    const b = makeNode("f5-b", { parentId: "f5-a" });
    const nodes = new Map([
      ["f5-a", a],
      ["f5-b", b],
    ]);
    expect(frameVisibility(nodes, { frameId: 5, rootId: "a" }, "root")).toBe(
      "unplaced",
    );
  });
});

describe("mergeFrameTrees and the tab sequence", () => {
  function stopNode(id: string, partial: Parameters<typeof makeNode>[1] = {}) {
    const node = makeNode(id, partial);
    node.interaction!.isFocusable = true;
    node.a11y.name = id;
    return node;
  }

  function merged(withInnerButton: boolean) {
    const top = makeFrame(0, "https://top.test", [
      ["root", makeNode("root", { childIds: ["ifr"] })],
      [
        "ifr",
        stopNode("ifr", {
          tagName: "iframe",
          attrs: { src: "https://child.test/" },
          parentId: "root",
          depth: 1,
        }),
      ],
    ]);
    const child = makeFrame(
      5,
      "https://child.test/",
      withInnerButton
        ? [
            ["c-root", makeNode("c-root", { childIds: ["c-btn"] })],
            ["c-btn", stopNode("c-btn", { parentId: "c-root", depth: 1 })],
          ]
        : [["c-root", makeNode("c-root")]],
    );
    const result = mergeFrameTrees({
      frames: new Map([
        [0, top],
        [5, child],
      ]),
      frameInfoMap: new Map<number, FrameInfo>([
        [5, { parentFrameId: 0, url: "https://child.test/" }],
      ]),
    })!;
    return getTabSequence({ nodes: result.nodes, rootId: "root" }).map(
      (n) => n.id,
    );
  }

  it("lists a frame's own stop and not the <iframe> holding it", () => {
    expect(merged(true)).toEqual(["f5-c-btn"]);
  });

  it("lists the <iframe> when its frame contributed no stop", () => {
    expect(merged(false)).toEqual(["ifr"]);
  });
});
