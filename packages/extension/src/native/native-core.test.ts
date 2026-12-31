import {
  fieldRelationRoots,
  indexNativeAX,
  SENSITIVE_AUTOCOMPLETE_TOKENS,
  type RawAXNameNode,
  type RawNativeAXNode,
} from "@real-a11y-dev/core";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  backendNodeIdFrom,
  capText,
  dispatchNative,
  fieldFacets,
  findNative,
  IN_PAGE_ACTION_SOURCE,
  IN_PAGE_READ_VALUE_SOURCE,
  nativeRelations,
  pageFocus,
  pageReadValue,
  pagePreview,
  pageReveal,
  pageSelectOption,
  pageStep,
  pageType,
  readNativeTree,
  fieldValueWithheld,
  rootIdOf,
  SYNTHETIC_ROOT_ID,
  withheldFields,
  withholdAboveWithheld,
  withholdInsideSensitive,
  controlledRegion,
  type CdpTransport,
  type EnrichedNativeNode,
  type FrameSession,
  type PageFieldRead,
} from "./native-core.js";
import { dropWithheldChoiceLinks } from "./native-field-values.js";
import { PAGE_CLICK_SOURCE } from "./native-page-actions.js";

/** `pageClick` exactly as the panel sends it, rebuilt from its source text. */

const pageClick = new Function(`return ${PAGE_CLICK_SOURCE}`)() as (
  this: Element,
) => { ok?: boolean; reason?: string };
import {
  cdpPageKeys,
  type CdpDomNode,
  type FrameAnswers,
  type FramePageKeyDigest,
  type PageKeyDigest,
} from "./page-keys.js";

/** What the frames answered, every one of them. */
const answered = (...frames: FramePageKeyDigest[]): FrameAnswers => ({
  answered: frames,
  unanswered: [],
});

// A scripted fake CDP transport — records every call, returns programmed
// responses. The same shape the chrome.debugger and Playwright transports have.
type Handler = (method: string, params?: object) => unknown;
class FakeTransport implements CdpTransport {
  calls: { method: string; params?: object }[] = [];
  constructor(private handler: Handler) {}
  async send<T>(method: string, params?: object) {
    this.calls.push({ method, params });
    return this.handler(method, params) as T;
  }
}

/** Resolve any backend node to `objectId`, run `fnResult` from callFunctionOn. */
function resolving(objectId: string | null, fnResult: unknown): Handler {
  return (method) => {
    if (method === "DOM.resolveNode")
      return objectId ? { object: { objectId } } : {};
    if (method === "Runtime.callFunctionOn")
      return { result: { value: fnResult } };
    return {};
  };
}

describe("readNativeTree's page keys", () => {
  const raw: RawNativeAXNode[] = [
    {
      nodeId: "1",
      backendDOMNodeId: 1,
      role: { value: "RootWebArea" },
      childIds: ["2", "3"],
    },
    {
      nodeId: "2",
      backendDOMNodeId: 20,
      role: { value: "heading" },
      name: { value: "Hi" },
    },
    {
      nodeId: "3",
      backendDOMNodeId: 30,
      role: { value: "button" },
      name: { value: "Save" },
    },
  ];
  // The page `DOM.getDocument` describes: html 0, head 1, body 2, h1 3,
  // button 4, numbered as the content script numbers the live page.
  const dom: CdpDomNode = {
    nodeType: 9,
    backendNodeId: 1,
    children: [
      { nodeType: 10, backendNodeId: 2 },
      {
        nodeType: 1,
        backendNodeId: 3,
        localName: "html",
        children: [
          { nodeType: 1, backendNodeId: 4, localName: "head" },
          {
            nodeType: 1,
            backendNodeId: 5,
            localName: "body",
            children: [
              {
                nodeType: 1,
                backendNodeId: 20,
                localName: "h1",
                children: [{ nodeType: 3, backendNodeId: 21 }],
              },
              { nodeType: 1, backendNodeId: 30, localName: "button" },
            ],
          },
        ],
      },
    ],
  };
  const digest = cdpPageKeys(dom)!.digest;
  /** The top frame's content script's answer: the page, numbered to `d`. */
  const topFrame = (d: PageKeyDigest): FrameAnswers =>
    answered({ ...d, frameId: 0, url: "https://a.test/" });
  const transport = (getDocument: () => unknown = () => ({ root: dom })) =>
    new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      if (method === "DOM.getDocument") return getDocument();
      return {};
    });
  const keys = (nodes: EnrichedNativeNode[]) =>
    Object.fromEntries(nodes.map((n) => [n.id, n.pageKey]));

  it("gives each row its element's number when the content script numbered the page alike", async () => {
    const t = transport();
    const res = await readNativeTree(t, {
      pageKeys: async () => topFrame(digest),
    });
    expect(res.pageKeyed).toBe(true);
    expect(keys(res.nodes)).toMatchObject({
      "ax-dom-20": 3,
      "ax-dom-30": 4,
    });
    // The top frame's rows name no frame: focus there is reported as 0.
    expect(res.nodes.some((n) => n.pageFrame !== undefined)).toBe(false);
    expect(t.calls.find((c) => c.method === "DOM.getDocument")?.params).toEqual(
      { depth: -1, pierce: true },
    );
  });

  it("numbers no row when the two walks disagree: the page changed between them", async () => {
    for (const other of [
      { ...digest, count: digest.count + 1 },
      { ...digest, hash: (digest.hash + 1) >>> 0 },
    ]) {
      const res = await readNativeTree(transport(), {
        pageKeys: async () => topFrame(other),
      });
      expect(res.pageKeyed).toBeUndefined();
      expect(res.nodes.some((n) => n.pageKey !== undefined)).toBe(false);
    }
  });

  it("numbers no row, and still reads, when either walk can't be had", async () => {
    const cases: Array<[FakeTransport, () => Promise<FrameAnswers>]> = [
      [transport(), async () => answered()],
      [transport(), () => Promise.reject(new Error("no content script"))],
      // Some other frame's answer, with nothing of the top frame's.
      [
        transport(),
        async () => answered({ ...topFrame(digest).answered[0]!, frameId: 3 }),
      ],
      [
        transport(() => {
          throw new Error("DOM.getDocument failed");
        }),
        async () => topFrame(digest),
      ],
      [transport(() => ({})), async () => topFrame(digest)],
    ];
    for (const [t, pageKeys] of cases) {
      const res = await readNativeTree(t, { pageKeys });
      expect(res.pageKeyed).toBeUndefined();
      expect(res.nodes.some((n) => n.pageKey !== undefined)).toBe(false);
      expect(findNative(res.nodes, "button", "Save")).toBeDefined();
    }
  });

  it("fails the read when the debugger is dropped while the page is numbered", async () => {
    // The user's Cancel on Chrome's bar, say: the numbering is the read's
    // last command, so nothing after it would notice the drop.
    const t = transport(() => {
      throw new Error("Debugger is not attached to the tab with id: 7.");
    });
    await expect(
      readNativeTree(t, { pageKeys: async () => topFrame(digest) }),
    ).rejects.toThrow(/not attached/);
  });

  it("lets the numbering know once the read's own walk is in", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let walked = false;
    const pending = readNativeTree(
      transport(() => gate.then(() => ({ root: dom }))),
      {
        pageKeys: async ({ walked: w }) => {
          void w.then(() => (walked = true));
          return topFrame(digest);
        },
      },
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(walked).toBe(false);
    release();
    const res = await pending;
    expect(walked).toBe(true);
    expect(res.pageKeyed).toBe(true);
  });

  it("asks for no document to number when nothing numbers the page", async () => {
    const t = transport();
    const res = await readNativeTree(t);
    expect(res.pageKeyed).toBeUndefined();
    // Only the read's own walk for what form controls draw inside themselves.
    expect(t.calls.filter((c) => c.method === "DOM.getDocument")).toHaveLength(
      1,
    );
  });
});

describe("backendNodeIdFrom", () => {
  it("parses author-DOM ids and rejects unbacked ones", () => {
    expect(backendNodeIdFrom("ax-dom-42")).toBe(42);
    expect(backendNodeIdFrom("ax-7")).toBeNull();
    expect(backendNodeIdFrom("garbage")).toBeNull();
  });
});

