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
  root: "timeline.ts startPageTimeline().root()",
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

  it("says which element it is bound to, whatever the selector names by then", () => {
    document.body.innerHTML = `<main><p id="a" hidden>One</p><p id="b">Two</p></main>`;
    const bound = document.getElementById("a")!;
    bundle.start({ selector: "p[hidden]", token: "t" });
    expect(bundle.root("t")).toBe(bound);
    expect(bundle.root("u")).toBeNull();
    // The selector names nothing now, then the other paragraph.
    bound.hidden = false;
    expect(bundle.root("t")).toBe(bound);
    document.getElementById("b")!.hidden = true;
    expect(bundle.root("t")).toBe(bound);
    bundle.stop("t");
    expect(bundle.root("t")).toBeNull();
  });

  it("is bound to no element once the root has left the document", async () => {
    document.body.innerHTML = `<main id="old"></main>`;
    bundle.start({ selector: "main", token: "t" });
    document.getElementById("old")!.replaceWith(document.createElement("main"));
    await tick();
    expect(bundle.root("t")).toBeNull();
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

  it("records interactions unless told not to", async () => {
    document.body.innerHTML = `<main><button id="b">Save</button></main>`;
    bundle.start({ selector: "main", token: "t" });
    document.getElementById("b")!.click();
    await tick();
    expect(bundle.stop("t")).toMatchObject([
      { kind: "click", target: { role: "button", name: "Save" } },
    ]);
    bundle.start({ selector: "main", token: "t", interactions: false });
    document.getElementById("b")!.click();
    await tick();
    expect(bundle.stop("t")).toEqual([]);
  });

  it("names a focused node in strict mode as a strict tree does", async () => {
    document.body.innerHTML = `<main><div contenteditable="true"><a href="#" id="a">my secret draft</a></div></main>`;
    bundle.start({ selector: "main", token: "t", redactInput: true });
    document.getElementById("a")!.focus();
    await tick();
    expect(JSON.stringify(bundle.stop("t"))).not.toMatch(/secret/);
  });
});

describe("watchPart", () => {
  /** A card's expiry month, and a list of months its field comes to name
   *  only once `link()` runs, as a popup that opens late does. */
  const months = (chosen: number) =>
    `<input id="m" role="combobox" autocomplete="cc-exp-month">` +
    `<button id="open">Open</button><ul id="lb" role="listbox">` +
    [1, 2, 3]
      .map(
        (n) =>
          `<li id="o${n}" role="option" tabindex="${n === chosen ? 0 : -1}" aria-selected="${n === chosen}">0${n}</li>`,
      )
      .join("") +
    `</ul><button id="pay">Pay</button>`;
  const link = () =>
    document.getElementById("m")!.setAttribute("aria-controls", "lb");

  /** What the binding is told besides its runs, for a recording on
   *  `selector` over a page that links its list and focuses the chosen
   *  month. */
  async function told(selector: string, chosen: number, watchPart = true) {
    document.body.innerHTML = months(chosen);
    const sent: string[] = [];
    g.__send = (payload: string) => sent.push(payload);
    bundle.start({ selector, token: "t", binding: "__send", watchPart });
    document.getElementById("open")!.focus();
    await tick();
    link();
    document.getElementById(`o${chosen}`)!.focus();
    await tick();
    document.getElementById("pay")!.focus();
    await tick();
    bundle.stop("t");
    return sent
      .map((p) => JSON.parse(p) as Record<string, unknown>)
      .filter((p) => !("events" in p));
  }

  it("says once that the root came to hold part of a withheld choice, wherever focus went", async () => {
    const part = [
      { token: "t", started: true },
      { token: "t", part: true },
    ];
    // The same for the month the root is and for another: the page is
    // asked how it is built, not where its chosen option is.
    expect(await told("#o2", 2)).toEqual(part);
    expect(await told("#o2", 3)).toEqual(part);
  });

  it.each([["body"], ["#lb"], ["#pay"]])(
    "says nothing for a root that holds the whole choice or none of it, %s",
    async (selector) => {
      expect(await told(selector, 2)).toEqual([{ token: "t", started: true }]);
    },
  );

  it("says so as it starts, on a root that is part of one already", () => {
    document.body.innerHTML = months(2);
    link();
    const sent: string[] = [];
    g.__send = (payload: string) => sent.push(payload);
    bundle.start({
      selector: "#o3",
      token: "t",
      binding: "__send",
      watchPart: true,
    });
    expect(sent.map((p) => JSON.parse(p) as unknown)).toEqual([
      { token: "t", started: true },
      { token: "t", part: true },
    ]);
  });

  it("asks nothing unless told to", async () => {
    expect(await told("#o2", 2, false)).toEqual([
      { token: "t", started: true },
    ]);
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

  it("ends when the page replaces the root, keeping what came before, and says so", async () => {
    document.body.innerHTML = `<main id="old"><a href="#" id="one">One</a></main>`;
    const sent = payloads();
    bundle.start({ selector: "main", token: "t", binding: "__send" });
    document.getElementById("one")!.focus();
    await tick();
    const fresh = document.createElement("main");
    fresh.innerHTML = `<button id="go">Go</button>`;
    document.getElementById("old")!.replaceWith(fresh);
    await tick();
    document.getElementById("go")!.focus();
    await tick();
    const all = bundle.stop("t")!;
    // Nothing from the new root: the recording ended at the swap.
    expect(JSON.stringify(all)).not.toContain("Go");
    expect(all[0]).toMatchObject({ kind: "focus", stop: { name: "One" } });
    // Everything it recorded streamed out, then the end, last.
    expect(streamed(sent)).toEqual(JSON.parse(JSON.stringify(all)));
    // The end sends any run that hadn't left ahead of itself. In practice
    // there is little: what happens in the old root as it goes leaves with
    // it, so core reads nothing there when the block settles.
    expect(JSON.parse(sent.at(-1)!)).toEqual({ token: "t", ended: "detached" });
  });

  it("ends when the page replaces the body under the default root", async () => {
    document.body.innerHTML = `<a href="#" id="one">One</a>`;
    const sent = payloads();
    bundle.start({ selector: "body", token: "t", binding: "__send" });
    const fresh = document.createElement("body");
    document.documentElement.replaceChild(fresh, document.body);
    await tick();
    expect(JSON.parse(sent.at(-1)!)).toEqual({ token: "t", ended: "detached" });
    expect(bundle.stop("t")).toEqual([]);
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
