// `resolveNativeRoot` against a scripted CDP session: the answers are the
// ones Chromium 159 gives (node id 0 for no match, "DOM Error while querying"
// for a selector it can't parse).

import { describe, expect, it } from "vitest";

import type { DomNode } from "./dom-document.js";
import { NativeRootError, resolveNativeRoot } from "./native-root.js";

type Client = Parameters<typeof resolveNativeRoot>[0];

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

describe("resolveNativeRoot", () => {
  it("resolves a selector to the element's backend node id, from the walked document", async () => {
    const { client, sent } = session({
      "DOM.querySelector": { nodeId: 12 },
      "DOM.describeNode": element(7, "div"),
    });
    await expect(
      resolveNativeRoot(client, DOCUMENT, "#wrap"),
    ).resolves.toMatchObject({ backendNodeId: 7, selector: "#wrap" });
    expect(sent).toEqual([
      ["DOM.querySelector", { nodeId: 1, selector: "#wrap" }],
      ["DOM.describeNode", { nodeId: 12 }],
    ]);
  });

  it("records what the element holds in the DOM: its shadow roots and pseudo-elements, not a frame's document", async () => {
    const { client } = session({
      "DOM.querySelector": { nodeId: 12 },
      "DOM.describeNode": element(7, "div"),
    });
    const root = await resolveNativeRoot(client, DOCUMENT, "#wrap");
    expect([...(root?.within ?? [])].sort((a, b) => a - b)).toEqual([
      8, 9, 10, 11, 12, 13,
    ]);
  });

  it("an element with nothing inside, or one the walk never recorded, holds nothing", async () => {
    for (const backendNodeId of [3, 404]) {
      const { client } = session({
        "DOM.querySelector": { nodeId: 12 },
        "DOM.describeNode": element(backendNodeId, "main"),
      });
      const root = await resolveNativeRoot(client, DOCUMENT, "main");
      expect(root).toEqual({
        backendNodeId,
        selector: "main",
        within: new Set(),
      });
    }
  });

  it("asks for the document when the walk gave no node id", async () => {
    const { client, sent } = session({
      "DOM.getDocument": { root: { nodeId: 5 } },
      "DOM.querySelector": { nodeId: 9 },
      "DOM.describeNode": element(3, "main"),
    });
    const { nodeId: _nodeId, ...recorded } = DOCUMENT;
    await expect(
      resolveNativeRoot(client, recorded, "main"),
    ).resolves.toMatchObject({ backendNodeId: 3, selector: "main" });
    expect(sent[0]).toEqual(["DOM.getDocument", { depth: 0 }]);
    expect(sent[1]).toEqual([
      "DOM.querySelector",
      { nodeId: 5, selector: "main" },
    ]);
  });

  it.each(["body", "html"])(
    "treats <%s> as the whole document: nothing to cut at",
    async (tag) => {
      const { client } = session({
        "DOM.querySelector": { nodeId: 4 },
        "DOM.describeNode": element(21, tag),
      });
      await expect(
        resolveNativeRoot(client, DOCUMENT, tag),
      ).resolves.toBeUndefined();
    },
  );

  it("refuses a selector that matches nothing, naming it", async () => {
    const { client, sent } = session({ "DOM.querySelector": { nodeId: 0 } });
    const error = await resolveNativeRoot(client, DOCUMENT, "#nope").catch(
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
    const error = await resolveNativeRoot(client, DOCUMENT, "!!bad").catch(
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
    await expect(resolveNativeRoot(client, DOCUMENT, "main")).rejects.toBe(
      gone,
    );
  });
});