describe("readNativeTree", () => {
  it("reads getFullAXTree and normalizes via the shared core vocabulary", async () => {
    const raw: RawNativeAXNode[] = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "RootWebArea" },
        childIds: ["2", "3"],
      },
      {
        nodeId: "2",
        backendDOMNodeId: 20,
        role: { value: "heading" },
        name: { value: "Hi" },
      },
      {
        nodeId: "3",
        backendDOMNodeId: 30,
        role: { value: "button" },
        name: { value: "Save" },
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    expect(t.calls[0].method).toBe("Accessibility.enable");
    expect(res.rawCount).toBe(3);
    expect(res.serialized).toContain('button "Save"');
    expect(findNative(res.nodes, "button", "Save")?.id).toBe("ax-dom-30");
  });

  it("names the document as it was before the tree, when a navigation commits mid-read", async () => {
    const raw: RawNativeAXNode[] = [
      { nodeId: "1", backendDOMNodeId: 10, role: { value: "RootWebArea" } },
    ];
    // The next document commits as soon as the old one's tree is read.
    let committed = false;
    const t = new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") {
        committed = true;
        return { nodes: raw };
      }
      if (method === "Page.getFrameTree") {
        return {
          frameTree: { frame: { loaderId: committed ? "NEW" : "OLD" } },
        };
      }
      return {};
    });
    const res = await readNativeTree(t);
    // The old page's nodes must not carry the new page's id: the panel would
    // take them as the new page's read.
    expect(res.documentId).toBe("OLD");
  });

  it("attaches the rows a node controls, and nothing when it controls none", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "RootWebArea" },
        childIds: ["2", "3"],
      },
      {
        nodeId: "2",
        backendDOMNodeId: 20,
        role: { value: "button" },
        name: { value: "Billing Address" },
        properties: [
          {
            name: "controls",
            value: {
              type: "idrefList",
              relatedNodes: [
                { backendDOMNodeId: 30 },
                { backendDOMNodeId: 99 },
              ],
            },
          },
        ],
      },
      {
        nodeId: "3",
        backendDOMNodeId: 30,
        role: { value: "region" },
        name: { value: "Billing" },
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    expect(
      findNative(res.nodes, "button", "Billing Address")?.relations,
    ).toEqual({ controls: ["ax-dom-30"] });
    expect(findNative(res.nodes, "region", "Billing")).not.toHaveProperty(
      "relations",
    );
  });

  it("attaches states/properties — the enrichment normalizeNativeAX doesn't do", async () => {
    // core's normalizeNativeAX only reads role/name/tree-shape, so a bare
    // property list would never surface `expanded`, `level`, etc. at all —
    // this is the enrichment layered on top, mirroring browser's axFacets.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "RootWebArea" },
        childIds: ["2", "3"],
      },
      {
        nodeId: "2",
        backendDOMNodeId: 20,
        role: { value: "button" },
        name: { value: "Billing Address" },
        properties: [
          { name: "expanded", value: { value: true } },
          { name: "hasPopup", value: { value: "listbox" } },
        ],
      },
      {
        nodeId: "3",
        backendDOMNodeId: 30,
        role: { value: "heading" },
        name: { value: "Personal Information" },
        properties: [{ name: "level", value: { value: 2 } }],
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);

    const button = findNative(res.nodes, "button", "Billing Address");
    expect(button?.states).toEqual({ expanded: true });
    expect(button?.properties).toEqual({ haspopup: "listbox" });

    const heading = findNative(res.nodes, "heading", "Personal Information");
    expect(heading?.states).toEqual({});
    expect(heading?.properties).toEqual({ level: "2" });
  });

  it("carries live, atomic, relevant and multiselectable as properties", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "RootWebArea" },
        childIds: ["2", "3"],
      },
      {
        nodeId: "2",
        backendDOMNodeId: 20,
        role: { value: "status" },
        name: { value: "Saved" },
        properties: [
          { name: "live", value: { value: "polite" } },
          { name: "atomic", value: { value: true } },
          { name: "relevant", value: { value: "additions text" } },
        ],
      },
      {
        nodeId: "3",
        backendDOMNodeId: 30,
        role: { value: "listbox" },
        name: { value: "Colors" },
        properties: [{ name: "multiselectable", value: { value: false } }],
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);

    expect(findNative(res.nodes, "status", "Saved")?.properties).toEqual({
      live: "polite",
      atomic: "true",
      relevant: "additions text",
    });
    expect(findNative(res.nodes, "listbox", "Colors")?.properties).toEqual({
      multiselectable: "false",
    });
  });

  it("writes hasPopup as haspopup and drops a whitespace roledescription", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "RootWebArea" },
        childIds: ["2", "3"],
      },
      {
        nodeId: "2",
        backendDOMNodeId: 20,
        role: { value: "button" },
        name: { value: "Menu" },
        properties: [{ name: "hasPopup", value: { value: "menu" } }],
      },
      {
        nodeId: "3",
        backendDOMNodeId: 30,
        role: { value: "button" },
        name: { value: "Blank" },
        properties: [{ name: "roledescription", value: { value: "  " } }],
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);

    expect(findNative(res.nodes, "button", "Menu")?.properties).toEqual({
      haspopup: "menu",
    });
    expect(findNative(res.nodes, "button", "Blank")?.properties).toEqual({});
  });

  it("drops Chromium's computed level on a listitem, keeping heading and treeitem levels", async () => {
    const lvl = (n: number) => [{ name: "level", value: { value: n } }];
    const raw = [
      {
        nodeId: "1",
        childIds: ["2", "3", "4"],
        role: { value: "RootWebArea" },
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "listitem" },
        name: { value: "Inner" },
        properties: lvl(2),
      },
      {
        nodeId: "3",
        parentId: "1",
        backendDOMNodeId: 30,
        role: { value: "heading" },
        name: { value: "Title" },
        properties: lvl(2),
      },
      {
        nodeId: "4",
        parentId: "1",
        backendDOMNodeId: 40,
        role: { value: "treeitem" },
        name: { value: "Node" },
        properties: lvl(3),
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);

    expect(findNative(res.nodes, "listitem", "Inner")?.properties).toEqual({});
    expect(findNative(res.nodes, "heading", "Title")?.properties).toEqual({
      level: "2",
    });
    expect(findNative(res.nodes, "treeitem", "Node")?.properties).toEqual({
      level: "3",
    });
  });

  it("reads busy as true — Chromium sends it as the number 1", async () => {
    // Verbatim from Chromium 151's getFullAXTree on
    // `<div role="group" aria-label="g" aria-busy="true">`. Read raw, it was
    // `busy: "1"`, and the side panel's `states.busy === true` badge never lit.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "RootWebArea" },
        childIds: ["2"],
      },
      {
        nodeId: "2",
        backendDOMNodeId: 20,
        role: { value: "group" },
        name: { value: "g" },
        properties: [{ name: "busy", value: { type: "boolean", value: 1 } }],
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);

    expect(findNative(res.nodes, "group", "g")?.states).toEqual({ busy: true });
  });

  /**
   * Live dogfood finding: "error messages not visible on native tree" — an
   * invalid form field's `aria-describedby`-linked error text ("Ingresa tu
   * e-mail.") showed up in the DOM/A11Y tree view but was entirely absent
   * from the native tree, because `EnrichedNativeNode` never carried a
   * `description` field at all. Unlike `states`/`properties`, this is a
   * top-level AX `description` field, not one of the `properties` array —
   * `browser`'s own native producer (`native-tree.ts`) already reads it
   * from exactly this shape, with no redaction gate: it's page-authored
   * help/error text, not user input (R1 only concerns typed field values).
   */
  it("attaches the accessible description from the raw AX node's top-level description field", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        name: { value: "E-mail" },
        description: { value: "  Ingresa tu e-mail.  " },
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    const field = findNative(res.nodes, "combobox", "E-mail");
    // Cleaned the same way browser's own cleanText does — collapsed
    // whitespace, trimmed.
    expect(field?.description).toBe("Ingresa tu e-mail.");
  });

  it("gives an empty description, not undefined, when the raw node has none", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "button" },
        name: { value: "Save" },
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "button", "Save")?.description).toBe("");
  });

  it("never surfaces valuenow/valuetext — R1", async () => {
    // These two AX properties ARE the user's current input for a value-bearing
    // control (spinbutton, slider). Letting them through the enrichment would
    // carry a field value into the panel around `pageReadValue`'s in-page
    // classification — a value reaches a node only as `value`, through it.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "slider" },
        name: { value: "Volume" },
        properties: [
          { name: "valuenow", value: { value: 42 } },
          { name: "valuetext", value: { value: "42%" } },
          { name: "valuemin", value: { value: 0 } },
        ],
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    const slider = findNative(res.nodes, "slider", "Volume");
    expect(slider?.properties).toEqual({ valuemin: "0" });
    expect(slider?.properties).not.toHaveProperty("valuenow");
    expect(slider?.properties).not.toHaveProperty("valuetext");
  });

  it("never names an editor from what was typed into it — R1", async () => {
    // Chromium 151's shape for `<div role="application" contenteditable>` and
    // `<div role="document" contenteditable>` after typing into them: the text
    // is the node's AX value AND its StaticText child. This path read
    // `application "typed-SECRET-app"` until core stopped promoting a value
    // into a name — the same rule `@real-a11y-dev/browser` relies on.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 1,
        role: { value: "RootWebArea" },
        childIds: ["2", "4", "6"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "application" },
        value: { type: "string", value: "typed-SECRET-app" },
        childIds: ["3"],
      },
      {
        nodeId: "3",
        parentId: "2",
        role: { value: "StaticText" },
        name: { value: "typed-SECRET-app" },
      },
      {
        nodeId: "4",
        parentId: "1",
        backendDOMNodeId: 40,
        role: { value: "document" },
        value: { type: "string", value: "typed-SECRET-doc" },
        childIds: ["5"],
      },
      {
        nodeId: "5",
        parentId: "4",
        role: { value: "StaticText" },
        name: { value: "typed-SECRET-doc" },
      },
      // Labelled by its author: Chromium's own name, kept.
      {
        nodeId: "6",
        parentId: "1",
        backendDOMNodeId: 60,
        role: { value: "application" },
        name: { value: "Editor" },
        value: { type: "string", value: "typed-SECRET-labelled" },
        childIds: ["7"],
      },
      {
        nodeId: "7",
        parentId: "6",
        role: { value: "StaticText" },
        name: { value: "typed-SECRET-labelled" },
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);

    expect(res.serialized).toBe('application\ndocument\napplication "Editor"');
    for (const node of res.nodes) expect(node.name).not.toContain("SECRET");
    // Nothing classified these editors (this transport answers no in-page
    // call), so no value either. Once one is classified its text IS its
    // value — ADR-0001, pinned by "shows an editor's content as its value".
    expect(JSON.stringify(res.nodes)).not.toContain("SECRET");
  });

  /** A one-node tree whose in-page classification answers `read`. */
  function oneField(
    node: Record<string, unknown>,
    read: unknown,
  ): FakeTransport {
    const raw = [{ nodeId: "1", backendDOMNodeId: 10, ...node }];
    return new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      if (method === "DOM.resolveNode") return { object: { objectId: "obj" } };
      if (method === "Runtime.callFunctionOn")
        return { result: { value: read } };
      return {};
    });
  }

  it("shows a text field's AX value once the page classifies it", async () => {
    const t = oneField(
      {
        role: { value: "textbox" },
        name: { value: "Name:" },
        value: { type: "string", value: "456465" },
      },
      { classified: true, value: "456465" },
    );
    const res = await readNativeTree(t);
    const field = findNative(res.nodes, "textbox", "Name:");
    expect(field?.value).toBe("456465");
    expect(field?.rawValue).toBe("456465");
  });

  it("shows a select's announced option LABEL, keeping its raw value apart (ADR-0001)", async () => {
    // Chromium 151's AX value for `<select>` with `<option value="es"
    // selected>Spain</option>` is the label. The in-page read has only the
    // raw `.value` — the retype prefill, never what the tree shows.
    const t = oneField(
      {
        role: { value: "combobox" },
        name: { value: "Country" },
        value: { type: "string", value: "Spain" },
      },
      { classified: true, value: "es" },
    );
    const res = await readNativeTree(t);
    const select = findNative(res.nodes, "combobox", "Country");
    expect(select?.value).toBe("Spain");
    expect(select?.rawValue).toBe("es");
  });

  it("reads a filled password as [redacted] — never Chromium's bullets, which are its length", async () => {
    const t = oneField(
      {
        role: { value: "textbox" },
        name: { value: "Password" },
        value: { type: "string", value: "•••••••" },
      },
      { classified: true, sensitive: true, redacted: true },
    );
    const res = await readNativeTree(t);
    const field = findNative(res.nodes, "textbox", "Password");
    expect(field?.value).toBe("[redacted]");
    expect(field?.redacted).toBe(true);
    expect(field?.rawValue).toBeUndefined();
    expect(JSON.stringify(res.nodes)).not.toContain("•");
  });

  it("reads a range widget's aria-valuetext even when Chromium reports no number", async () => {
    // `<div role="progressbar" aria-valuetext="Step 2 of 5">`, no valuenow.
    const t = oneField(
      { role: { value: "progressbar" }, name: { value: "Setup" } },
      { classified: true, valuetext: "Step 2 of 5" },
    );
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "progressbar", "Setup")?.value).toBe(
      "Step 2 of 5",
    );
  });

  it("shows no value for a part of a sensitive field, whatever its own verdict", async () => {
    // Chromium 151's `<input type="month" autocomplete="cc-exp">`: a
    // `DateTime` whose Month/Year spinbuttons report the expiry. Here the
    // parts' own reads come back not sensitive, as a page-side walk that
    // missed them would — the tree's shape still withholds them.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "DateTime" },
        name: { value: "Card expiry" },
        value: { type: "string", value: "2031-11" },
        childIds: ["2", "3"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "spinbutton" },
        name: { value: "Month" },
        value: { type: "number", value: 11 },
      },
      {
        nodeId: "3",
        parentId: "1",
        backendDOMNodeId: 30,
        role: { value: "spinbutton" },
        name: { value: "Year" },
        value: { type: "number", value: 2031 },
      },
    ];
    const t = new FakeTransport((method, params) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      if (method === "DOM.resolveNode") {
        const id = (params as { backendNodeId: number }).backendNodeId;
        return { object: { objectId: `obj-${id}` } };
      }
      if (method === "Runtime.callFunctionOn") {
        const { objectId } = params as { objectId: string };
        return {
          result: {
            value:
              objectId === "obj-10"
                ? { classified: true, sensitive: true, redacted: true }
                : { classified: true, valuetext: "November" },
          },
        };
      }
      return {};
    });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "DateTime")?.value).toBe("[redacted]");
    expect(findNative(res.nodes, "spinbutton", "Month")?.value).toBeUndefined();
    expect(findNative(res.nodes, "spinbutton", "Year")?.value).toBeUndefined();
    const wire = JSON.stringify(res);
    expect(wire).not.toContain("2031");
    expect(wire).not.toContain("November");
  });

  it("keeps a sensitive field's value out of the name of the cell around it", async () => {
    // <td><input autocomplete="cc-number" value="4111…"></td>: Chromium
    // names the cell from its contents, the field's value among them.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "cell" },
        name: {
          value: "4111111111111111",
          sources: [{ type: "contents", value: { value: "4111111111111111" } }],
        },
        childIds: ["2"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "textbox" },
        name: { value: "Card number" },
        value: { type: "string", value: "4111111111111111" },
      },
    ];
    const t = new FakeTransport((method, params) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      if (method === "DOM.resolveNode") {
        const id = (params as { backendNodeId: number }).backendNodeId;
        return { object: { objectId: `obj-${id}` } };
      }
      if (method === "Runtime.callFunctionOn") {
        return {
          result: {
            value: { classified: true, sensitive: true, redacted: true },
          },
        };
      }
      return {};
    });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "cell")?.name).toBe("[redacted]");
    expect(findNative(res.nodes, "textbox")?.name).toBe("Card number");
    expect(JSON.stringify(res)).not.toContain("4111");
  });

  it("withholds a name taken from a hidden field it reads only for that", async () => {
    // <input aria-hidden="true" autocomplete="cc-number" value="3782…">
    // labelling a region: the tree drops the input and Chromium sends no
    // value for it, so it is read in the page because the region points at it.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 1,
        role: { value: "RootWebArea" },
        name: { value: "Page" },
        childIds: ["7", "9"],
      },
      {
        nodeId: "7",
        parentId: "1",
        backendDOMNodeId: 7,
        ignored: true,
        role: { value: "none" },
      },
      {
        nodeId: "9",
        parentId: "1",
        backendDOMNodeId: 9,
        role: { value: "region" },
        name: {
          value: "378282246310005",
          sources: [
            { type: "relatedElement", value: { value: "378282246310005" } },
          ],
        },
        properties: [
          {
            name: "labelledby",
            value: { relatedNodes: [{ backendDOMNodeId: 7 }] },
          },
        ],
      },
    ];
    const t = new FakeTransport((method, params) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      if (method === "DOM.describeNode") {
        return { node: { backendNodeId: 7, localName: "input" } };
      }
      if (method === "DOM.resolveNode") {
        const id = (params as { backendNodeId: number }).backendNodeId;
        return { object: { objectId: `obj-${id}` } };
      }
      if (method === "Runtime.callFunctionOn") {
        const { objectId } = params as { objectId: string };
        return {
          result: {
            value:
              objectId === "obj-7"
                ? { classified: true, sensitive: true, redacted: true }
                : { classified: true },
          },
        };
      }
      return {};
    });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "region")?.name).toBe("[redacted]");
    expect(JSON.stringify(res)).not.toContain("3782");
  });

  describe("a field's own label, and the targets around it", () => {
    // <label>Password <input type="password" value="hunter2"></label>, as
    // Chromium 151 sends it: the label is a `LabelText` the tree drops, and
    // the field is `labelledby` it.
    const labelled = (labelChildren: string[] = ["15", "7"]) => [
      {
        nodeId: "1",
        backendDOMNodeId: 1,
        role: { value: "RootWebArea" },
        name: { value: "Page" },
        childIds: ["6"],
      },
      {
        nodeId: "6",
        parentId: "1",
        backendDOMNodeId: 6,
        role: { value: "LabelText" },
        name: { value: "" },
        childIds: labelChildren,
      },
      {
        nodeId: "15",
        parentId: "6",
        backendDOMNodeId: 15,
        role: { value: "StaticText" },
        name: { value: "Password " },
      },
      {
        nodeId: "7",
        parentId: "6",
        backendDOMNodeId: 7,
        role: { value: "textbox" },
        name: {
          value: "Password ",
          sources: [{ type: "relatedElement", value: { value: "Password " } }],
        },
        value: { type: "string", value: "•••••••" },
        properties: [
          {
            name: "labelledby",
            value: { relatedNodes: [{ backendDOMNodeId: 6 }] },
          },
        ],
      },
    ];
    const sensitivePassword = (
      describe?: (backendNodeId: number) => unknown,
    ): Handler => {
      return (method, params) => {
        if (method === "DOM.describeNode") {
          const { backendNodeId } = params as { backendNodeId: number };
          if (!describe) throw new Error("no describe expected");
          return describe(backendNodeId);
        }
        if (method === "DOM.resolveNode") {
          const id = (params as { backendNodeId: number }).backendNodeId;
          return { object: { objectId: `obj-${id}` } };
        }
        if (method === "Runtime.callFunctionOn") {
          const { objectId } = params as { objectId: string };
          return {
            result: {
              value:
                objectId === "obj-7"
                  ? { classified: true, sensitive: true, redacted: true }
                  : { classified: true },
            },
          };
        }
        return {};
      };
    };

    it("keeps a filled password's own name, and reads nothing more for it", async () => {
      const raw = labelled();
      const handler = sensitivePassword();
      const t = new FakeTransport((method, params) =>
        method === "Accessibility.getFullAXTree"
          ? { nodes: raw }
          : handler(method, params),
      );
      const res = await readNativeTree(t);
      expect(findNative(res.nodes, "textbox")).toMatchObject({
        name: "Password",
        value: "[redacted]",
      });
      // The label holds nothing Chromium hides, so it costs no extra call.
      expect(t.calls.some((c) => c.method === "DOM.describeNode")).toBe(false);
      expect(
        t.calls.filter((c) => c.method === "Runtime.callFunctionOn"),
      ).toHaveLength(1);
    });

    it("keeps it with an aria-hidden node in the label, which is looked into", async () => {
      // <label>Password <span aria-hidden="true">*</span> <input …></label>
      const raw = [
        ...labelled(["15", "12", "7"]),
        {
          nodeId: "12",
          parentId: "6",
          backendDOMNodeId: 12,
          ignored: true,
          role: { value: "none" },
        },
      ];
      const handler = sensitivePassword(() => ({
        node: {
          backendNodeId: 6,
          localName: "label",
          children: [
            { backendNodeId: 12, localName: "span" },
            { backendNodeId: 7, localName: "input" },
          ],
        },
      }));
      const t = new FakeTransport((method, params) =>
        method === "Accessibility.getFullAXTree"
          ? { nodes: raw }
          : handler(method, params),
      );
      const res = await readNativeTree(t);
      expect(findNative(res.nodes, "textbox")?.name).toBe("Password");
      // The password was read once, by the tree's own pass.
      expect(
        t.calls.filter((c) => c.method === "Runtime.callFunctionOn"),
      ).toHaveLength(1);
    });

    // <div id="hint" aria-hidden="true">Card <input autocomplete="cc-number"
    // value="4111…"></div> labelling a region.
    const hiddenCard = [
      {
        nodeId: "1",
        backendDOMNodeId: 1,
        role: { value: "RootWebArea" },
        name: { value: "Page" },
        childIds: ["9", "11"],
      },
      {
        nodeId: "9",
        parentId: "1",
        backendDOMNodeId: 9,
        ignored: true,
        role: { value: "none" },
        childIds: ["10"],
      },
      {
        nodeId: "10",
        parentId: "9",
        backendDOMNodeId: 10,
        ignored: true,
        role: { value: "none" },
      },
      {
        nodeId: "11",
        parentId: "1",
        backendDOMNodeId: 11,
        role: { value: "region" },
        name: {
          value: "Card 4111111111111111",
          sources: [
            {
              type: "relatedElement",
              value: { value: "Card 4111111111111111" },
            },
          ],
        },
        properties: [
          {
            name: "labelledby",
            value: { relatedNodes: [{ backendDOMNodeId: 9 }] },
          },
        ],
      },
    ];
    const hiddenCardTransport = (
      verdict: unknown,
      describe: () => unknown = () => ({
        node: {
          backendNodeId: 9,
          localName: "div",
          children: [{ backendNodeId: 10, localName: "input" }],
        },
      }),
    ) =>
      new FakeTransport((method, params) => {
        if (method === "Accessibility.getFullAXTree")
          return { nodes: hiddenCard };
        if (method === "DOM.describeNode") return describe();
        if (method === "DOM.resolveNode") {
          const id = (params as { backendNodeId: number }).backendNodeId;
          return { object: { objectId: `obj-${id}` } };
        }
        if (method === "Runtime.callFunctionOn") {
          const { objectId } = params as { objectId: string };
          return {
            result: { value: objectId === "obj-10" ? verdict : {} },
          };
        }
        return {};
      });

    it("withholds a name taken from a filled card field inside a hidden label", async () => {
      const t = hiddenCardTransport({
        classified: true,
        sensitive: true,
        redacted: true,
      });
      const res = await readNativeTree(t);
      expect(findNative(res.nodes, "region")?.name).toBe("[redacted]");
      expect(JSON.stringify(res)).not.toContain("4111");
      // The field was asked about, not the label around it.
      const asked = t.calls
        .filter((c) => c.method === "DOM.resolveNode")
        .map((c) => (c.params as { backendNodeId: number }).backendNodeId);
      expect(asked).toEqual([10]);
    });

    it("withholds the name around a hidden card field emptied after the snapshot", async () => {
      // The snapshot named the region after the card; the page cleared the
      // field before the in-page read, which finds it empty. The name still
      // holds the number, so emptiness at read time can't release it.
      const res = await readNativeTree(
        hiddenCardTransport({ classified: true, sensitive: true }),
      );
      expect(findNative(res.nodes, "region")?.name).toBe("[redacted]");
      expect(JSON.stringify(res)).not.toContain("4111");
    });

    it("keeps the name around a hidden field that isn't sensitive", async () => {
      // Read as no card field, its text is the page's to name the region by.
      const res = await readNativeTree(
        hiddenCardTransport({ classified: true, value: "4111111111111111" }),
      );
      expect(findNative(res.nodes, "region")?.name).toBe(
        "Card 4111111111111111",
      );
    });

    it("withholds it when the hidden field's read fails", async () => {
      const res = await readNativeTree(hiddenCardTransport({}));
      expect(findNative(res.nodes, "region")?.name).toBe("[redacted]");
    });

    it("looks into a target's author shadow roots, never a field's own internals", async () => {
      // The hidden label is a custom element: its card field sits in its
      // open shadow root (backend id 10). A user-agent root, a field's own
      // internals (backend id 12), holds nothing to read.
      const t = hiddenCardTransport(
        { classified: true, sensitive: true, redacted: true },
        () => ({
          node: {
            backendNodeId: 9,
            localName: "card-label",
            shadowRoots: [
              {
                backendNodeId: 90,
                shadowRootType: "open",
                children: [
                  {
                    backendNodeId: 10,
                    localName: "input",
                    shadowRoots: [
                      {
                        backendNodeId: 100,
                        shadowRootType: "user-agent",
                        children: [{ backendNodeId: 12, localName: "input" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        }),
      );
      const res = await readNativeTree(t);
      expect(findNative(res.nodes, "region")?.name).toBe("[redacted]");
      const asked = t.calls
        .filter((c) => c.method === "DOM.resolveNode")
        .map((c) => (c.params as { backendNodeId: number }).backendNodeId);
      expect(asked).toEqual([10]);
    });

    it("withholds it when the label's fields can't be listed", async () => {
      const res = await readNativeTree(
        hiddenCardTransport({ classified: true }, () => {
          throw new Error("No node with given id found");
        }),
      );
      expect(findNative(res.nodes, "region")?.name).toBe("[redacted]");
    });
  });

  it("withholds the name around a field whose read failed", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "cell" },
        name: {
          value: "4111111111111111",
          sources: [{ type: "contents", value: { value: "4111111111111111" } }],
        },
        childIds: ["2"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "textbox" },
        name: { value: "Card number" },
        value: { type: "string", value: "4111111111111111" },
      },
    ];
    const t = new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      return {};
    });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "cell")?.name).toBe("[redacted]");
    expect(JSON.stringify(res)).not.toContain("4111");
  });

  it("withholds the chosen option in a listbox a sensitive combobox controls through a wrapper", async () => {
    // The combobox reads as sensitive and the listbox as not, so only the
    // controls relation can withhold the option. Its `aria-controls` names
    // an unnamed wrapper around the listbox, which stays a row now that a
    // relation names it, and whose descendants are withheld all the same.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 5,
        role: { value: "RootWebArea" },
        childIds: ["2", "3"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        name: { value: "Expiry month" },
        value: { type: "string", value: "07" },
        properties: [
          {
            name: "controls",
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 20 }],
            },
          },
        ],
      },
      {
        nodeId: "3",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "generic" },
        name: { value: "" },
        childIds: ["4"],
      },
      {
        nodeId: "4",
        parentId: "3",
        backendDOMNodeId: 30,
        role: { value: "listbox" },
        name: { value: "Months" },
        childIds: ["5"],
      },
      {
        nodeId: "5",
        parentId: "4",
        backendDOMNodeId: 40,
        role: { value: "option" },
        name: { value: "07" },
        properties: [
          {
            name: "selected",
            value: { type: "booleanOrUndefined", value: true },
          },
        ],
      },
    ];
    const t = new FakeTransport((method, params) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      if (method === "DOM.resolveNode") {
        const id = (params as { backendNodeId: number }).backendNodeId;
        return { object: { objectId: `obj-${id}` } };
      }
      if (method === "Runtime.callFunctionOn") {
        const { objectId } = params as { objectId: string };
        return {
          result: {
            value:
              objectId === "obj-10"
                ? { classified: true, sensitive: true, redacted: true }
                : { classified: true },
          },
        };
      }
      return {};
    });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "combobox")?.relations).toEqual({
      controls: ["ax-dom-20"],
    });
    expect(findNative(res.nodes, "option")?.states).not.toHaveProperty(
      "selected",
    );
  });

  it("withholds the chosen option in the popup an ARIA 1.1 combobox around a sensitive field controls", async () => {
    // The wrapper carries `controls`; the sensitive textbox inside it has no
    // relation of its own. Two rules reach the listbox: core's
    // sensitiveChoiceRoots (a combobox around a field), and the wrapper
    // being withheld itself, for the field it holds (withholdAboveWithheld).
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 5,
        role: { value: "RootWebArea" },
        childIds: ["2", "5"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        name: { value: "Expiry month" },
        childIds: ["3"],
        properties: [
          {
            name: "controls",
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 50 }],
            },
          },
        ],
      },
      {
        nodeId: "3",
        parentId: "2",
        backendDOMNodeId: 15,
        role: { value: "generic" },
        name: { value: "" },
        childIds: ["4"],
      },
      {
        nodeId: "4",
        parentId: "3",
        backendDOMNodeId: 20,
        role: { value: "textbox" },
        name: { value: "Month" },
      },
      {
        nodeId: "5",
        parentId: "1",
        backendDOMNodeId: 50,
        role: { value: "listbox" },
        name: { value: "Months" },
        childIds: ["6"],
      },
      {
        nodeId: "6",
        parentId: "5",
        backendDOMNodeId: 60,
        role: { value: "option" },
        name: { value: "03" },
        properties: [
          {
            name: "selected",
            value: { type: "booleanOrUndefined", value: true },
          },
        ],
      },
    ];
    const read = async (sensitive: boolean) => {
      const t = new FakeTransport((method, params) => {
        if (method === "Accessibility.getFullAXTree") return { nodes: raw };
        if (method === "DOM.resolveNode") {
          const id = (params as { backendNodeId: number }).backendNodeId;
          return { object: { objectId: `obj-${id}` } };
        }
        if (method === "Runtime.callFunctionOn") {
          const { objectId } = params as { objectId: string };
          return {
            result: {
              value:
                sensitive && objectId === "obj-20"
                  ? { classified: true, sensitive: true, redacted: true }
                  : { classified: true },
            },
          };
        }
        return {};
      });
      return findNative((await readNativeTree(t)).nodes, "option")?.states;
    };
    expect(await read(true)).not.toHaveProperty("selected");
    expect(await read(false)).toHaveProperty("selected", true);
  });

  it("withholds the chosen option in the popup a sensitive field's aria-activedescendant sits in", async () => {
    // No controls or owns: only core's sensitiveChoiceRoots follows the
    // active option up to its listbox.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 5,
        role: { value: "RootWebArea" },
        childIds: ["2", "5"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        name: { value: "Expiry month" },
        value: { type: "string", value: "03" },
        properties: [
          {
            name: "activedescendant",
            value: {
              type: "idref",
              relatedNodes: [{ backendDOMNodeId: 70 }],
            },
          },
        ],
      },
      {
        nodeId: "5",
        parentId: "1",
        backendDOMNodeId: 50,
        role: { value: "listbox" },
        name: { value: "Months" },
        childIds: ["6", "7"],
      },
      ...["6", "7"].map((nodeId) => ({
        nodeId,
        parentId: "5",
        backendDOMNodeId: Number(nodeId) * 10,
        role: { value: "option" },
        name: { value: `0${nodeId}` },
        properties: [
          {
            name: "selected",
            value: { type: "booleanOrUndefined", value: nodeId === "6" },
          },
        ],
      })),
    ];
    const read = async (sensitive: boolean) => {
      const t = new FakeTransport((method, params) => {
        if (method === "Accessibility.getFullAXTree") return { nodes: raw };
        if (method === "DOM.resolveNode") {
          const id = (params as { backendNodeId: number }).backendNodeId;
          return { object: { objectId: `obj-${id}` } };
        }
        if (method === "Runtime.callFunctionOn") {
          const { objectId } = params as { objectId: string };
          return {
            result: {
              value:
                sensitive && objectId === "obj-10"
                  ? { classified: true, sensitive: true, redacted: true }
                  : { classified: true },
            },
          };
        }
        return {};
      });
      return (await readNativeTree(t)).nodes
        .filter((n) => n.role === "option")
        .map((n) => n.states["selected"]);
    };
    // The chosen option is not the active one: the whole listbox is reached.
    expect(await read(true)).toEqual([undefined, undefined]);
    expect(await read(false)).toEqual([true, false]);
  });

  it("withholds the chosen option in a popup only the document places, past a wrapper Chromium leaves out", async () => {
    // `aria-controls` names a role="presentation" wrapper: Chromium reports
    // the relation with no target and gives the wrapper no node, so only
    // the walk of the document (core's domChoiceTargets) finds the listbox.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 5,
        role: { value: "RootWebArea" },
        childIds: ["2", "5"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        name: { value: "Card" },
        value: { type: "string", value: "4111" },
      },
      {
        nodeId: "5",
        parentId: "1",
        backendDOMNodeId: 50,
        role: { value: "listbox" },
        childIds: ["6"],
      },
      {
        nodeId: "6",
        parentId: "5",
        backendDOMNodeId: 60,
        role: { value: "option" },
        name: { value: "Visa 1111" },
        properties: [
          {
            name: "selected",
            value: { type: "booleanOrUndefined", value: true },
          },
        ],
      },
    ];
    const dom = (autocomplete: string): CdpDomNode => ({
      nodeType: 9,
      backendNodeId: 1,
      children: [
        {
          nodeType: 1,
          backendNodeId: 3,
          localName: "html",
          children: [
            {
              nodeType: 1,
              backendNodeId: 4,
              localName: "body",
              children: [
                {
                  nodeType: 1,
                  backendNodeId: 10,
                  localName: "input",
                  attributes: [
                    "autocomplete",
                    autocomplete,
                    "aria-controls",
                    "p",
                  ],
                },
                {
                  nodeType: 1,
                  backendNodeId: 40,
                  localName: "div",
                  attributes: ["id", "p", "role", "presentation"],
                  children: [
                    {
                      nodeType: 1,
                      backendNodeId: 50,
                      localName: "ul",
                      children: [
                        { nodeType: 1, backendNodeId: 60, localName: "li" },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const read = async (autocomplete: string) => {
      const sensitive = autocomplete === "cc-number";
      const t = new FakeTransport((method, params) => {
        if (method === "Accessibility.getFullAXTree") return { nodes: raw };
        if (method === "DOM.getDocument") return { root: dom(autocomplete) };
        if (method === "DOM.resolveNode") {
          const id = (params as { backendNodeId: number }).backendNodeId;
          return { object: { objectId: `obj-${id}` } };
        }
        if (method === "Runtime.callFunctionOn") {
          const { objectId } = params as { objectId: string };
          return {
            result: {
              value:
                sensitive && objectId === "obj-10"
                  ? { classified: true, sensitive: true, redacted: true }
                  : { classified: true },
            },
          };
        }
        return {};
      });
      return findNative((await readNativeTree(t)).nodes, "option")?.states;
    };
    expect(await read("cc-number")).not.toHaveProperty("selected");
    expect(await read("off")).toHaveProperty("selected", true);
    // The field with no row at all (hidden from the tree): only the
    // document says there is one, and where its popup is.
    raw.splice(1, 1);
    raw[0]!.childIds = ["5"];
    expect(await read("cc-number")).not.toHaveProperty("selected");
  });

  it("withholds a name that reads the chosen option when only the document marks it chosen", async () => {
    // `aria-current` on the option: Chromium's tree carries no `current`, so
    // only the walk of the document (core's domChoiceReads) says the popup
    // holds a choice, and the button labelled by that option reads it.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 5,
        role: { value: "RootWebArea" },
        childIds: ["2", "5", "7"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        name: { value: "Expiry" },
        value: { type: "string", value: "05/33" },
        properties: [
          {
            name: "controls",
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 50 }],
            },
          },
        ],
      },
      {
        nodeId: "5",
        parentId: "1",
        backendDOMNodeId: 50,
        role: { value: "listbox" },
        childIds: ["6"],
      },
      {
        nodeId: "6",
        parentId: "5",
        backendDOMNodeId: 60,
        role: { value: "option" },
        name: { value: "05/33" },
      },
      {
        nodeId: "7",
        parentId: "1",
        backendDOMNodeId: 70,
        role: { value: "button" },
        name: {
          value: "05/33",
          sources: [{ type: "relatedElement", attribute: "aria-labelledby" }],
        },
        properties: [
          {
            name: "labelledby",
            value: {
              type: "nodeList",
              relatedNodes: [{ backendDOMNodeId: 60 }],
            },
          },
        ],
      },
    ];
    const dom = (current: string): CdpDomNode => ({
      nodeType: 9,
      backendNodeId: 1,
      children: [
        {
          nodeType: 1,
          backendNodeId: 3,
          localName: "html",
          children: [
            {
              nodeType: 1,
              backendNodeId: 4,
              localName: "body",
              children: [
                {
                  nodeType: 1,
                  backendNodeId: 10,
                  localName: "input",
                  attributes: ["autocomplete", "cc-exp", "aria-controls", "l"],
                },
                {
                  nodeType: 1,
                  backendNodeId: 50,
                  localName: "div",
                  attributes: ["id", "l", "role", "listbox"],
                  children: [
                    {
                      nodeType: 1,
                      backendNodeId: 60,
                      localName: "div",
                      attributes: ["role", "option", "aria-current", current],
                    },
                  ],
                },
                {
                  nodeType: 1,
                  backendNodeId: 70,
                  localName: "button",
                },
              ],
            },
          ],
        },
      ],
    });
    const read = async (current: string) => {
      const t = new FakeTransport((method, params) => {
        if (method === "Accessibility.getFullAXTree") return { nodes: raw };
        if (method === "DOM.getDocument") return { root: dom(current) };
        if (method === "DOM.resolveNode") {
          const id = (params as { backendNodeId: number }).backendNodeId;
          return { object: { objectId: `obj-${id}` } };
        }
        if (method === "Runtime.callFunctionOn") {
          const { objectId } = params as { objectId: string };
          return {
            result: {
              value:
                objectId === "obj-10"
                  ? { classified: true, sensitive: true, redacted: true }
                  : { classified: true },
            },
          };
        }
        return {};
      });
      return findNative((await readNativeTree(t)).nodes, "button")?.name;
    };
    expect(await read("true")).toBe("[redacted]");
    // Nothing chosen: the popup lends nothing.
    expect(await read("false")).toBe("05/33");
  });

  it("treats a field it could not read as sensitive, down to its options", async () => {
    // The in-page read fails (no objectId), so the select is unclassified:
    // it may be a card field, and its chosen option must not say so.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        name: { value: "Expiry month" },
        value: { type: "string", value: "11" },
        childIds: ["2"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "MenuListPopup" },
        name: { value: "" },
        childIds: ["3"],
      },
      {
        nodeId: "3",
        parentId: "2",
        backendDOMNodeId: 30,
        role: { value: "option" },
        name: { value: "11" },
        properties: [
          {
            name: "selected",
            value: { type: "booleanOrUndefined", value: true },
          },
        ],
      },
    ];
    const t = new FakeTransport((method) => {
      // Every other call, `DOM.resolveNode` included, answers `{}`: the
      // field can't be resolved, so its in-page read fails.
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      return {};
    });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "combobox")?.value).toBeUndefined();
    expect(findNative(res.nodes, "option")?.states).not.toHaveProperty(
      "selected",
    );
  });

  it("resolves every field into one object group, and releases it", async () => {
    const t = oneField(
      {
        role: { value: "textbox" },
        name: { value: "Name:" },
        value: { type: "string", value: "Ada" },
      },
      { classified: true, value: "Ada", announced: "Ada" },
    );
    await readNativeTree(t);
    const resolve = t.calls.find((c) => c.method === "DOM.resolveNode");
    const group = (resolve?.params as { objectGroup?: string }).objectGroup;
    expect(group).toMatch(/^sn-field-values-\d+$/);
    // Released once every field in it has been read: the last call of the
    // document's read, before any frame is looked for.
    const release = t.calls.findIndex(
      (c) => c.method === "Runtime.releaseObjectGroup",
    );
    expect(t.calls[release]).toEqual({
      method: "Runtime.releaseObjectGroup",
      params: { objectGroup: group },
    });
    expect(
      t.calls.slice(release).some((c) => c.method === "DOM.resolveNode"),
    ).toBe(false);
  });

  it("withholds a sensitive text field Chromium sends in plaintext (cc-number)", async () => {
    const t = oneField(
      {
        role: { value: "textbox" },
        name: { value: "Card number" },
        value: { type: "string", value: "4111111111111111" },
      },
      { classified: true, sensitive: true, redacted: true },
    );
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "textbox", "Card")?.value).toBe("[redacted]");
    expect(JSON.stringify(res)).not.toContain("4111111111111111");
  });

  it("shows no value for an empty sensitive field, even if Chromium reported one a moment earlier", async () => {
    const t = oneField(
      {
        role: { value: "textbox" },
        name: { value: "Card number" },
        value: { type: "string", value: "4111111111111111" },
      },
      { classified: true, sensitive: true },
    );
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "textbox", "Card")?.value).toBeUndefined();
    expect(JSON.stringify(res)).not.toContain("4111111111111111");
  });

  it("fails closed: a node the page never classified shows no value, Chromium's included", async () => {
    // The resolve misses, so nothing ever said whether this field is
    // sensitive — and Chromium's payload is not redacted for us.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "textbox" },
        name: { value: "Card number" },
        value: { type: "string", value: "4111111111111111" },
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    expect(t.calls.some((c) => c.method === "DOM.resolveNode")).toBe(true);
    expect(findNative(res.nodes, "textbox", "Card")?.value).toBeUndefined();
    expect(JSON.stringify(res)).not.toContain("4111111111111111");
  });

  it("shows an editor's content as its value — it is page content (ADR-0001)", async () => {
    const t = oneField(
      {
        role: { value: "application" },
        name: { value: "Message" },
        value: { type: "string", value: "Hello   world\n\nSecond" },
      },
      { classified: true },
    );
    const res = await readNativeTree(t);
    const editor = findNative(res.nodes, "application", "Message");
    expect(editor?.value).toBe("Hello world Second");
    expect(editor?.name).toBe("Message");
  });

  it("never resolves a checkbox or radio — their state says it", async () => {
    const t = oneField(
      {
        role: { value: "checkbox" },
        name: { value: "Subscribe" },
        value: { type: "string", value: "on" },
      },
      { classified: true },
    );
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "checkbox", "Subscribe")?.value).toBe(
      undefined,
    );
    expect(t.calls.some((c) => c.method === "DOM.resolveNode")).toBe(false);
  });

  it("never resolves a node whose role isn't value-bearing — no wasted round trip", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "button" },
        name: { value: "Save" },
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "button", "Save")?.value).toBeUndefined();
    expect(t.calls.some((c) => c.method === "DOM.resolveNode")).toBe(false);
  });

  /**
   * A real page's `<header>`/`<main>`/`<footer>` layout is the ordinary case,
   * not an edge case: `normalizeNativeAX` drops `RootWebArea`, so a plain
   * multi-landmark page yields several parent-less nodes with no single
   * `rootId` a tree UI can render from — the dogfood panel never needed one
   * (a flat depth-indented list has no root concept at all), but a real
   * expand/collapse tree does. See `rootIdOf`'s own tests for the pure
   * logic; this pins that `readNativeTree` actually wires it through.
   */
  it("synthesizes a rootId when Chromium's tree has more than one parent-less node", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "RootWebArea" },
        childIds: ["2", "3"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "heading" },
        name: { value: "Hi" },
      },
      {
        nodeId: "3",
        parentId: "1",
        backendDOMNodeId: 30,
        role: { value: "button" },
        name: { value: "Save" },
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    expect(res.rootId).toBe(SYNTHETIC_ROOT_ID);
    // keptCount is what Chromium actually produced (the heading + the
    // button — RootWebArea is dropped by normalizeNativeAX) — NOT
    // res.nodes.length, which is one higher because it also counts the
    // synthetic "ax-root" wrapper rootIdOf pushed in.
    expect(res.keptCount).toBe(2);
    expect(res.nodes.length).toBe(3);
    // Pins the fix for a real regression this PR introduced and its own
    // review caught: `DogfoodPanel.tsx`'s flat list has no rootId concept,
    // so it filters the wire's `nodes` by this id rather than rendering the
    // synthetic root as an extra, unlabeled "document" row. That filter
    // has to land back on exactly `keptCount` — Chromium's real node count —
    // or the panel's own "read N nodes" status silently drifts from it again.
    expect(res.nodes.filter((n) => n.id !== SYNTHETIC_ROOT_ID).length).toBe(
      res.keptCount,
    );
  });

  it("uses the single surviving node as rootId when there's only one", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "RootWebArea" },
        childIds: ["2"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "main" },
        name: { value: "" },
      },
    ];
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    expect(res.rootId).toBe("ax-dom-20");
  });
});

/** Minimal `EnrichedNativeNode` fixture — only the fields `rootIdOf` reads. */
function node(
  id: string,
  childIds: string[] = [],
  depth = 0,
): EnrichedNativeNode {
  return {
    id,
    role: "generic",
    name: "",
    depth,
    backendDOMNodeId: null,
    childIds,
    states: {},
    properties: {},
    description: "",
  };
}

describe("nativeRelations", () => {
  const related = (
    name: string,
    relatedNodes: Array<{ backendDOMNodeId?: number }>,
  ) => ({
    nodeId: "1",
    backendDOMNodeId: 10,
    role: { value: "tab" },
    properties: [{ name, value: { type: "idrefList", relatedNodes } }],
  });

  it("maps each target's backendDOMNodeId to its row id", () => {
    expect(
      nativeRelations(
        related("controls", [
          { backendDOMNodeId: 20 },
          { backendDOMNodeId: 30 },
        ]),
        new Set(["ax-dom-20", "ax-dom-30"]),
      ),
    ).toEqual({ controls: ["ax-dom-20", "ax-dom-30"] });
  });

  it("reads details, errormessage, flowto and activedescendant too", () => {
    for (const key of [
      "details",
      "errormessage",
      "flowto",
      "activedescendant",
    ]) {
      expect(
        nativeRelations(
          related(key, [{ backendDOMNodeId: 20 }]),
          new Set(["ax-dom-20"]),
        ),
        key,
      ).toEqual({ [key]: ["ax-dom-20"] });
    }
  });

  it("drops a target the tree doesn't have, keeping repeats of one it does", () => {
    // A hidden panel, or an unnamed wrapper the normalizer dropped, has no
    // row to name.
    expect(
      nativeRelations(
        related("controls", [
          { backendDOMNodeId: 20 },
          { backendDOMNodeId: 40 },
          { backendDOMNodeId: 20 },
          {},
        ]),
        new Set(["ax-dom-20"]),
      ),
    ).toEqual({ controls: ["ax-dom-20", "ax-dom-20"] });
  });

  it("is undefined for a node with no relation", () => {
    expect(
      nativeRelations(
        { nodeId: "1", role: { value: "button" }, properties: [] },
        new Set(["ax-dom-20"]),
      ),
    ).toBeUndefined();
  });
});

describe("fieldFacets", () => {
  const classified = { classified: true };

  it("prefers a range widget's aria-valuetext over its number", () => {
    for (const role of ["slider", "spinbutton", "progressbar", "meter"]) {
      expect(
        fieldFacets(role, 60, { ...classified, valuetext: "60 percent" }).value,
        role,
      ).toBe("60 percent");
    }
  });

  it("ignores aria-valuetext on a role that is not a range", () => {
    expect(
      fieldFacets("textbox", "typed", { ...classified, valuetext: "nope" })
        .value,
    ).toBe("typed");
  });

  it("falls back to the number, as the author wrote it — not Chromium's float32", () => {
    // Chromium sends aria-valuenow="0.6" as 0.6000000238418579.
    expect(fieldFacets("meter", 0.6000000238418579, classified).value).toBe(
      "0.6",
    );
    expect(fieldFacets("slider", 40, classified).value).toBe("40");
    expect(fieldFacets("progressbar", 0, classified).value).toBe("0");
    expect(fieldFacets("slider", 12.25, classified).value).toBe("12.25");
  });

  it("collapses whitespace and caps at 240 characters with …", () => {
    expect(fieldFacets("textbox", "  a \n\t b  ", classified).value).toBe(
      "a b",
    );
    const long = "x".repeat(300);
    const capped = fieldFacets("textbox", long, classified).value!;
    expect(capped).toHaveLength(240);
    expect(capped.endsWith("…")).toBe(true);
  });

  it("keeps the raw value whole — uncollapsed, uncapped — for a retype", () => {
    const raw = "line one\nline   two " + "y".repeat(300);
    const facets = fieldFacets("textbox", raw, { ...classified, value: raw });
    expect(facets.rawValue).toBe(raw);
    expect(facets.value).not.toBe(raw);
  });

  it("shows nothing for an empty or whitespace-only value", () => {
    expect(fieldFacets("textbox", "   ", classified)).toEqual({});
    expect(fieldFacets("textbox", undefined, classified)).toEqual({});
  });

  it("keeps the placeholder whatever the verdict — it is page-authored", () => {
    expect(
      fieldFacets("textbox", undefined, {
        ...classified,
        sensitive: true,
        placeholder: "Password",
      }),
    ).toEqual({ placeholder: "Password" });
  });

  it("shows an input's in-page text over Chromium's earlier AX value", () => {
    // A "show password" toggle flipped `type` between the two reads: the AX
    // value is Chromium's bullet mask, the in-page read the field as it now
    // is — and the verdict came from that same in-page call.
    expect(
      fieldFacets("textbox", "•••••••", {
        ...classified,
        value: "hunter2",
        announced: "hunter2",
      }).value,
    ).toBe("hunter2");
    // Emptied between the reads: no value, not the stale one.
    expect(
      fieldFacets("textbox", "4111111111111111", {
        ...classified,
        announced: "",
      }),
    ).toEqual({});
  });

  it("flags the redaction marker, so no consumer compares text", () => {
    expect(
      fieldFacets("textbox", "•••••••", {
        ...classified,
        sensitive: true,
        redacted: true,
      }),
    ).toEqual({ value: "[redacted]", redacted: true });
    // An editor that merely holds the words is not redacted.
    expect(
      fieldFacets("application", "[redacted]", classified).redacted,
    ).toBeUndefined();
  });

  it("shows nothing at all without a verdict", () => {
    expect(
      fieldFacets("textbox", "4111111111111111", {
        value: "4111111111111111",
        placeholder: "Card",
      }),
    ).toEqual({});
  });
});

