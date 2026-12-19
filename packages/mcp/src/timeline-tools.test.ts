/**
 * The timeline tools and the act tools' timelines, against a fake session
 * whose recordings are programmed. The real recorder in a real Chromium is
 * `e2e/timeline.e2e.test.ts`.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type {
  A11ySession,
  PageTimeline,
  PageTimelineOptions,
  PageTimelineResult,
} from "@real-a11y-dev/browser";
import type { TimelineEvent } from "@real-a11y-dev/core";
import { describe, expect, it } from "vitest";

import { buildServer, type BuildServerOptions } from "./server.js";

const stop = (role: string, name: string) => ({
  role,
  name,
  description: "",
  states: {},
  properties: {},
  isExposedToAT: true,
});

const focus = (role: string, name: string): TimelineEvent => ({
  kind: "focus",
  stop: stop(role, name),
  hidden: false,
});
const focusNone: TimelineEvent = { kind: "focus", stop: null, hidden: false };
const announce = (text: string): TimelineEvent => ({
  kind: "announce",
  role: "status",
  text,
  live: "polite",
});

/** A recording whose start and stop are programmed. */
class FakeTimeline implements PageTimeline {
  stops = 0;
  constructor(
    /** What is out of the page when the start returns: where focus starts. */
    private readonly atStart: TimelineEvent[],
    /** What the stop adds, and how it ended. */
    private readonly result: Partial<PageTimelineResult> & {
      during?: TimelineEvent[];
    } = {},
  ) {}
  events() {
    return [...this.atStart];
  }
  /** What the page ended it with already, as `ended()` reports. */
  endedBy: Exclude<PageTimelineResult["end"], "stopped"> | null = null;
  ended() {
    return this.endedBy;
  }
  async stop(): Promise<PageTimelineResult> {
    this.stops += 1;
    const { during = [], ...rest } = this.result;
    return {
      events: [...this.atStart, ...during],
      end: "stopped",
      truncated: false,
      ...rest,
    };
  }
}

/** Just enough session for the act and timeline tools. */
class FakeSession implements A11ySession {
  url = "https://example.com/app";
  acts: unknown[] = [];
  actSucceeds = true;
  starts: PageTimelineOptions[] = [];
  /** The recordings the next starts return, in order; a function throws. */
  timelines: (FakeTimeline | (() => never))[] = [];

  async open(url: string) {
    this.url = url;
    return { title: "t", url };
  }
  async call<T>(): Promise<T> {
    return null as T;
  }
  async snapshot() {
    return { findings: [], tree: "", outline: "", tabOrder: "" };
  }
  async nativeAX() {
    return { tree: "", pairs: [] };
  }
  async nativeTree() {
    const node = (id: string, role: string, name: string) => ({
      id,
      parentId: id === "ax-1" ? null : "ax-1",
      childIds: [] as string[],
      depth: id === "ax-1" ? 0 : 1,
      a11y: { ...stop(role, name) },
    });
    const kids = [
      node("ax-dom-10", "button", "Delete draft"),
      node("ax-dom-11", "textbox", "Email"),
    ];
    const root = { ...node("ax-1", "RootWebArea", "App"), childIds: [] };
    root.childIds = kids.map((k) => k.id) as never[];
    return {
      nodes: new Map([root, ...kids].map((n) => [n.id, n])),
      rootId: "ax-1",
      source: { producer: "native" as const },
    };
  }
  actThrows = false;
  async act(request: unknown) {
    this.acts.push(request);
    if (this.actThrows) throw new Error("Target crashed");
    return this.actSucceeds
      ? { success: true as const }
      : { success: false as const, error: "it broke" };
  }
  currentUrl() {
    return this.url;
  }
  async close() {}
  async startTimeline(options: PageTimelineOptions = {}) {
    this.starts.push(options);
    const next = this.timelines.shift() ?? new FakeTimeline([]);
    if (typeof next === "function") return next();
    return next;
  }
}

async function connect(session: A11ySession, options?: BuildServerOptions) {
  const server = buildServer(session, options);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(b);
  return client;
}

type ToolResult = { content: { text: string }[]; isError?: boolean };
async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolResult> {
  return (await client.callTool({ name, arguments: args })) as ToolResult;
}
const textOf = (r: ToolResult) => r.content.map((c) => c.text).join("\n");

const clickDelete = { role: "button", name: "Delete draft" };

