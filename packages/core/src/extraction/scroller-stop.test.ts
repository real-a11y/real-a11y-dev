import { afterEach, describe, expect, it, vi } from "vitest";

import { getTabSequence } from "../query/tab-sequence.js";

import { extractA11yTree } from "./a11y-extractor.js";
import { isFocusable } from "./focusability.js";

/**
 * jsdom has no layout, so a scroller is made to overflow by stubbing the two
 * reads the walk makes. What it asks of the descendants is the rule under test.
 */
function overflow(el: Element, on = true): void {
  Object.defineProperty(el, "scrollHeight", { value: on ? 400 : 0 });
  Object.defineProperty(el, "clientHeight", { value: on ? 40 : 0 });
}

function sequence(html: string, scrollers: string[]): string[] {
  document.body.innerHTML = html;
  for (const sel of scrollers) overflow(document.querySelector(sel)!);
  const tree = extractA11yTree(document.body);
  return getTabSequence(tree).map(
    (n) => n.a11y.name || n.dom?.attributes?.id || n.a11y.role,
  );
}

// Longhands: jsdom does not expand the `overflow` shorthand as a browser does.
const SCROLL = "overflow-y:auto;height:40px";

describe("a keyboard-focusable scroller", () => {
  it("is a stop when it overflows and holds none", () => {
    expect(
      sequence(
        `<div id="s" style="${SCROLL}"><p>tall</p></div><button>end</button>`,
        ["#s"],
      ),
    ).toEqual(["s", "end"]);
  });

  it("is not one with no layout, as in jsdom", () => {
    expect(
      sequence(
        `<div id="s" style="${SCROLL}"><p>tall</p></div><button>end</button>`,
        [],
      ),
    ).toEqual(["end"]);
  });

  it("is not one when overflow is hidden, or with a negative tabindex", () => {
    expect(
      sequence(
        `<div id="s" style="overflow-y:hidden"><p>x</p></div><div id="t" tabindex="-1" style="${SCROLL}">x</div><button>end</button>`,
        ["#s", "#t"],
      ),
    ).toEqual(["end"]);
  });

  it("stays one stop with tabindex=0", () => {
    expect(
      sequence(
        `<div id="s" tabindex="0" style="${SCROLL}"><p>x</p></div><button>end</button>`,
        ["#s"],
      ),
    ).toEqual(["s", "end"]);
  });

  it("gives way to a stop inside it", () => {
    expect(
      sequence(
        `<div id="s" style="${SCROLL}"><button>in</button></div><button>end</button>`,
        ["#s"],
      ),
    ).toEqual(["in", "end"]);
  });

  it("does not count what is not a stop", () => {
    expect(
      sequence(
        `<div id="s" style="${SCROLL}"><button tabindex="-1">a</button><button disabled>b</button><button style="visibility:hidden">c</button><button inert>d</button><a>e</a></div><button>end</button>`,
        ["#s"],
      ),
    ).toEqual(["s", "end"]);
  });

  it("is not one when it is itself inert or visibility: hidden", () => {
    expect(
      sequence(
        `<div id="s" inert style="${SCROLL}"><p>x</p></div><div id="t" style="${SCROLL};visibility:hidden"><p>x</p></div><button>end</button>`,
        ["#s", "#t"],
      ),
    ).toEqual(["end"]);
  });

  it("lists only the inner one of two nested scrollers", () => {
    expect(
      sequence(
        `<div id="o" style="${SCROLL}"><div id="i" style="${SCROLL}"><p>x</p></div></div><button>end</button>`,
        ["#o", "#i"],
      ),
    ).toEqual(["i", "end"]);
  });

  it("leaves isFocusable() and the element's role alone", () => {
    document.body.innerHTML = `<div id="s" style="${SCROLL}"><p>x</p></div>`;
    const el = document.querySelector("#s")!;
    overflow(el);
    expect(isFocusable(el, null)).toBe(false);
    const tree = extractA11yTree(document.body);
    const node = [...tree.nodes.values()].find(
      (n) => n.dom?.attributes?.id === "s",
    )!;
    expect(node.a11y.role).toBe("generic");
    expect(node.interaction?.actions).toContain("focus");
  });

  describe("by browser version", () => {
    afterEach(() => vi.unstubAllGlobals());
    const html = `<div id="s" style="${SCROLL}"><p>x</p></div><button>end</button>`;
    const withUa = (userAgent: string) =>
      vi.stubGlobal("navigator", { userAgent });

    it("is not one before Chrome 130, which skips scrollers", () => {
      withUa("Mozilla/5.0 (X11; Linux x86_64) Chrome/129.0.0.0 Safari/537.36");
      expect(sequence(html, ["#s"])).toEqual(["end"]);
    });

    it("is one from Chrome 130", () => {
      withUa("Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0.0.0 Safari/537.36");
      expect(sequence(html, ["#s"])).toEqual(["s", "end"]);
    });
  });

  it("is not one under an inert shadow host", () => {
    document.body.innerHTML = `<div id="h" inert></div><button>end</button>`;
    const root = document.getElementById("h")!.attachShadow({ mode: "open" });
    root.innerHTML = `<div id="s" style="${SCROLL}"><p>x</p></div>`;
    overflow(root.getElementById("s")!);
    const tree = extractA11yTree(document.body);
    expect(getTabSequence(tree).map((n) => n.a11y.name || n.a11y.role)).toEqual(
      ["end"],
    );
  });
});
