// The Node side of the timeline (ADR-0002), over a fake page and CDP session:
// what it takes out of the page, what it keeps at a navigation, and what it
// refuses. The real-Chromium path is `e2e/timeline.e2e.test.ts`.
import { EventEmitter } from "node:events";

import type { Page } from "playwright";
import { afterEach, describe, expect, it, vi } from "vitest";

import { asTimelineEvent, startPageTimeline } from "./timeline.js";

const FOCUS = {
  kind: "focus",
  stop: {
    role: "button",
    name: "Delete draft",
    description: "",
    states: {},
    properties: {},
    isExposedToAT: true,
  },
  hidden: false,
} as const;
const ANNOUNCE = {
  kind: "announce",
  role: "status",
  text: "Draft deleted.",
  live: "polite",
} as const;

const g = globalThis as Record<string, unknown>;

interface Started {
  token: string;
  binding: string;
  selector: string;
  interactions?: boolean;
  redactInput: boolean;
}

/** A page whose `evaluate` runs the function here, against a fake
 *  `__realA11yTimeline__`, and a CDP session whose events a test emits. */
function fakePage(
  stopResult: (token: string) => unknown = () => [],
  { navigateOnStart = false, crashOn = "", dropBundleAfterCheck = false } = {},
) {
  // As a crashed Chromium target does: CDP calls on it never get an answer,
  // and `page.evaluate` rejects at once.
  let crashed = false;
  const never = () => new Promise<never>(() => {});
  const client = Object.assign(new EventEmitter(), {
    // As Chromium does, `addBinding` puts a global function on the page.
    send: vi.fn(async (method: string, params?: { name?: string }) => {
      if (method === crashOn) crash();
      if (crashed) return never();
      if (method === "Runtime.addBinding") g[params!.name!] = () => {};
      return {};
    }),
    detach: vi.fn(async () => (crashed ? never() : undefined)),
  });
  const pageEvents = new EventEmitter();
  const crash = () => {
    crashed = true;
    pageEvents.emit("crash");
  };
  let started: Started | undefined;
  let url = "https://example.test/";
  let closed = false;
  let evaluateError: Error | undefined;
  let closeReason: string | undefined;
  const evaluations: unknown[] = [];
  const api = {
    start: (opts: Started) => {
      // A navigation that committed while the start was on its way: the
      // start lands in the new document.
      if (navigateOnStart) {
        url = "https://example.test/redirected";
        client.emit("Runtime.executionContextsCleared", {});
      }
      started = opts;
      // As the bundle does, once the recorder is running.
      client.emit("Runtime.bindingCalled", {
        name: opts.binding,
        payload: JSON.stringify({ token: opts.token, started: true }),
      });
    },
    stop: (token: string) => stopResult(token),
  };
  g.__realA11yTimeline__ = api;
  const page = {
    context: () => ({ newCDPSession: async () => client }),
    evaluate: async (fn: unknown, arg?: unknown) => {
      if (crashed) throw new Error("page.evaluate: Target crashed");
      evaluations.push(fn);
      // The one expression that injects and starts: as the page would, put
      // the (fake) bundle back if it's gone and start with its options.
      if (typeof fn === "string" && fn.includes("api.start(")) {
        g.__realA11yTimeline__ ??= api;
        const opts = /api\.start\((\{.*\})\);\}\)\(\)$/s.exec(fn)?.[1];
        if (opts) api.start(JSON.parse(opts) as Started);
        return undefined;
      }
      // The check found the bundle, then a navigation took it away.
      if (dropBundleAfterCheck && evaluations.length === 3) {
        delete g.__realA11yTimeline__;
      }
      if (closeReason) {
        // Closed while this evaluate was in flight.
        closed = true;
        throw new Error(`page.evaluate: ${closeReason}`);
      }
      if (evaluateError) throw evaluateError;
      return typeof fn === "function" ? fn(arg) : undefined;
    },
    on: (name: string, fn: () => void) => pageEvents.on(name, fn),
    off: (name: string, fn: () => void) => pageEvents.off(name, fn),
    url: () => url,
    isClosed: () => closed,
  } as unknown as Page;
  const send = (events: unknown[], over: Partial<Started> = {}) =>
    client.emit("Runtime.bindingCalled", {
      name: over.binding ?? started!.binding,
      payload: JSON.stringify({ token: over.token ?? started!.token, events }),
    });
  return {
    page,
    client,
    send,
    started: () => started!,
    navigate: (to: string) => {
      url = to;
      client.emit("Runtime.executionContextsCleared", {});
    },
    close: () => {
      closed = true;
      pageEvents.emit("close");
    },
    crash,
    evaluations,
    /** Closed with a reason while an evaluate is in flight: it rejects
     *  with the reason as its message. */
    closeWithReason: (reason: string) => {
      closeReason = reason;
    },
    failEvaluate: (err: Error) => {
      evaluateError = err;
    },
  };
}

