// @vitest-environment jsdom
/**
 * The timeline bundle (ADR-0002): its export surface, pinned next to who
 * calls it as the page bundle's is, and what `start` / `stop` do in a page.
 * The page bundle must not carry the recorder: that is the 6.4 kB of every
 * audited page ADR-0002 decided against.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as pageBundle from "./page-bundle.js";
import * as bundle from "./timeline-bundle.js";

const CONSUMERS: Record<string, string> = {
  start: "timeline.ts startPageTimeline()",
  stop: "timeline.ts startPageTimeline().stop()",
};

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const g = globalThis as Record<string, unknown>;

afterEach(() => {
  bundle.stop("t");
  bundle.stop("u");
  delete g.__send;
  document.body.innerHTML = "";
});

describe("timeline bundle export surface", () => {
  it("exports exactly the documented set", () => {
    expect(Object.keys(bundle).sort()).toEqual(Object.keys(CONSUMERS).sort());
    for (const name of Object.keys(CONSUMERS)) {
      expect(typeof bundle[name as keyof typeof bundle]).toBe("function");
    }
  });

  it("keeps the recorder out of the page bundle", () => {
    expect(Object.keys(pageBundle)).not.toContain("startTimeline");
    expect(Object.keys(pageBundle)).not.toContain("start");
  });
});

describe("start / stop", () => {
  it("streams each run through the binding, tagged with its token", async () => {
    document.body.innerHTML = `<main><button id="b">Save</button><p role="status" id="s"></p></main>`;
    const sent: string[] = [];
    g.__send = (payload: string) => sent.push(payload);
    bundle.start({ selector: "main", token: "t", binding: "__send" });
    document.getElementById("b")!.focus();
    document.getElementById("s")!.textContent = "Saved.";
    await tick();
    // First, before any run: which document took the start.
    expect(JSON.parse(sent.shift()!)).toEqual({ token: "t", started: true });
    const streamed = sent.flatMap((p) => {
      const parsed = JSON.parse(p) as { token: string; events: unknown[] };
      expect(parsed.token).toBe("t");
      return parsed.events;
    });
    const all = bundle.stop("t");
    expect(all).toHaveLength(2);
    expect(streamed).toEqual(JSON.parse(JSON.stringify(all)));
  });

  it("returns null for a token it doesn't hold, and after stopping", () => {
    document.body.innerHTML = `<main></main>`;
    bundle.start({ selector: "main", token: "t" });
    expect(bundle.stop("u")).toBeNull();
    expect(bundle.stop("t")).toEqual([]);
    expect(bundle.stop("t")).toBeNull();
  });

  it("holds one recording per document", () => {
    document.body.innerHTML = `<main></main>`;
    bundle.start({ selector: "main", token: "t" });
    expect(() => bundle.start({ selector: "main", token: "u" })).toThrow(
      /already recording/,
    );
  });

  it("refuses a root that matches nothing, and a binding that isn't there", () => {
    document.body.innerHTML = `<main></main>`;
    expect(() => bundle.start({ selector: "#nope", token: "t" })).toThrow(
      /matched no element/,
    );
    expect(() =>
      bundle.start({ selector: "main", token: "t", binding: "__missing" }),
    ).toThrow(/not on the page/);
    // Neither left a recording behind.
    expect(bundle.stop("t")).toBeNull();
  });

  it("records interactions only when asked", async () => {
    document.body.innerHTML = `<main><button id="b">Save</button></main>`;
    bundle.start({ selector: "main", token: "t" });
    document.getElementById("b")!.click();
    await tick();
    expect(bundle.stop("t")).toEqual([]);
    bundle.start({ selector: "main", token: "t", interactions: true });
    document.getElementById("b")!.click();
    await tick();
    expect(bundle.stop("t")).toMatchObject([
      { kind: "click", target: { role: "button", name: "Save" } },
    ]);
  });

  it("names a focused node in strict mode as a strict tree does", async () => {
    document.body.innerHTML = `<main><div contenteditable="true"><a href="#" id="a">my secret draft</a></div></main>`;
    bundle.start({ selector: "main", token: "t", redactInput: true });
    document.getElementById("a")!.focus();
    await tick();
    expect(JSON.stringify(bundle.stop("t"))).not.toMatch(/secret/);
  });
});

describe("pages that work against the recorder", () => {
  const payloads = () => {
    const sent: string[] = [];
    g.__send = (payload: string) => sent.push(payload);
    return sent;
  };
  const streamed = (sent: string[]) =>
    sent.flatMap((p) => {
      const parsed = JSON.parse(p) as { events?: unknown };
      return Array.isArray(parsed.events) ? parsed.events : [];
    });

  it("follows a root the page replaces without a navigation", async () => {
    document.body.innerHTML = `<main id="old"><a href="#" id="one">One</a></main>`;
    const sent = payloads();
    bundle.start({ selector: "main", token: "t", binding: "__send" });
    document.getElementById("one")!.focus();
    await tick();
    const fresh = document.createElement("main");
    fresh.innerHTML = `<button id="go">Go</button><p role="status" id="s"></p>`;
    document.getElementById("old")!.replaceWith(fresh);
    await tick();
    document.getElementById("go")!.focus();
    document.getElementById("s")!.textContent = "Loaded.";
    await tick();
    const all = bundle.stop("t")!;
    expect(all).toMatchObject([
      { kind: "focus", stop: { name: "One" } },
      { kind: "focus", stop: null },
      { kind: "focus", stop: { role: "button", name: "Go" } },
      { kind: "announce", text: "Loaded." },
    ]);
    // Everything streamed out too, the old root's tail included.
    expect(streamed(sent)).toEqual(JSON.parse(JSON.stringify(all)));
  });

  it("follows the document's new body under the default root", async () => {
    document.body.innerHTML = `<a href="#" id="one">One</a>`;
    bundle.start({ selector: "body", token: "t" });
    const fresh = document.createElement("body");
    fresh.innerHTML = `<button id="go">Go</button>`;
    document.documentElement.replaceChild(fresh, document.body);
    await tick();
    document.getElementById("go")!.focus();
    await tick();
    expect(bundle.stop("t")).toMatchObject([
      { kind: "focus", stop: { role: "button", name: "Go" } },
    ]);
  });

  it("streams through a page's own Array.prototype.toJSON, and one that throws", async () => {
    const proto = Array.prototype as unknown as { toJSON?: () => unknown };
    for (const toJSON of [
      () => "[as Prototype.js returns it]",
      () => {
        throw new Error("page toJSON");
      },
    ]) {
      document.body.innerHTML = `<main><button id="b">Save</button></main>`;
      const sent = payloads();
      proto.toJSON = toJSON;
      try {
        bundle.start({ selector: "main", token: "t", binding: "__send" });
        document.getElementById("b")!.focus();
        await tick();
        expect(streamed(sent)).toMatchObject([
          { kind: "focus", stop: { name: "Save" } },
        ]);
      } finally {
        delete proto.toJSON;
        bundle.stop("t");
      }
    }
  });

  it("stops when the page is hidden, so none is left without an owner", () => {
    document.body.innerHTML = `<main></main>`;
    bundle.start({ selector: "main", token: "t" });
    dispatchEvent(new Event("pagehide"));
    expect(bundle.stop("t")).toBeNull();
    // And a new one can start.
    bundle.start({ selector: "main", token: "u" });
    expect(bundle.stop("u")).toEqual([]);
  });
});
