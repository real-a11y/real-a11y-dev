/**
 * The walks refused for holding part of a withheld choice, through a real
 * client and server over an in-memory transport: what the page is asked, when
 * it isn't, and what a refusal says. Which walks those are is core's
 * (`choice-part.test.ts`); `e2e/withheld-choice.e2e.test.ts` asks Chromium.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { A11ySession, SnapshotOptions } from "@real-a11y-dev/browser";
import { describe, it, expect } from "vitest";

import { buildServer } from "./server.js";

/** A page that says what `part` says, and walks to one stop. */
class PartSession {
  asked: { root: string; options: unknown }[] = [];
  walks: string[] = [];
  /** What the in-page check answers, or throws. */
  part: unknown = null;
  stops = 'button "Pay"';
  /** Whether a recording can say which element it is bound to. A session
   *  written before `callAtRoot` can't, and is asked by its selector. */
  rooted = false;
  /** What the check answers for that element; `undefined` for a recording
   *  bound to none any more. */
  atRoot: unknown;
  askedAtRoot: unknown[] = [];
  /** What ended the recording already. */
  ended: string | null = null;
  /** The page's recorder said the root holds part of a withheld choice. */
  sawPart = false;
  /** What each `startTimeline` was asked for. */
  started: unknown[] = [];
  /** Runs as the recording stops, as the page's last block settles then. */
  onStop = () => {};
  private url: string | undefined;

  async open(url: string) {
    this.url = url;
    return { title: "Pay", url };
  }
  currentUrl() {
    return this.url;
  }
  async close() {
    this.url = undefined;
  }
  async call<T>(fn: string, root: string, args: unknown[] = []) {
    if (fn !== "withheldChoicePart") {
      this.walks.push(fn);
      return this.stops as T;
    }
    this.asked.push({ root, options: args[0] });
    if (this.part instanceof Error) throw this.part;
    return this.part as T;
  }
  async snapshot(_root: string, { exclude = [] }: SnapshotOptions = {}) {
    this.walks.push("snapshot");
    return {
      findings: [],
      tree: "",
      outline: "",
      tabOrder: this.stops,
      exclude: exclude.map((selector) => ({ selector, elements: 1 })),
    };
  }
  async startTimeline(options?: unknown) {
    this.walks.push("startTimeline");
    this.started.push(options);
    return {
      events: () => [],
      ended: () => this.ended,
      sawPart: () => this.sawPart,
      stop: async () => {
        this.onStop();
        return { events: [], end: this.ended ?? "stopped" };
      },
      ...(this.rooted
        ? {
            callAtRoot: async (fn: string, args: unknown[] = []) => {
              this.askedAtRoot.push([fn, ...args]);
              if (this.atRoot instanceof Error) throw this.atRoot;
              return this.atRoot;
            },
          }
        : {}),
    };
  }
}

async function connect(session: PartSession, redactInput = false) {
  const server = buildServer(session as unknown as A11ySession, {
    redactInput,
  });
  const client = new Client({ name: "test", version: "0.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    return {
      isError: res.isError === true,
      text: res.content.map((c) => c.text).join(""),
    };
  };
  await call("open_page", { url: "https://shop.test/pay" });
  return call;
}

const AT_ROOT =
  'rootSelector "#o2" is part of a choice every read withholds: where the tab stop or the focus is would say what was chosen. Pass an element that holds the whole field, its popup included, or omit rootSelector for the whole page.';

