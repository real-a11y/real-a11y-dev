// `matchNativeRoot` against a scripted CDP session: the answers are the
// ones Chromium 159 gives (node id 0 for no match, "DOM Error while querying"
// for a selector it can't parse).

import { describe, expect, it } from "vitest";

import type { DomNode } from "./dom-document.js";
import {
  domNodesWithin,
  isDocumentRoot,
  matchNativeRoot,
  NativeRootError,
} from "./native-root.js";

type Client = Parameters<typeof matchNativeRoot>[0];

/** A session that answers each CDP method from `answers`, and records what
 *  it was sent. An answer that is an `Error` rejects. */
function session(answers: Record<string, unknown>) {
  const sent: [string, unknown][] = [];
  const client = {
    send: (method: string, params?: unknown) => {
      sent.push([method, params]);
      const answer = answers[method];
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
  } as unknown as Client;
  return { client, sent };
}

const element = (backendNodeId: number, localName: string) => ({
  node: { backendNodeId, localName, nodeName: localName.toUpperCase() },
});

/**
 * The walked document:
 *
 *     <html><body>
 *       <div id="wrap">                          7
 *         <button>::before</button>              8, 9
 *         <x-card> #shadow-root <span> </x-card> 10, 11, 12
 *         <iframe> #document <p> </iframe>       13, 14, 15
 *       </div>
 *       <main></main>                            3
 *     </body></html>
 */
const DOCUMENT: DomNode = {
  nodeId: 1,
  backendNodeId: 1,
  children: [
    {
      backendNodeId: 2,
      nodeName: "HTML",
      children: [
        {
          backendNodeId: 21,
          nodeName: "BODY",
          children: [
            {
              backendNodeId: 7,
              nodeName: "DIV",
              children: [
                {
                  backendNodeId: 8,
                  nodeName: "BUTTON",
                  pseudoElements: [{ backendNodeId: 9 }],
                },
                {
                  backendNodeId: 10,
                  nodeName: "X-CARD",
                  shadowRoots: [
                    {
                      backendNodeId: 11,
                      children: [{ backendNodeId: 12, nodeName: "SPAN" }],
                    },
                  ],
                },
                {
                  backendNodeId: 13,
                  nodeName: "IFRAME",
                  contentDocument: {
                    backendNodeId: 14,
                    children: [{ backendNodeId: 15, nodeName: "P" }],
                  },
                },
              ],
            },
            { backendNodeId: 3, nodeName: "MAIN" },
          ],
        },
      ],
    },
  ],
};

describe("matchNativeRoot", () => {
  it("resolves a selector to the element's backend node id, from a document the session knows", async () => {
    const { client, sent } = session({
      "DOM.querySelector": { nodeId: 12 },
      "DOM.describeNode": element(7, "div"),
    });
    await expect(matchNativeRoot(client, "#wrap", 1)).resolves.toEqual({
      backendNodeId: 7,
      wholeDocument: false,
    });
    expect(sent).toEqual([
      ["DOM.querySelector", { nodeId: 1, selector: "#wrap" }],
      ["DOM.describeNode", { nodeId: 12 }],
    ]);
  });

  it("asks for the document when it is given none", async () => {
    const { client, sent } = session({
      "DOM.getDocument": { root: { nodeId: 5 } },
      "DOM.querySelector": { nodeId: 9 },
      "DOM.describeNode": element(3, "main"),
    });
    await expect(matchNativeRoot(client, "main")).resolves.toEqual({
      backendNodeId: 3,
      wholeDocument: false,
    });
    expect(sent[0]).toEqual(["DOM.getDocument", { depth: 0 }]);
    expect(sent[1]).toEqual([
      "DOM.querySelector",
      { nodeId: 5, selector: "main" },
    ]);
  });

  it.each(["body", "html"])(
    "marks <%s> as the whole document: nothing to cut at",
    async (tag) => {
      const { client } = session({
        "DOM.querySelector": { nodeId: 4 },
        "DOM.describeNode": element(21, tag),
      });
      await expect(matchNativeRoot(client, tag, 1)).resolves.toEqual({
        backendNodeId: 21,
        wholeDocument: true,
      });
    },
  );

  it("refuses a selector that matches nothing, naming it", async () => {
    const { client, sent } = session({ "DOM.querySelector": { nodeId: 0 } });
    const error = await matchNativeRoot(client, "#nope", 1).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(NativeRootError);
    expect(error).toMatchObject({
      reason: "no-match",
      selector: "#nope",
      message: 'rootSelector "#nope" matched no element on the page.',
    });
    // Nothing is described, so nothing can be cut at.
    expect(sent.map(([method]) => method)).toEqual(["DOM.querySelector"]);
  });

  it("refuses a selector Chromium can't parse", async () => {
    const { client } = session({
      "DOM.querySelector": new Error(
        "cdpSession.send: Protocol error (DOM.querySelector): DOM Error while querying",
      ),
    });
    const error = await matchNativeRoot(client, "!!bad", 1).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(NativeRootError);
    expect(error).toMatchObject({
      reason: "invalid",
      selector: "!!bad",
      message: 'Invalid rootSelector: "!!bad".',
    });
  });

  it("passes any other failure through as it is", async () => {
    // The document was replaced between the walk and the query.
    const gone = new Error(
      "Protocol error (DOM.querySelector): Could not find node with given id",
    );
    const { client } = session({ "DOM.querySelector": gone });
    await expect(matchNativeRoot(client, "main", 1)).rejects.toBe(gone);
  });
});

describe("NativeRootError", () => {
  it("says the page is still changing when the element was replaced mid-read", () => {
    expect(new NativeRootError("changed", "main")).toMatchObject({
      name: "NativeRootError",
      reason: "changed",
      selector: "main",
      message:
        'rootSelector "main" named a different element by the end of the read: the page is still changing.',
    });
  });
});

describe("isDocumentRoot", () => {
  const page: Parameters<typeof isDocumentRoot>[0] = {
    nodeId: 1,
    backendNodeId: 1,
    nodeType: 9,
    children: [
      { backendNodeId: 2, nodeType: 10, nodeName: "html" },
      {
        backendNodeId: 3,
        nodeType: 1,
        nodeName: "HTML",
        children: [
          { backendNodeId: 4, nodeType: 1, nodeName: "HEAD" },
          {
            backendNodeId: 5,
            nodeType: 1,
            nodeName: "BODY",
            children: [{ backendNodeId: 6, nodeType: 1, nodeName: "BODY" }],
          },
          { backendNodeId: 7, nodeType: 1, nodeName: "BODY" },
        ],
      },
    ],
  };

  it("is the document's own <html> and its first <body>", () => {
    expect(isDocumentRoot(page, 3)).toBe(true);
    expect(isDocumentRoot(page, 5)).toBe(true);
  });

  it("is not a <body> the page made somewhere else", () => {
    expect(isDocumentRoot(page, 6)).toBe(false);
    expect(isDocumentRoot(page, 7)).toBe(false);
  });

  it("goes by the tag when the walk recorded no <html>", () => {
    expect(isDocumentRoot({ nodeId: 1, nodeType: 9 }, 5)).toBe(true);
  });
});

describe("domNodesWithin", () => {
  const sorted = (ids: ReadonlySet<number>) => [...ids].sort((a, b) => a - b);

  it("holds the element's children, its shadow roots' and its pseudo-elements, not a frame's document", () => {
    expect(sorted(domNodesWithin(DOCUMENT, 7))).toEqual([8, 9, 10, 11, 12, 13]);
  });

  it("is empty for an element with nothing inside, and for one the walk never recorded", () => {
    expect(sorted(domNodesWithin(DOCUMENT, 3))).toEqual([]);
    expect(sorted(domNodesWithin(DOCUMENT, 404))).toEqual([]);
  });

  it("never names the element itself", () => {
    expect(domNodesWithin(DOCUMENT, 10).has(10)).toBe(false);
  });
});