describe("dropWithheldChoiceLinks", () => {
  const withRows = (
    id: string,
    childIds: string[],
    extra: Partial<EnrichedNativeNode>,
  ): EnrichedNativeNode => ({ ...node(id, childIds), ...extra });
  const rows = (): EnrichedNativeNode[] => [
    withRows("combo", ["lb"], {
      role: "combobox",
      relations: { controls: ["lb", "o2"], activedescendant: ["o2"] },
    }),
    withRows("lb", ["o1", "o2"], { role: "listbox", valueWithheld: true }),
    withRows("o1", [], { role: "option" }),
    withRows("o2", [], { role: "option", valueWithheld: true }),
  ];

  it("drops a link to a withheld item under any key, and keeps the popup", () => {
    const nodes = rows();
    dropWithheldChoiceLinks(nodes);
    expect(nodes[0]!.relations).toEqual({ controls: ["lb"] });
  });

  it("drops a link to a cell or a day button the choice holds, and keeps one to a dialog around them", () => {
    const nodes = [
      withRows("combo", ["dlg"], {
        role: "combobox",
        relations: { controls: ["dlg", "cell"], activedescendant: ["day"] },
      }),
      withRows("dlg", ["cell", "day"], { role: "dialog", valueWithheld: true }),
      withRows("cell", [], { role: "gridcell", valueWithheld: true }),
      withRows("day", [], { role: "button", valueWithheld: true }),
    ];
    dropWithheldChoiceLinks(nodes);
    expect(nodes[0]!.relations).toEqual({ controls: ["dlg"] });
  });

  it("removes the relations when nothing else is left", () => {
    const nodes = rows();
    nodes[0]!.relations = { activedescendant: ["o2"], flowto: ["o2"] };
    dropWithheldChoiceLinks(nodes);
    expect(nodes[0]).not.toHaveProperty("relations");
  });

  it("keeps a link to a field whose own value is withheld when it is no choice item", () => {
    const nodes = [
      withRows("toggle", [], {
        role: "button",
        relations: { controls: ["pw", "o2"] },
      }),
      withRows("pw", [], { role: "textbox", valueWithheld: true }),
      withRows("o2", [], { role: "option", valueWithheld: true }),
    ];
    dropWithheldChoiceLinks(nodes, new Set(["o2"]));
    expect(nodes[0]!.relations).toEqual({ controls: ["pw"] });
  });

  it("keeps a link to an item never read as withheld", () => {
    const nodes = rows();
    nodes[0]!.relations = { activedescendant: ["o1"] };
    dropWithheldChoiceLinks(nodes);
    expect(nodes[0]!.relations).toEqual({ activedescendant: ["o1"] });
  });
});

describe("withholdInsideSensitive", () => {
  const n = (
    id: string,
    childIds: string[],
    extra: Partial<EnrichedNativeNode> = {},
  ): EnrichedNativeNode => ({
    id,
    role: "generic",
    name: "",
    depth: 0,
    backendDOMNodeId: null,
    childIds,
    states: {},
    properties: {},
    description: "",
    ...extra,
  });

  it("keeps a Show password button's link to the field it reveals", () => {
    const nodes = [
      n("toggle", [], { role: "button", relations: { controls: ["pw"] } }),
      n("pw", [], { role: "textbox", valueWithheld: true }),
    ];
    withholdInsideSensitive(nodes, ["pw"]);
    expect(nodes[0]!.relations).toEqual({ controls: ["pw"] });
  });

  it("clears every value below a sensitive node, but keeps a nested [redacted]", () => {
    const nodes = [
      n("wrap", ["field", "part"], { value: "outer" }),
      n("field", ["deep"], { value: "[redacted]", redacted: true }),
      n("part", [], { value: "11", rawValue: "11" }),
      n("deep", [], { value: "2031" }),
      n("elsewhere", [], { value: "Spain", rawValue: "es" }),
    ];
    withholdInsideSensitive(nodes, ["wrap"]);
    const byId = new Map(nodes.map((x) => [x.id, x]));
    // The sensitive node's own value is its verdict's business, not this.
    expect(byId.get("wrap")?.value).toBe("outer");
    expect(byId.get("field")?.value).toBe("[redacted]");
    expect(byId.get("part")?.value).toBeUndefined();
    expect(byId.get("part")?.rawValue).toBeUndefined();
    expect(byId.get("deep")?.value).toBeUndefined();
    expect(byId.get("elsewhere")?.value).toBe("Spain");
  });

  it("marks no option inside a sensitive field as selected", () => {
    // A redacted `<select autocomplete="cc-exp-month">`, as Chromium reads
    // it: the combobox, its popup, and its options, one marked selected. A
    // checkbox inside the popup stands for any control a sensitive wrapper
    // holds.
    const nodes = [
      n("month", ["popup"], {
        role: "combobox",
        value: "[redacted]",
        redacted: true,
        states: { focusable: true, expanded: false },
      }),
      n("popup", ["jan", "nov", "box"], { role: "MenuListPopup" }),
      n("jan", [], {
        role: "option",
        name: "01",
        states: { focusable: true, selected: false },
      }),
      n("nov", [], {
        role: "option",
        name: "11",
        states: { focusable: true, selected: true },
      }),
      n("box", [], { role: "checkbox", states: { checked: true } }),
      n("other", [], {
        role: "option",
        name: "Spain",
        states: { selected: true },
      }),
    ];
    withholdInsideSensitive(nodes, ["month"]);
    const byId = new Map(nodes.map((x) => [x.id, x]));
    // Strict: the key has to be gone from the wire, not set to undefined.
    expect(byId.get("jan")?.states).toStrictEqual({ focusable: true });
    expect(byId.get("nov")?.states).toStrictEqual({ focusable: true });
    // A checkbox is its own control, classified on its own: its state isn't
    // the field's value (see core's `dropChoiceStates`).
    expect(byId.get("box")?.states).toStrictEqual({ checked: true });
    // The field's own states, and anything outside it, stay.
    expect(byId.get("month")?.states).toStrictEqual({
      focusable: true,
      expanded: false,
    });
    expect(byId.get("other")?.states).toStrictEqual({ selected: true });
  });

  it("keeps a toggle's own state inside a field read fail-closed, but not an option's choice", () => {
    // A rich-text editor around a card input reads as sensitive: inside it,
    // an option's choice goes, a toggle keeps what it says of itself.
    const nodes = [
      n("editor", ["bold", "opt", "radio"], { role: "textbox" }),
      n("bold", [], { role: "button", states: { pressed: true } }),
      n("opt", [], {
        role: "option",
        states: { checked: true, pressed: true, selected: true },
      }),
      n("radio", [], {
        role: "radio",
        states: { checked: true, selected: true },
      }),
    ];
    withholdInsideSensitive(nodes, ["editor"]);
    const byId = new Map(nodes.map((x) => [x.id, x]));
    expect(byId.get("bold")?.states).toStrictEqual({ pressed: true });
    expect(byId.get("opt")?.states).toStrictEqual({});
    expect(byId.get("radio")?.states).toStrictEqual({ checked: true });
  });

  it("withholds a menu popup's checked and a pressed item in what a sensitive combobox controls", () => {
    const nodes = [
      n("exp", [], {
        role: "combobox",
        value: "[redacted]",
        redacted: true,
        relations: { controls: ["menu"] },
      }),
      n("menu", ["a", "b", "save", "day", "box"], { role: "menu" }),
      n("a", [], { role: "menuitemradio", states: { checked: false } }),
      n("b", [], { role: "menuitemradio", states: { checked: true } }),
      n("save", [], { role: "menuitemcheckbox", states: { checked: true } }),
      n("day", [], { role: "button", states: { pressed: true } }),
      n("box", [], { role: "checkbox", states: { checked: true } }),
      n("other", [], { role: "menuitemradio", states: { checked: true } }),
    ];
    withholdInsideSensitive(nodes, ["exp"]);
    const byId = new Map(nodes.map((x) => [x.id, x]));
    for (const id of ["a", "b", "save", "day"]) {
      expect(byId.get(id)?.states, id).toStrictEqual({});
    }
    // A checkbox is its own control; a menu outside keeps its choice.
    expect(byId.get("box")?.states).toStrictEqual({ checked: true });
    expect(byId.get("other")?.states).toStrictEqual({ checked: true });
  });

  it("treats the listbox a sensitive combobox controls as inside it", () => {
    // An ARIA combobox (`<input role="combobox" aria-controls="list">`) whose
    // listbox is a sibling elsewhere in the page, not its descendant.
    const nodes = [
      n("exp", [], {
        role: "combobox",
        value: "[redacted]",
        redacted: true,
        relations: { controls: ["list"] },
      }),
      n("list", ["jan", "nov"], { role: "listbox" }),
      n("jan", [], { role: "option", name: "01", states: { selected: false } }),
      n("nov", [], { role: "option", name: "11", states: { selected: true } }),
      n("other", [], {
        role: "option",
        name: "Spain",
        states: { selected: true },
      }),
    ];
    withholdInsideSensitive(nodes, ["exp"]);
    const byId = new Map(nodes.map((x) => [x.id, x]));
    expect(byId.get("nov")?.states).toStrictEqual({});
    expect(byId.get("nov")?.valueWithheld).toBe(true);
    expect(byId.get("jan")?.states).toStrictEqual({});
    expect(byId.get("other")?.states).toStrictEqual({ selected: true });
  });

  it("keeps the values of fields a sensitive one controls, but not which option is chosen", () => {
    // A card input whose `aria-controls` names a whole panel: its months
    // listbox, and a shipping address and a country select of their own,
    // each read as not sensitive. Only which month is chosen is the card's.
    const nodes = [
      n("card", ["part"], {
        role: "combobox",
        value: "[redacted]",
        redacted: true,
        relations: { controls: ["panel"] },
      }),
      n("part", [], { role: "spinbutton", value: "07" }),
      n("panel", ["list", "addr", "country"]),
      n("list", ["jul"], { role: "listbox", valueWithheld: false }),
      n("jul", [], { role: "option", name: "07", states: { selected: true } }),
      n("addr", [], {
        role: "textbox",
        value: "1 Main St",
        rawValue: "1 Main St",
        valueWithheld: false,
      }),
      n("country", [], {
        role: "combobox",
        value: "France",
        rawValue: "fr",
        valueWithheld: false,
      }),
    ];
    // `part` is the card's own child and controlled too: inside wins.
    withholdInsideSensitive(nodes, ["card"], ["part"]);
    const byId = new Map(nodes.map((x) => [x.id, x]));
    expect(byId.get("jul")?.states).toStrictEqual({});
    expect(byId.get("jul")?.valueWithheld).toBe(true);
    expect(byId.get("addr")).toMatchObject({
      value: "1 Main St",
      rawValue: "1 Main St",
      valueWithheld: false,
    });
    expect(byId.get("country")).toMatchObject({
      value: "France",
      rawValue: "fr",
      valueWithheld: false,
    });
    expect(byId.get("list")?.valueWithheld).toBe(false);
    expect(byId.get("part")?.value).toBeUndefined();
    expect(byId.get("part")?.valueWithheld).toBe(true);
  });

  it("keeps links to independently classified fields in a controlled panel, but drops choice items", () => {
    const nodes = [
      n("card", [], {
        role: "combobox",
        value: "[redacted]",
        redacted: true,
        relations: { controls: ["panel"] },
      }),
      n("panel", ["list", "addr", "cvv", "day"]),
      n("list", ["jul"], { role: "listbox", valueWithheld: false }),
      n("jul", [], { role: "option", name: "07", states: { selected: true } }),
      n("addr", [], {
        role: "textbox",
        value: "1 Main St",
        rawValue: "1 Main St",
        valueWithheld: false,
      }),
      n("cvv", [], {
        role: "textbox",
        value: "[redacted]",
        redacted: true,
        valueWithheld: true,
      }),
      n("day", [], { role: "button", name: "14" }),
      n("edit", [], {
        role: "button",
        name: "Edit shipping address",
        relations: { controls: ["addr", "cvv", "list", "jul", "day"] },
      }),
    ];
    withholdInsideSensitive(nodes, ["card", "cvv"]);
    const byId = new Map(nodes.map((x) => [x.id, x]));
    expect(byId.get("edit")?.relations).toEqual({
      controls: ["addr", "cvv", "list"],
    });
  });

  it("follows a controlled wrapper the tree dropped down to its listbox", () => {
    // `aria-controls` names an unnamed <div> around the listbox, which the
    // normalizer drops: the combobox's own `controls` is empty, and the
    // region comes from the raw tree.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        properties: [
          {
            name: "controls",
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 20 }],
            },
          },
        ],
      },
      {
        nodeId: "2",
        backendDOMNodeId: 20,
        role: { value: "generic" },
        childIds: ["3"],
      },
      {
        nodeId: "3",
        backendDOMNodeId: 30,
        role: { value: "listbox" },
        childIds: ["4"],
      },
      { nodeId: "4", backendDOMNodeId: 40, role: { value: "option" } },
    ];
    const kept = new Set(["ax-dom-10", "ax-dom-30", "ax-dom-40"]);
    expect(
      controlledRegion(
        fieldRelationRoots(indexNativeAX(raw), raw[0]!),
        indexNativeAX(raw),
        kept,
      ),
    ).toEqual(["ax-dom-30"]);

    const nodes = [
      n("ax-dom-10", [], {
        role: "combobox",
        value: "[redacted]",
        redacted: true,
      }),
      n("ax-dom-30", ["ax-dom-40"], { role: "listbox" }),
      n("ax-dom-40", [], {
        role: "option",
        name: "07",
        states: { selected: true },
      }),
    ];
    withholdInsideSensitive(nodes, ["ax-dom-10"], ["ax-dom-30"]);
    expect(nodes[2]!.states).toStrictEqual({});
  });

  it("follows aria-owns too, which Chromium leaves unreparented under an input", () => {
    // `<input role="combobox" aria-owns="lb">`: the listbox stays the input's
    // sibling, so only the `owns` relation reaches it.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        properties: [
          {
            name: "owns",
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 30 }],
            },
          },
        ],
      },
      {
        nodeId: "3",
        backendDOMNodeId: 30,
        role: { value: "listbox" },
        childIds: ["4"],
      },
      { nodeId: "4", backendDOMNodeId: 40, role: { value: "option" } },
    ];
    const kept = new Set(["ax-dom-10", "ax-dom-30", "ax-dom-40"]);
    expect(
      controlledRegion(
        fieldRelationRoots(indexNativeAX(raw), raw[0]!),
        indexNativeAX(raw),
        kept,
      ),
    ).toEqual(["ax-dom-30"]);
  });

  it("marks every node below a sensitive one as withheld", () => {
    const nodes = [
      n("wrap", ["field"], { valueWithheld: true }),
      n("field", [], { valueWithheld: false }),
      n("elsewhere", [], { valueWithheld: false }),
    ];
    withholdInsideSensitive(nodes, ["wrap"]);
    const byId = new Map(nodes.map((x) => [x.id, x]));
    expect(byId.get("field")?.valueWithheld).toBe(true);
    expect(byId.get("elsewhere")?.valueWithheld).toBe(false);
  });
});

describe("fieldValueWithheld", () => {
  it("shows only a field classified as not sensitive", () => {
    expect(fieldValueWithheld({ classified: true, sensitive: false })).toBe(
      false,
    );
    expect(fieldValueWithheld({ classified: true })).toBe(false);
  });

  it("withholds a sensitive field, even an empty one", () => {
    // An empty sensitive select still has an option chosen, and which one
    // is its value.
    expect(fieldValueWithheld({ classified: true, sensitive: true })).toBe(
      true,
    );
  });

  it("fails closed on a field the in-page read couldn't classify", () => {
    expect(fieldValueWithheld({})).toBe(true);
    expect(fieldValueWithheld({ sensitive: false })).toBe(true);
  });
});

describe("capText", () => {
  it("leaves a short text alone", () => {
    expect(capText("abc", 240)).toBe("abc");
  });

  it("never cuts between the halves of a surrogate pair", () => {
    // An emoji straddling the cut would leave a lone half, which JSON
    // renders as a literal `\ud83d`.
    const text = "x".repeat(238) + "😀" + "tail";
    const cut = capText(text, 240);
    expect(cut).toBe("x".repeat(238) + "…");
    expect(JSON.stringify(cut)).not.toContain("\\ud83d");
  });
});

/**
 * Live dogfood finding: rounds up to this point never needed a `rootId` at
 * all — the dogfood panel renders a flat depth-indented list. Restoring a
 * real tree structure for the production panel integration needs one, the
 * same way the DOM producer always has exactly one root. Mirrors
 * `@real-a11y-dev/browser`'s own `native-tree.ts` root-synthesis exactly.
 */
describe("rootIdOf", () => {
  it("returns the single node's id when there's exactly one root", () => {
    const nodes = [node("a", ["b"]), node("b", [], 1)];
    expect(rootIdOf(nodes)).toBe("a");
  });

  it("returns empty string for an empty tree", () => {
    expect(rootIdOf([])).toBe("");
  });

  it("synthesizes an ax-root wrapper adopting every parent-less node", () => {
    const nodes = [node("a"), node("b")];
    const rootId = rootIdOf(nodes);
    expect(rootId).toBe(SYNTHETIC_ROOT_ID);
    const synthetic = nodes.find((n) => n.id === SYNTHETIC_ROOT_ID);
    expect(synthetic?.role).toBe("document");
    expect(synthetic?.childIds).toEqual(["a", "b"]);
  });

  it("pushes the synthetic root into the array so a consumer can find it by id", () => {
    const nodes = [node("a"), node("b")];
    rootIdOf(nodes);
    expect(nodes).toHaveLength(3);
  });

  /**
   * Devin review finding on this PR: a consumer that renders/walks this
   * array directly in order — `DogfoodPanel.tsx`'s flat depth-indented list
   * today, no separate root lookup — needs the root FIRST. Appending it
   * instead produced an indented forest followed by its own root.
   */
  it("puts the synthetic root at the front of the array, not the back", () => {
    const nodes = [node("a"), node("b")];
    rootIdOf(nodes);
    expect(nodes[0]?.id).toBe(SYNTHETIC_ROOT_ID);
  });

  /**
   * Wrapping shifts every former root down a level — without recomputing
   * depth, a consumer indenting rows by `node.depth` would render the two
   * top-level landmarks at the SAME indentation as the synthetic root that
   * now contains them, and their own children one level too shallow.
   */
  it("recomputes depth for every node relative to the real root after wrapping", () => {
    const nodes = [node("a", ["a1"], 0), node("a1", [], 1), node("b", [], 0)];
    rootIdOf(nodes);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect(byId.get(SYNTHETIC_ROOT_ID)?.depth).toBe(0);
    expect(byId.get("a")?.depth).toBe(1);
    expect(byId.get("a1")?.depth).toBe(2);
    expect(byId.get("b")?.depth).toBe(1);
  });
});

describe("dispatchNative", () => {
  it("clicks via resolveNode + callFunctionOn", async () => {
    const t = new FakeTransport(resolving("obj-1", { ok: true }));
    const res = await dispatchNative(t, "ax-dom-42", "click");
    expect(res).toEqual({ success: true });
    expect(t.calls.find((c) => c.method === "DOM.resolveNode")?.params).toEqual(
      {
        backendNodeId: 42,
      },
    );
  });

  it("refuses a node with no backing DOM element without any CDP traffic", async () => {
    const t = new FakeTransport(() => ({}));
    const res = await dispatchNative(t, "ax-9", "click");
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/no backing DOM element/);
    expect(t.calls).toHaveLength(0);
  });

  it("rejects an unsupported action", async () => {
    const t = new FakeTransport(() => ({}));
    // @ts-expect-error — exercising the runtime guard on a bad action.
    const res = await dispatchNative(t, "ax-dom-1", "scroll");
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported action/);
    expect(t.calls).toHaveLength(0);
  });

  it("types the value INTO the page but never returns it (R1)", async () => {
    const t = new FakeTransport(resolving("obj-2", { ok: true }));
    const res = await dispatchNative(
      t,
      "ax-dom-5",
      "type",
      "hunter2@example.com",
    );
    expect(res).toEqual({ success: true });
    const call = t.calls.find((c) => c.method === "Runtime.callFunctionOn");
    expect(JSON.stringify(call?.params)).toContain("hunter2@example.com"); // goes in
    expect(JSON.stringify(res)).not.toContain("hunter2@example.com"); // never out
  });

  it("requires a string value for type", async () => {
    const t = new FakeTransport(resolving("obj-3", { ok: true }));
    const res = await dispatchNative(t, "ax-dom-5", "type");
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires a string value/);
  });

  it("reports a stale id when the node no longer resolves", async () => {
    const t = new FakeTransport(resolving(null, undefined));
    const res = await dispatchNative(t, "ax-dom-42", "click");
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/could not resolve/);
  });

  it("surfaces the in-page reason, never a raw error", async () => {
    const t = new FakeTransport((method) => {
      if (method === "DOM.resolveNode") return { object: { objectId: "o" } };
      if (method === "Runtime.callFunctionOn")
        throw new Error("secret@example.com in the page");
      return {};
    });
    const res = await dispatchNative(t, "ax-dom-8", "click");
    expect(res.success).toBe(false);
    expect(res.error).not.toContain("secret@example.com");
  });

  /**
   * Found by `/code-review`: every other `pageStep` test calls the
   * exported function directly with an explicit numeric delta
   * (`on(pageStep, el, 1)`), bypassing `runInPage`'s own
   * `action === "increment" ? 1 : -1` mapping entirely — so nothing pinned
   * that mapping itself. A swapped ternary there would silently turn every
   * dogfood "increment" into a decrement with no test catching it.
   */
  it("passes delta 1 for increment and -1 for decrement as the CDP argument", async () => {
    const incT = new FakeTransport(resolving("obj-inc", { ok: true }));
    await dispatchNative(incT, "ax-dom-1", "increment");
    const incCall = incT.calls.find(
      (c) => c.method === "Runtime.callFunctionOn",
    );
    expect(
      (incCall?.params as { arguments?: Array<{ value: number }> })
        ?.arguments?.[0]?.value,
    ).toBe(1);

    const decT = new FakeTransport(resolving("obj-dec", { ok: true }));
    await dispatchNative(decT, "ax-dom-1", "decrement");
    const decCall = decT.calls.find(
      (c) => c.method === "Runtime.callFunctionOn",
    );
    expect(
      (decCall?.params as { arguments?: Array<{ value: number }> })
        ?.arguments?.[0]?.value,
    ).toBe(-1);
  });

  /**
   * Live dogfood finding: "combobox options are not interactive" — a native
   * `<select>`'s `option` children had no action at all. `select` resolves
   * and dispatches exactly like `click`/`increment` do — this pins that the
   * new action reaches `runInPage` through the same path, not a special one.
   */
  it("dispatches a select action via resolveNode + callFunctionOn", async () => {
    const t = new FakeTransport(resolving("obj-opt", { ok: true }));
    const res = await dispatchNative(t, "ax-dom-77", "select");
    expect(res).toEqual({ success: true });
    expect(
      t.calls.find((c) => c.method === "Runtime.callFunctionOn")?.params,
    ).toMatchObject({ functionDeclaration: String(pageSelectOption) });
  });
});

// The in-page action functions are DOM code that happens to be *delivered* over
// CDP, so they're exercised as DOM code — called with the element as `this`,
// exactly as `Runtime.callFunctionOn` invokes them.

/** Call an in-page function the way Runtime.callFunctionOn does: as `this`. */
function on<A extends unknown[], R>(
  fn: (this: Element, ...args: A) => R,
  el: Element,
  ...args: A
): R {
  return fn.call(el, ...args);
}

function record(el: Element, types: string[]): string[] {
  const seen: string[] = [];
  for (const type of types) el.addEventListener(type, () => seen.push(type));
  return seen;
}

const POINTER_SEQUENCE = [
  "pointerdown",
  "mousedown",
  "pointerup",
  "mouseup",
  "click",
];

describe("in-page actions — click", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("fires the full pointer sequence, not a bare click", () => {
    // Regression: this path used to call `this.click()`, which fires `click`
    // alone. jsaction / Material handlers gate on the pointer sequence, so
    // those pages saw nothing while the marker still reported success.
    const el = document.createElement("button");
    document.body.appendChild(el);
    const seen = record(el, POINTER_SEQUENCE);

    expect(on(pageClick, el)).toEqual({ ok: true });
    expect(seen).toEqual(POINTER_SEQUENCE);
  });

  it("reaches a pointerdown-only handler (the jsaction failure mode)", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    let fired = false;
    el.addEventListener("pointerdown", () => {
      fired = true;
    });
    expect(on(pageClick, el)).toEqual({ ok: true });
    expect(fired).toBe(true);
  });

  it("redirects a composite wrapper to the control that carries the handler", () => {
    // `menuitem` and `tab` are in the panel's ACTABLE set, and a delegated
    // handler walks UP from the target — so dispatching on the wrapper misses
    // it entirely and the click silently does nothing.
    for (const role of ["menuitem", "tab", "treeitem", "option"]) {
      document.body.innerHTML = `<div role="${role}"><button>go</button></div>`;
      const wrapper = document.body.firstElementChild as Element;
      const inner = wrapper.querySelector("button") as Element;
      let innerClicked = false;
      inner.addEventListener("click", () => {
        innerClicked = true;
      });

      expect(on(pageClick, wrapper)).toEqual({ ok: true });
      expect(innerClicked).toBe(true);
    }
  });

  it("leaves a well-formed control alone", () => {
    document.body.innerHTML = `<button id="b">go</button>`;
    const el = document.getElementById("b") as Element;
    const seen = record(el, ["click"]);
    expect(on(pageClick, el)).toEqual({ ok: true });
    expect(seen).toEqual(["click"]);
  });
});

describe("in-page actions — click moves focus", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("focuses the target before its click handler runs", () => {
    document.body.innerHTML = `<input id="name"><button id="save">Save</button>`;
    const save = document.getElementById("save") as Element;
    let activeInClick: Element | null = null;
    save.addEventListener("click", () => {
      activeInClick = document.activeElement;
    });
    expect(on(pageClick, save)).toEqual({ ok: true });
    expect(activeInClick).toBe(save);
  });

  it("focuses the nearest focusable ancestor, or takes focus off a field", () => {
    document.body.innerHTML = `<input id="name"><h1 id="h">Order</h1><button id="b"><span id="s">go</span></button>`;
    on(pageClick, document.getElementById("s") as Element);
    expect(document.activeElement).toBe(document.getElementById("b"));
    (document.getElementById("name") as HTMLElement).focus();
    on(pageClick, document.getElementById("h") as Element);
    expect(document.activeElement).toBe(document.body);
  });

  it("keeps focus where it is when the page cancels mousedown", () => {
    document.body.innerHTML = `<input id="name"><button id="opt">One</button>`;
    const name = document.getElementById("name") as HTMLElement;
    const opt = document.getElementById("opt") as Element;
    opt.addEventListener("mousedown", (e) => e.preventDefault());
    name.focus();
    on(pageClick, opt);
    expect(document.activeElement).toBe(name);
  });

  it("keeps focus where it is when the page cancels pointerdown", () => {
    // An editor toolbar keeps the editor focused this way (Chromium too).
    document.body.innerHTML = `<input id="name"><button id="bold">B</button>`;
    const name = document.getElementById("name") as HTMLElement;
    const bold = document.getElementById("bold") as Element;
    bold.addEventListener("pointerdown", (e) => e.preventDefault());
    const clicked = vi.fn();
    bold.addEventListener("click", clicked);
    name.focus();
    on(pageClick, bold);
    expect(document.activeElement).toBe(name);
    expect(clicked).toHaveBeenCalledOnce();
  });

  it("sees a move between two controls of one shadow root", () => {
    // That focus event never reaches the document, so a listener there would
    // miss it and hand focus to the toolbar around them.
    document.body.innerHTML = `<x-bar></x-bar>`;
    const shadow = (document.querySelector("x-bar") as Element).attachShadow({
      mode: "open",
    });
    shadow.innerHTML = `<div tabindex="-1"><button id="one">1</button><button id="two">2</button></div>`;
    (shadow.getElementById("one") as HTMLElement).focus();
    on(pageClick, shadow.getElementById("two") as Element);
    expect(shadow.activeElement).toBe(shadow.getElementById("two"));
  });

  it("moves nothing for an inert target, and leaves a trap's choice", () => {
    document.body.innerHTML = `<input id="name"><div inert><button id="i">x</button></div><button id="b">go</button>`;
    const name = document.getElementById("name") as HTMLElement;
    name.focus();
    on(pageClick, document.getElementById("i") as Element);
    expect(document.activeElement).toBe(name);
    const trap = (e: FocusEvent): void => {
      if (e.target !== name) name.focus();
    };
    document.addEventListener("focusin", trap);
    onTestFinished(() => document.removeEventListener("focusin", trap));
    on(pageClick, document.getElementById("b") as Element);
    expect(document.activeElement).toBe(name);
  });
});