describe("a walk that holds part of a withheld choice", () => {
  it.each([["get_tab_order"], ["start_timeline"]])(
    "is refused by %s before it starts",
    async (tool) => {
      const session = new PartSession();
      session.part = { at: "root" };
      const call = await connect(session);
      expect(await call(tool, { rootSelector: "#o2" })).toEqual({
        isError: true,
        text: AT_ROOT,
      });
      expect(session.walks).toEqual([]);
    },
  );

  it("is refused for the exclude selector that leaves part out", async () => {
    const session = new PartSession();
    session.part = { at: "exclude", selector: "#o2" };
    const call = await connect(session);
    expect(await call("get_tab_order", { exclude: ["#ad", "#o2"] })).toEqual({
      isError: true,
      text: 'exclude "#o2" leaves out part of a choice every read withholds: which tab stop is left would say what was chosen. Leave out the whole field, its popup included, or none of it.',
    });
    expect(session.walks).toEqual([]);
  });

  it("prints the selector it was given, never the page's word for it", async () => {
    const session = new PartSession();
    session.part = { at: "exclude", selector: "#forged" };
    const call = await connect(session);
    const { text } = await call("get_tab_order", { exclude: ["#ad"] });
    expect(text).toBe('Excluded: #ad (1 element)\n\n01. button "Pay"');
  });

  it("is asked about with the mode the server runs in", async () => {
    for (const redactInput of [false, true]) {
      const session = new PartSession();
      const call = await connect(session, redactInput);
      await call("get_tab_order", { rootSelector: "main", exclude: ["#ad"] });
      await call("start_timeline", { rootSelector: "main" });
      expect(session.asked).toEqual([
        { root: "main", options: { exclude: ["#ad"], redactInput } },
        { root: "main", options: { exclude: [], redactInput } },
      ]);
    }
  });

  it("is not asked about for a walk of the whole page", async () => {
    const session = new PartSession();
    const call = await connect(session);
    await call("get_tab_order");
    await call("start_timeline");
    expect(session.asked).toEqual([]);
    expect(session.walks).toEqual(["tabSequenceSnapshot", "startTimeline"]);
  });

  it("answers a root that is no element as the walk does", async () => {
    const session = new PartSession();
    session.part = new Error(
      'page.evaluate: Error: rootSelector "#gone" matched no element on the page.\n    at eval',
    );
    const call = await connect(session);
    for (const tool of ["get_tab_order", "start_timeline"]) {
      const { isError, text } = await call(tool, { rootSelector: "#gone" });
      expect(isError, tool).toBe(true);
      expect(text, tool).toMatch(
        /^rootSelector "#gone" matched no element on the page\. Pass a CSS/,
      );
    }
  });
});