afterEach(() => {
  delete g.__realA11yTimeline__;
});

describe("startPageTimeline", () => {
  it("returns once where focus starts is out of the page, not only the start", async () => {
    const fake = fakePage();
    const send = fake.client.send.getMockImplementation()!;
    fake.client.send.mockImplementation(async (method, params) => {
      // As Chromium orders them: the run the page sent after `started`
      // reaches this session before the answer to a later call on it.
      if (method === "Runtime.evaluate") fake.send([FOCUS]);
      return send(method, params);
    });
    const timeline = await startPageTimeline(fake.page);
    expect(timeline.events()).toEqual([FOCUS]);
  });

  it("starts on the root with a random binding and token, Runtime enabled", async () => {
    const fake = fakePage();
    await startPageTimeline(fake.page, { root: "main", redactInput: true });
    const { binding, token, selector, redactInput } = fake.started();
    expect(selector).toBe("main");
    expect(redactInput).toBe(true);
    expect(binding).toMatch(/^__realA11yTimeline_[0-9a-f]{16}$/);
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(fake.client.send).toHaveBeenCalledWith("Runtime.enable");
    expect(fake.client.send).toHaveBeenCalledWith("Runtime.addBinding", {
      name: binding,
    });
  });

  it("passes interactions through, leaving the default to the page's recorder", async () => {
    const unset = fakePage();
    await startPageTimeline(unset.page);
    expect(unset.started().interactions).toBeUndefined();
    const off = fakePage();
    await startPageTimeline(off.page, { interactions: false });
    expect(off.started().interactions).toBe(false);
  });

  it("streams each run out, and hands it to onEvents", async () => {
    const fake = fakePage();
    const runs: unknown[] = [];
    const timeline = await startPageTimeline(fake.page, {
      onEvents: (events) => runs.push(events),
    });
    fake.send([FOCUS]);
    fake.send([ANNOUNCE]);
    expect(timeline.events()).toEqual([FOCUS, ANNOUNCE]);
    expect(runs).toEqual([[FOCUS], [ANNOUNCE]]);
  });

  it("ignores another binding, another token, and malformed events", async () => {
    const fake = fakePage();
    const timeline = await startPageTimeline(fake.page);
    fake.send([ANNOUNCE], { binding: "__other" });
    fake.send([ANNOUNCE], { token: "forged" });
    fake.client.emit("Runtime.bindingCalled", {
      name: fake.started().binding,
      payload: "not json",
    });
    fake.send([{ kind: "announce", role: 1 }, { kind: "nope" }, FOCUS]);
    expect(timeline.events()).toEqual([FOCUS]);
  });

  it("keeps on going when onEvents throws", async () => {
    const fake = fakePage();
    const timeline = await startPageTimeline(fake.page, {
      onEvents: () => {
        throw new Error("boom");
      },
    });
    fake.send([FOCUS]);
    fake.send([ANNOUNCE]);
    expect(timeline.events()).toHaveLength(2);
  });

  it("stops with the page's own list on the same document, and cleans up", async () => {
    const fake = fakePage(() => [FOCUS, ANNOUNCE]);
    const timeline = await startPageTimeline(fake.page);
    fake.send([FOCUS]);
    const result = await timeline.stop();
    expect(result).toEqual({
      events: [FOCUS, ANNOUNCE],
      end: "stopped",
      truncated: false,
    });
    expect(fake.client.send).toHaveBeenCalledWith("Runtime.removeBinding", {
      name: fake.started().binding,
    });
    expect(fake.client.detach).toHaveBeenCalled();
    // Later calls return the same result, and nothing more leaves the page.
    fake.send([ANNOUNCE]);
    expect(await timeline.stop()).toBe(result);
  });

  it("keeps what streamed before a navigation, and says where it went", async () => {
    // The new document holds no recording with this token.
    const fake = fakePage(() => null);
    const timeline = await startPageTimeline(fake.page);
    fake.send([FOCUS]);
    fake.navigate("https://example.test/next");
    expect(timeline.ended()).toBe("navigated");
    // Nothing from the new document is taken as this recording's.
    fake.send([ANNOUNCE]);
    expect(await timeline.stop()).toEqual({
      events: [FOCUS],
      end: "navigated",
      url: "https://example.test/next",
      truncated: false,
    });
  });

  it("names where the navigation that ended it went, not where the page is at stop", async () => {
    const fake = fakePage(() => null);
    const timeline = await startPageTimeline(fake.page);
    const commit = (url: string) => {
      // As Chromium reports a main-frame document replacement.
      fake.client.emit("Page.frameNavigated", { frame: { id: "main", url } });
      fake.navigate(url);
    };
    // A child frame's navigation, and a same-document one, end nothing.
    fake.client.emit("Page.frameNavigated", {
      frame: { id: "child", parentId: "main", url: "https://ads.test/" },
    });
    commit("https://example.test/review");
    commit("https://example.test/confirmation");
    expect(await timeline.stop()).toMatchObject({
      end: "navigated",
      url: "https://example.test/review",
    });
  });

  it("records in the document a navigation during the start brought in", async () => {
    const fake = fakePage(() => [FOCUS, ANNOUNCE], { navigateOnStart: true });
    const runs: unknown[] = [];
    const timeline = await startPageTimeline(fake.page, {
      onEvents: (events) => runs.push(events),
    });
    // The navigation came before the start: the recording is live.
    expect(timeline.ended()).toBeNull();
    fake.send([FOCUS]);
    expect(timeline.events()).toEqual([FOCUS]);
    expect(runs).toEqual([[FOCUS]]);
    // A navigation after it still ends it.
    fake.navigate("https://example.test/next");
    expect(timeline.ended()).toBe("navigated");
    fake.send([ANNOUNCE]);
    expect(timeline.events()).toEqual([FOCUS]);
  });

  it("ends at a renderer crash, and stops without waiting on the target", async () => {
    const fake = fakePage();
    const timeline = await startPageTimeline(fake.page);
    fake.send([FOCUS]);
    fake.crash();
    expect(timeline.ended()).toBe("closed");
    const result = await timeline.stop();
    expect(result).toMatchObject({ end: "closed", events: [FOCUS] });
    // The session is still let go, though nothing waits for the answer.
    expect(fake.client.detach).toHaveBeenCalled();
  });

  it("fails at once on a page that crashed before the start", async () => {
    const fake = fakePage();
    fake.crash();
    const t0 = Date.now();
    await expect(startPageTimeline(fake.page)).rejects.toThrow(
      /Target crashed/,
    );
    // Nothing was installed, so nothing waits on cleanup bounds.
    expect(Date.now() - t0).toBeLessThan(500);
    expect(fake.client.send).not.toHaveBeenCalledWith(
      "Runtime.removeBinding",
      expect.anything(),
    );
  });

  it("stops at once when the renderer dies during cleanup", async () => {
    const fake = fakePage(undefined, { crashOn: "Runtime.removeBinding" });
    const timeline = await startPageTimeline(fake.page);
    const t0 = Date.now();
    await timeline.stop();
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("ends as detached when the page replaces the root, with what came before", async () => {
    const fake = fakePage(() => [FOCUS, ANNOUNCE]);
    const timeline = await startPageTimeline(fake.page);
    fake.send([FOCUS, ANNOUNCE]);
    fake.client.emit("Runtime.bindingCalled", {
      name: fake.started().binding,
      payload: JSON.stringify({
        token: fake.started().token,
        ended: "detached",
      }),
    });
    expect(timeline.ended()).toBe("detached");
    expect(await timeline.stop()).toMatchObject({
      end: "detached",
      events: [FOCUS, ANNOUNCE],
    });
  });

  it("starts again, injecting, when a navigation took the bundle after the check", async () => {
    const fake = fakePage(undefined, { dropBundleAfterCheck: true });
    const t0 = Date.now();
    const timeline = await startPageTimeline(fake.page);
    // The last evaluate is the one expression that injects and starts, and
    // the recorder it started is this recording's: its `started` signal came
    // back at once, and it streams.
    const last = fake.evaluations.at(-1);
    expect(typeof last).toBe("string");
    expect(fake.started().token).toMatch(/^[0-9a-f]{32}$/);
    expect(Date.now() - t0).toBeLessThan(500);
    fake.send([FOCUS]);
    expect(timeline.events()).toEqual([FOCUS]);
  });

  it("fails, rather than hangs, when the page crashes during the start", async () => {
    const fake = fakePage(undefined, { crashOn: "Runtime.addBinding" });
    await expect(startPageTimeline(fake.page)).rejects.toThrow(/crashed/);
  });

  it("reads a page closed with a reason during stop() as closed", async () => {
    const fake = fakePage();
    const timeline = await startPageTimeline(fake.page);
    fake.closeWithReason("Test finished, tearing the tab down");
    expect((await timeline.stop()).end).toBe("closed");
  });

  it("keeps a run that arrives while stop() is asking a document that went away", async () => {
    const fake = fakePage(() => null);
    const timeline = await startPageTimeline(fake.page);
    fake.send([FOCUS]);
    const stopping = timeline.stop();
    // Left the old document before the navigation, on the wire as stop()
    // was called.
    fake.send([ANNOUNCE]);
    const result = await stopping;
    expect(result).toMatchObject({
      end: "navigated",
      events: [FOCUS, ANNOUNCE],
    });
    // And the handle says what the stop found.
    expect(timeline.ended()).toBe("navigated");
  });

  it("ends where it first ended: a navigation, then the page closing", async () => {
    const fake = fakePage(() => null);
    const timeline = await startPageTimeline(fake.page);
    fake.navigate("https://example.test/next");
    fake.close();
    expect(timeline.ended()).toBe("navigated");
    expect(await timeline.stop()).toMatchObject({
      end: "navigated",
      url: "https://example.test/next",
    });
  });

  it("has events() hold the tail by the time onEvents hears of it", async () => {
    const fake = fakePage(() => [FOCUS, ANNOUNCE]);
    const seen: number[] = [];
    const handle: { current?: { events(): readonly unknown[] } } = {};
    const timeline = await startPageTimeline(fake.page, {
      onEvents: () => seen.push(handle.current?.events().length ?? -1),
    });
    handle.current = timeline;
    fake.send([FOCUS]);
    await timeline.stop();
    expect(seen).toEqual([1, 2]);
  });

  it("rejects an in-page failure whose stack mentions navigation", async () => {
    const fake = fakePage();
    const timeline = await startPageTimeline(fake.page);
    fake.failEvaluate(
      new Error(
        "page.evaluate: Error: boom\n    at onNavigate (https://app.test/navigation-menu.js:1:44)",
      ),
    );
    await expect(timeline.stop()).rejects.toThrow(/boom/);
  });

  it("trusts the token over a navigation seen while it started", async () => {
    // The page navigated as the recorder was being started, and the start
    // landed in the new document: that document holds the recording.
    const fake = fakePage(() => [FOCUS, ANNOUNCE]);
    const timeline = await startPageTimeline(fake.page);
    fake.navigate("https://example.test/landed");
    const result = await timeline.stop();
    expect(result.end).toBe("stopped");
    expect(result.events).toEqual([FOCUS, ANNOUNCE]);
  });

  it("hands onEvents the block that settled at stop()", async () => {
    const fake = fakePage(() => [FOCUS, ANNOUNCE]);
    const runs: unknown[] = [];
    const timeline = await startPageTimeline(fake.page, {
      onEvents: (events) => runs.push(events),
    });
    fake.send([FOCUS]);
    await timeline.stop();
    expect(runs).toEqual([[FOCUS], [ANNOUNCE]]);
    expect(timeline.events()).toEqual([FOCUS, ANNOUNCE]);
  });

  it("stops a recording larger than the engine's argument limit", async () => {
    const many = Array.from({ length: 200_000 }, () => ANNOUNCE);
    const fake = fakePage(() => many);
    const timeline = await startPageTimeline(fake.page, {
      maxEvents: 200_000,
    });
    const result = await timeline.stop();
    expect(result.events).toHaveLength(200_000);
    expect(timeline.events()).toHaveLength(200_000);
  });

  it("streams a run larger than the engine's argument limit", async () => {
    // One synchronous block can announce without end: a single run that big
    // arrives through the binding, not at stop().
    const many = Array.from({ length: 200_000 }, () => ANNOUNCE);
    const fake = fakePage();
    const timeline = await startPageTimeline(fake.page, {
      maxEvents: 200_000,
    });
    fake.send(many);
    expect(timeline.events()).toHaveLength(200_000);
  });

  it("refuses a maxEvents that isn't a whole number", async () => {
    const fake = fakePage();
    for (const maxEvents of [Number.NaN, -1, 1.5]) {
      await expect(startPageTimeline(fake.page, { maxEvents })).rejects.toThrow(
        /maxEvents must be a whole number/,
      );
    }
  });

  it("injects the bundle when the global is only a clobbering element", async () => {
    const fake = fakePage();
    const evaluate = vi.spyOn(fake.page, "evaluate");
    // A `<form name="__realA11yTimeline__">` is an object on `window`, with
    // no `start`: the check sees through it, and the one expression that
    // injects and starts is sent (which the fake doesn't run).
    g.__realA11yTimeline__ = {};
    const timeline = await startPageTimeline(fake.page);
    const injected = evaluate.mock.calls.find(
      ([fn]) => typeof fn === "string" && fn.includes("api.start("),
    );
    expect(injected?.[0]).toContain("did not initialize");
    await timeline.stop();
  });

  it("reads a document with no such recording as replaced", async () => {
    const fake = fakePage(() => null);
    const timeline = await startPageTimeline(fake.page);
    fake.send([FOCUS]);
    const result = await timeline.stop();
    expect(result.end).toBe("navigated");
    expect(result.events).toEqual([FOCUS]);
  });

  it("reads a context destroyed under stop() as a navigation", async () => {
    const fake = fakePage();
    const timeline = await startPageTimeline(fake.page);
    fake.send([FOCUS]);
    fake.failEvaluate(
      new Error("page.evaluate: Execution context was destroyed"),
    );
    expect((await timeline.stop()).end).toBe("navigated");
  });

  it("ends as closed when the page closes", async () => {
    const fake = fakePage();
    const timeline = await startPageTimeline(fake.page);
    fake.send([FOCUS]);
    fake.close();
    expect(await timeline.stop()).toEqual({
      events: [FOCUS],
      end: "closed",
      truncated: false,
    });
  });

  it("keeps at most maxEvents, and says it dropped the rest", async () => {
    const fake = fakePage(() => [FOCUS, ANNOUNCE, ANNOUNCE]);
    const timeline = await startPageTimeline(fake.page, { maxEvents: 2 });
    fake.send([FOCUS, ANNOUNCE, ANNOUNCE]);
    expect(timeline.events()).toHaveLength(2);
    const result = await timeline.stop();
    expect(result.events).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it("cleans up when the page refuses to start", async () => {
    const fake = fakePage();
    g.__realA11yTimeline__ = {
      start: () => {
        throw new Error('rootSelector "#x" matched no element on the page.');
      },
    };
    const binding = () =>
      fake.client.send.mock.calls.find(
        ([method]) => method === "Runtime.addBinding",
      )![1] as { name: string };
    await expect(startPageTimeline(fake.page, { root: "#x" })).rejects.toThrow(
      /matched no element/,
    );
    expect(fake.client.detach).toHaveBeenCalled();
    // The binding's global is taken back off the page.
    expect(binding().name in g).toBe(false);
  });
});

describe("asTimelineEvent", () => {
  it("never carries a value, whatever the page sent", () => {
    const event = asTimelineEvent({
      ...FOCUS,
      stop: { ...FOCUS.stop, value: "hunter2" },
    });
    expect(JSON.stringify(event)).not.toContain("hunter2");
  });

  it("keeps only the fields a stop has, with values of their types", () => {
    const event = asTimelineEvent(
      JSON.parse(
        JSON.stringify({
          ...FOCUS,
          stop: {
            ...FOCUS.stop,
            extra: "x",
            states: { expanded: true, bad: { nested: 1 } },
            properties: { roledescription: "slide", bad: 2 },
          },
        }).replace('"extra"', '"__proto__":{"polluted":1},"extra"'),
      ),
    );
    expect(event).toEqual({
      ...FOCUS,
      stop: {
        ...FOCUS.stop,
        states: { expanded: true },
        properties: { roledescription: "slide" },
      },
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("takes only the fields an event has", () => {
    expect(asTimelineEvent({ ...ANNOUNCE, extra: "x" })).toEqual(ANNOUNCE);
    expect(
      asTimelineEvent({ kind: "focus", stop: null, hidden: true }),
    ).toEqual({ kind: "focus", stop: null, hidden: true });
  });

  it("keeps an announce event's inserted flag, and only a literal true", () => {
    expect(asTimelineEvent({ ...ANNOUNCE, inserted: true })).toEqual({
      ...ANNOUNCE,
      inserted: true,
    });
    for (const inserted of [false, "true", 1, "inserted} {x"]) {
      const event = asTimelineEvent({ ...ANNOUNCE, inserted });
      expect(event).toEqual(ANNOUNCE);
      expect(event).not.toHaveProperty("inserted");
    }
  });

  it("keeps an announce event's revealed flag, and only a literal true", () => {
    expect(asTimelineEvent({ ...ANNOUNCE, revealed: true })).toEqual({
      ...ANNOUNCE,
      revealed: true,
    });
    for (const revealed of [false, "true", 1, "revealed} {x"]) {
      const event = asTimelineEvent({ ...ANNOUNCE, revealed });
      expect(event).toEqual(ANNOUNCE);
      expect(event).not.toHaveProperty("revealed");
    }
  });

  it("takes a press, click and type event", () => {
    const target = { ...FOCUS.stop, value: "hunter2", extra: "x" };
    expect(
      asTimelineEvent({ kind: "press", key: "Tab", modifiers: ["Shift"] }),
    ).toEqual({ kind: "press", key: "Tab", modifiers: ["Shift"] });
    for (const kind of ["click", "type"] as const) {
      expect(asTimelineEvent({ kind, target, hidden: false })).toEqual({
        kind,
        target: FOCUS.stop,
        hidden: false,
      });
    }
  });

  it("puts a press's modifiers in the line's order, and only known ones", () => {
    expect(
      asTimelineEvent({
        kind: "press",
        key: "A",
        modifiers: ["Shift", "Ctrl"],
      }),
    ).toEqual({ kind: "press", key: "A", modifiers: ["Ctrl", "Shift"] });
    for (const modifiers of [["Hyper"], ["Ctrl", "Ctrl"], "Ctrl", [1]]) {
      expect(
        asTimelineEvent({ kind: "press", key: "A", modifiers }),
      ).toBeNull();
    }
  });

  it("rejects what isn't an event", () => {
    for (const bad of [
      null,
      [],
      "focus",
      { kind: "announce", role: "status", text: "x", live: "off" },
      { kind: "focus", stop: null },
      { kind: "focus", stop: { role: "button" }, hidden: false },
      { kind: "press", modifiers: [] },
      { kind: "click", target: null, hidden: false },
      { kind: "type", target: FOCUS.stop },
    ]) {
      expect(asTimelineEvent(bad)).toBeNull();
    }
  });
});