describe("in-page actions — reveal", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  /** Reveal events the content script would catch: on the way down. */
  function captured(): CustomEvent[] {
    const events: CustomEvent[] = [];
    document.addEventListener(
      "real-a11y:native-reveal",
      (e) => events.push(e as CustomEvent),
      true,
    );
    return events;
  }

  it("fires the overlay event at the element with the arm's nonce, then focuses without scrolling", () => {
    // Real focus alone shows nothing while the side panel, not the page, has
    // window focus; the content script's overlay is the visible indicator.
    const el = document.createElement("button");
    document.body.appendChild(el);
    const events = captured();
    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");

    expect(pageReveal.call(el, "n-1")).toEqual({ ok: true });
    expect(events).toHaveLength(1);
    expect(events[0]!.target).toBe(el);
    expect(events[0]!.detail).toBe("n-1");
    expect(focusSpy).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    focusSpy.mockRestore();
  });

  it("doesn't bubble, so page listeners below the document never see it", () => {
    document.body.innerHTML = "<main><button>Go</button></main>";
    const seen: Event[] = [];
    document
      .querySelector("main")!
      .addEventListener("real-a11y:native-reveal", (e) => seen.push(e));
    pageReveal.call(document.querySelector("button")!, "n-2");
    expect(seen).toHaveLength(0);
  });

  it("still asks for the overlay on a heading that can't take focus", () => {
    document.body.innerHTML = "<h2>Shipping</h2>";
    const events = captured();
    expect(pageReveal.call(document.querySelector("h2")!, "n-3")).toEqual({
      ok: true,
    });
    expect(events).toHaveLength(1);
  });

  it("shows the parent element for a text row's text node", () => {
    // A `text` row is a run of its parent's text: Chromium backs it with the
    // text node, which can take neither an outline nor focus.
    document.body.innerHTML = `<p>See <a href="/x">this</a></p>`;
    const paragraph = document.querySelector("p")!;
    const events = captured();
    expect(
      pageReveal.call(paragraph.firstChild as unknown as Element, "n-5"),
    ).toEqual({ ok: true });
    expect(events).toHaveLength(1);
    expect(events[0]!.target).toBe(paragraph);
  });

  it("works on a form whose controls shadow dispatchEvent and focus", () => {
    document.body.innerHTML = `<form tabindex="-1"><input name="dispatchEvent"><input name="focus"></form>`;
    const form = document.querySelector("form")!;
    const events = captured();
    expect(pageReveal.call(form, "n-4")).toEqual({ ok: true });
    expect(events).toHaveLength(1);
    expect(document.activeElement).toBe(form);
  });
});

describe("in-page actions — preview", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  function captured(): { previews: CustomEvent[]; reveals: Event[] } {
    const previews: CustomEvent[] = [];
    const reveals: Event[] = [];
    document.addEventListener(
      "real-a11y:native-preview",
      (e) => previews.push(e as CustomEvent),
      true,
    );
    document.addEventListener(
      "real-a11y:native-reveal",
      (e) => reveals.push(e),
      true,
    );
    return { previews, reveals };
  }

  it("fires the preview event at the element with the arm's nonce, and never focuses", () => {
    const el = document.createElement("button");
    document.body.appendChild(el);
    const { previews, reveals } = captured();
    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");

    expect(pagePreview.call(el, "n-1")).toEqual({ ok: true });
    expect(previews).toHaveLength(1);
    expect(previews[0]!.target).toBe(el);
    expect(previews[0]!.detail).toBe("n-1");
    expect(reveals).toHaveLength(0);
    expect(focusSpy).not.toHaveBeenCalled();
    focusSpy.mockRestore();
  });

  it("outlines the parent element for a text row's text node", () => {
    document.body.innerHTML = `<p>See <a href="/x">this</a></p>`;
    const paragraph = document.querySelector("p")!;
    const { previews } = captured();
    expect(
      pagePreview.call(paragraph.firstChild as unknown as Element, "n-3"),
    ).toEqual({ ok: true });
    expect(previews).toHaveLength(1);
    expect(previews[0]!.target).toBe(paragraph);
  });

  it("doesn't bubble, and works on a form whose controls shadow dispatchEvent", () => {
    document.body.innerHTML = `<main><form><input name="dispatchEvent"></form></main>`;
    const seen: Event[] = [];
    document
      .querySelector("main")!
      .addEventListener("real-a11y:native-preview", (e) => seen.push(e));
    const { previews } = captured();
    expect(pagePreview.call(document.querySelector("form")!, "n-2")).toEqual({
      ok: true,
    });
    expect(previews).toHaveLength(1);
    expect(seen).toHaveLength(0);
  });
});

describe("in-page actions — type", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("writes a native input through the prototype setter", () => {
    const el = document.createElement("input");
    document.body.appendChild(el);
    const seen = record(el, ["input", "change"]);
    expect(on(pageType, el, "hello")).toEqual({ ok: true });
    expect(el.value).toBe("hello");
    expect(seen).toEqual(["input", "change"]);
  });

  it("composes input and beforeinput, as a browser does, and not change", () => {
    // Only a composed event leaves a shadow root, so the page's listeners on
    // the document hear this typing into a field inside one as they would
    // a person's.
    for (const markup of [
      `<input>`,
      `<textarea></textarea>`,
      `<div contenteditable="true"></div>`,
      `<div contenteditable="true">clear me</div>`,
    ]) {
      document.body.innerHTML = `<div id="host"></div>`;
      const shadow = document
        .getElementById("host")!
        .attachShadow({ mode: "open" });
      shadow.innerHTML = markup;
      const el = shadow.firstElementChild as HTMLElement;
      const heard: string[] = [];
      const listener = (e: Event): void => {
        heard.push(e.type);
      };
      const types = ["beforeinput", "input", "change"];
      for (const type of types) document.addEventListener(type, listener);
      try {
        const text = markup.includes("clear me") ? "" : "typed";
        expect(on(pageType, el, text), markup).toEqual({ ok: true });
      } finally {
        for (const type of types) document.removeEventListener(type, listener);
      }
      expect(heard, markup).toEqual(
        markup.startsWith("<div") ? ["beforeinput", "input"] : ["input"],
      );
    }
  });

  it("gives a model-driven editor a cancelable beforeinput and respects it", () => {
    // Regression: this path used to write `textContent` unconditionally.
    // ProseMirror/Lexical/Draft consume `beforeinput`, insert into their own
    // model, and revert the DOM — so the write was lost while the marker said
    // success. Cancelling must leave the DOM untouched.
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "true");
    el.textContent = "original";
    document.body.appendChild(el);
    let sawBeforeInput = false;
    el.addEventListener("beforeinput", (e) => {
      sawBeforeInput = true;
      e.preventDefault(); // the editor handled it
    });

    expect(on(pageType, el, "typed")).toEqual({ ok: true });
    expect(sawBeforeInput).toBe(true);
    expect(el.textContent).toBe("original"); // not clobbered
  });

  it("respects a beforeinput the document cancels for an editor inside a shadow root", () => {
    // Composed, the event reaches a listener on the document, which can now
    // consume it as it would a person's typing: the write is then the
    // listener's to make, not ours.
    document.body.innerHTML = `<div id="host"></div>`;
    const shadow = document
      .getElementById("host")!
      .attachShadow({ mode: "open" });
    shadow.innerHTML = `<div contenteditable="true">original</div>`;
    const el = shadow.firstElementChild as HTMLElement;
    const heard: string[] = [];
    const cancel = (e: Event): void => {
      heard.push(e.type);
      if (e.type === "beforeinput") e.preventDefault();
    };
    document.addEventListener("beforeinput", cancel);
    document.addEventListener("input", cancel);
    try {
      expect(on(pageType, el, "typed")).toEqual({ ok: true });
    } finally {
      document.removeEventListener("beforeinput", cancel);
      document.removeEventListener("input", cancel);
    }
    expect(heard).toEqual(["beforeinput"]);
    expect(el.textContent).toBe("original");
  });

  it("writes contenteditable when nothing handled beforeinput", () => {
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "true");
    document.body.appendChild(el);
    expect(on(pageType, el, "typed")).toEqual({ ok: true });
    expect(el.textContent).toBe("typed");
  });

  it("asks a model-driven editor to delete everything when clearing", () => {
    // Regression: clearing sent `insertText` with empty data, which asks an
    // editor to insert nothing — it kept its content while the marker said
    // success. Clearing has to be a deletion over the editor's whole content.
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "true");
    el.innerHTML = "<p>first</p><p>second</p>";
    document.body.appendChild(el);
    let seen: { inputType: string; data: string | null } | null = null;
    let selected = "";
    el.addEventListener("beforeinput", (e) => {
      const event = e as InputEvent;
      seen = { inputType: event.inputType, data: event.data };
      selected = document.getSelection()?.toString() ?? "";
      e.preventDefault(); // the editor deletes from its own model
    });

    expect(on(pageType, el, "")).toEqual({ ok: true });
    // Not the spec's `deleteContent`: Chromium blanks an inputType it doesn't
    // know, and jsdom passes any string through, so only the name pins it.
    expect(seen).toEqual({ inputType: "deleteContentBackward", data: null });
    expect(selected).toBe("firstsecond");
    expect(el.textContent).toBe("firstsecond"); // the editor's call, not ours
  });

  it("empties contenteditable when nothing handled the deletion", () => {
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "true");
    el.innerHTML = "<p>draft</p>";
    document.body.appendChild(el);
    const inputTypes: string[] = [];
    el.addEventListener("input", (e) => {
      inputTypes.push((e as InputEvent).inputType);
    });

    expect(on(pageType, el, "")).toEqual({ ok: true });
    expect(el.textContent).toBe("");
    expect(inputTypes).toEqual(["deleteContentBackward"]);
  });

  it("refuses a non-text element instead of reporting success", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    expect(on(pageType, el, "x")).toEqual({
      ok: false,
      reason: "not-a-text-field",
    });
  });

  it("never returns the typed text (R1)", () => {
    const el = document.createElement("input");
    document.body.appendChild(el);
    const marker = on(pageType, el, "hunter2");
    expect(JSON.stringify(marker)).not.toContain("hunter2");
  });
});

describe("in-page actions — read value", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("reads a plain text input's value, and announces the same text", () => {
    const el = document.createElement("input");
    el.value = "456465";
    document.body.appendChild(el);
    expect(on(pageReadValue, el)).toEqual({
      classified: true,
      value: "456465",
      announced: "456465",
    });
  });

  it("reads a textarea and a select the same way", () => {
    const textarea = document.createElement("textarea");
    textarea.value = "hello";
    document.body.appendChild(textarea);
    expect(on(pageReadValue, textarea)).toEqual({
      classified: true,
      value: "hello",
      announced: "hello",
    });

    // The RAW value — "fr", not the label — and no `announced`: what the tree
    // SHOWS for a select is Chromium's announced label; this read is only the
    // retype prefill.
    const select = document.createElement("select");
    const option = document.createElement("option");
    option.value = "fr";
    option.textContent = "France";
    select.appendChild(option);
    select.value = "fr";
    document.body.appendChild(select);
    expect(on(pageReadValue, select)).toEqual({
      classified: true,
      value: "fr",
    });
  });

  it("classifies an empty field without a value — not even a redacted marker", () => {
    // `announced: ""` says "empty, as of this read" — so an AX value
    // captured before the field was cleared is not shown instead.
    const el = document.createElement("input");
    document.body.appendChild(el);
    expect(on(pageReadValue, el)).toEqual({ classified: true, announced: "" });
  });

  it("announces nothing for a valueless input type — a state or a name says it", () => {
    for (const type of ["checkbox", "radio", "button", "submit", "reset"]) {
      const el = document.createElement("input");
      el.type = type;
      el.value = "Send";
      document.body.appendChild(el);
      expect(on(pageReadValue, el).announced, type).toBe("");
    }
  });

  // jsdom can't attach files; the e2e suite reads a chosen file's name back.
  it("announces an empty file input as empty — never Chromium's 'No file chosen' or a fake path", () => {
    const el = document.createElement("input");
    el.type = "file";
    document.body.appendChild(el);
    const result = on(pageReadValue, el);
    expect(result).toEqual({ classified: true, announced: "" });
  });

  it("still marks an EMPTY sensitive field sensitive, so no stale AX value can stand in for it", () => {
    const el = document.createElement("input");
    el.type = "password";
    document.body.appendChild(el);
    expect(on(pageReadValue, el)).toEqual({
      classified: true,
      sensitive: true,
    });
  });

  /**
   * Live need for the production panel integration: acting on a native
   * typable field opens the same `InputPanel` text modal the DOM path uses,
   * which shows a placeholder hint. Placeholder is page-authored, not user
   * input (same distinction `description` already draws — R1 only concerns
   * a field's live VALUE), so unlike `value` it is never redacted and is
   * returned even when the field is empty — exactly the case a placeholder
   * hint matters most for.
   */
  it("returns a placeholder for an empty field", () => {
    const el = document.createElement("input");
    el.placeholder = "you@example.com";
    document.body.appendChild(el);
    expect(on(pageReadValue, el)).toEqual({
      classified: true,
      placeholder: "you@example.com",
      announced: "",
    });
  });

  it("returns both value and placeholder together for a filled field", () => {
    const el = document.createElement("input");
    el.placeholder = "you@example.com";
    el.value = "ada@example.com";
    document.body.appendChild(el);
    expect(on(pageReadValue, el)).toEqual({
      classified: true,
      value: "ada@example.com",
      announced: "ada@example.com",
      placeholder: "you@example.com",
    });
  });

  it("returns the placeholder alongside a redacted marker — it is not user input", () => {
    const el = document.createElement("input");
    el.type = "password";
    el.placeholder = "Password";
    el.value = "hunter2";
    document.body.appendChild(el);
    const result = on(pageReadValue, el);
    expect(result).toEqual({
      classified: true,
      sensitive: true,
      redacted: true,
      placeholder: "Password",
    });
    expect(JSON.stringify(result)).not.toContain("hunter2");
  });

  it("reads a textarea's placeholder the same way", () => {
    const el = document.createElement("textarea");
    el.placeholder = "Leave a comment";
    document.body.appendChild(el);
    expect(on(pageReadValue, el)).toEqual({
      classified: true,
      placeholder: "Leave a comment",
      announced: "",
    });
  });

  it("omits placeholder for a select — it has no such attribute", () => {
    const select = document.createElement("select");
    const option = document.createElement("option");
    option.value = "fr";
    select.appendChild(option);
    select.value = "fr";
    document.body.appendChild(select);
    expect(on(pageReadValue, select)).toEqual({
      classified: true,
      value: "fr",
    });
  });

  it("redacts a password field instead of returning the typed secret (R1)", () => {
    const el = document.createElement("input");
    el.type = "password";
    el.value = "hunter2";
    document.body.appendChild(el);
    const result = on(pageReadValue, el);
    expect(result).toEqual({
      classified: true,
      sensitive: true,
      redacted: true,
    });
    expect(JSON.stringify(result)).not.toContain("hunter2");
  });

  it("redacts a text-type field with a sensitive autocomplete token (R1)", () => {
    const el = document.createElement("input");
    el.type = "text";
    el.autocomplete = "cc-number";
    el.value = "4111111111111111";
    document.body.appendChild(el);
    const result = on(pageReadValue, el);
    expect(result).toEqual({
      classified: true,
      sensitive: true,
      redacted: true,
    });
    expect(JSON.stringify(result)).not.toContain("4111111111111111");
  });

  it("redacts a select and a textarea with a sensitive token, as core does", () => {
    const select = document.createElement("select");
    select.setAttribute("autocomplete", "cc-exp-month");
    const option = document.createElement("option");
    option.value = "07";
    option.textContent = "July";
    select.appendChild(option);
    select.value = "07";
    document.body.appendChild(select);
    expect(on(pageReadValue, select)).toEqual({
      classified: true,
      sensitive: true,
      redacted: true,
    });

    const textarea = document.createElement("textarea");
    textarea.setAttribute("autocomplete", "one-time-code");
    textarea.value = "123456";
    document.body.appendChild(textarea);
    expect(JSON.stringify(on(pageReadValue, textarea))).not.toContain("123456");
  });

  it("does not treat a normal autocomplete token as sensitive", () => {
    const el = document.createElement("input");
    el.autocomplete = "given-name";
    el.value = "Ada";
    document.body.appendChild(el);
    expect(on(pageReadValue, el)).toEqual({
      classified: true,
      value: "Ada",
      announced: "Ada",
    });
  });

  it("classifies a non-field element as never sensitive, without reading its content", () => {
    // Its value is whatever Chromium announces for it — an editor's text —
    // so this read only has to say it is not a sensitive field. The policy
    // covers `input`/`textarea`/`select` alone (core's
    // `isSensitiveFieldAttributes`).
    const el = document.createElement("div");
    el.setAttribute("role", "textbox");
    el.setAttribute("contenteditable", "true");
    el.setAttribute("autocomplete", "current-password");
    el.textContent = "typed text";
    document.body.appendChild(el);
    const result = on(pageReadValue, el);
    expect(result).toEqual({ classified: true });
    expect(JSON.stringify(result)).not.toContain("typed text");
  });

  it("withholds a wrapper's value when a sensitive field sits inside it", () => {
    // Chromium 151 leaves a nested control's value out of its wrapper's AX
    // value (measured), but the wrapper's value is Chromium's to compute, so
    // it is withheld whole rather than trusted to exclude the secret.
    const combobox = document.createElement("div");
    combobox.setAttribute("role", "combobox");
    const input = document.createElement("input");
    input.setAttribute("autocomplete", "cc-number");
    input.value = "4111111111111111";
    combobox.appendChild(input);
    document.body.appendChild(combobox);
    expect(on(pageReadValue, combobox)).toEqual({
      classified: true,
      sensitive: true,
    });

    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    editor.append("Draft ");
    const password = document.createElement("input");
    password.type = "password";
    editor.appendChild(password);
    document.body.appendChild(editor);
    expect(on(pageReadValue, editor).sensitive).toBe(true);

    // A plain control inside a wrapper changes nothing.
    const plain = document.createElement("div");
    plain.setAttribute("contenteditable", "true");
    plain.appendChild(document.createElement("input"));
    document.body.appendChild(plain);
    expect(on(pageReadValue, plain)).toEqual({ classified: true });
  });

  it("recognises a field by its tag, not instanceof — a swapped prototype still redacts", () => {
    // A field `instanceof` missed would read as a non-field: never
    // sensitive, and Chromium's plaintext value shown for it.
    const el = document.createElement("input");
    el.setAttribute("autocomplete", "cc-number");
    el.value = "4111111111111111";
    document.body.appendChild(el);
    Object.setPrototypeOf(el, HTMLElement.prototype);
    expect(el instanceof HTMLInputElement).toBe(false);
    const result = on(pageReadValue, el);
    expect(result).toEqual({
      classified: true,
      sensitive: true,
      redacted: true,
    });
    expect(JSON.stringify(result)).not.toContain("4111111111111111");
  });

  it("returns aria-valuetext, which Chromium's CDP payload never carries", () => {
    const slider = document.createElement("div");
    slider.setAttribute("role", "slider");
    slider.setAttribute("aria-valuenow", "60");
    slider.setAttribute("aria-valuetext", "60 percent");
    document.body.appendChild(slider);
    expect(on(pageReadValue, slider)).toEqual({
      classified: true,
      valuetext: "60 percent",
    });

    const range = document.createElement("input");
    range.type = "range";
    range.value = "80";
    range.setAttribute("aria-valuetext", "Loud");
    document.body.appendChild(range);
    expect(on(pageReadValue, range)).toEqual({
      classified: true,
      valuetext: "Loud",
      value: "80",
      announced: "80",
    });
  });

  it("classifies nothing for a `this` that is not an element", () => {
    const text = document.createTextNode("hello");
    expect(pageReadValue.call(text as unknown as Element)).toEqual({});
    expect(pageReadValue.call(null as unknown as Element)).toEqual({});
  });

  /**
   * Found by `/security-review`: reading `.type`/`.getAttribute` directly
   * trusts accessors the inspected page's own JS realm controls — a page
   * could shadow an instance property to make a password/`cc-number` field
   * misreport as ordinary text, defeating the redaction gate. Pinning to
   * each class's own property descriptor (matching `pageType`'s existing
   * defense for its setter) closes the realistic case: an instance-level
   * override, which is what a page shadowing its own element's properties
   * actually looks like. It does not close a page that redefines the
   * PROTOTYPE'S accessor before this function ever runs — no in-page read
   * can un-patch an already-patched prototype — but that residual is not
   * new: `core`'s `isSensitiveField`, the already-shipped DOM producer
   * redaction this mirrors, has no pinning at all today.
   */
  it("resists an instance-level property lying about a sensitive field's type", () => {
    const el = document.createElement("input");
    el.type = "password";
    el.value = "hunter2";
    document.body.appendChild(el);
    // A shadowed own property, not the real setter — the realistic
    // tampering case, and what pinning to the prototype's descriptor
    // defends against.
    Object.defineProperty(el, "type", { value: "text", configurable: true });
    const result = on(pageReadValue, el);
    expect(result).toEqual({
      classified: true,
      sensitive: true,
      redacted: true,
    });
    expect(JSON.stringify(result)).not.toContain("hunter2");
  });

  it("resists an instance-level getAttribute lying about a sensitive autocomplete token", () => {
    const el = document.createElement("input");
    el.type = "text";
    el.autocomplete = "cc-number";
    el.value = "4111111111111111";
    document.body.appendChild(el);
    (el as unknown as { getAttribute: () => null }).getAttribute = () => null;
    const result = on(pageReadValue, el);
    expect(result).toEqual({
      classified: true,
      sensitive: true,
      redacted: true,
    });
    expect(JSON.stringify(result)).not.toContain("4111111111111111");
  });
});

/**
 * ADR-0001: one sensitivity policy for every producer. `pageReadValue` runs
 * in the page as source text, so it cannot import core's list and carries a
 * copy. This reads that copy back out of the exact source text
 * `Runtime.callFunctionOn` is handed, and pins it to core's export — so
 * growing or shrinking either list alone fails here.
 */