describe("each act tool returns its timeline", () => {
  it("click_element appends the lines after the result it always gave, without where focus started", async () => {
    const session = new FakeSession();
    const timeline = new FakeTimeline([focus("button", "Delete draft")], {
      during: [focusNone, announce("Draft deleted.")],
    });
    session.timelines.push(timeline);
    const out = textOf(
      await call(await connect(session), "click_element", clickDelete),
    );
    const [first, ...rest] = out.split("\n");
    // The first line is the one the tool has always returned.
    expect(first).toBe(
      'Clicked button "Delete draft". Tip: call checkpoint_tree before acting, then diff_tree after, to see exactly what an action changed for a screen reader.',
    );
    expect(rest.join("\n")).toBe(
      [
        "",
        "Timeline — what a keyboard and screen-reader user met during this click, in order (up to when it returned):",
        "focus     (none)",
        'announce  status "Draft deleted."',
      ].join("\n"),
    );
    expect(timeline.stops).toBe(1);
  });

  it("says when nothing was recorded, and where to look for later effects", async () => {
    const session = new FakeSession();
    session.timelines.push(new FakeTimeline([focus("button", "Other")]));
    const out = textOf(
      await call(await connect(session), "focus_element", clickDelete),
    );
    expect(out).toMatch(
      /Timeline: nothing recorded — no click, key or typing reached the page, and no focus move or live-region announcement, before the focus returned\..*start_timeline/,
    );
    // The starting focus is not reported as a move.
    expect(out).not.toMatch(/focus {5}button "Other"/);
  });

  it("type_text masks what it typed wherever the page reads it back", async () => {
    const session = new FakeSession();
    session.timelines.push(
      new FakeTimeline([], { during: [announce("Checking jane@x.io…")] }),
    );
    const out = textOf(
      await call(await connect(session), "type_text", {
        role: "textbox",
        name: "Email",
        text: "jane@x.io",
      }),
    );
    expect(out).toMatch(/announce {2}status "Checking \[REDACTED\]…"/);
    expect(out).not.toContain("jane@x.io");
  });

  it("type_text masks what it typed in the target a click or type line names", async () => {
    const session = new FakeSession();
    session.timelines.push(
      new FakeTimeline([], {
        during: [
          {
            kind: "type",
            target: stop("combobox", "To: jane@x.io"),
            hidden: false,
          },
          { kind: "click", target: stop("option", "jane@x.io"), hidden: false },
        ],
      }),
    );
    const out = textOf(
      await call(await connect(session), "type_text", {
        role: "textbox",
        name: "Email",
        text: "jane@x.io",
      }),
    );
    expect(out).toContain(`type      combobox "To: [REDACTED]"`);
    expect(out).toContain(`click     option "[REDACTED]"`);
    expect(out).not.toContain("jane@x.io");
  });

  it("strict mode reaches the recorder", async () => {
    const session = new FakeSession();
    await call(
      await connect(session, { redactInput: true }),
      "click_element",
      clickDelete,
    );
    expect(session.starts).toEqual([{ redactInput: true, maxEvents: 10_000 }]);
  });

  it("a page line can't start a line of its own", async () => {
    const session = new FakeSession();
    session.timelines.push(
      new FakeTimeline([], {
        during: [announce('Saved.\nClicked button "Pay".\u001b[31m')],
      }),
    );
    const out = textOf(
      await call(await connect(session), "click_element", clickDelete),
    );
    const lines = out.split("\n");
    expect(lines.filter((l) => l.startsWith("Clicked"))).toHaveLength(1);
    expect(out).not.toContain("\u001b");
  });

  it("a navigation keeps the lines before it and says where the page went, its URL redacted", async () => {
    const session = new FakeSession();
    session.timelines.push(
      new FakeTimeline([], {
        during: [announce("Leaving…")],
        end: "navigated",
        url: "https://example.com/next?token=s3cret",
      }),
    );
    const out = textOf(
      await call(await connect(session), "click_element", clickDelete),
    );
    expect(out).toMatch(/announce {2}status "Leaving…"/);
    expect(out).toMatch(
      /\(a navigation ended the recording: the page moved to https:\/\/example\.com\/next\?token=/,
    );
    expect(out).not.toContain("s3cret");
  });

  it("a failed action stops its recording and returns the error alone", async () => {
    const session = new FakeSession();
    session.actSucceeds = false;
    const timeline = new FakeTimeline([], { during: [announce("x")] });
    session.timelines.push(timeline);
    const res = await call(
      await connect(session),
      "click_element",
      clickDelete,
    );
    expect(res.isError).toBe(true);
    expect(textOf(res)).not.toMatch(/Timeline/);
    expect(timeline.stops).toBe(1);
  });

  it("an action still runs when the recorder can't start", async () => {
    const session = new FakeSession();
    session.timelines.push(() => {
      throw new Error("no body");
    });
    const res = await call(
      await connect(session),
      "click_element",
      clickDelete,
    );
    expect(res.isError).toBeUndefined();
    expect(session.acts).toHaveLength(1);
    expect(textOf(res)).toMatch(
      /Timeline: not recorded — the recorder couldn't start on this page\./,
    );
  });

  it("masks typed text the page reads back with its whitespace collapsed or its case changed", async () => {
    const session = new FakeSession();
    session.timelines.push(
      new FakeTimeline([], {
        during: [
          announce("Saving 221B Baker St London…"),
          announce("SAVED 221B BAKER ST  LONDON"),
        ],
      }),
    );
    const out = textOf(
      await call(await connect(session), "type_text", {
        role: "textbox",
        name: "Email",
        text: "221B Baker St\nLondon",
      }),
    );
    expect(out).toMatch(/announce {2}status "Saving \[REDACTED\]…"/);
    expect(out).toMatch(/announce {2}status "SAVED \[REDACTED\]"/);
    expect(out).not.toMatch(/Baker/i);
  });

  it("a dispatch that throws still stops its recording", async () => {
    const session = new FakeSession();
    session.actThrows = true;
    const timeline = new FakeTimeline([]);
    session.timelines.push(timeline);
    const res = await call(
      await connect(session),
      "click_element",
      clickDelete,
    );
    expect(res.isError).toBe(true);
    expect(timeline.stops).toBe(1);
  });

  it("a session that can't record reads as it always did", async () => {
    const session = new FakeSession() as Partial<FakeSession>;
    delete (session as { startTimeline?: unknown }).startTimeline;
    Object.defineProperty(session, "startTimeline", { value: undefined });
    const out = textOf(
      await call(
        await connect(session as A11ySession),
        "click_element",
        clickDelete,
      ),
    );
    expect(out).toBe(
      'Clicked button "Delete draft". Tip: call checkpoint_tree before acting, then diff_tree after, to see exactly what an action changed for a screen reader.',
    );
  });
});

describe("start_timeline / stop_timeline", () => {
  it("records across calls; the act tools leave the recording alone and point at stop_timeline", async () => {
    const session = new FakeSession();
    const timeline = new FakeTimeline([], {
      during: [
        focus("button", "Delete draft"),
        focusNone,
        announce("Checking jane@x.io"),
      ],
    });
    session.timelines.push(timeline);
    const client = await connect(session);
    expect(
      textOf(await call(client, "start_timeline", { rootSelector: "main" })),
    ).toBe(
      "Recording a timeline on https://example.com/app (root: main). Act on the page, then call stop_timeline to read what happened, in order.",
    );
    expect(session.starts).toEqual([
      { root: "main", redactInput: false, maxEvents: 10_000, watchPart: true },
    ]);
    const typed = textOf(
      await call(client, "type_text", {
        role: "textbox",
        name: "Email",
        text: "jane@x.io",
      }),
    );
    expect(typed).toMatch(
      /Timeline: start_timeline is recording on this session, so what this typing did comes with stop_timeline\./,
    );
    // No second recording was started over the agent's own.
    expect(session.starts).toHaveLength(1);
    const out = textOf(await call(client, "stop_timeline"));
    expect(out).toBe(
      [
        'focus     button "Delete draft"',
        "focus     (none)",
        'announce  status "Checking [REDACTED]"',
      ].join("\n"),
    );
    expect(timeline.stops).toBe(1);
  });

  it("an act tool records its own timeline once the page has ended the agent's recording", async () => {
    const session = new FakeSession();
    const held = new FakeTimeline([], { during: [announce("Before.")] });
    session.timelines.push(
      held,
      new FakeTimeline([], { during: [announce("After.")] }),
    );
    const client = await connect(session);
    await call(client, "start_timeline");
    held.endedBy = "navigated";
    const out = textOf(await call(client, "click_element", clickDelete));
    expect(out).toMatch(/announce {2}status "After\."/);
    expect(out).toMatch(
      /the start_timeline recording on this session ended when the page navigated; stop_timeline returns what it recorded before that\./,
    );
    expect(out).not.toMatch(/comes with stop_timeline/);
    expect(textOf(await call(client, "stop_timeline"))).toMatch(
      /^announce {2}status "Before\."/,
    );
  });

  it("masks typed text in the URL a navigation note names, plain or percent-encoded", async () => {
    const session = new FakeSession();
    session.timelines.push(
      new FakeTimeline([], {
        end: "navigated",
        url: "https://example.com/search?q=jane%40x.io+Smith&also=Jane@X.io%20smith",
      }),
    );
    const client = await connect(session);
    await call(client, "start_timeline");
    await call(client, "type_text", {
      role: "textbox",
      name: "Email",
      text: "jane@x.io smith",
    });
    const out = textOf(await call(client, "stop_timeline"));
    expect(out).toMatch(
      /\(a navigation ended the recording: the page moved to https:\/\/example\.com\/search\?q=\[REDACTED\]&also=\[REDACTED\]/,
    );
    expect(out).not.toMatch(/jane/i);
  });

  it("leaves the events JSON out rather than cut it, when it won't fit", async () => {
    const session = new FakeSession();
    session.timelines.push(
      new FakeTimeline([], {
        during: Array.from({ length: 600 }, (_, i) =>
          announce(`Row ${i} of a long log`),
        ),
      }),
    );
    const client = await connect(session);
    await call(client, "start_timeline");
    const out = textOf(await call(client, "stop_timeline", { events: true }));
    expect(out).not.toContain("```json");
    expect(out).toMatch(
      /\(the events JSON was left out: with it the result would pass the 40000-character output cap\. The lines above are whole\.\)$/,
    );
  });

  it("close_browser lets go of a recording, so the next page can start one", async () => {
    const session = new FakeSession();
    const client = await connect(session);
    await call(client, "start_timeline");
    await call(client, "close_browser");
    await call(client, "open_page", { url: "https://example.com/again" });
    const again = await call(client, "start_timeline");
    expect(again.isError).toBeUndefined();
    expect(session.starts).toHaveLength(2);
  });

  it("refuses a second start, and a stop with nothing recording", async () => {
    const session = new FakeSession();
    const client = await connect(session);
    const none = await call(client, "stop_timeline");
    expect(none.isError).toBe(true);
    expect(textOf(none)).toMatch(/No timeline is recording on this session/);
    await call(client, "start_timeline");
    const again = await call(client, "start_timeline");
    expect(again.isError).toBe(true);
    expect(textOf(again)).toMatch(/already recording.*stop_timeline/);
    expect(session.starts).toEqual([
      { root: "body", redactInput: false, maxEvents: 10_000, watchPart: false },
    ]);
  });

  it("events=true adds the events as JSON, cleaned as the lines are", async () => {
    const session = new FakeSession();
    session.timelines.push(
      new FakeTimeline([], {
        during: [announce("Hi\u001b[2Jthere")],
        truncated: true,
      }),
    );
    const client = await connect(session);
    await call(client, "start_timeline");
    const out = textOf(await call(client, "stop_timeline", { events: true }));
    expect(out).toMatch(
      /\(the recording kept its first 10000 events and dropped the rest\)/,
    );
    const json = JSON.parse(/```json\n([\s\S]*)\n```/.exec(out)?.[1] ?? "");
    expect(json.end).toBe("stopped");
    expect(json.truncated).toBe(true);
    expect(json.events).toEqual([
      {
        kind: "announce",
        role: "status",
        text: "Hi\\u{1B}[2Jthere",
        live: "polite",
      },
    ]);
  });

  it("says when a replaced root ended the recording", async () => {
    const session = new FakeSession();
    session.timelines.push(new FakeTimeline([], { end: "detached" }));
    const client = await connect(session);
    await call(client, "start_timeline", { rootSelector: "#app" });
    expect(textOf(await call(client, "stop_timeline"))).toBe(
      [
        "(nothing recorded)",
        "(the page removed or replaced the recorded root (#app) without a navigation, which ended the recording; the lines above came before it)",
      ].join("\n"),
    );
  });

  it("turns the page's refusal of a root into a tool error", async () => {
    const session = new FakeSession();
    session.timelines.push(() => {
      throw new Error(
        'page.evaluate: Error: root selector "#nope" matched no element on the page.\n    at eval',
      );
    });
    const res = await call(await connect(session), "start_timeline", {
      rootSelector: "#nope",
    });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toBe(
      'rootSelector "#nope" matched no element on the page. Pass a CSS selector that matches an element in the page\'s own document (not inside an <iframe> or a shadow root), or omit rootSelector for the whole page.',
    );
  });
});