describe("a recording whose root comes to hold part of a withheld choice", () => {
  const DROPPED =
    'The recording is dropped: while it ran, rootSelector "#o2" came to hold part of a choice every read withholds, and where focus went would say what was chosen. Record an element that holds the whole field, its popup included, or omit rootSelector for the whole page.';

  it("is dropped by stop_timeline, and the next one can start", async () => {
    const session = new PartSession();
    const call = await connect(session);
    expect(
      (await call("start_timeline", { rootSelector: "#o2" })).isError,
    ).toBe(false);
    // The popup mounts, or its field links it, once the recording runs.
    session.part = { at: "root" };
    expect(await call("stop_timeline", { events: true })).toEqual({
      isError: true,
      text: DROPPED,
    });
    session.part = null;
    expect(
      (await call("start_timeline", { rootSelector: "#o2" })).isError,
    ).toBe(false);
    expect((await call("stop_timeline")).isError).toBe(false);
  });

  it("is asked about again when it stops, with the mode the server runs in", async () => {
    for (const redactInput of [false, true]) {
      const session = new PartSession();
      const call = await connect(session, redactInput);
      await call("start_timeline", { rootSelector: "main" });
      await call("stop_timeline");
      expect(session.asked).toEqual([
        { root: "main", options: { exclude: [], redactInput } },
        { root: "main", options: { exclude: [], redactInput } },
      ]);
    }
  });

  it("is read as it was when the page can't be asked any more", async () => {
    const session = new PartSession();
    const call = await connect(session);
    await call("start_timeline", { rootSelector: "#o2" });
    session.part = new Error("page.evaluate: Target closed");
    expect((await call("stop_timeline")).isError).toBe(false);
  });

  it("is not asked about for the whole page", async () => {
    const session = new PartSession();
    const call = await connect(session);
    session.rooted = true;
    await call("start_timeline");
    session.part = { at: "root" };
    session.atRoot = { at: "root" };
    expect((await call("stop_timeline")).isError).toBe(false);
    expect(session.asked).toEqual([]);
    expect(session.askedAtRoot).toEqual([]);
  });

  it("is asked about the element it is bound to, not its selector again", async () => {
    const session = new PartSession();
    session.rooted = true;
    const call = await connect(session, true);
    await call("start_timeline", { rootSelector: "#o2" });
    // `#pop[hidden] #o2`: once the popup is open the selector names nothing.
    session.part = new Error('rootSelector "#o2" matched no element.');
    session.atRoot = { at: "root" };
    expect(await call("stop_timeline")).toEqual({
      isError: true,
      text: DROPPED,
    });
    expect(session.askedAtRoot).toEqual([
      ["withheldChoicePart", { redactInput: true }],
    ]);
    // Only `start_timeline` asked the selector.
    expect(session.asked).toHaveLength(1);
  });

  it.each([
    ["its element holds none", null],
    // The page replaced the element, or the document.
    ["it is bound to no element any more", undefined],
    ["the page can't be asked", new Error("page.evaluate: Target closed")],
  ])(
    "is kept when %s, whatever its selector names by then",
    async (_, atRoot) => {
      const session = new PartSession();
      session.rooted = true;
      const call = await connect(session);
      await call("start_timeline", { rootSelector: "#o2" });
      session.part = { at: "root" };
      session.atRoot = atRoot;
      expect((await call("stop_timeline")).isError).toBe(false);
      // Only `start_timeline` asked the selector.
      expect(session.asked).toHaveLength(1);
    },
  );

  it("has the page's recorder watch a root that is not the whole page", async () => {
    const session = new PartSession();
    const call = await connect(session);
    await call("start_timeline", { rootSelector: "#o2" });
    await call("stop_timeline");
    await call("start_timeline");
    await call("click_element", { role: "button", name: "Pay" });
    expect(session.started).toMatchObject([
      { root: "#o2", watchPart: true },
      { root: "body", watchPart: false },
    ]);
  });

  it.each([
    ["while it records", null, false],
    ["though a navigation ended it since", "navigated", false],
    ["as it stops", null, true],
  ])(
    "is dropped once the page's recorder said its root holds part, %s",
    async (_, ended, atStop) => {
      const session = new PartSession();
      session.rooted = true;
      const call = await connect(session);
      await call("start_timeline", { rootSelector: "#o2" });
      session.ended = ended;
      if (atStop) session.onStop = () => (session.sawPart = true);
      else session.sawPart = true;
      expect(await call("stop_timeline")).toEqual({
        isError: true,
        text: DROPPED,
      });
      // Not asked again while what the page said stands.
      expect(session.askedAtRoot).toHaveLength(atStop ? 1 : 0);
    },
  );

  it("is asked about before open_page leaves its page", async () => {
    const session = new PartSession();
    session.rooted = true;
    const call = await connect(session);
    await call("start_timeline", { rootSelector: "#o2" });
    // The page linked its popup by itself, after the last act tool.
    session.atRoot = { at: "root" };
    await call("open_page", { url: "https://shop.test/cart" });
    session.ended = "navigated";
    session.atRoot = undefined;
    expect(await call("stop_timeline")).toEqual({
      isError: true,
      text: DROPPED,
    });
    expect(session.askedAtRoot).toHaveLength(1);
  });

  it.each([[true], [false]])(
    "is asked nothing once the page has ended it (says its element: %s)",
    async (rooted) => {
      const session = new PartSession();
      session.rooted = rooted;
      const call = await connect(session);
      await call("start_timeline", { rootSelector: "#o2" });
      // A navigation: the selector names an element of another page now.
      session.ended = "navigated";
      session.part = { at: "root" };
      session.atRoot = { at: "root" };
      expect((await call("stop_timeline")).isError).toBe(false);
      expect(session.asked).toHaveLength(1);
      expect(session.askedAtRoot).toEqual([]);
    },
  );
});

describe("get_tab_order", () => {
  it("escapes a control character the page put in a name", async () => {
    const session = new PartSession();
    session.stops = 'button "a\u001b]8;;x\u0007b"\nlink "‮evil"';
    const call = await connect(session);
    const said = '01. button "a\\u{1B}]8;;x\\u{7}b"\n02. link "\\u{202E}evil"';
    expect((await call("get_tab_order")).text).toBe(said);
    expect((await call("get_tab_order", { exclude: ["#ad"] })).text).toBe(
      `Excluded: #ad (1 element)\n\n${said}`,
    );
  });
});