describe("pageReadValue's sensitive-token list", () => {
  /** The `SENSITIVE_AUTOCOMPLETE_TOKENS` array literal in the in-page
   *  source, as its string elements. */
  function inPageTokens(): string[] {
    const match = /SENSITIVE_AUTOCOMPLETE_TOKENS\s*=\s*\[([^\]]*)\]/.exec(
      IN_PAGE_READ_VALUE_SOURCE,
    );
    if (!match) {
      throw new Error(
        "pageReadValue's source no longer declares SENSITIVE_AUTOCOMPLETE_TOKENS as one array literal",
      );
    }
    return [...match[1]!.matchAll(/(["'`])(.*?)\1/g)].map((m) => m[2]!);
  }

  it("is exactly core's SENSITIVE_AUTOCOMPLETE_TOKENS, in both directions", () => {
    const inPage = inPageTokens();
    expect(new Set(inPage).size).toBe(inPage.length);
    expect([...inPage].sort()).toEqual(
      [...SENSITIVE_AUTOCOMPLETE_TOKENS].sort(),
    );
  });

  it("is the list the function actually applies — each of core's tokens redacts", () => {
    // Guards the parse above against reading a list the body no longer uses.
    for (const token of SENSITIVE_AUTOCOMPLETE_TOKENS) {
      const el = document.createElement("input");
      el.setAttribute("autocomplete", `section-x ${token.toUpperCase()}`);
      el.value = "a-secret";
      document.body.appendChild(el);
      const result = on(pageReadValue, el);
      expect(result, token).toEqual({
        classified: true,
        sensitive: true,
        redacted: true,
      });
      el.remove();
    }
  });
});

/**
 * Live dogfood finding: "slider controls are not interactable" — the W3C
 * multi-thumb slider example's thumbs had no way to act on them at all.
 * `pageStep` mirrors core's `ActionDispatcher.handleStep`/`dispatchArrowStep`
 * (`core/src/interaction/action-dispatcher.ts`): native `stepUp()`/
 * `stepDown()` for a real range/number input, else `ArrowRight`/`ArrowLeft`
 * dispatched on the element itself (a custom ARIA slider installs its
 * keyboard listener there, not wherever focus happens to be).
 */
describe("in-page actions — step", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("steps a native range input via stepUp/stepDown, not the keyboard path", () => {
    const el = document.createElement("input");
    el.type = "range";
    el.min = "0";
    el.max = "10";
    el.value = "5";
    document.body.appendChild(el);
    const seen = record(el, ["input", "change"]);

    expect(on(pageStep, el, 1)).toEqual({ ok: true });
    expect(el.value).toBe("6");
    expect(seen).toEqual(["input", "change"]);

    expect(on(pageStep, el, -1)).toEqual({ ok: true });
    expect(el.value).toBe("5");
  });

  it("steps a native number input the same way", () => {
    const el = document.createElement("input");
    el.type = "number";
    el.value = "3";
    document.body.appendChild(el);
    expect(on(pageStep, el, 1)).toEqual({ ok: true });
    expect(el.value).toBe("4");
  });

  it("dispatches ArrowRight/ArrowLeft on a custom ARIA slider", () => {
    const el = document.createElement("div");
    el.setAttribute("role", "slider");
    el.setAttribute("tabindex", "0");
    document.body.appendChild(el);
    const seenKeys: string[] = [];
    el.addEventListener("keydown", (e) =>
      seenKeys.push(`down:${(e as KeyboardEvent).key}`),
    );
    el.addEventListener("keyup", (e) =>
      seenKeys.push(`up:${(e as KeyboardEvent).key}`),
    );

    expect(on(pageStep, el, 1)).toEqual({ ok: true });
    expect(seenKeys).toEqual(["down:ArrowRight", "up:ArrowRight"]);

    seenKeys.length = 0;
    expect(on(pageStep, el, -1)).toEqual({ ok: true });
    expect(seenKeys).toEqual(["down:ArrowLeft", "up:ArrowLeft"]);
  });

  it("falls back to the keyboard path when stepUp/stepDown throws", () => {
    // A range input with no step increment configured correctly (min > max)
    // makes stepUp throw in real browsers; jsdom doesn't reject this
    // construction, so simulate the throw directly to exercise the fallback.
    const el = document.createElement("input");
    el.type = "range";
    document.body.appendChild(el);
    el.stepUp = () => {
      throw new Error("invalid state");
    };
    const seenKeys: string[] = [];
    el.addEventListener("keydown", (e) =>
      seenKeys.push((e as KeyboardEvent).key),
    );

    expect(on(pageStep, el, 1)).toEqual({ ok: true });
    expect(seenKeys).toEqual(["ArrowRight"]);
  });

  it("does not steal focus when nothing focuses itself in response", () => {
    const button = document.createElement("button");
    const slider = document.createElement("div");
    slider.setAttribute("role", "slider");
    document.body.appendChild(button);
    document.body.appendChild(slider);
    button.focus();
    expect(document.activeElement).toBe(button);

    on(pageStep, slider, 1);
    expect(document.activeElement).toBe(button);
  });

  /**
   * Found by `/code-review`: the test above never exercises the restore
   * logic at all — nothing in it ever moves focus away from `button`, so
   * the assertion would pass identically even with both restore stages
   * deleted. These two tests simulate the two cases the two-stage design
   * exists for: a widget that focuses itself synchronously inside its own
   * keydown handler (restore's synchronous call), and one that schedules
   * the focus call for later — the Radix-style state-update-then-re-render
   * pattern the docstring names (restore's `setTimeout(0)` call).
   */
  it("restores focus synchronously when the widget focuses itself inside its own keydown handler", () => {
    const button = document.createElement("button");
    const slider = document.createElement("div");
    slider.setAttribute("role", "slider");
    slider.tabIndex = 0;
    document.body.appendChild(button);
    document.body.appendChild(slider);
    slider.addEventListener("keydown", () => slider.focus());
    button.focus();

    on(pageStep, slider, 1);
    // No fake timers needed — this widget shape steals focus synchronously,
    // inside dispatchEvent itself, so the synchronous restore() call right
    // after must already have put it back before pageStep even returns.
    expect(document.activeElement).toBe(button);
  });

  /**
   * Live dogfood finding: "still unable to interact with the sliders" — the
   * W3C multi-thumb slider example's thumbs still didn't move after round
   * 12's fix. Its keydown handler (and a real share of hand-written ARIA
   * widgets generally) gates on `document.activeElement === this`, a
   * reasonable assumption for widget code a real user can only reach by
   * having tabbed there first. Without a real `.focus()` call, `pageStep`
   * reported `{ ok: true }` — the events genuinely dispatched — while the
   * widget silently ignored them because it never saw itself as focused.
   */
  it("focuses the element first so a widget that gates its handler on real focus still reacts", () => {
    const button = document.createElement("button");
    const slider = document.createElement("div");
    slider.setAttribute("role", "slider");
    slider.tabIndex = 0;
    document.body.appendChild(button);
    document.body.appendChild(slider);
    let valueNow = 100;
    slider.addEventListener("keydown", (e) => {
      if (document.activeElement !== slider) return; // the real-world guard
      if ((e as KeyboardEvent).key === "ArrowRight") valueNow += 1;
    });
    button.focus();
    expect(document.activeElement).toBe(button);

    expect(on(pageStep, slider, 1)).toEqual({ ok: true });

    expect(valueNow).toBe(101);
    // The two-stage restore already in place undoes our own upfront focus()
    // call the same way it undoes a widget stealing focus as a side effect —
    // so the dogfooder's panel button ends up with focus back, same as before.
    expect(document.activeElement).toBe(button);
  });

  it("restores focus after a deferred (setTimeout-scheduled) focus steal", () => {
    vi.useFakeTimers();
    try {
      const button = document.createElement("button");
      const slider = document.createElement("div");
      slider.setAttribute("role", "slider");
      slider.tabIndex = 0;
      document.body.appendChild(button);
      document.body.appendChild(slider);
      // Radix-style: the keydown handler doesn't focus synchronously, it
      // schedules the focus call for a later tick (standing in for a state
      // update + re-render landing on a microtask/RAF boundary).
      slider.addEventListener("keydown", () => {
        setTimeout(() => slider.focus(), 0);
      });
      button.focus();

      on(pageStep, slider, 1);
      // The widget's own deferred focus call hasn't run yet — nothing to
      // restore from at this instant, so the synchronous restore is a no-op
      // and focus is still on the button.
      expect(document.activeElement).toBe(button);

      // Both the widget's own scheduled focus() and pageStep's own
      // setTimeout(restore, 0) are due at the same tick, in schedule order
      // (widget's first, pageStep's restore second) — running due timers
      // fires both within this one advance, ending back on the button.
      // Without pageStep's deferred restore stage, this would leave focus
      // stranded on the slider instead.
      vi.advanceTimersByTime(0);
      expect(document.activeElement).toBe(button);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns not-element for a null this", () => {
    expect(on(pageStep, null as unknown as Element, 1)).toEqual({
      ok: false,
      reason: "not-element",
    });
  });
});

/**
 * Live dogfood finding: "combobox options are not interactive" — Amazon's
 * department dropdown is a real `<select>`; Chromium normalizes it to
 * `combobox` → `option`, and each `option` row had no
 * native-tree action at all. A generic `click` was never the fix — a
 * synthetic pointer sequence on a real `<option>` is a no-op, since the open
 * list is OS chrome — so this is a dedicated action that sets the owning
 * `<select>`'s value and fires `change`, exactly like the DOM/A11Y tree
 * view's own `handleSelect` (`core/src/interaction/action-dispatcher.ts`).
 */
describe("in-page actions — select", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("sets the owning select's value and fires change", () => {
    document.body.innerHTML = `
      <select id="dept">
        <option value="all">All</option>
        <option value="electronics">Electronics</option>
      </select>
    `;
    const select = document.getElementById("dept") as HTMLSelectElement;
    const option = select.options[1];
    const changes = record(select, ["change"]);

    const result = on(pageSelectOption, option);

    expect(result).toEqual({ ok: true });
    expect(select.value).toBe("electronics");
    expect(changes).toEqual(["change"]);
  });

  it('refuses a non-option element instead of guessing — a custom role="option" widget', () => {
    document.body.innerHTML = `<div role="option">Fake option</div>`;
    const el = document.querySelector('[role="option"]')!;
    expect(on(pageSelectOption, el)).toEqual({
      ok: false,
      reason: "not-an-option",
    });
  });

  it("refuses a disabled option, an option in a disabled optgroup, and a disabled select", () => {
    document.body.innerHTML = `
      <select id="a"><option>One</option><option disabled>Two</option></select>
      <select id="b"><optgroup disabled label="G"><option>Three</option></optgroup></select>
      <select id="c" disabled><option>Four</option><option>Five</option></select>
    `;
    const opt = (sel: string, i: number) =>
      (document.getElementById(sel) as HTMLSelectElement).options[i]!;
    for (const option of [opt("a", 1), opt("b", 0), opt("c", 1)]) {
      expect(on(pageSelectOption, option)).toEqual({
        ok: false,
        reason: "disabled",
      });
    }
    expect((document.getElementById("c") as HTMLSelectElement).value).toBe(
      "Four",
    );
  });

  it("refuses an option with no select ancestor", () => {
    document.body.innerHTML = `<option value="orphan">Orphan</option>`;
    const option = document.querySelector("option")!;
    expect(on(pageSelectOption, option)).toEqual({
      ok: false,
      reason: "no-select-ancestor",
    });
  });

  it("returns not-element for a null this", () => {
    expect(on(pageSelectOption, null as unknown as Element)).toEqual({
      ok: false,
      reason: "not-element",
    });
  });
});

describe("in-page action source", () => {
  it("serializes to self-contained source for Runtime.callFunctionOn", () => {
    // Each is shipped as source text, so nothing may reference a module-scope
    // binding — that would be a ReferenceError in the page, not a build error.
    // pageReadValue is checked the same way, even though it isn't a
    // NativeAction / IN_PAGE_ACTION_SOURCE entry: it crosses into the page as
    // source text exactly like the three actions do (Runtime.callFunctionOn,
    // readFieldValue), so the same constraint applies and the same class of
    // mistake (e.g. hoisting SENSITIVE_AUTOCOMPLETE_TOKENS to module scope)
    // would otherwise only surface as a runtime ReferenceError in the page.
    for (const src of [
      ...Object.values(IN_PAGE_ACTION_SOURCE),
      String(pageReadValue),
    ]) {
      expect(src).toMatch(/^function/);
      expect(src).not.toContain("import");
    }
    // The composite list must live inside the click body, not hoisted.
    expect(IN_PAGE_ACTION_SOURCE.click).toContain("treeitem");
    // The reveal event name is a literal inside the body — `content.ts`
    // listens for the identical string.
    expect(IN_PAGE_ACTION_SOURCE.reveal).toContain("real-a11y:native-reveal");
    // The sensitive-token list must live inside pageReadValue's own body too.
    expect(String(pageReadValue)).toContain("cc-number");
  });
});

describe("readNativeTree across frames", () => {
  // The top frame: a heading, then an <iframe> (backend id 8) and a button.
  const TOP = [
    { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2", "8", "9"] },
    {
      nodeId: "2",
      backendDOMNodeId: 2,
      parentId: "1",
      role: { value: "heading" },
      name: { value: "Outer" },
    },
    {
      nodeId: "8",
      backendDOMNodeId: 8,
      parentId: "1",
      role: { value: "Iframe" },
      name: { value: "Frame" },
    },
    {
      nodeId: "9",
      backendDOMNodeId: 9,
      parentId: "1",
      role: { value: "button" },
      name: { value: "Outer button" },
    },
  ];
  // A frame's document. In another process its backend ids restart, so its
  // button is 8 too: the same number as the top frame's <iframe>.
  const FRAME = [
    { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["7", "8"] },
    {
      nodeId: "7",
      backendDOMNodeId: 7,
      parentId: "1",
      role: { value: "heading" },
      name: { value: "Inner" },
    },
    {
      nodeId: "8",
      backendDOMNodeId: 8,
      parentId: "1",
      role: { value: "button" },
      name: { value: "Inner save" },
    },
  ];

  /** A top-frame transport whose <iframe> holds an out-of-process frame. */
  function withOutOfProcessFrame(frame: FakeTransport) {
    const top = new FakeTransport((method, params) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: TOP };
      if (method === "DOM.getFrameOwner") {
        return (params as { frameId?: string }).frameId === "OOPIF"
          ? { backendNodeId: 8 }
          : {};
      }
      if (method === "Page.getFrameTree")
        return { frameTree: { frame: { id: "TOP" } } };
      return {};
    }) as FakeTransport & CdpTransport;
    const sessions: FrameSession[] = [{ frameId: "OOPIF", transport: frame }];
    top.frameSessions = async () => sessions;
    return top;
  }

  const frameDocument = () =>
    new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: FRAME };
      if (method === "Page.getFrameTree")
        return { frameTree: { frame: { id: "OOPIF" } } };
      return {};
    });

  it("puts a same-process frame's content under its iframe row", async () => {
    const t = new FakeTransport((method, params) => {
      const frameId = (params as { frameId?: string } | undefined)?.frameId;
      if (method === "Accessibility.getFullAXTree") {
        return frameId === "SAME"
          ? {
              nodes: [
                {
                  nodeId: "20",
                  role: { value: "RootWebArea" },
                  childIds: ["25"],
                },
                {
                  nodeId: "25",
                  backendDOMNodeId: 25,
                  parentId: "20",
                  role: { value: "button" },
                  name: { value: "Inner save" },
                },
              ],
            }
          : { nodes: TOP };
      }
      if (method === "Page.getFrameTree") {
        return {
          frameTree: {
            frame: { id: "TOP" },
            childFrames: [{ frame: { id: "SAME" } }],
          },
        };
      }
      if (method === "DOM.getFrameOwner") {
        return frameId === "SAME" ? { backendNodeId: 8 } : {};
      }
      return {};
    });
    const res = await readNativeTree(t);
    const ids = res.nodes.map((n) => n.id);
    const frame = res.nodes.find((n) => n.id === "ax-dom-8")!;
    // Same process, same ids: they act through the tab's own session.
    expect(frame.childIds).toEqual(["ax-dom-25"]);
    expect(ids.indexOf("ax-dom-25")).toBe(ids.indexOf("ax-dom-8") + 1);
    expect(res.nodes.find((n) => n.id === "ax-dom-25")!.depth).toBe(
      frame.depth + 1,
    );
    expect(res.serialized).toBe(
      [
        'heading "Outer"',
        'html-iframe "Frame"',
        '  button "Inner save"',
        'button "Outer button"',
      ].join("\n"),
    );
    expect(res.rawCount).toBe(TOP.length + 2);
  });

  it("puts an out-of-process frame's content under its iframe row, with ids of its own", async () => {
    const res = await readNativeTree(withOutOfProcessFrame(frameDocument()));
    const frame = res.nodes.find((n) => n.id === "ax-dom-8")!;
    expect(frame.role).toBe("html-iframe");
    expect(frame.childIds).toEqual(["ax-dom-7@OOPIF", "ax-dom-8@OOPIF"]);
    const inner = findNative(res.nodes, "button", "Inner save")!;
    expect(inner.id).toBe("ax-dom-8@OOPIF");
    expect(inner.depth).toBe(frame.depth + 1);
    // Document order: the frame's content right after its row, before the
    // top frame's next node.
    const real = res.nodes.filter((n) => n.id !== SYNTHETIC_ROOT_ID);
    expect(real.map((n) => n.name)).toEqual([
      "Outer",
      "Frame",
      "Inner",
      "Inner save",
      "Outer button",
    ]);
  });

  it("marks an out-of-process frame's rows with the document they were read from", async () => {
    const top = withOutOfProcessFrame(frameDocument());
    const [session] = (await top.frameSessions!())!;
    top.frameSessions = async () => [{ ...session!, documentId: "DOC1" }];
    const res = await readNativeTree(top);
    expect(findNative(res.nodes, "button", "Inner save")!.id).toBe(
      "ax-dom-8@OOPIF.DOC1",
    );
  });

  it("withholds a card field inside a cross-origin frame, read in that frame", async () => {
    const card = new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") {
        return {
          nodes: [
            { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["3"] },
            {
              nodeId: "3",
              backendDOMNodeId: 3,
              parentId: "1",
              role: { value: "textbox" },
              name: { value: "Card number" },
              value: { type: "string", value: "4111111111111111" },
            },
          ],
        };
      }
      if (method === "DOM.resolveNode") return { object: { objectId: "card" } };
      if (method === "Runtime.callFunctionOn") {
        return {
          result: {
            value: { classified: true, sensitive: true, redacted: true },
          },
        };
      }
      return {};
    });
    const res = await readNativeTree(withOutOfProcessFrame(card));
    const field = findNative(res.nodes, "textbox", "Card number")!;
    expect(field.id).toBe("ax-dom-3@OOPIF");
    expect(field.redacted).toBe(true);
    expect(JSON.stringify(res)).not.toContain("4111111111111111");
    // Read where it lives: the frame's session, never the top frame's.
    expect(card.calls.some((c) => c.method === "DOM.resolveNode")).toBe(true);
  });

  it("never asks for out-of-process frames on a page with no iframe", async () => {
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree"
        ? {
            nodes: [
              { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2"] },
              {
                nodeId: "2",
                backendDOMNodeId: 2,
                parentId: "1",
                role: { value: "button" },
                name: { value: "Only" },
              },
            ],
          }
        : {},
    ) as FakeTransport & CdpTransport;
    const asked = vi.fn(async () => [] as FrameSession[]);
    t.frameSessions = asked;
    await readNativeTree(t);
    expect(asked).not.toHaveBeenCalled();
  });

  it("waits for one out-of-process frame per iframe no same-process frame owns", async () => {
    const top = withOutOfProcessFrame(frameDocument());
    let until: ((ids: readonly string[]) => boolean) | undefined;
    const sessions = (await top.frameSessions!())!;
    top.frameSessions = async (u) => {
      until = u;
      return sessions;
    };
    await readNativeTree(top);
    expect(until?.([])).toBe(false);
    expect(until?.(["OOPIF"])).toBe(true);
  });

  it("reads the rest of the tree when a frame fails partway through", async () => {
    // Read, then gone (removed, navigated) before its fields are read.
    const vanishing = new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: FRAME };
      if (method === "DOM.enable") throw new Error("No target with given id");
      return {};
    });
    const res = await readNativeTree(withOutOfProcessFrame(vanishing));
    expect(res.nodes.find((n) => n.id === "ax-dom-8")!.childIds).toEqual([]);
    expect(findNative(res.nodes, "button", "Outer button")).toBeDefined();
  });

  it("keeps waiting when the frame announced first has no row in the tree", async () => {
    // A hidden ad frame's row is dropped, but it is announced all the same,
    // and can be the one that fills the count first.
    const top = withOutOfProcessFrame(frameDocument());
    const [visible] = (await top.frameSessions!())!;
    const hidden: FrameSession = {
      frameId: "HIDDEN",
      transport: new FakeTransport(() => ({})),
    };
    let calls = 0;
    top.frameSessions = async (until) => {
      const found = ++calls === 1 ? [hidden] : [hidden, visible!];
      until?.(found.map((f) => f.frameId));
      return found;
    };
    const res = await readNativeTree(top);
    expect(res.nodes.find((n) => n.id === "ax-dom-8")!.childIds).toEqual([
      "ax-dom-7@OOPIF",
      "ax-dom-8@OOPIF",
    ]);
  });

  it("keeps waiting when the frame announced first goes stale before it is checked", async () => {
    // Announced, then gone (the frame navigated): no session comes of it,
    // but it counted. Its replacement is announced next.
    const top = withOutOfProcessFrame(frameDocument());
    const [visible] = (await top.frameSessions!())!;
    let calls = 0;
    top.frameSessions = async (until) => {
      if (++calls === 1) {
        until?.(["STALE"]);
        return [];
      }
      until?.(["STALE", "OOPIF"]);
      return [visible!];
    };
    const res = await readNativeTree(top);
    expect(res.nodes.find((n) => n.id === "ax-dom-8")!.childIds).toHaveLength(
      2,
    );
  });

  it("leaves a frame it can't read out, and its row childless", async () => {
    const broken = new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") throw new Error("gone");
      return {};
    });
    const res = await readNativeTree(withOutOfProcessFrame(broken));
    expect(res.nodes.find((n) => n.id === "ax-dom-8")!.childIds).toEqual([]);
    expect(findNative(res.nodes, "button", "Outer button")).toBeDefined();
  });
  /** The frame ids `getFullAXTree` was asked for, on a fake transport. */
  const readFrameIds = (t: FakeTransport) =>
    t.calls
      .filter((c) => c.method === "Accessibility.getFullAXTree")
      .map((c) => (c.params as { frameId?: string } | undefined)?.frameId)
      .filter((id) => id !== undefined);

  it("never reads a same-process frame whose row the tree drops", async () => {
    // A `display:none` ad frame: DOM.getFrameOwner still names its element,
    // but no row in the tree stands for it.
    const t = new FakeTransport((method, params) => {
      const frameId = (params as { frameId?: string } | undefined)?.frameId;
      if (method === "Accessibility.getFullAXTree") return { nodes: TOP };
      if (method === "Page.getFrameTree") {
        return {
          frameTree: {
            frame: { id: "TOP" },
            childFrames: [{ frame: { id: "HIDDEN" } }],
          },
        };
      }
      if (method === "DOM.getFrameOwner") {
        return frameId === "HIDDEN" ? { backendNodeId: 99 } : {};
      }
      return {};
    });
    await readNativeTree(t);
    expect(readFrameIds(t)).toEqual([]);
  });

  it("never reads an out-of-process frame whose row the tree drops", async () => {
    const hiddenFrame = frameDocument();
    const top = withOutOfProcessFrame(frameDocument());
    const [visible] = (await top.frameSessions!())!;
    top.frameSessions = async () => [
      visible!,
      { frameId: "HIDDEN", transport: hiddenFrame },
    ];
    // Its element is named, as a `display:none` frame's is, but has no row.
    const send = top.send.bind(top);
    top.send = (async (method: string, params?: object) =>
      method === "DOM.getFrameOwner" &&
      (params as { frameId?: string }).frameId === "HIDDEN"
        ? { backendNodeId: 99 }
        : send(method, params)) as typeof top.send;
    await readNativeTree(top);
    expect(
      hiddenFrame.calls.some((c) => c.method === "Accessibility.getFullAXTree"),
    ).toBe(false);
  });

  it("reads at most twenty frames in one read, the rest left embedded", async () => {
    const count = 25;
    const rows = Array.from({ length: count }, (_, i) => ({
      nodeId: `${100 + i}`,
      backendDOMNodeId: 100 + i,
      parentId: "1",
      role: { value: "Iframe" },
      name: { value: `Frame ${i}` },
    }));
    const t = new FakeTransport((method, params) => {
      const frameId = (params as { frameId?: string } | undefined)?.frameId;
      if (method === "Accessibility.getFullAXTree") {
        if (frameId === undefined) {
          return {
            nodes: [
              {
                nodeId: "1",
                role: { value: "RootWebArea" },
                childIds: rows.map((r) => r.nodeId),
              },
              ...rows,
            ],
          };
        }
        return {
          nodes: [
            { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2"] },
            {
              nodeId: "2",
              backendDOMNodeId: 1000 + Number(frameId.slice(1)),
              parentId: "1",
              role: { value: "button" },
              name: { value: `Inside ${frameId}` },
            },
          ],
        };
      }
      if (method === "Page.getFrameTree") {
        return {
          frameTree: {
            frame: { id: "TOP" },
            childFrames: rows.map((_, i) => ({ frame: { id: `F${i}` } })),
          },
        };
      }
      if (method === "DOM.getFrameOwner") {
        return { backendNodeId: 100 + Number(frameId!.slice(1)) };
      }
      return {};
    });
    const res = await readNativeTree(t);
    expect(readFrameIds(t)).toHaveLength(20);
    const filled = res.nodes.filter(
      (n) => n.role === "html-iframe" && n.childIds.length > 0,
    );
    expect(filled).toHaveLength(20);
  });

  it("waits for a frame no session fills once per document, and still fills it later", async () => {
    // Another extension's frame, or one that hadn't loaded yet: nothing is
    // announced for it. The first read waits; the next read of the same
    // document waits only briefly, and fills the frame once it is there.
    const top = withOutOfProcessFrame(frameDocument());
    const [frame] = (await top.frameSessions!())!;
    top.send = (async (method: string, params?: object) => {
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "TOP", loaderId: "DOC-WAIT" } } };
      }
      if (method === "Accessibility.getFullAXTree") return { nodes: TOP };
      if (method === "DOM.getFrameOwner") {
        return (params as { frameId?: string }).frameId === "OOPIF"
          ? { backendNodeId: 8 }
          : {};
      }
      return {};
    }) as typeof top.send;
    const asked: [boolean, number | undefined][] = [];
    let announced: FrameSession[] = [];
    top.frameSessions = async (until, waitMs) => {
      // Whether the caller would wait with nothing announced yet, and for
      // how long at most (`undefined`: the transport's own wait).
      asked.push([until ? !until([]) : false, waitMs]);
      return announced;
    };

    await readNativeTree(top);
    expect(asked).toEqual([[true, undefined]]);

    // Each read attaches afresh, and a frame there by now is announced just
    // after: asking with no wait at all would never fill it.
    asked.length = 0;
    await readNativeTree(top);
    expect(asked).toEqual([[true, 50]]);

    // The frame loads after all.
    announced = [frame!];
    asked.length = 0;
    const res = await readNativeTree(top);
    expect(asked).toEqual([[true, 50]]);
    expect(res.nodes.find((n) => n.id === "ax-dom-8")!.childIds).toHaveLength(
      2,
    );
  });

  it("reads a cross-origin frame nested in another, with that frame's own ids", async () => {
    // The outer frame (process 2) holds an <iframe>, backend id 30, whose
    // frame runs in process 3.
    const OUTER = [
      { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["30"] },
      {
        nodeId: "30",
        backendDOMNodeId: 30,
        parentId: "1",
        role: { value: "Iframe" },
        name: { value: "Inner frame" },
      },
    ];
    const inner = frameDocument();
    const outer = new FakeTransport((method, params) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: OUTER };
      if (method === "Page.getFrameTree")
        return { frameTree: { frame: { id: "OUTER" } } };
      if (method === "DOM.getFrameOwner") {
        return (params as { frameId?: string }).frameId === "INNER"
          ? { backendNodeId: 30 }
          : {};
      }
      return {};
    }) as FakeTransport & CdpTransport;
    outer.frameSessions = async () => [{ frameId: "INNER", transport: inner }];
    const top = withOutOfProcessFrame(outer);
    top.frameSessions = async () => [{ frameId: "OOPIF", transport: outer }];

    const res = await readNativeTree(top);
    const row = res.nodes.find((n) => n.id === "ax-dom-30@OOPIF")!;
    expect(row.childIds).toEqual(["ax-dom-7@INNER", "ax-dom-8@INNER"]);
    expect(findNative(res.nodes, "button", "Inner save")!.id).toBe(
      "ax-dom-8@INNER",
    );
  });
});

describe("readNativeTree's page keys across frames", () => {
  /** A `DOM.getDocument` element. */
  const el = (
    localName: string,
    backendNodeId: number,
    children: CdpDomNode[] = [],
    extra: Partial<CdpDomNode> = {},
  ): CdpDomNode => ({
    nodeType: 1,
    backendNodeId,
    localName,
    children,
    ...extra,
  });
  const doc = (backendNodeId: number, url: string, html: CdpDomNode) =>
    ({
      nodeType: 9,
      backendNodeId,
      documentURL: url,
      children: [html],
    }) as CdpDomNode;
  /** A document's raw AX nodes: its root, and a row for each element. */
  const axDocument = (
    rootId: string,
    rows: Array<[backendDOMNodeId: number, role: string, name: string]>,
  ) => [
    {
      nodeId: rootId,
      role: { value: "RootWebArea" },
      childIds: rows.map(([backend]) => String(backend)),
    },
    ...rows.map(([backendDOMNodeId, role, name]) => ({
      nodeId: String(backendDOMNodeId),
      backendDOMNodeId,
      parentId: rootId,
      role: { value: role },
      name: { value: name },
    })),
  ];

  // The top document: a heading, the <iframe> (8) and a button. Numbered
  // html 0, head 1, body 2, h1 3, iframe 4, button 5.
  const TOP_URL = "https://a.test/";
  const TOP_AX = axDocument("1", [
    [2, "heading", "Outer"],
    [8, "Iframe", "Frame"],
    [9, "button", "Outer button"],
  ]);
  const topDom = (frame?: CdpDomNode) =>
    doc(
      1,
      TOP_URL,
      el("html", 3, [
        el("head", 4),
        el("body", 5, [
          el("h1", 2),
          el("iframe", 8, [], frame ? { contentDocument: frame } : {}),
          el("button", 9),
        ]),
      ]),
    );
  const topAnswer = (): FramePageKeyDigest => ({
    ...cdpPageKeys(topDom())!.digest,
    frameId: 0,
    url: TOP_URL,
  });
  /** Frame `frameId`'s content script's answer for `document`. */
  const answer = (
    document: CdpDomNode,
    frameId: number,
  ): FramePageKeyDigest => ({
    ...cdpPageKeys(document)!.digest,
    frameId,
    url: document.documentURL!,
  });
  const byId = (nodes: EnrichedNativeNode[], id: string) =>
    nodes.find((n) => n.id === id)!;

  describe("a frame sharing the page's renderer", () => {
    // The frame's document: a button in a <main>. Numbered html 0, head 1,
    // body 2, main 3, button 4.
    const FRAME_URL = "https://a.test/frame";
    const frameDom = (backend = 20) =>
      doc(
        backend,
        FRAME_URL,
        el("html", backend + 1, [
          el("head", backend + 2),
          el("body", backend + 3, [
            el("main", backend + 4, [el("button", backend + 5)]),
          ]),
        ]),
      );
    const FRAME_AX = axDocument("20", [[25, "button", "Inner save"]]);
    const transport = (dom: CdpDomNode = topDom(frameDom())) =>
      new FakeTransport((method, params) => {
        const frameId = (params as { frameId?: string } | undefined)?.frameId;
        if (method === "Accessibility.getFullAXTree") {
          return { nodes: frameId === "SAME" ? FRAME_AX : TOP_AX };
        }
        if (method === "Page.getFrameTree") {
          return {
            frameTree: {
              frame: { id: "TOP" },
              childFrames: [{ frame: { id: "SAME", url: FRAME_URL } }],
            },
          };
        }
        if (method === "DOM.getFrameOwner") {
          return frameId === "SAME" ? { backendNodeId: 8 } : {};
        }
        if (method === "DOM.getDocument") return { root: dom };
        return {};
      });

    it("numbers the frame's rows by its own document's walk, with the frame they're reported from", async () => {
      const t = transport();
      const res = await readNativeTree(t, {
        pageKeys: async () => answered(topAnswer(), answer(frameDom(), 3)),
      });
      expect(res.pageKeyed).toBe(true);
      const inner = byId(res.nodes, "ax-dom-25");
      expect([inner.pageKey, inner.pageFrame]).toEqual([4, 3]);
      // The top document's rows as before; its <iframe>'s row shows frame 3.
      const frame = byId(res.nodes, "ax-dom-8");
      expect([frame.pageKey, frame.pageFrame]).toEqual([4, undefined]);
      expect(frame.embedsPageFrame).toBe(3);
      expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
      // One document read numbers both, as they share the session; the other
      // is the read's own walk for what form controls draw inside themselves.
      // The frame's is its <iframe>'s, described.
      expect(
        t.calls.filter((c) => c.method === "DOM.getDocument"),
      ).toHaveLength(2);
    });

    it("numbers neither of two frames showing the same page alike: their reports can't be told apart", async () => {
      // The same document twice over, in two frames whose content scripts
      // both answer alike.
      const twice = topDom(frameDom(20));
      const body = twice.children![0]!.children![1]!;
      body.children!.push(
        el("iframe", 60, [], { contentDocument: frameDom(60) }),
      );
      const top = { ...cdpPageKeys(twice)!.digest, frameId: 0, url: TOP_URL };
      const res = await readNativeTree(transport(twice), {
        pageKeys: async () =>
          answered(top, answer(frameDom(), 3), answer(frameDom(), 4)),
      });
      expect(byId(res.nodes, "ax-dom-25").pageKey).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
      // The top document is the top frame's, whatever its frames.
      expect(res.pageKeyed).toBe(true);
      expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
    });

    it("numbers a frame whose hash moved between the two walks: it shows the same document", async () => {
      for (const url of [`${FRAME_URL}#section-2`, `${FRAME_URL}#`]) {
        const res = await readNativeTree(transport(), {
          pageKeys: async () =>
            answered(topAnswer(), { ...answer(frameDom(), 3), url }),
        });
        const inner = byId(res.nodes, "ax-dom-25");
        expect([inner.pageKey, inner.pageFrame]).toEqual([4, 3]);
      }
    });

    it("tells two frames showing the same page apart by the mark each left on its <iframe>", async () => {
      // The same document twice over again, but each frame's script marked
      // the element holding it, and the top frame's walk found the marks: on
      // the first <iframe>, number 4, frame 4's, and on the second, number
      // 6, frame 3's.
      const twice = topDom(frameDom(20));
      const body = twice.children![0]!.children![1]!;
      body.children!.push(
        el("iframe", 60, [], { contentDocument: frameDom(60) }),
      );
      const top: FramePageKeyDigest = {
        ...cdpPageKeys(twice)!.digest,
        frameId: 0,
        url: TOP_URL,
        embeds: [
          [4, "mark-first"],
          [6, "mark-second"],
        ],
      };
      const res = await readNativeTree(transport(twice), {
        pageKeys: async () =>
          answered(
            top,
            { ...answer(frameDom(), 3), owner: "mark-second" },
            { ...answer(frameDom(), 4), owner: "mark-first" },
          ),
      });
      const inner = byId(res.nodes, "ax-dom-25");
      expect([inner.pageKey, inner.pageFrame]).toEqual([4, 4]);
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBe(4);
    });

    it("numbers a frame only when its URL and its numbering both agree", async () => {
      const changed = frameDom();
      changed.children![0]!.children![1]!.children!.push(el("p", 90));
      for (const frame of [
        { ...answer(frameDom(), 3), url: "https://a.test/other" },
        answer(changed, 3),
      ]) {
        const res = await readNativeTree(transport(), {
          pageKeys: async () => answered(topAnswer(), frame),
        });
        expect(byId(res.nodes, "ax-dom-25").pageKey).toBeUndefined();
        expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
        expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
      }
    });

    it("tells the numbering which frames' URLs it put in the tree", async () => {
      let frameUrls: readonly string[] = [];
      await readNativeTree(transport(), {
        pageKeys: async (read) => {
          frameUrls = read.frameUrls;
          return answered(topAnswer(), answer(frameDom(), 3));
        },
      });
      expect(frameUrls).toEqual([FRAME_URL]);
    });

    it("numbers no frame at a URL another frame showed without answering: it may be that frame's", async () => {
      // A second frame at the frame's URL, which wasn't asked, or didn't
      // answer in time: the document read may be its, not the one that
      // answered.
      for (const url of [FRAME_URL, `${FRAME_URL}#top`]) {
        const res = await readNativeTree(transport(), {
          pageKeys: async () => ({
            answered: [topAnswer(), answer(frameDom(), 3)],
            unanswered: [url],
          }),
        });
        expect(byId(res.nodes, "ax-dom-25").pageKey).toBeUndefined();
        expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
        expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
      }
      // A silent frame elsewhere says nothing about this one.
      const res = await readNativeTree(transport(), {
        pageKeys: async () => ({
          answered: [topAnswer(), answer(frameDom(), 3)],
          unanswered: ["https://a.test/elsewhere", "about:blank"],
        }),
      });
      expect(byId(res.nodes, "ax-dom-25").pageKey).toBe(4);
    });

    it("numbers no frame at a URL another frame answered at too, though their pages differ", async () => {
      // This frame changed between its two walks, and the other, whose
      // document the read didn't reach, answered what this one's was when
      // CDP walked it: matched by digest alone, this frame's rows would take
      // the other frame's.
      const changed = frameDom();
      changed.children![0]!.children![1]!.children!.push(el("p", 90));
      const res = await readNativeTree(transport(), {
        pageKeys: async () =>
          answered(topAnswer(), answer(changed, 3), answer(frameDom(), 4)),
      });
      expect(byId(res.nodes, "ax-dom-25").pageKey).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
    });

    it("numbers a frame whose page agrees when the top document's doesn't", async () => {
      const res = await readNativeTree(transport(), {
        pageKeys: async () =>
          answered({ ...topAnswer(), count: 99 }, answer(frameDom(), 3)),
      });
      expect(res.pageKeyed).toBe(true);
      expect(byId(res.nodes, "ax-dom-25").pageKey).toBe(4);
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBe(3);
      expect(byId(res.nodes, "ax-dom-9").pageKey).toBeUndefined();
    });

    it("numbers a frame showing its parent's own URL by it, when the parent's walks disagree", async () => {
      // The page embeds itself, the copy in the frame of another shape. The
      // top document changed between its walks, so no mark of its can be
      // gone by; the frame has a URL of its own and is the top frame's one
      // child at it.
      const same = { ...frameDom(), documentURL: TOP_URL };
      const read = (frame: FramePageKeyDigest) =>
        readNativeTree(transport(topDom(same)), {
          pageKeys: async () => answered({ ...topAnswer(), count: 99 }, frame),
        });
      const res = await read({ ...answer(same, 3), parent: 0 });
      const inner = byId(res.nodes, "ax-dom-25");
      expect([inner.pageKey, inner.pageFrame]).toEqual([4, 3]);
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBe(3);
      // Not a frame at that URL held elsewhere in the tab, or nobody knows
      // where: the document may be one this page wrote into a blank frame.
      for (const frame of [
        answer(same, 3),
        { ...answer(same, 3), parent: 7 },
      ]) {
        const other = await read(frame);
        expect(byId(other.nodes, "ax-dom-25").pageKey).toBeUndefined();
      }
    });

    it("numbers neither of two documents at their parent's URL by it: one may be a frame's a script wrote", async () => {
      // The page embeds itself in one frame and writes into another, blank
      // one, whose document has the page's URL from then on. The embedded
      // copy changed between its walks into the shape the written document
      // has: by URL and digest, the written document would be its frame's.
      const same = { ...frameDom(), documentURL: TOP_URL };
      const written = doc(
        60,
        TOP_URL,
        el("html", 61, [el("head", 62), el("body", 63, [el("p", 64)])]),
      );
      const dom = topDom(same);
      dom.children![0]!.children![1]!.children!.push(
        el("iframe", 65, [], { contentDocument: written }),
      );
      const res = await readNativeTree(transport(dom), {
        pageKeys: async () =>
          answered(
            { ...topAnswer(), count: 99 },
            { ...answer(written, 3), parent: 0 },
          ),
      });
      expect(res.pageKeyed).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-25").pageKey).toBeUndefined();
    });

    it("trusts no mark from a document whose own walks disagree, and falls back to the frame's URL", async () => {
      // The top document changed between its walks: the number its script
      // gave the marked <iframe> may be another element's by CDP's walk. The
      // frame has a URL of its own, and is still matched by it.
      const res = await readNativeTree(transport(), {
        pageKeys: async () =>
          answered(
            { ...topAnswer(), count: 99, embeds: [[4, "mark-a"]] },
            { ...answer(frameDom(), 3), owner: "mark-a" },
          ),
      });
      expect(byId(res.nodes, "ax-dom-25").pageKey).toBe(4);
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBe(3);
    });
  });

  describe("frames with no URL of their own", () => {
    // The top document: two <iframe>s (8 and 10) and a button. Numbered
    // html 0, head 1, body 2, iframe 3, iframe 4, button 5.
    const BLANK_AX = axDocument("1", [
      [8, "Iframe", "First"],
      [10, "Iframe", "Second"],
      [9, "button", "Outer button"],
    ]);
    // A frame's document: html 0, head 1, body 2, button 3, and with `extra`
    // a paragraph 4. Both frames' are alike unless one is given more.
    const blank = (backend: number, url = "about:srcdoc", extra = false) =>
      doc(
        backend,
        url,
        el("html", backend + 1, [
          el("head", backend + 2),
          el("body", backend + 3, [
            el("button", backend + 4),
            ...(extra ? [el("p", backend + 5)] : []),
          ]),
        ]),
      );
    const page = (first = blank(20), second = blank(40)) =>
      doc(
        1,
        TOP_URL,
        el("html", 3, [
          el("head", 4),
          el("body", 5, [
            el("iframe", 8, [], { contentDocument: first }),
            el("iframe", 10, [], { contentDocument: second }),
            el("button", 9),
          ]),
        ]),
      );
    const transport = (dom: CdpDomNode = page()) =>
      new FakeTransport((method, params) => {
        const frameId = (params as { frameId?: string } | undefined)?.frameId;
        if (method === "Accessibility.getFullAXTree") {
          if (frameId === "A")
            return { nodes: axDocument("20", [[24, "button", "In first"]]) };
          if (frameId === "B")
            return { nodes: axDocument("40", [[44, "button", "In second"]]) };
          return { nodes: BLANK_AX };
        }
        if (method === "Page.getFrameTree") {
          return {
            frameTree: {
              frame: { id: "TOP" },
              childFrames: [
                { frame: { id: "A", url: "about:srcdoc" } },
                { frame: { id: "B", url: "about:srcdoc" } },
              ],
            },
          };
        }
        if (method === "DOM.getFrameOwner") {
          if (frameId === "A") return { backendNodeId: 8 };
          return frameId === "B" ? { backendNodeId: 10 } : {};
        }
        if (method === "DOM.getDocument") return { root: dom };
        return {};
      });
    /** The top frame's answer, with the marks its walk found by number. */
    const top = (
      embeds: Array<[number, string]>,
      dom: CdpDomNode = page(),
    ): FramePageKeyDigest => ({
      ...cdpPageKeys(dom)!.digest,
      frameId: 0,
      url: TOP_URL,
      ...(embeds.length > 0 ? { embeds } : {}),
    });
    /** A frame's answer for `document`: listed at an `about:` URL, and
     *  marked `owner` when it reached its <iframe>. */
    const frame = (
      document: CdpDomNode,
      frameId: number,
      owner?: string,
    ): FramePageKeyDigest => ({
      ...answer(document, frameId),
      blank: true,
      ...(owner !== undefined ? { owner } : {}),
    });
    const first = (nodes: EnrichedNativeNode[]) => byId(nodes, "ax-dom-24");
    const second = (nodes: EnrichedNativeNode[]) => byId(nodes, "ax-dom-44");

    it("tells two frames at one URL apart by the mark each left on its <iframe>", async () => {
      // Listed and answering in the other order than the page holds them:
      // frame 6 is in the second <iframe>, frame 7 in the first.
      const res = await readNativeTree(transport(), {
        pageKeys: async () =>
          answered(
            top([
              [3, "mark-first"],
              [4, "mark-second"],
            ]),
            frame(blank(40), 6, "mark-second"),
            frame(blank(20), 7, "mark-first"),
          ),
      });
      expect(res.pageKeyed).toBe(true);
      expect([first(res.nodes).pageKey, first(res.nodes).pageFrame]).toEqual([
        3, 7,
      ]);
      expect([second(res.nodes).pageKey, second(res.nodes).pageFrame]).toEqual([
        3, 6,
      ]);
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBe(7);
      expect(byId(res.nodes, "ax-dom-10").embedsPageFrame).toBe(6);
    });

    it("numbers no such frame by its URL, though it is the only one that answered at it", async () => {
      // The second frame's document differs, so by URL and digest the first
      // frame's would be found. Its URL is every such frame's, though.
      const dom = page(blank(20), blank(40, "about:srcdoc", true));
      const read = (answer: FramePageKeyDigest) =>
        readNativeTree(transport(dom), {
          pageKeys: async () => answered(top([], dom), answer),
        });
      const res = await read(frame(blank(20), 6));
      expect(first(res.nodes).pageKey).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
      // Nor is a document at such a URL given to a frame the tab lists at a
      // URL of its own, for answering that it shows `about:srcdoc`.
      const claimed = await read({ ...frame(blank(20), 6), blank: false });
      expect(first(claimed.nodes).pageKey).toBeUndefined();
    });

    it("numbers no frame a script wrote into by the URL its document took, though no other frame shows it", async () => {
      // `document.open()` gave the frame's document the top document's URL,
      // on both sides. Its mark didn't reach the read.
      const WRITER_URL = "https://a.test/editor";
      const written = blank(20, WRITER_URL);
      const dom = page(written, blank(40, "about:srcdoc", true));
      const read = (answer: FramePageKeyDigest) =>
        readNativeTree(transport(dom), {
          pageKeys: async () => answered(top([], dom), answer),
        });
      const res = await read(frame(written, 6));
      expect(first(res.nodes).pageKey).toBeUndefined();
      // What keeps it out is the tab listing the frame at an `about:` URL:
      // a frame listed at that URL itself is matched by it.
      const listed = await read({ ...frame(written, 6), blank: false });
      expect(first(listed.nodes).pageFrame).toBe(6);
    });

    it("leaves a marked frame unnumbered when its two walks disagree", async () => {
      const dom = page(blank(20), blank(40, "about:srcdoc", true));
      const res = await readNativeTree(transport(dom), {
        pageKeys: async () =>
          answered(
            top(
              [
                [3, "mark-first"],
                [4, "mark-second"],
              ],
              dom,
            ),
            // The first frame's page grew between its walks.
            frame(blank(20, "about:srcdoc", true), 7, "mark-first"),
            frame(blank(40, "about:srcdoc", true), 6, "mark-second"),
          ),
      });
      expect(first(res.nodes).pageKey).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
      // The other frame, and the top document, are numbered all the same.
      expect(second(res.nodes).pageFrame).toBe(6);
      expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
    });

    it("gives a marked frame's document to no other frame by URL when its own keeps silent", async () => {
      // A frame the top document wrote into (`document.open()`), which has
      // that document's URL from then on. Its script marked the <iframe> and
      // didn't answer this read. Another frame shows the top document's
      // page, in a frame the read didn't reach, and answers alike: by URL
      // and digest, the written frame's rows would be that frame's.
      const written = blank(20, TOP_URL);
      const dom = page(written, blank(40, "about:srcdoc", true));
      const elsewhere: FramePageKeyDigest = {
        ...answer(written, 9),
        url: TOP_URL,
      };
      const res = await readNativeTree(transport(dom), {
        pageKeys: async () => ({
          answered: [top([[3, "mark-first"]], dom), elsewhere],
          unanswered: ["about:blank"],
        }),
      });
      expect(first(res.nodes).pageKey).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
    });

    it("gives a document that has the URL of another in its renderer to no frame by URL: a script may have written it", async () => {
      // The top document wrote into the first frame, whose document has the
      // top document's URL from then on, and whose mark never reached the
      // read. Another frame shows the top document's page, in a frame the
      // read didn't reach, and answers alike: by URL and digest alone, the
      // written frame's rows would be that frame's.
      const written = blank(20, TOP_URL);
      const dom = page(written, blank(40, "about:srcdoc", true));
      const elsewhere: FramePageKeyDigest = {
        ...answer(written, 9),
        url: TOP_URL,
        // Inside a cross-origin frame, past what the read follows.
        parent: 12,
      };
      const res = await readNativeTree(transport(dom), {
        pageKeys: async () => ({
          answered: [top([], dom), elsewhere],
          unanswered: ["about:blank"],
        }),
      });
      expect(first(res.nodes).pageKey).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
    });

    it("takes a mark two frames answered with, or two elements bear, for neither", async () => {
      const marks: Array<[number, string]> = [
        [3, "mark-first"],
        [4, "mark-second"],
      ];
      for (const frames of [
        // Two frames with one mark.
        [
          top(marks),
          frame(blank(20), 7, "mark-first"),
          frame(blank(20), 8, "mark-first"),
        ],
        // One mark on both <iframe>s.
        [
          top([
            [3, "mark-first"],
            [4, "mark-first"],
          ]),
          frame(blank(20), 7, "mark-first"),
        ],
      ]) {
        const res = await readNativeTree(transport(), {
          pageKeys: async () => answered(...frames),
        });
        expect(first(res.nodes).pageKey).toBeUndefined();
        expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
        expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
      }
    });

    it("numbers none of them under a document whose own walks disagree", async () => {
      const res = await readNativeTree(transport(), {
        pageKeys: async () =>
          answered(
            {
              ...top([
                [3, "mark-first"],
                [4, "mark-second"],
              ]),
              count: 99,
            },
            frame(blank(20), 7, "mark-first"),
            frame(blank(40), 6, "mark-second"),
          ),
      });
      expect(res.pageKeyed).toBeUndefined();
      expect(first(res.nodes).pageKey).toBeUndefined();
      expect(second(res.nodes).pageKey).toBeUndefined();
    });

    it("numbers a frame inside a marked frame by that frame's own walk", async () => {
      // The first frame holds a frame of its own, an <iframe> numbered 4 in
      // its walk.
      const deep = blank(70, "about:blank");
      const outer = doc(
        20,
        "about:srcdoc",
        el("html", 21, [
          el("head", 22),
          el("body", 23, [
            el("button", 24),
            el("iframe", 26, [], { contentDocument: deep }),
          ]),
        ]),
      );
      const dom = page(outer, blank(40));
      const base = transport(dom);
      const t = new FakeTransport((method, params) => {
        const frameId = (params as { frameId?: string } | undefined)?.frameId;
        if (method === "Accessibility.getFullAXTree" && frameId === "A") {
          return {
            nodes: axDocument("20", [
              [24, "button", "In first"],
              [26, "Iframe", "Deep"],
            ]),
          };
        }
        if (method === "Accessibility.getFullAXTree" && frameId === "C") {
          return { nodes: axDocument("70", [[74, "button", "Deep save"]]) };
        }
        if (method === "Page.getFrameTree") {
          return {
            frameTree: {
              frame: { id: "TOP" },
              childFrames: [
                {
                  frame: { id: "A", url: "about:srcdoc" },
                  childFrames: [{ frame: { id: "C", url: "about:blank" } }],
                },
                { frame: { id: "B", url: "about:srcdoc" } },
              ],
            },
          };
        }
        if (method === "DOM.getFrameOwner" && frameId === "C") {
          return { backendNodeId: 26 };
        }
        return base.send(method, params);
      });
      const res = await readNativeTree(t, {
        pageKeys: async () =>
          answered(
            top(
              [
                [3, "mark-first"],
                [4, "mark-second"],
              ],
              dom,
            ),
            { ...frame(outer, 7, "mark-first"), embeds: [[4, "mark-deep"]] },
            frame(blank(40), 6, "mark-second"),
            frame(deep, 11, "mark-deep"),
          ),
      });
      const deepSave = byId(res.nodes, "ax-dom-74");
      expect([deepSave.pageKey, deepSave.pageFrame]).toEqual([3, 11]);
      const holder = byId(res.nodes, "ax-dom-26");
      expect([holder.pageFrame, holder.embedsPageFrame]).toEqual([7, 11]);
    });
  });

  describe("a frame in a renderer of its own", () => {
    // Its document: a heading and a button in a <main>, with backend ids of
    // its own, the button's (8) the same as the top document's <iframe>'s.
    // Numbered html 0, head 1, body 2, main 3, h1 4, button 5.
    const FRAME_URL = "https://b.test/frame";
    const frameDom = (nested?: CdpDomNode) =>
      doc(
        1,
        FRAME_URL,
        el("html", 2, [
          el("head", 3),
          el("body", 4, [
            el("main", 5, [
              el("h1", 7),
              el("button", 8),
              ...(nested
                ? [el("iframe", 6, [], { contentDocument: nested })]
                : []),
            ]),
          ]),
        ]),
      );
    const FRAME_AX = axDocument("1", [
      [7, "heading", "Inner"],
      [8, "button", "Inner save"],
    ]);

    function frameTransport(
      getDocument: () => unknown = () => ({ root: frameDom() }),
      handler: Handler = () => undefined,
    ) {
      return new FakeTransport((method, params) => {
        const handled = handler(method, params);
        if (handled !== undefined) return handled;
        if (method === "Accessibility.getFullAXTree")
          return { nodes: FRAME_AX };
        if (method === "Page.getFrameTree") {
          return { frameTree: { frame: { id: "OOPIF", url: FRAME_URL } } };
        }
        if (method === "DOM.getDocument") return getDocument();
        return {};
      });
    }

    function topTransport(frame: FakeTransport) {
      const top = new FakeTransport((method, params) => {
        if (method === "Accessibility.getFullAXTree") return { nodes: TOP_AX };
        if (method === "DOM.getFrameOwner") {
          return (params as { frameId?: string }).frameId === "OOPIF"
            ? { backendNodeId: 8 }
            : {};
        }
        if (method === "Page.getFrameTree") {
          return { frameTree: { frame: { id: "TOP" } } };
        }
        if (method === "DOM.getDocument") return { root: topDom() };
        return {};
      }) as FakeTransport & CdpTransport;
      top.frameSessions = async () => [{ frameId: "OOPIF", transport: frame }];
      return top;
    }

    it("numbers the frame's rows by the document its own session reads", async () => {
      const frame = frameTransport();
      const res = await readNativeTree(topTransport(frame), {
        pageKeys: async () => answered(topAnswer(), answer(frameDom(), 12)),
      });
      expect(res.pageKeyed).toBe(true);
      expect(
        frame.calls.find((c) => c.method === "DOM.getDocument")?.params,
      ).toEqual({ depth: -1, pierce: true });
      // Backend ids restart in the frame's renderer: its button is 8 too,
      // and keeps its own number.
      const inner = byId(res.nodes, "ax-dom-8@OOPIF");
      expect([inner.pageKey, inner.pageFrame]).toEqual([5, 12]);
      expect(byId(res.nodes, "ax-dom-7@OOPIF").pageKey).toBe(4);
      const owner = byId(res.nodes, "ax-dom-8");
      expect([owner.pageKey, owner.pageFrame]).toEqual([4, undefined]);
      expect(owner.embedsPageFrame).toBe(12);
    });

    it("numbers a frame inside it that shares its renderer, under that frame's own row", async () => {
      // A frame inside the frame, with an <iframe> row (6) for it.
      const NESTED_URL = "https://b.test/nested";
      const nested = doc(
        30,
        NESTED_URL,
        el("html", 31, [el("head", 32), el("body", 33, [el("button", 35)])]),
      );
      const frame = frameTransport(
        () => ({ root: frameDom(nested) }),
        (method, params) => {
          const frameId = (params as { frameId?: string } | undefined)?.frameId;
          if (method === "Accessibility.getFullAXTree") {
            return {
              nodes:
                frameId === "NESTED"
                  ? axDocument("30", [[35, "button", "Deep save"]])
                  : axDocument("1", [
                      [8, "button", "Inner save"],
                      [6, "Iframe", "Nested"],
                    ]),
            };
          }
          if (method === "Page.getFrameTree") {
            return {
              frameTree: {
                frame: { id: "OOPIF", url: FRAME_URL },
                childFrames: [{ frame: { id: "NESTED", url: NESTED_URL } }],
              },
            };
          }
          if (method === "DOM.getFrameOwner") {
            return frameId === "NESTED" ? { backendNodeId: 6 } : {};
          }
          return undefined;
        },
      );
      let frameUrls: readonly string[] = [];
      const res = await readNativeTree(topTransport(frame), {
        pageKeys: async (read) => {
          frameUrls = read.frameUrls;
          return answered(
            topAnswer(),
            answer(frameDom(nested), 12),
            answer(nested, 14),
          );
        },
      });
      // Both frames' URLs, from the frame trees: the out-of-process frame's
      // own, read once for it and for the frames inside it.
      expect(frameUrls).toEqual([FRAME_URL, NESTED_URL]);
      expect(
        frame.calls.filter((c) => c.method === "Page.getFrameTree"),
      ).toHaveLength(1);
      const deep = byId(res.nodes, "ax-dom-35@OOPIF");
      expect([deep.pageKey, deep.pageFrame]).toEqual([3, 14]);
      const nestedOwner = byId(res.nodes, "ax-dom-6@OOPIF");
      expect([nestedOwner.pageFrame, nestedOwner.embedsPageFrame]).toEqual([
        12, 14,
      ]);
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBe(12);
    });

    it("keeps its numbering when a frame it wrote into answers at its URL", async () => {
      // A frame inside it that its script wrote into: that one's document
      // has this frame's URL, and CDP and its own script both say so. Listed
      // at `about:blank`, it counts for no URL, and is found by its mark.
      const written = doc(
        30,
        FRAME_URL,
        el("html", 31, [el("head", 32), el("body", 33, [el("button", 35)])]),
      );
      const frame = frameTransport(
        () => ({ root: frameDom(written) }),
        (method, params) => {
          const frameId = (params as { frameId?: string } | undefined)?.frameId;
          if (method === "Accessibility.getFullAXTree") {
            return {
              nodes:
                frameId === "WRITTEN"
                  ? axDocument("30", [[35, "button", "Written save"]])
                  : axDocument("1", [
                      [8, "button", "Inner save"],
                      [6, "Iframe", "Written"],
                    ]),
            };
          }
          if (method === "Page.getFrameTree") {
            return {
              frameTree: {
                frame: { id: "OOPIF", url: FRAME_URL },
                childFrames: [{ frame: { id: "WRITTEN", url: FRAME_URL } }],
              },
            };
          }
          if (method === "DOM.getFrameOwner") {
            return frameId === "WRITTEN" ? { backendNodeId: 6 } : {};
          }
          return undefined;
        },
      );
      // The frame's walk numbers its <iframe> 6: html 0, head 1, body 2,
      // main 3, h1 4, button 5, iframe 6.
      const res = await readNativeTree(topTransport(frame), {
        pageKeys: async () =>
          answered(
            topAnswer(),
            { ...answer(frameDom(written), 12), embeds: [[6, "mark-w"]] },
            { ...answer(written, 14), blank: true, owner: "mark-w" },
          ),
      });
      const inner = byId(res.nodes, "ax-dom-8@OOPIF");
      expect([inner.pageKey, inner.pageFrame]).toEqual([5, 12]);
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBe(12);
      const writtenSave = byId(res.nodes, "ax-dom-35@OOPIF");
      expect([writtenSave.pageKey, writtenSave.pageFrame]).toEqual([3, 14]);
      expect(byId(res.nodes, "ax-dom-6@OOPIF").embedsPageFrame).toBe(14);
    });

    it("still reads, the frame unnumbered, when the frame's session drops while it is numbered", async () => {
      // The frame navigated away or was removed: its session goes with it,
      // which says nothing about the tab's own.
      const frame = frameTransport(() => {
        throw new Error("Debugger is not attached to the target");
      });
      const res = await readNativeTree(topTransport(frame), {
        pageKeys: async () => answered(topAnswer(), answer(frameDom(), 12)),
      });
      expect(res.pageKeyed).toBe(true);
      expect(byId(res.nodes, "ax-dom-8@OOPIF").pageKey).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-8").embedsPageFrame).toBeUndefined();
      expect(byId(res.nodes, "ax-dom-9").pageKey).toBe(5);
    });
  });
});

describe("dispatchNative in a frame", () => {
  it("refuses a node whose frame has navigated since the read", async () => {
    // The frame keeps its id across a navigation, and a cross-site one
    // starts a fresh process: backend id 8 there is some other element.
    const frame = new FakeTransport(resolving("other", { ok: true }));
    const top = new FakeTransport(() => ({})) as FakeTransport & CdpTransport;
    top.frameSessions = async () => [
      { frameId: "OOPIF", documentId: "DOC2", transport: frame },
    ];
    expect(
      await dispatchNative(top, "ax-dom-8@OOPIF.DOC1", "type", "x"),
    ).toEqual({
      success: false,
      error: "page navigated — reload the native tree",
    });
    expect(frame.calls).toEqual([]);

    expect(await dispatchNative(top, "ax-dom-8@OOPIF.DOC2", "click")).toEqual({
      success: true,
    });
  });

  it("acts on an out-of-process frame's node through that frame's session", async () => {
    const frame = new FakeTransport(resolving("inner", { ok: true }));
    const top = new FakeTransport(
      resolving("outer", { ok: true }),
    ) as FakeTransport & CdpTransport;
    top.frameSessions = async () => [{ frameId: "OOPIF", transport: frame }];

    const res = await dispatchNative(top, "ax-dom-8@OOPIF", "click");
    expect(res).toEqual({ success: true });
    expect(frame.calls).toContainEqual({
      method: "DOM.resolveNode",
      params: { backendNodeId: 8 },
    });
    // Backend id 8 is a different element in the top frame's process.
    expect(top.calls.some((c) => c.method === "DOM.resolveNode")).toBe(false);
  });

  it("finds a frame nested in another out-of-process frame", async () => {
    const inner = new FakeTransport(resolving("deep", { ok: true }));
    const middle = new FakeTransport(() => ({})) as FakeTransport &
      CdpTransport;
    middle.frameSessions = async () => [{ frameId: "DEEP", transport: inner }];
    const top = new FakeTransport(() => ({})) as FakeTransport & CdpTransport;
    top.frameSessions = async () => [{ frameId: "MID", transport: middle }];

    expect(await dispatchNative(top, "ax-dom-3@DEEP", "focus")).toEqual({
      success: true,
    });
    expect(inner.calls.some((c) => c.method === "DOM.resolveNode")).toBe(true);
  });

  it("refuses a node whose frame is gone", async () => {
    const top = new FakeTransport(
      resolving("outer", { ok: true }),
    ) as FakeTransport & CdpTransport;
    top.frameSessions = async () => [];
    expect(await dispatchNative(top, "ax-dom-8@OOPIF", "click")).toEqual({
      success: false,
      error: "the frame is gone — re-read the tree",
    });
    expect(top.calls.some((c) => c.method === "DOM.resolveNode")).toBe(false);
  });
});

// Chromium for `<main><input type="image" alt="Go" src="data:,"><button><img
// src="data:,"></button></main>`: the input is a `button` holding a user-agent
// `image` (DOM 30, in its user-agent shadow root) and its name's text. The
// control's own image is not the page's; an authored one in a button is.
describe("an image input's own image", () => {
  const ax = (): RawNativeAXNode[] => [
    {
      nodeId: "1",
      backendDOMNodeId: 1,
      role: { value: "RootWebArea" },
      childIds: ["2"],
    },
    {
      nodeId: "2",
      parentId: "1",
      backendDOMNodeId: 6,
      role: { value: "main" },
      childIds: ["3", "5"],
    },
    {
      nodeId: "3",
      parentId: "2",
      backendDOMNodeId: 2,
      role: { value: "button" },
      name: { value: "Go" },
      childIds: ["30", "31"],
    },
    {
      nodeId: "30",
      parentId: "3",
      backendDOMNodeId: 30,
      role: { value: "image" },
    },
    {
      nodeId: "31",
      parentId: "3",
      backendDOMNodeId: 31,
      role: { value: "StaticText" },
      name: { value: "Go" },
    },
    {
      nodeId: "5",
      parentId: "2",
      backendDOMNodeId: 9,
      role: { value: "button" },
      name: { value: "Logo" },
      childIds: ["50"],
    },
    {
      nodeId: "50",
      parentId: "5",
      backendDOMNodeId: 50,
      role: { value: "image" },
    },
  ];
  const node = (
    localName: string,
    backendNodeId: number,
    extra: Partial<CdpDomNode> = {},
  ): CdpDomNode => ({ nodeType: 1, backendNodeId, localName, ...extra });
  const main = node("main", 6, {
    children: [
      node("input", 2, {
        shadowRoots: [
          {
            nodeType: 11,
            backendNodeId: 3,
            shadowRootType: "user-agent",
            children: [node("img", 30)],
          },
        ],
      }),
      node("button", 9, { children: [node("img", 50)] }),
    ],
  });
  const dom: CdpDomNode = {
    nodeType: 9,
    backendNodeId: 1,
    children: [
      node("html", 4, { children: [node("body", 5, { children: [main] })] }),
    ],
  };

  it("is left out of the tree, and the authored image stays", async () => {
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree"
        ? { nodes: ax() }
        : method === "DOM.getDocument"
          ? { root: dom }
          : {},
    );
    const res = await readNativeTree(t);
    expect(res.serialized).toContain('button "Go"');
    expect(res.serialized.match(/\bimg\b/g)).toHaveLength(1);
  });
});

// Chromium 141 for `<main><input disabled role="none" autocomplete="cc-number"
// value="4111…"><div>Loose block</div><button>Pay</button></main>`: the role
// applies to a disabled field, its node is gone, and its inner text box (DOM
// 7, in the input's user-agent shadow root) reads like the `<div>` beside it.
// Only the DOM agent tells them apart.
describe("a form control's inner text box, with the field's node gone", () => {
  const CARD = "4111111111111111";
  const ax = (prefix = ""): RawNativeAXNode[] => [
    {
      nodeId: `${prefix}1`,
      backendDOMNodeId: 1,
      role: { value: "RootWebArea" },
      childIds: [`${prefix}2`],
    },
    {
      nodeId: `${prefix}2`,
      parentId: `${prefix}1`,
      backendDOMNodeId: 6,
      role: { value: "main" },
      childIds: [`${prefix}7`, `${prefix}8`, `${prefix}9`],
    },
    {
      nodeId: `${prefix}7`,
      parentId: `${prefix}2`,
      backendDOMNodeId: 7,
      role: { value: "generic" },
      childIds: [`${prefix}70`],
    },
    {
      nodeId: `${prefix}70`,
      parentId: `${prefix}7`,
      backendDOMNodeId: 70,
      role: { value: "StaticText" },
      name: { value: CARD },
    },
    {
      nodeId: `${prefix}8`,
      parentId: `${prefix}2`,
      backendDOMNodeId: 8,
      role: { value: "generic" },
      childIds: [`${prefix}80`],
    },
    {
      nodeId: `${prefix}80`,
      parentId: `${prefix}8`,
      backendDOMNodeId: 80,
      role: { value: "StaticText" },
      name: { value: "Loose block" },
    },
    {
      nodeId: `${prefix}9`,
      parentId: `${prefix}2`,
      backendDOMNodeId: 9,
      role: { value: "button" },
      name: { value: "Pay" },
    },
  ];
  const node = (
    localName: string,
    backendNodeId: number,
    extra: Partial<CdpDomNode> = {},
  ): CdpDomNode => ({ nodeType: 1, backendNodeId, localName, ...extra });
  const text = (backendNodeId: number): CdpDomNode => ({
    nodeType: 3,
    backendNodeId,
  });
  const main = node("main", 6, {
    children: [
      node("input", 2, {
        shadowRoots: [
          {
            nodeType: 11,
            backendNodeId: 3,
            shadowRootType: "user-agent",
            children: [node("div", 7, { children: [text(70)] })],
          },
        ],
      }),
      node("div", 8, { children: [text(80)] }),
      node("button", 9),
    ],
  });
  const dom: CdpDomNode = {
    nodeType: 9,
    backendNodeId: 1,
    children: [
      node("html", 4, { children: [node("body", 5, { children: [main] })] }),
    ],
  };

  it("keeps the value out of the tree, and the page's own block in", async () => {
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree"
        ? { nodes: ax() }
        : method === "DOM.getDocument"
          ? { root: dom }
          : {},
    );
    const res = await readNativeTree(t);
    expect(JSON.stringify(res)).not.toContain(CARD);
    expect(res.serialized).toContain('generic "Loose block"');
  });

  it("keeps every block's text out when the document can't be listed", async () => {
    // Failing closed: the page's own block goes with the field's.
    const t = new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: ax() };
      if (method === "DOM.getDocument") throw new Error("No node found");
      return {};
    });
    const res = await readNativeTree(t);
    expect(JSON.stringify(res)).not.toContain(CARD);
    expect(res.serialized).not.toContain("Loose block");
    expect(res.serialized).toContain('button "Pay"');
  });

  it("reads a frame in the page's renderer from the page's own walk", async () => {
    // The top document's walk lists the frame's document under the `<iframe>`
    // (DOM 50) that shows it, so one walk serves both.
    const top: RawNativeAXNode[] = [
      {
        nodeId: "1",
        backendDOMNodeId: 1,
        role: { value: "RootWebArea" },
        childIds: ["2"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 50,
        role: { value: "Iframe" },
      },
    ];
    const t = new FakeTransport((method, params) => {
      const { frameId } = (params ?? {}) as { frameId?: string };
      if (method === "Accessibility.getFullAXTree") {
        return { nodes: frameId === "SAME" ? ax("f") : top };
      }
      if (method === "Page.getFrameTree") {
        return {
          frameTree: {
            frame: { id: "TOP" },
            childFrames: [{ frame: { id: "SAME", url: "https://a.test/f" } }],
          },
        };
      }
      if (method === "DOM.getFrameOwner") return { backendNodeId: 50 };
      if (method === "DOM.getDocument") {
        return {
          root: {
            nodeType: 9,
            backendNodeId: 1,
            children: [node("iframe", 50, { contentDocument: dom })],
          },
        };
      }
      return {};
    });
    const res = await readNativeTree(t);
    expect(res.serialized).toContain('generic "Loose block"');
    expect(JSON.stringify(res)).not.toContain(CARD);
    expect(t.calls.filter((c) => c.method === "DOM.getDocument")).toHaveLength(
      1,
    );
  });

  it("keeps the value out when the walk never saw the box", async () => {
    // The page put the field in after the walk: what the walk didn't see may
    // be a field's internals, so it fails closed.
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree"
        ? { nodes: ax() }
        : method === "DOM.getDocument"
          ? {
              root: {
                ...dom,
                children: [
                  node("html", 4, {
                    children: [
                      node("body", 5, {
                        children: [
                          node("main", 6, {
                            children: [
                              node("div", 8, { children: [text(80)] }),
                              node("button", 9),
                            ],
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              },
            }
          : {},
    );
    const res = await readNativeTree(t);
    expect(JSON.stringify(res)).not.toContain(CARD);
    expect(res.serialized).toContain('generic "Loose block"');
  });

  it("still looks into a block of text a name points at, as when it was dropped", async () => {
    // `<div id="lbl">Card <input aria-hidden="true" autocomplete="cc-number"
    // value="4111…"></div>` labelling a region: the `<div>` is kept now, for
    // its text, and the hidden field inside it is still read.
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 1,
        role: { value: "RootWebArea" },
        childIds: ["9", "11"],
      },
      {
        nodeId: "9",
        parentId: "1",
        backendDOMNodeId: 9,
        role: { value: "generic" },
        childIds: ["90", "10"],
      },
      {
        nodeId: "90",
        parentId: "9",
        backendDOMNodeId: 90,
        role: { value: "StaticText" },
        name: { value: "Card " },
      },
      {
        nodeId: "10",
        parentId: "9",
        backendDOMNodeId: 10,
        ignored: true,
        role: { value: "none" },
      },
      {
        nodeId: "11",
        parentId: "1",
        backendDOMNodeId: 11,
        role: { value: "region" },
        name: {
          value: `Card ${CARD}`,
          sources: [
            { type: "relatedElement", value: { value: `Card ${CARD}` } },
          ],
        },
        properties: [
          {
            name: "labelledby",
            value: { relatedNodes: [{ backendDOMNodeId: 9 }] },
          },
        ],
      },
    ];
    const t = new FakeTransport((method, params) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      if (method === "DOM.getDocument") {
        return {
          root: {
            nodeType: 9,
            backendNodeId: 1,
            children: [
              node("div", 9, { children: [text(90), node("input", 10)] }),
              node("section", 11),
            ],
          },
        };
      }
      if (method === "DOM.describeNode") {
        return {
          node: {
            backendNodeId: 9,
            localName: "div",
            children: [{ backendNodeId: 10, localName: "input" }],
          },
        };
      }
      if (method === "DOM.resolveNode") {
        const id = (params as { backendNodeId: number }).backendNodeId;
        return { object: { objectId: `obj-${id}` } };
      }
      if (method === "Runtime.callFunctionOn") {
        const { objectId } = params as { objectId: string };
        return {
          result: {
            value:
              objectId === "obj-10"
                ? { classified: true, sensitive: true, redacted: true }
                : {},
          },
        };
      }
      return {};
    });
    const res = await readNativeTree(t);
    expect(res.serialized).toContain('generic "Card"');
    expect(findNative(res.nodes, "region")?.name).toBe("[redacted]");
    expect(JSON.stringify(res)).not.toContain(CARD);
  });
});

// Chromium 141 for `<td><input disabled role="none" autocomplete="cc-number"
// value="4111…"></td>`: no node for the input (DOM 2), and Chromium names the
// cell after its inner box (DOM 7). What stands in for the field there is read
// in the page, which climbs out of the field's internals to classify it.
describe("what stands in for a field with no node of its own", () => {
  const CARD = "4111111111111111";
  const ax = (held: string): RawNativeAXNode[] => [
    {
      nodeId: "1",
      backendDOMNodeId: 1,
      role: { value: "RootWebArea" },
      childIds: ["27"],
    },
    {
      nodeId: "27",
      parentId: "1",
      backendDOMNodeId: 27,
      role: { value: "LayoutTableCell" },
      name: {
        value: held,
        sources: [{ type: "contents", value: { value: held } }],
      },
      childIds: ["7"],
    } as RawNativeAXNode,
    {
      nodeId: "7",
      parentId: "27",
      backendDOMNodeId: 7,
      role: { value: "generic" },
      childIds: ["70"],
    },
    {
      nodeId: "70",
      parentId: "7",
      backendDOMNodeId: 70,
      role: { value: "StaticText" },
      name: { value: held },
    },
  ];
  const dom: CdpDomNode = {
    nodeType: 9,
    backendNodeId: 1,
    children: [
      {
        nodeType: 1,
        backendNodeId: 27,
        localName: "td",
        children: [
          {
            nodeType: 1,
            backendNodeId: 2,
            localName: "input",
            shadowRoots: [
              {
                nodeType: 11,
                backendNodeId: 3,
                shadowRootType: "user-agent",
                children: [
                  {
                    nodeType: 1,
                    backendNodeId: 7,
                    localName: "div",
                    children: [{ nodeType: 3, backendNodeId: 70 }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const read = (held: string, verdict: unknown, listed = true) =>
    new FakeTransport((method, params) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: ax(held) };
      if (method === "DOM.getDocument") {
        if (!listed) throw new Error("No node found");
        return { root: dom };
      }
      return resolving(
        `obj-${(params as { backendNodeId?: number } | undefined)?.backendNodeId}`,
        verdict,
      )(method, params);
    });
  const readsOf = (t: FakeTransport) =>
    t.calls
      .filter((c) => c.method === "DOM.resolveNode")
      .map((c) => (c.params as { backendNodeId: number }).backendNodeId);

  it("withholds the cell's name when the page reads the field as sensitive", async () => {
    const t = read(CARD, { classified: true, sensitive: true });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "cell")?.name).toBe("[redacted]");
    expect(JSON.stringify(res)).not.toContain(CARD);
    // Read through the inner box, never the cell.
    expect(readsOf(t)).toEqual([7]);
  });

  it("keeps the cell's name around a field that isn't sensitive", async () => {
    const res = await readNativeTree(read("plain-value", { classified: true }));
    expect(findNative(res.nodes, "cell")?.name).toBe("plain-value");
  });

  it("withholds the cell's name when the field's read fails", async () => {
    const res = await readNativeTree(read(CARD, {}));
    expect(findNative(res.nodes, "cell")?.name).toBe("[redacted]");
  });

  it("withholds a region's name taken from the field by reference", async () => {
    // `aria-labelledby` points at the input (DOM 2), which has no node of its
    // own: what stands in for it answers for it.
    const nodes: RawAXNameNode[] = [
      { ...ax(CARD)[0]!, childIds: ["27", "30"] },
      ...ax(CARD).slice(1),
      {
        nodeId: "30",
        parentId: "1",
        backendDOMNodeId: 30,
        role: { value: "region" },
        name: {
          value: CARD,
          sources: [
            {
              type: "relatedElement",
              attribute: "aria-labelledby",
              value: { value: CARD },
            },
          ],
        },
        properties: [
          {
            name: "labelledby",
            value: {
              type: "nodeList",
              relatedNodes: [{ backendDOMNodeId: 2 }],
            },
          },
        ],
      },
    ];
    const listed: CdpDomNode = {
      ...dom,
      children: [
        ...(dom.children ?? []),
        { nodeType: 1, backendNodeId: 30, localName: "div" },
      ],
    };
    const t = new FakeTransport((method, params) => {
      if (method === "Accessibility.getFullAXTree") return { nodes };
      if (method === "DOM.getDocument") return { root: listed };
      return resolving(
        `obj-${(params as { backendNodeId?: number } | undefined)?.backendNodeId}`,
        { classified: true, sensitive: true },
      )(method, params);
    });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "region")?.name).toBe("[redacted]");
    expect(JSON.stringify(res)).not.toContain(CARD);
  });

  it("withholds a box holding Chromium's password mask unread", async () => {
    // `-webkit-text-security: disc` masks a field its markup doesn't call a
    // password: the bullets give its length away, whatever the read says.
    const t = read("••••••", { classified: true });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "cell")?.name).toBe("[redacted]");
    expect(readsOf(t)).toEqual([]);
  });

  it("keeps a link's name after its `::after`, which the walk lists", async () => {
    // `a::after { content: " ↗"; display: inline-block }` is a box of its own
    // in the tree, keyed to the pseudo-element: seen, so no stand-in.
    const t = new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") {
        return {
          nodes: [
            {
              nodeId: "1",
              backendDOMNodeId: 1,
              role: { value: "RootWebArea" },
              childIds: ["10"],
            },
            {
              nodeId: "10",
              parentId: "1",
              backendDOMNodeId: 10,
              role: { value: "link" },
              name: {
                value: "Docs ↗",
                sources: [{ type: "contents", value: { value: "Docs ↗" } }],
              },
              childIds: ["18", "19"],
            },
            {
              nodeId: "18",
              parentId: "10",
              backendDOMNodeId: 18,
              role: { value: "StaticText" },
              name: { value: "Docs" },
            },
            {
              nodeId: "19",
              parentId: "10",
              backendDOMNodeId: 19,
              role: { value: "generic" },
              childIds: ["20"],
            },
            {
              nodeId: "20",
              parentId: "19",
              role: { value: "StaticText" },
              name: { value: "↗" },
            },
          ],
        };
      }
      if (method === "DOM.getDocument") {
        return {
          root: {
            nodeType: 9,
            backendNodeId: 1,
            children: [
              {
                nodeType: 1,
                backendNodeId: 10,
                localName: "a",
                children: [{ nodeType: 3, backendNodeId: 18 }],
                pseudoElements: [{ nodeType: 1, backendNodeId: 19 }],
              },
            ],
          },
        };
      }
      return {};
    });
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "link")?.name).toBe("Docs ↗");
  });

  it("withholds it unread when the document can't be listed", async () => {
    // With no walk, any bare generic holding text may be a field's inner box.
    const t = read(CARD, { classified: true }, false);
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "cell")?.name).toBe("[redacted]");
    expect(JSON.stringify(res)).not.toContain(CARD);
    expect(readsOf(t)).toEqual([]);
  });
});

/**
 * A custom element that is a textbox itself — `role="textbox"`, or
 * `ElementInternals`' `role` — around a password input in a shadow root of
 * its own. The in-page read looks for a field in the element's light DOM
 * only, and the page can't see into a closed root at all. Chromium's tree
 * has the page as it is laid out, so the read withholds every candidate a
 * withheld field sits in there (`withholdAboveWithheld`), counting a field
 * with no row of its own by the markup its walk of the document found.
 */
describe("readNativeTree: a field in a host's shadow root", () => {
  // Each closed root a test attaches, by its host: jsdom keeps none on the
  // host, and the fake's walk finds them here.
  const closedRoots = new Map<Element, ShadowRoot>();
  beforeEach(() => {
    document.body.innerHTML = "";
    closedRoots.clear();
  });

  const CARD = "4111111111111111";

  const closedRoot = (el: Element) => {
    const root = el.attachShadow({ mode: "closed" });
    closedRoots.set(el, root);
    return root;
  };

  type AX = (idOf: (node: Node) => number) => RawAXNameNode[];

  /**
   * CDP over this test's jsdom document, as far as a native read uses it:
   * `ax(idOf)` as the AX tree; `DOM.getDocument` describing the document as
   * `pierce: true` does — with the closed roots, the `<slot>` that shows each
   * of a host's elements (its root's unnamed one, here), a user-agent root
   * holding `userAgent`'s part for a field, and a frame's document, but not
   * `unwalked`, as if the page added it since; `DOM.describeNode` describing
   * one node the same way; `DOM.resolveNode` to the node
   * itself, but for `unresolvable`; `Runtime.callFunctionOn` running the
   * source it is handed on that node, as the page would; and each frame of
   * `frames`, read in this same session, by its owner and its own AX tree.
   * Backend ids count from 100, so no AX node id is one.
   */
  function overJsdom(
    ax: AX,
    options: {
      listable?: boolean;
      unwalked?: Node;
      unresolvable?: Node;
      userAgent?: ReadonlyMap<Element, Element>;
      frames?: ReadonlyMap<string, { owner: HTMLIFrameElement; ax: AX }>;
    } = {},
  ) {
    const ids = new Map<Node, number>();
    const byId = new Map<number, Node>();
    const idOf = (node: Node): number => {
      let id = ids.get(node);
      if (id === undefined) {
        id = 100 + ids.size;
        ids.set(node, id);
        byId.set(id, node);
      }
      return id;
    };
    const rootOf = (el: Element) => el.shadowRoot ?? closedRoots.get(el);
    const toCdp = (node: Node): CdpDomNode => {
      const out: CdpDomNode = {
        nodeType: node.nodeType,
        backendNodeId: idOf(node),
      };
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        out.localName = el.localName;
        const attributes = [...el.attributes].flatMap((a) => [a.name, a.value]);
        if (attributes.length > 0) out.attributes = attributes;
        const host = el.parentElement;
        const slot = host && rootOf(host)?.querySelector("slot:not([name])");
        if (slot) out.assignedSlot = { backendNodeId: idOf(slot) };
        const root = rootOf(el);
        const part = options.userAgent?.get(el);
        if (root) {
          out.shadowRoots = [{ ...toCdp(root), shadowRootType: root.mode }];
        } else if (part) {
          out.shadowRoots = [
            {
              nodeType: Node.DOCUMENT_FRAGMENT_NODE,
              backendNodeId: idOf(part.ownerDocument.createDocumentFragment()),
              shadowRootType: "user-agent",
              children: [toCdp(part)],
            },
          ];
        }
        const frame = (el as HTMLIFrameElement).contentDocument;
        if (el.localName === "iframe" && frame) {
          out.contentDocument = toCdp(frame);
        }
      }
      const children = [...node.childNodes]
        .filter((child) => child !== options.unwalked)
        .map(toCdp);
      if (children.length > 0) out.children = children;
      return out;
    };
    const t = new FakeTransport((method, params) => {
      const p = (params ?? {}) as Record<string, unknown>;
      const frame =
        typeof p["frameId"] === "string"
          ? options.frames?.get(p["frameId"])
          : undefined;
      if (method === "Page.getFrameTree" && options.frames) {
        return {
          frameTree: {
            frame: { id: "TOP" },
            childFrames: [...options.frames.keys()].map((id) => ({
              frame: { id },
            })),
          },
        };
      }
      if (method === "DOM.getFrameOwner") {
        return frame ? { backendNodeId: idOf(frame.owner) } : {};
      }
      if (method === "Accessibility.getFullAXTree") {
        return { nodes: (frame?.ax ?? ax)(idOf) };
      }
      if (method === "DOM.getDocument") {
        if (options.listable === false) throw new Error("No node found");
        return { root: toCdp(document) };
      }
      if (method === "DOM.describeNode") {
        const node = byId.get(p["backendNodeId"] as number);
        if (!node || options.listable === false) throw new Error("No node");
        return { node: toCdp(node) };
      }
      if (method === "DOM.resolveNode") {
        const node = byId.get(p["backendNodeId"] as number);
        return node && node !== options.unresolvable
          ? { object: { objectId: `obj-${idOf(node)}` } }
          : {};
      }
      if (method === "Runtime.callFunctionOn") {
        const source = String(p["functionDeclaration"]);
        const fn = new Function(`return (${source})`)() as (
          this: Node | undefined,
        ) => unknown;
        const target = byId.get(
          Number(String(p["objectId"]).slice("obj-".length)),
        );
        return { result: { value: fn.call(target) } };
      }
      return {};
    });
    return { t, idOf };
  }

  function input(attributes: Record<string, string>, value = "") {
    const field = document.createElement("input");
    for (const [name, v] of Object.entries(attributes)) {
      field.setAttribute(name, v);
    }
    field.value = value;
    return field;
  }
  /** `<x-field role="textbox" aria-label=label>` holding `field` in a
   *  closed shadow root. */
  function host(label: string, field: Element, doc = document) {
    const el = doc.createElement("x-field");
    el.setAttribute("role", "textbox");
    el.setAttribute("aria-label", label);
    const root = closedRoot(el);
    root.appendChild(field);
    doc.body.appendChild(el);
    return { el, root, field };
  }
  /** `field` one element below a wrapper with `attributes`. */
  function below(field: Element, attributes: Record<string, string>) {
    const wrapper = field.ownerDocument.createElement("div");
    for (const [name, v] of Object.entries(attributes)) {
      wrapper.setAttribute(name, v);
    }
    wrapper.appendChild(field);
    return wrapper;
  }
  /** `<x-slotting>` holding `slotted`, whose closed root is
   *  `<div role=textbox aria-label=label><slot></slot></div>`: in the
   *  document, `slotted` is the host's; as laid out, it sits in the div. */
  function slotting(label: string, slotted: Element) {
    const el = document.createElement("x-slotting");
    el.appendChild(slotted);
    const box = document.createElement("div");
    box.setAttribute("role", "textbox");
    box.setAttribute("aria-label", label);
    box.appendChild(document.createElement("slot"));
    closedRoot(el).appendChild(box);
    document.body.appendChild(el);
    return { el: box, field: slotted };
  }
  /** A name from `aria-label`, as Chromium traces it. */
  const labelled = (label: string) => ({
    value: label,
    sources: [
      { type: "attribute", attribute: "aria-label", value: { value: label } },
    ],
  });
  /** A name and its `labelledby` relation, from `aria-labelledby` naming
   *  `target`. */
  const labelledBy = (text: string, target: number) => ({
    name: {
      value: text,
      sources: [
        {
          type: "relatedElement",
          attribute: "aria-labelledby",
          value: { value: text },
        },
      ],
    },
    properties: [
      {
        name: "labelledby",
        value: { relatedNodes: [{ backendDOMNodeId: target }] },
      },
    ],
  });
  /** One node of the AX tree, backed by `node`. Its id is `n<nodeId>`. */
  const axNode = (
    idOf: (node: Node) => number,
    node: Node,
    nodeId: string,
    role: string,
    extra: Partial<RawAXNameNode> = {},
  ): RawAXNameNode => ({
    nodeId: `n${nodeId}`,
    backendDOMNodeId: idOf(node),
    role: { value: role },
    ...extra,
  });
  const under = (parent: string) => ({ parentId: `n${parent}` });
  const kids = (...ids: string[]) => ({ childIds: ids.map((id) => `n${id}`) });
  /** A host whose own row sits over a field's (or the field's ignored
   *  node, for one hidden from assistive technology). */
  const hostRows = (
    idOf: (node: Node) => number,
    at: string,
    parent: string,
    { el, field }: { el: Element; field: Element },
    label: string,
    fieldRow: Partial<RawAXNameNode>,
  ): RawAXNameNode[] => [
    axNode(idOf, el, at, "textbox", {
      ...under(parent),
      name: labelled(label),
      ...kids(`${at}f`),
    }),
    axNode(idOf, field, `${at}f`, "textbox", { ...under(at), ...fieldRow }),
  ];
  const hidden = { role: { value: "none" }, ignored: true };

  /** A password host, an ordinary one, and an email field of the page's,
   *  as Chromium's tree has them: each host a textbox around its field. */
  function page(): AX {
    const password = host("Password", input({ type: "password" }, "hunter2"));
    const name = host("Name", input({}, "Jane"));
    const email = input({ "aria-label": "Email" }, "ada@example.com");
    document.body.appendChild(email);
    return (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2", "4", "6")),
      ...hostRows(idOf, "2", "1", password, "Password", {
        value: { value: "•••••••" },
      }),
      ...hostRows(idOf, "4", "1", name, "Name", { value: { value: "Jane" } }),
      axNode(idOf, email, "6", "textbox", {
        ...under("1"),
        name: labelled("Email"),
        value: { value: "ada@example.com" },
      }),
    ];
  }

  const row = (nodes: EnrichedNativeNode[], name: string, role = "textbox") =>
    findNative(nodes, role, name)!;
  const inside = (nodes: EnrichedNativeNode[], name: string) => {
    const host = row(nodes, name);
    return nodes.find((n) => host.childIds.includes(n.id))!;
  };

  it("withholds a host whose closed shadow root holds a password, and only that host", async () => {
    const { nodes } = await readNativeTree(overJsdom(page()).t);

    expect(row(nodes, "Password").valueWithheld).toBe(true);
    expect(row(nodes, "Password").value).toBeUndefined();
    // The password's own row says it once.
    expect(inside(nodes, "Password").value).toBe("[redacted]");

    // An ordinary host, and the page's own field, are as they were.
    expect(row(nodes, "Name").valueWithheld).toBe(false);
    expect(inside(nodes, "Name").value).toBe("Jane");
    expect(row(nodes, "Email").value).toBe("ada@example.com");
    expect(JSON.stringify(nodes)).not.toContain("hunter2");
  });

  it("withholds what sits in a host withheld for its field, as in an editor around one", async () => {
    // A name field beside the password in the host's root shows no value
    // either, as a node inside a sensitive one never does.
    const both = host("Sign in", input({ type: "password" }, "hunter2"));
    const name = input({ "aria-label": "Name" }, "Jane");
    both.root.appendChild(name);
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2")),
      axNode(idOf, both.el, "2", "textbox", {
        ...under("1"),
        name: labelled("Sign in"),
        ...kids("2f", "2n"),
      }),
      axNode(idOf, both.field, "2f", "textbox", {
        ...under("2"),
        value: { value: "•••••••" },
      }),
      axNode(idOf, name, "2n", "textbox", {
        ...under("2"),
        name: labelled("Name"),
        value: { value: "Jane" },
      }),
    ];
    const { nodes } = await readNativeTree(overJsdom(ax).t);
    expect(row(nodes, "Sign in").valueWithheld).toBe(true);
    expect(row(nodes, "Name").valueWithheld).toBe(true);
    expect(row(nodes, "Name").value).toBeUndefined();
    expect(JSON.stringify(nodes)).not.toContain("Jane");
  });

  it("hands the page nothing new: no argument, and no shadow root resolved", async () => {
    const { t, idOf } = overJsdom(page());
    await readNativeTree(t);

    for (const call of t.calls) {
      if (call.method === "Runtime.callFunctionOn") {
        expect(call.params).not.toHaveProperty("arguments");
      }
    }
    const resolved = t.calls
      .filter((c) => c.method === "DOM.resolveNode")
      .map((c) => (c.params as { backendNodeId: number }).backendNodeId);
    expect(closedRoots.size).toBe(2);
    for (const root of closedRoots.values()) {
      expect(resolved).not.toContain(idOf(root));
    }
  });

  it("withholds a host around a field with no row of its own, by the field's markup", async () => {
    // Each field is `aria-hidden`: Chromium keeps an ignored node for it
    // under the host, and nothing reads it. Every token counts, in a
    // textarea and a select too, and so does every `type` or `autocomplete`
    // attribute, in either order: a namespaced one goes by the same name in
    // CDP's list, so which one the field goes by can't be told there.
    const doubled = input({}, "pw");
    doubled.setAttributeNS("urn:x", "type", "text");
    doubled.setAttributeNS(null, "type", "password");
    expect(doubled.type).toBe("password");
    const reversed = input({}, "pw");
    reversed.setAttributeNS("urn:x", "type", "password");
    reversed.setAttributeNS(null, "type", "text");
    const twice = input({}, CARD);
    twice.setAttributeNS("urn:x", "autocomplete", "off");
    twice.setAttributeNS(null, "autocomplete", "cc-number");
    const textarea = document.createElement("textarea");
    textarea.setAttribute("autocomplete", "one-time-code");
    const select = document.createElement("select");
    select.setAttribute("autocomplete", "cc-exp-month");
    const hosts = [
      host("Card", input({ autocomplete: "cc-number" }, CARD)),
      host("Code", textarea),
      host("Month", select),
      host("Doubled", doubled),
      host("Reversed", reversed),
      host("Autocomplete twice", twice),
      host("Plain", input({}, "Jane")),
    ];
    for (const { field } of hosts) field.setAttribute("aria-hidden", "true");
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", {
        ...kids(...hosts.map((_, i) => `${10 + i}`)),
      }),
      ...hosts.flatMap((h, i) =>
        hostRows(idOf, `${10 + i}`, "1", h, h.el.getAttribute("aria-label")!, {
          ...hidden,
        }),
      ),
    ];
    const { nodes } = await readNativeTree(overJsdom(ax).t);
    for (const name of [
      "Card",
      "Code",
      "Month",
      "Doubled",
      "Reversed",
      "Autocomplete twice",
    ]) {
      expect(row(nodes, name).valueWithheld, name).toBe(true);
    }
    expect(row(nodes, "Plain").valueWithheld).toBe(false);
  });

  it("withholds a host around a field with no node at all, by the document", async () => {
    // Chromium keeps an ignored node for a hidden element at a shadow root's
    // top or in a slot, and none for one below it: here an `aria-hidden` or
    // `display: none` wrapper in a closed root, and an element a slot shows,
    // with a hidden password in it. So only the document says where each
    // field is. Each host's row is all the tree has.
    const hosts = [
      host(
        "Deeper",
        below(input({ type: "password" }, "pw"), { "aria-hidden": "true" }),
      ),
      host(
        "Undisplayed",
        below(input({ type: "password" }, "pw"), { style: "display: none" }),
      ),
      slotting(
        "Slotted deeper",
        below(input({ type: "password", "aria-hidden": "true" }, "pw"), {}),
      ),
      host("Plain deeper", below(input({}, "Jane"), { "aria-hidden": "true" })),
    ];
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", {
        ...kids(...hosts.map((_, i) => `${10 + i}`)),
      }),
      ...hosts.map((h, i) =>
        axNode(idOf, h.el, `${10 + i}`, "textbox", {
          ...under("1"),
          name: labelled(h.el.getAttribute("aria-label")!),
        }),
      ),
    ];
    const { nodes } = await readNativeTree(overJsdom(ax).t);
    for (const name of ["Deeper", "Undisplayed", "Slotted deeper"]) {
      expect(row(nodes, name).valueWithheld, name).toBe(true);
    }
    expect(row(nodes, "Plain deeper").valueWithheld).toBe(false);
  });

  it("withholds a row Chromium's tree puts a withheld field under, wherever the document has it", async () => {
    // <div role=combobox aria-owns="cc"></div> … <input id=cc …>: no part of
    // the div in the document, under it in Chromium's tree, which reads the
    // combobox's value off it (Chromium 153 moves nothing under a textbox).
    // A field with a row of its own is what its read says; one with only an
    // ignored node, what its markup says; and one with no node at all (a
    // disabled `role="none"` one), what stands in for it: here, the inner
    // box drawing a password's mask.
    const owner = (label: string) => {
      const el = document.createElement("div");
      el.setAttribute("role", "combobox");
      el.setAttribute("aria-label", label);
      return el;
    };
    const labels = [
      "Owns a card field",
      "Owns an ignored card field",
      "Owns what stands in for a password",
      "Owns a card field, and hints",
    ];
    const owners = labels.map(owner);
    const card = input({ autocomplete: "cc-number" }, CARD);
    const ignored = input(
      { autocomplete: "cc-number", role: "none", disabled: "" },
      "5555444433332222",
    );
    const password = input(
      { type: "password", role: "none", disabled: "" },
      "hunter2",
    );
    const box = document.createElement("div");
    box.textContent = "•••••••";
    // An input combobox keeps its page-authored hint, as a withheld field
    // does: no value of the field's is in it.
    const hinting = input({
      role: "combobox",
      "aria-label": labels[3]!,
      placeholder: "Search saved cards",
    });
    const hinted = input({ autocomplete: "cc-number" }, CARD);
    document.body.append(...owners, hinting, card, ignored, password, hinted);
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2", "3", "4", "5")),
      axNode(idOf, hinting, "5", "combobox", {
        ...under("1"),
        name: labelled(labels[3]!),
        ...kids("5f"),
      }),
      axNode(idOf, hinted, "5f", "textbox", {
        ...under("5"),
        value: { value: CARD },
      }),
      axNode(idOf, owners[0]!, "2", "combobox", {
        ...under("1"),
        name: labelled(labels[0]!),
        value: { value: CARD },
        ...kids("2f"),
      }),
      axNode(idOf, card, "2f", "textbox", {
        ...under("2"),
        value: { value: CARD },
      }),
      axNode(idOf, owners[1]!, "3", "combobox", {
        ...under("1"),
        name: labelled(labels[1]!),
        value: { value: "5555444433332222" },
        ...kids("3f"),
      }),
      axNode(idOf, ignored, "3f", "none", { ...under("3"), ignored: true }),
      axNode(idOf, owners[2]!, "4", "combobox", {
        ...under("1"),
        name: labelled(labels[2]!),
        ...kids("4s"),
      }),
      axNode(idOf, box, "4s", "generic", { ...under("4"), ...kids("4t") }),
      axNode(idOf, box.firstChild!, "4t", "StaticText", {
        ...under("4s"),
        name: { value: "•••••••" },
      }),
    ];
    const { nodes } = await readNativeTree(
      overJsdom(ax, { userAgent: new Map([[password, box]]) }).t,
    );
    for (const label of labels) {
      const combobox = row(nodes, label, "combobox");
      expect(combobox.valueWithheld, label).toBe(true);
      expect(combobox.value, label).toBeUndefined();
    }
    expect(row(nodes, labels[3]!, "combobox").placeholder).toBe(
      "Search saved cards",
    );
    const wire = JSON.stringify(nodes);
    expect(wire).not.toContain(CARD);
    expect(wire).not.toContain("5555444433332222");
  });

  it("withholds a host around a field whose read failed", async () => {
    // Not classified is withheld, and withholds what it sits in: it may be
    // a password.
    const unread = host("Unread", input({}, "Jane"));
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2")),
      ...hostRows(idOf, "2", "1", unread, "Unread", {
        value: { value: "Jane" },
      }),
    ];
    const { nodes } = await readNativeTree(
      overJsdom(ax, { unresolvable: unread.field }).t,
    );
    expect(inside(nodes, "Unread").valueWithheld).toBe(true);
    expect(row(nodes, "Unread").valueWithheld).toBe(true);
    expect(JSON.stringify(nodes)).not.toContain("Jane");
  });

  it("withholds a row the walk never saw, which the page added since", async () => {
    // As for a frame in the page's renderer, read after the session's walk:
    // nothing says what a host the walk missed holds.
    const late = host("Late", below(input({ type: "password" }, "pw"), {}));
    const seen = host("Seen", input({}, "Jane"));
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2", "3")),
      axNode(idOf, late.el, "2", "textbox", {
        ...under("1"),
        name: labelled("Late"),
      }),
      ...hostRows(idOf, "3", "1", seen, "Seen", { value: { value: "Jane" } }),
    ];
    const { nodes } = await readNativeTree(
      overJsdom(ax, { unwalked: late.el }).t,
    );
    expect(row(nodes, "Late").valueWithheld).toBe(true);
    expect(row(nodes, "Seen").valueWithheld).toBe(false);
    expect(inside(nodes, "Seen").value).toBe("Jane");
  });

  it("keeps the name of a host labelled by its own content withheld", async () => {
    // <x-field aria-labelledby=itself>: Chromium names it after what it
    // holds, the card field's number included. The card field withholds
    // that name; the host, withheld for the card field, is no field of its
    // own to pass its own label by.
    const card = host("", input({ autocomplete: "cc-number" }, CARD));
    card.el.removeAttribute("aria-label");
    card.el.id = "card-host";
    card.el.setAttribute("aria-labelledby", "card-host");
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2")),
      axNode(idOf, card.el, "2", "textbox", {
        ...under("1"),
        ...labelledBy(CARD, idOf(card.el)),
        ...kids("2f"),
      }),
      axNode(idOf, card.field, "2f", "textbox", {
        ...under("2"),
        value: { value: CARD },
      }),
    ];
    const { nodes } = await readNativeTree(overJsdom(ax).t);
    expect(row(nodes, "[redacted]").valueWithheld).toBe(true);
    expect(JSON.stringify(nodes)).not.toContain(CARD);
  });

  it("keeps the name a field in a host has from a label beside it", async () => {
    // <span id=caption>Card number</span><input aria-labelledby=caption>,
    // both in the host's root: the label holds no field, so the field keeps
    // its name, though the host around both is withheld.
    const card = host(
      "Card",
      input({ autocomplete: "cc-number", "aria-labelledby": "caption" }, CARD),
    );
    const caption = document.createElement("span");
    caption.id = "caption";
    caption.textContent = "Card number";
    card.root.insertBefore(caption, card.field);
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2")),
      axNode(idOf, card.el, "2", "textbox", {
        ...under("1"),
        name: labelled("Card"),
        ...kids("2c", "2f"),
      }),
      axNode(idOf, caption, "2c", "generic", { ...under("2") }),
      axNode(idOf, card.field, "2f", "textbox", {
        ...under("2"),
        ...labelledBy("Card number", idOf(caption)),
        value: { value: CARD },
      }),
    ];
    const { nodes } = await readNativeTree(overJsdom(ax).t);
    expect(row(nodes, "Card").valueWithheld).toBe(true);
    expect(row(nodes, "Card number").value).toBe("[redacted]");
  });

  it("withholds a host in a frame by the frame's own fields, and nothing outside it", async () => {
    // A textbox around an <iframe> in the page's renderer. The frame is read
    // in this session, through the session's walk, as a document of its own:
    // its password doesn't withhold the textbox around it, while its own host
    // around a password below a hidden wrapper is withheld, and an ordinary
    // one is not.
    const outer = document.createElement("div");
    outer.setAttribute("role", "textbox");
    const frame = document.createElement("iframe");
    outer.appendChild(frame);
    document.body.appendChild(outer);
    const framed = frame.contentDocument!;
    const password = framed.createElement("input");
    password.setAttribute("type", "password");
    framed.body.appendChild(password);
    const field = (type?: string) => {
      const el = framed.createElement("input");
      if (type) el.setAttribute("type", type);
      el.value = "pw";
      return below(el, { "aria-hidden": "true" });
    };
    const secret = host("In the frame", field("password"), framed);
    const plain = host("Plain in the frame", field(), framed);
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2")),
      axNode(idOf, outer, "2", "textbox", {
        ...under("1"),
        name: labelled("Framed"),
        ...kids("3"),
      }),
      axNode(idOf, frame, "3", "Iframe", under("2")),
    ];
    const frameAx: AX = (idOf) => [
      axNode(idOf, framed, "10", "RootWebArea", kids("11", "12")),
      axNode(idOf, secret.el, "11", "textbox", {
        ...under("10"),
        name: labelled("In the frame"),
      }),
      axNode(idOf, plain.el, "12", "textbox", {
        ...under("10"),
        name: labelled("Plain in the frame"),
      }),
    ];
    const { nodes } = await readNativeTree(
      overJsdom(ax, {
        frames: new Map([["SAME", { owner: frame, ax: frameAx }]]),
      }).t,
    );
    expect(row(nodes, "Framed").valueWithheld).toBe(false);
    expect(row(nodes, "In the frame").valueWithheld).toBe(true);
    expect(row(nodes, "Plain in the frame").valueWithheld).toBe(false);
  });

  it("keeps each host to its own rows when the document can't be walked", async () => {
    // With no walk, a field with a row of its own is still read. An ignored
    // node beside it (a decorative icon) withholds nothing, and nor does a
    // box of text: with no walk, any may be a control's inner box, so it
    // withholds the names around it, never the rows above it.
    const ax = page();
    const decorated = host("Decorated", input({}, "Jane"));
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    const hint = document.createElement("div");
    hint.textContent = "3 of 20";
    decorated.root.append(icon, hint);
    const withDecorated: AX = (idOf) => {
      const nodes = ax(idOf);
      nodes[0]!.childIds = [...nodes[0]!.childIds!, "n8"];
      return [
        ...nodes,
        axNode(idOf, decorated.el, "8", "textbox", {
          ...under("1"),
          name: labelled("Decorated"),
          ...kids("8f", "8i", "8h"),
        }),
        axNode(idOf, decorated.field, "8f", "textbox", {
          ...under("8"),
          value: { value: "Jane" },
        }),
        axNode(idOf, icon, "8i", "none", { ...under("8"), ignored: true }),
        axNode(idOf, hint, "8h", "generic", { ...under("8"), ...kids("8t") }),
        axNode(idOf, hint.firstChild!, "8t", "StaticText", {
          ...under("8h"),
          name: { value: "3 of 20" },
        }),
      ];
    };
    const { nodes } = await readNativeTree(
      overJsdom(withDecorated, { listable: false }).t,
    );
    expect(row(nodes, "Password").valueWithheld).toBe(true);
    for (const name of ["Name", "Decorated"]) {
      expect(row(nodes, name).valueWithheld, name).toBe(false);
      expect(inside(nodes, name).value, name).toBe("Jane");
    }
    expect(row(nodes, "Email").value).toBe("ada@example.com");
  });

  it("reads the document again on each read", async () => {
    // The walk belongs to one read: a field made sensitive since the last
    // one counts on the next.
    const later = host("Later", input({ "aria-hidden": "true" }, "pw"));
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2")),
      ...hostRows(idOf, "2", "1", later, "Later", hidden),
    ];
    const { t } = overJsdom(ax);
    expect(row((await readNativeTree(t)).nodes, "Later").valueWithheld).toBe(
      false,
    );
    later.field.setAttribute("type", "password");
    expect(row((await readNativeTree(t)).nodes, "Later").valueWithheld).toBe(
      true,
    );
  });

  it("leaves a field above its own parts to its own read", async () => {
    // A date input's spinbuttons sit in its user-agent root. A part whose
    // read failed says nothing about anything the field sits in, and the
    // field above it is classified by its own read.
    const date = input({ type: "date", "aria-label": "Due" }, "2026-10-18");
    document.body.appendChild(date);
    const month = document.createElement("div");
    const ax: AX = (idOf) => [
      axNode(idOf, document, "1", "RootWebArea", kids("2")),
      axNode(idOf, date, "2", "Date", {
        ...under("1"),
        name: labelled("Due"),
        value: { value: "2026-10-18" },
        ...kids("3"),
      }),
      axNode(idOf, month, "3", "spinbutton", {
        ...under("2"),
        name: labelled("Month"),
        value: { value: 10 },
      }),
    ];
    const { nodes } = await readNativeTree(
      overJsdom(ax, {
        userAgent: new Map([[date, month]]),
        unresolvable: month,
      }).t,
    );
    const due = findNative(nodes, "html-input-date", "Due")!;
    expect(due.valueWithheld).toBe(false);
    expect(due.value).toBe("2026-10-18");
  });

  describe("a control that lends a field's value through its label", () => {
    const CODE = "482913";
    /**
     * `<label for="c">Code <input autocomplete="one-time-code"
     * value="482913"></label><input type="checkbox" id="c"><button
     * aria-labelledby="c">Toggle</button><button
     * aria-describedby="c">Go</button>`, as Chromium 151 sends it: each
     * button reads the checkbox's label, and the code in it. `hidden` hides
     * the checkbox, which leaves it an ignored node with no trace; `inLabel`
     * false moves the field out of the label.
     */
    function labelPage({ hidden = false, inLabel = true } = {}): AX {
      const label = document.createElement("label");
      label.htmlFor = "c";
      label.append("Code ");
      const field = input({ autocomplete: "one-time-code" }, CODE);
      if (inLabel) label.appendChild(field);
      else document.body.appendChild(field);
      const checkbox = input({ type: "checkbox", id: "c" });
      if (hidden) checkbox.hidden = true;
      const toggle = document.createElement("button");
      toggle.setAttribute("aria-labelledby", "c");
      const go = document.createElement("button");
      go.setAttribute("aria-describedby", "c");
      document.body.prepend(label);
      document.body.append(checkbox, toggle, go);
      const read = inLabel ? `Code ${CODE}` : "Code";
      const related = (
        name: string,
        target: Node,
        idOf: (n: Node) => number,
      ) => ({
        name,
        value: { relatedNodes: [{ backendDOMNodeId: idOf(target) }] },
      });
      return (idOf) => [
        axNode(
          idOf,
          document,
          "1",
          "RootWebArea",
          kids("2", "4", "5", "6", "7"),
        ),
        axNode(idOf, label, "2", "LabelText", {
          ...under("1"),
          ...kids("3", ...(inLabel ? ["4"] : [])),
        }),
        axNode(idOf, label.firstChild!, "3", "StaticText", {
          ...under("2"),
          name: { value: "Code" },
        }),
        axNode(idOf, field, "4", "textbox", {
          ...under(inLabel ? "2" : "1"),
          value: { value: CODE },
        }),
        hidden
          ? axNode(idOf, checkbox, "5", "none", {
              ...under("1"),
              ignored: true,
            })
          : axNode(idOf, checkbox, "5", "checkbox", {
              ...under("1"),
              name: {
                value: read,
                sources: [
                  {
                    type: "relatedElement",
                    nativeSource: "labelfor",
                    value: { value: read },
                    nativeSourceValue: {
                      relatedNodes: [{ backendDOMNodeId: idOf(label) }],
                    },
                  },
                ],
              },
              properties: [related("labelledby", label, idOf)],
            }),
        axNode(idOf, toggle, "6", "button", {
          ...under("1"),
          ...labelledBy(read, idOf(checkbox)),
        }),
        axNode(idOf, go, "7", "button", {
          ...under("1"),
          name: {
            value: "Go",
            sources: [{ type: "contents", value: { value: "Go" } }],
          },
          description: { value: read },
          properties: [related("describedby", checkbox, idOf)],
        }),
      ];
    }
    const buttons = (nodes: EnrichedNativeNode[]) =>
      nodes.filter((n) => n.role === "button");

    it("withholds what reads the checkbox: the code is in its label", async () => {
      for (const hidden of [false, true]) {
        document.body.innerHTML = "";
        const { nodes } = await readNativeTree(
          overJsdom(labelPage({ hidden })).t,
        );
        const [toggle, go] = buttons(nodes);
        expect(toggle?.name, `hidden: ${hidden}`).toBe("[redacted]");
        expect(go?.name).toBe("Go");
        expect(go?.description).toBe("");
        expect(JSON.stringify(nodes)).not.toContain(CODE);
      }
    });

    it("keeps what reads a hidden checkbox whose label holds no value, by the walk's word", async () => {
      const { nodes } = await readNativeTree(
        overJsdom(labelPage({ hidden: true, inLabel: false })).t,
      );
      const [toggle, go] = buttons(nodes);
      expect(toggle?.name).toBe("Code");
      expect(go?.description).toBe("Code");
    });

    it("withholds what reads a hidden checkbox when the document can't be walked", async () => {
      // Nothing then says what labels it, so a reference to it fails closed.
      const { nodes } = await readNativeTree(
        overJsdom(labelPage({ hidden: true, inLabel: false }), {
          listable: false,
        }).t,
      );
      expect(buttons(nodes)[0]?.name).toBe("[redacted]");
    });
  });
});

describe("withholdAboveWithheld", () => {
  // 1 > 2 > 3 > 4, and 1 > 5; backend ids 101–105. Rows 1, 2, 4 and 5 were
  // read, and 3 wasn't (a `<div>`).
  const parents: Record<number, number | undefined> = {
    2: 1,
    3: 2,
    4: 3,
    5: 1,
  };
  const nodes = [1, 2, 3, 4, 5].map((n): RawAXNameNode => ({
    nodeId: `n${n}`,
    backendDOMNodeId: 100 + n,
    ...(parents[n] ? { parentId: `n${parents[n]}` } : {}),
  }));
  const index = indexNativeAX(nodes);
  const rawById = new Map(
    nodes.map((n) => [`ax-dom-${n.backendDOMNodeId}`, n]),
  );
  const verdicts = (leaf: PageFieldRead) =>
    new Map<string, PageFieldRead>([
      ["ax-dom-101", { classified: true }],
      ["ax-dom-102", { classified: true, valuetext: "Loud" }],
      ["ax-dom-104", leaf],
      ["ax-dom-105", { classified: true }],
    ]);
  const walked = {
    seen: new Set([101, 102, 103, 104, 105]),
    holdsSensitive: new Set<number>(),
  };

  it("withholds every read above a field, past nodes that weren't read", () => {
    const leaf = { classified: true, sensitive: true, redacted: true };
    const above = verdicts(leaf);
    expect(
      withholdAboveWithheld(above, rawById, index, new Set(["n4"]), walked),
    ).toEqual(["ax-dom-101", "ax-dom-102"]);
    // Each read's own verdict is as it was.
    expect(above).toEqual(verdicts(leaf));
  });

  it("withholds nothing below a field, or beside one", () => {
    expect(
      withholdAboveWithheld(
        verdicts({ classified: true }),
        rawById,
        index,
        new Set(["n2"]),
        walked,
      ),
    ).toEqual(["ax-dom-101"]);
  });

  it("climbs from every field", () => {
    expect(
      withholdAboveWithheld(
        verdicts({ classified: true }),
        rawById,
        index,
        new Set(["n5", "n4"]),
        walked,
      ),
    ).toEqual(["ax-dom-101", "ax-dom-102"]);
  });

  it("withholds a read whose element the document says holds a field", () => {
    expect(
      withholdAboveWithheld(
        verdicts({ classified: true }),
        rawById,
        index,
        new Set(),
        { ...walked, holdsSensitive: new Set([102]) },
      ),
    ).toEqual(["ax-dom-102"]);
  });

  it("withholds a read whose element the walk never saw, but only with a walk", () => {
    const unseen = { ...walked, seen: new Set([101, 102, 103, 104]) };
    expect(
      withholdAboveWithheld(
        verdicts({ classified: true }),
        rawById,
        index,
        new Set(),
        unseen,
      ),
    ).toEqual(["ax-dom-105"]);
    expect(
      withholdAboveWithheld(
        verdicts({ classified: true }),
        rawById,
        index,
        new Set(),
        undefined,
      ),
    ).toEqual([]);
  });

  it("changes nothing with no field", () => {
    expect(
      withholdAboveWithheld(
        verdicts({ classified: true }),
        rawById,
        index,
        new Set(),
        walked,
      ),
    ).toEqual([]);
  });
});

describe("withheldFields", () => {
  const nodes = [1, 2, 3, 4, 5].map((n): RawAXNameNode => ({
    nodeId: `n${n}`,
    backendDOMNodeId: 100 + n,
  }));
  const rawById = new Map(
    nodes.map((n) => [`ax-dom-${n.backendDOMNodeId}`, n]),
  );
  // 1 is withheld, 2 is withheld but a part of 1's field (in its user-agent
  // root), and 3 is classified as not sensitive.
  const verdicts = new Map<string, PageFieldRead>([
    ["ax-dom-101", { classified: true, sensitive: true }],
    ["ax-dom-102", {}],
    ["ax-dom-103", { classified: true }],
  ]);
  // What stands in for a control the walk names, one drawing a password's
  // mask, and a box of text the walk can't name.
  const standIns = [
    { host: 104, nodeIds: ["n9"], masked: false },
    { host: undefined, nodeIds: ["n8"], masked: true },
    { host: undefined, nodeIds: ["n7"], masked: false },
  ];

  it("takes each withheld read but a part of a field, each stand-in for a control or a mask, and each field the walk says is sensitive", () => {
    const internals = {
      hosts: new Map([[102, 101]]),
      sensitive: new Set([105]),
    };
    expect([
      ...withheldFields(verdicts, rawById, standIns, nodes, internals),
    ]).toEqual(["n1", "n9", "n8", "n5"]);
  });

  it("takes the reads and the stand-ins it can, with no walk", () => {
    expect([
      ...withheldFields(verdicts, rawById, standIns, nodes, undefined),
    ]).toEqual(["n1", "n2", "n9", "n8"]);
  });
});

describe("readNativeTree's file input", () => {
  const input = (
    id: string,
    name: string,
    step: Record<string, string>,
  ): RawNativeAXNode =>
    ({
      nodeId: id,
      backendDOMNodeId: Number(id),
      role: { value: "button" },
      name: {
        value: name,
        sources: [{ ...step, value: { type: "computedString", value: name } }],
      },
    }) as RawNativeAXNode;
  const raw: RawNativeAXNode[] = [
    {
      nodeId: "1",
      backendDOMNodeId: 1,
      role: { value: "RootWebArea" },
      childIds: ["2", "3"],
    },
    input("2", "Choose File", { type: "contents", attribute: "value" }),
    input("3", "Upload CV", { type: "attribute", attribute: "aria-label" }),
  ];

  it("reads the browser's own button text as no name, and keeps a page's", async () => {
    const t = new FakeTransport((method) =>
      method === "Accessibility.getFullAXTree" ? { nodes: raw } : {},
    );
    const res = await readNativeTree(t);
    expect(findNative(res.nodes, "button", "Upload CV")).toBeDefined();
    expect(findNative(res.nodes, "button", "Choose File")).toBeUndefined();
    const names = new Set(
      res.nodes.filter((n) => n.role === "button").map((n) => n.name),
    );
    expect(names).toEqual(new Set(["", "Upload CV"]));
  });
});

describe("readNativeTree's keys CDP never sends, from the DOM walk", () => {
  const html = (...children: CdpDomNode[]): CdpDomNode => ({
    nodeType: 9,
    backendNodeId: 1,
    children: [
      {
        nodeType: 1,
        backendNodeId: 3,
        localName: "html",
        children: [
          { nodeType: 1, backendNodeId: 4, localName: "body", children },
        ],
      },
    ],
  });
  const element = (
    backendNodeId: number,
    localName: string,
    attributes: string[],
  ): CdpDomNode => ({ nodeType: 1, backendNodeId, localName, attributes });

  const read = async (raw: RawNativeAXNode[], root: CdpDomNode) => {
    const t = new FakeTransport((method) => {
      if (method === "Accessibility.getFullAXTree") return { nodes: raw };
      if (method === "DOM.getDocument") return { root };
      return {};
    });
    return (await readNativeTree(t)).nodes;
  };
  const rootWith = (...rows: RawNativeAXNode[]): RawNativeAXNode[] => [
    {
      nodeId: "1",
      backendDOMNodeId: 5,
      role: { value: "RootWebArea" },
      childIds: rows.map((r) => r.nodeId),
    },
    ...rows.map((r) => ({ ...r, parentId: "1" })),
  ];

  it.each([
    ["page", "page"],
    ["PAGE", "page"],
    ["garbage", true],
    ["false", false],
    ["true", true],
    ["", undefined],
  ])("gives aria-current=%j the state %j", async (value, expected) => {
    const nodes = await read(
      rootWith({
        nodeId: "2",
        backendDOMNodeId: 20,
        role: { value: "link" },
        name: { value: "Home" },
      }),
      html(element(20, "a", ["href", "/", "aria-current", value])),
    );
    expect(findNative(nodes, "link", "Home")?.states["current"]).toBe(expected);
  });

  it("reads sort, position, index, count and placeholder against the printed role", async () => {
    const nodes = await read(
      rootWith(
        {
          nodeId: "2",
          backendDOMNodeId: 20,
          role: { value: "columnheader" },
          name: { value: "Name" },
        },
        {
          nodeId: "3",
          backendDOMNodeId: 30,
          role: { value: "listitem" },
          name: { value: "Seven" },
        },
        {
          nodeId: "4",
          backendDOMNodeId: 40,
          role: { value: "grid" },
          name: { value: "Data" },
        },
        {
          nodeId: "5",
          backendDOMNodeId: 50,
          role: { value: "cell" },
          name: { value: "Cell" },
        },
      ),
      html(
        element(20, "th", ["aria-sort", "ascending"]),
        element(30, "li", ["aria-posinset", "7", "aria-setsize", "20"]),
        element(40, "div", ["aria-colcount", "10", "aria-rowcount", "-1"]),
        // A header Chromium reads as a plain cell has no sort.
        element(50, "th", ["aria-sort", "ascending", "aria-colindex", "2"]),
      ),
    );
    expect(findNative(nodes, "columnheader", "Name")?.properties).toEqual({
      sort: "ascending",
    });
    expect(findNative(nodes, "listitem", "Seven")?.properties).toMatchObject({
      posinset: "7",
      setsize: "20",
    });
    expect(findNative(nodes, "grid", "Data")?.properties).toMatchObject({
      colcount: "10",
      rowcount: "-1",
    });
    expect(findNative(nodes, "cell", "Cell")?.properties).toEqual({
      colindex: "2",
    });
  });

  it("reads a field's placeholder into properties", async () => {
    const nodes = await read(
      rootWith({
        nodeId: "2",
        backendDOMNodeId: 20,
        role: { value: "textbox" },
        name: { value: "Search" },
      }),
      html(element(20, "input", ["type", "text", "placeholder", "html ph"])),
    );
    expect(findNative(nodes, "textbox", "Search")?.properties).toEqual({
      placeholder: "html ph",
    });
  });

  it("withholds a sensitive popup's option marked only by aria-current", async () => {
    const raw = [
      {
        nodeId: "1",
        backendDOMNodeId: 5,
        role: { value: "RootWebArea" },
        childIds: ["2"],
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 10,
        role: { value: "combobox" },
        name: { value: "Expiry" },
        childIds: ["3"],
        properties: [
          {
            name: "controls",
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 50 }],
            },
          },
        ],
      },
      {
        nodeId: "3",
        parentId: "2",
        backendDOMNodeId: 50,
        role: { value: "listbox" },
        childIds: ["4"],
      },
      {
        nodeId: "4",
        parentId: "3",
        backendDOMNodeId: 60,
        role: { value: "option" },
        name: { value: "May" },
      },
    ];
    const tree = (autocomplete: string) =>
      html(
        element(10, "input", [
          "autocomplete",
          autocomplete,
          "aria-controls",
          "l",
        ]),
        {
          ...element(50, "div", ["id", "l", "role", "listbox"]),
          children: [
            element(60, "div", ["role", "option", "aria-current", "true"]),
          ],
        },
      );
    const read2 = async (autocomplete: string) => {
      const t = new FakeTransport((method, params) => {
        if (method === "Accessibility.getFullAXTree") return { nodes: raw };
        if (method === "DOM.getDocument") return { root: tree(autocomplete) };
        if (method === "DOM.resolveNode") {
          const id = (params as { backendNodeId: number }).backendNodeId;
          return { object: { objectId: `obj-${id}` } };
        }
        if (method === "Runtime.callFunctionOn") {
          const { objectId } = params as { objectId: string };
          return {
            result: {
              value:
                objectId === "obj-10" && autocomplete === "cc-exp"
                  ? { classified: true, sensitive: true, redacted: true }
                  : { classified: true },
            },
          };
        }
        return {};
      });
      return findNative((await readNativeTree(t)).nodes, "option")?.states;
    };
    expect(await read2("cc-exp")).not.toHaveProperty("current");
    expect(await read2("off")).toHaveProperty("current", true);
  });
});
