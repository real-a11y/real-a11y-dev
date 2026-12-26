// @vitest-environment jsdom
//
// The rest of this package's unit tests are Node-side (URL gating, option
// shaping), but these functions are DOM code that happens to be *delivered*
// over CDP — so they're tested as DOM code, against the same jsdom the core
// dispatcher they mirror is tested in.

import { ActionDispatcher, ElementRefMap } from "@real-a11y-dev/core";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  PAGE_CLICK_SOURCE,
  type PageActionMarker,
  pageFocus,
  pageType,
} from "./page-actions.js";

/**
 * `pageClick` exactly as the CDP backend sends it: rebuilt from its source
 * text, so a reference to anything outside it fails here as it would in the
 * page.
 */

const pageClick = new Function(`return ${PAGE_CLICK_SOURCE}`)() as (
  this: Element,
  exclude?: readonly string[],
) => PageActionMarker;

/** Call an in-page function the way `Runtime.callFunctionOn` does: as `this`. */
function on<A extends unknown[], R>(
  fn: (this: Element, ...args: A) => R,
  el: Element,
  ...args: A
): R {
  return fn.call(el, ...args);
}

/** Record the event types an element sees, in order. */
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

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("pageClick", () => {
  it("fires the full pointer/mouse/click sequence, not a bare click", () => {
    // Regression: the CDP backend used to call `element.click()`, which fires
    // `click` alone. jsaction / Material-ripple handlers gate on the pointer
    // sequence, so those pages saw nothing and the tool still reported success.
    const el = document.createElement("button");
    document.body.appendChild(el);
    const seen = record(el, POINTER_SEQUENCE);

    expect(on(pageClick, el)).toEqual({ ok: true });
    expect(seen).toEqual(POINTER_SEQUENCE);
  });

  it("triggers a pointerdown-only handler (the jsaction failure mode)", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const handler = vi.fn();
    el.addEventListener("pointerdown", handler);

    expect(on(pageClick, el)).toEqual({ ok: true });
    expect(handler).toHaveBeenCalledOnce();
  });

  it("redirects a click on a treeitem wrapper to its inner link (Drive shape)", () => {
    // The wrapper has no handler; the real one is delegated and finds its
    // target with closest(). Dispatching on the wrapper sets event.target to
    // the wrapper, whose closest() walk goes upward — away from the link — so
    // the handler no-ops.
    const row = document.createElement("div");
    row.setAttribute("role", "treeitem");
    const link = document.createElement("a");
    link.setAttribute("href", "#doc");
    row.appendChild(link);
    document.body.appendChild(row);

    const targets: (EventTarget | null)[] = [];
    row.addEventListener("click", (e) => targets.push(e.target));

    expect(on(pageClick, row)).toEqual({ ok: true });
    expect(targets).toEqual([link]);
  });

  it("leaves a well-formed composite wrapper alone when it owns the handler", () => {
    // Reach/Radix/APG shape: the treeitem itself is the control. Nothing
    // matches the descendant query, so the wrapper is clicked unchanged.
    const row = document.createElement("div");
    row.setAttribute("role", "treeitem");
    row.appendChild(document.createTextNode("Report.pdf"));
    document.body.appendChild(row);

    const targets: (EventTarget | null)[] = [];
    row.addEventListener("click", (e) => targets.push(e.target));

    expect(on(pageClick, row)).toEqual({ ok: true });
    expect(targets).toEqual([row]);
  });

  it("never hands a click on to a control the caller left out", () => {
    document.body.innerHTML =
      '<div role="row"><span class="tools"><button>Mock</button></span>' +
      '<a href="#order">Order 1</a></div>';
    const row = document.querySelector('[role="row"]')!;
    const targets: string[] = [];
    row.addEventListener("click", (e) =>
      targets.push((e.target as Element).tagName),
    );

    // The first control, the next one when that is out, and the row when
    // both are.
    on(pageClick, row);
    on(pageClick, row, [".gone", ".tools"]);
    on(pageClick, row, [".tools", "a"]);
    // Read from the document, as the tree's cut was: `:scope` is its root.
    on(pageClick, row, [":scope > body .tools"]);
    expect(targets).toEqual(["BUTTON", "A", "DIV", "A"]);
  });

  it("reads what was left out as the page's own document's, not a shadow root's", () => {
    // `.tools` named nothing in here when the tree was read.
    const host = document.createElement("div");
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML =
      '<div role="row"><span class="tools"><button>Open</button></span></div>';
    const row = shadow.querySelector('[role="row"]')!;
    const targets: string[] = [];
    row.addEventListener("click", (e) =>
      targets.push((e.target as Element).tagName),
    );
    on(pageClick, row, [".tools"]);
    expect(targets).toEqual(["BUTTON"]);
  });
});

describe("pageClick moves focus as a real click does", () => {
  // A real press runs the HTML focusing steps (focus trigger "click") before
  // the click event; a dispatched `mousedown` has no default action, so the
  // click itself has to move focus. Chromium is the reference for where it
  // lands (decision record in the PR that added this).
  it("focuses the target before its click handler runs", () => {
    document.body.innerHTML = `<input id="name"><button id="save">Save</button>`;
    const save = document.getElementById("save") as Element;
    let activeInClick: Element | null = null;
    save.addEventListener("click", () => {
      activeInClick = document.activeElement;
    });

    expect(on(pageClick, save)).toEqual({ ok: true });
    expect(activeInClick).toBe(save);
    expect(document.activeElement).toBe(save);
  });

  it("moves focus at the press, between mousedown and mouseup", () => {
    document.body.innerHTML = `<button id="b">go</button>`;
    const b = document.getElementById("b") as Element;
    const seen: string[] = [];
    for (const type of [...POINTER_SEQUENCE, "focus"]) {
      b.addEventListener(type, () => seen.push(type));
    }
    on(pageClick, b);
    expect(seen).toEqual([
      "pointerdown",
      "mousedown",
      "focus",
      "pointerup",
      "mouseup",
      "click",
    ]);
  });

  it("focuses the nearest focusable ancestor of a target that can't take it", () => {
    document.body.innerHTML = `<button id="b"><span id="s">go</span></button>`;
    on(pageClick, document.getElementById("s") as Element);
    expect(document.activeElement).toBe(document.getElementById("b"));
  });

  it("takes focus off a field when the click lands on nothing focusable", () => {
    document.body.innerHTML = `<input id="name"><h1 id="h">Order</h1>`;
    (document.getElementById("name") as HTMLElement).focus();
    on(pageClick, document.getElementById("h") as Element);
    expect(document.activeElement).toBe(document.body);
  });

  it("keeps focus where it is when the page cancels mousedown", () => {
    // Custom selects and menus cancel mousedown to keep focus on their trigger.
    document.body.innerHTML = `<input id="name"><button id="opt">One</button>`;
    const name = document.getElementById("name") as HTMLElement;
    const opt = document.getElementById("opt") as Element;
    opt.addEventListener("mousedown", (e) => e.preventDefault());
    name.focus();
    on(pageClick, opt);
    expect(document.activeElement).toBe(name);
  });

  it("leaves an already-focused target focused, with no second focus event", () => {
    document.body.innerHTML = `<button id="b">go</button>`;
    const b = document.getElementById("b") as HTMLElement;
    b.focus();
    const seen = record(b, ["focus", "blur"]);
    on(pageClick, b);
    expect(seen).toEqual([]);
    expect(document.activeElement).toBe(b);
  });

  it("focuses through a shadow root to its host's focusable ancestor", () => {
    document.body.innerHTML = `<button id="b"><x-label></x-label></button>`;
    const host = document.querySelector("x-label") as Element;
    const inner = document.createElement("span");
    host.attachShadow({ mode: "open" }).appendChild(inner);
    on(pageClick, inner);
    expect(document.activeElement).toBe(document.getElementById("b"));
  });

  it("climbs past a form whose controls shadow parentNode, focus and blur", () => {
    // A plain `form.parentNode` would be the input named so, whose parent is
    // the form again: the climb would never end.
    document.body.innerHTML = `<div tabindex="-1" id="outer"><form>
      <input name="parentNode"><input name="focus"><input name="blur">
      <input name="assignedSlot"><span id="s">text</span></form></div>`;
    on(pageClick, document.getElementById("s") as Element);
    expect(document.activeElement).toBe(document.getElementById("outer"));
  });

  it("leaves focus where a focus trap sends it back", () => {
    // A trap that refocuses the field when anything else takes focus: the
    // button did take focus, so the climb stops there and blurs nothing.
    document.body.innerHTML = `<input id="name"><div tabindex="-1"><button id="b">go</button></div>`;
    const name = document.getElementById("name") as HTMLElement;
    name.focus();
    const trap = (e: FocusEvent): void => {
      if (e.target !== name) name.focus();
    };
    document.addEventListener("focusin", trap);
    onTestFinished(() => document.removeEventListener("focusin", trap));
    on(pageClick, document.getElementById("b") as Element);
    expect(document.activeElement).toBe(name);
  });

  it("moves nothing for a target no pointer can reach (inert)", () => {
    document.body.innerHTML = `<input id="name"><div inert><button id="b">go</button></div>`;
    const name = document.getElementById("name") as HTMLElement;
    name.focus();
    on(pageClick, document.getElementById("b") as Element);
    expect(document.activeElement).toBe(name);
  });

  it("takes focus off the deepest holder, inside a shadow root", () => {
    document.body.innerHTML = `<x-field></x-field><h1 id="h">Order</h1>`;
    const host = document.querySelector("x-field") as Element;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<input id="inner">`;
    (shadow.getElementById("inner") as HTMLElement).focus();
    on(pageClick, document.getElementById("h") as Element);
    expect(shadow.activeElement).toBeNull();
    expect(document.activeElement).toBe(document.body);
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

  it("focuses the redirected control of a composite wrapper", () => {
    document.body.innerHTML = `<div role="menuitem" id="row"><a href="#go" id="go">Go</a></div>`;
    on(pageClick, document.getElementById("row") as Element);
    expect(document.activeElement).toBe(document.getElementById("go"));
  });
});

describe("pageFocus", () => {
  it("focuses and flags a text field with its real input type", () => {
    const input = document.createElement("input");
    input.type = "email";
    document.body.appendChild(input);

    expect(on(pageFocus, input)).toEqual({
      ok: true,
      requiresInput: true,
      inputType: "email",
    });
    expect(document.activeElement).toBe(input);
  });

  it("does not call <input type=image> a text field", () => {
    // Regression: the replaced check was a deny-list that excluded only
    // button/submit/reset/checkbox/radio/file/range/hidden — so an image
    // button (and every input type added since) was advertised as typeable.
    const input = document.createElement("input");
    input.type = "image";
    document.body.appendChild(input);

    expect(on(pageFocus, input)).toEqual({ ok: true });
  });

  it("flags a contenteditable and an ARIA textbox", () => {
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const ariaBox = document.createElement("span");
    ariaBox.setAttribute("role", "textbox");
    ariaBox.tabIndex = 0;
    document.body.append(editable, ariaBox);

    expect(on(pageFocus, editable).requiresInput).toBe(true);
    expect(on(pageFocus, ariaBox).requiresInput).toBe(true);
  });

  it("refuses an element that cannot take focus", () => {
    // `focus()` comes from the HTMLOrSVGElement mixin, so HTML *and* SVG
    // elements all have it. An element in some other namespace is a plain
    // Element with no focus method at all — the case the guard is for.
    const el = document.createElementNS("urn:example:widgets", "dial");
    document.body.appendChild(el);

    expect(on(pageFocus, el)).toEqual({ ok: false, reason: "not-focusable" });
  });
});

describe("pageType", () => {
  it("writes through the prototype setter and fires input + change", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    const seen = record(input, ["input", "change"]);

    expect(on(pageType, input, "hello")).toEqual({ ok: true });
    expect(input.value).toBe("hello");
    expect(seen).toEqual(["input", "change"]);
  });

  it("writes into a textarea through its own prototype setter", () => {
    // The input and textarea setters brand-check their receiver and throw on
    // the wrong element type, so the prototype must match the element.
    const area = document.createElement("textarea");
    document.body.appendChild(area);

    expect(on(pageType, area, "multi\nline")).toEqual({ ok: true });
    expect(area.value).toBe("multi\nline");
  });

  it("leaves the DOM alone when an editor consumes beforeinput", () => {
    // Regression: the CDP backend wrote `textContent` unconditionally.
    // ProseMirror/Lexical/Draft insert into their own model from beforeinput
    // and then re-render, reverting our write — so the text appeared to land
    // and then vanished.
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    editor.textContent = "model-owned";
    document.body.appendChild(editor);

    const handled = vi.fn((e: Event) => e.preventDefault());
    editor.addEventListener("beforeinput", handled);

    expect(on(pageType, editor, "typed")).toEqual({ ok: true });
    expect(handled).toHaveBeenCalledOnce();
    expect(editor.textContent).toBe("model-owned");
  });

  it("writes plain contenteditable itself when nothing handles beforeinput", () => {
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    document.body.appendChild(editable);
    const seen = record(editable, ["input"]);

    expect(on(pageType, editable, "typed")).toEqual({ ok: true });
    expect(editable.textContent).toBe("typed");
    expect(seen).toEqual(["input"]);
  });

  it("refuses an element that takes no text", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);

    expect(on(pageType, el, "x")).toEqual({
      ok: false,
      reason: "not-a-text-field",
    });
  });

  it("never returns the typed text (R1)", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    const secret = "hunter2-lives-here";

    const marker = on(pageType, input, secret);
    expect(JSON.stringify(marker)).not.toContain("hunter2");
    expect(input.value).toBe(secret); // it did land in the page
  });
});

describe("parity with core's ActionDispatcher", () => {
  // These functions are hand-mirrored from core because they must serialize to
  // self-contained source (see the module docstring). That duplication is only
  // safe if it's pinned: run both implementations over identical DOM and
  // require the same observable outcome.
  function bothWays(build: () => Element): {
    viaCore: string[];
    viaPage: string[];
  } {
    const types = [...POINTER_SEQUENCE, "input", "change"];

    document.body.innerHTML = "";
    const coreEl = build();
    const refs = new ElementRefMap();
    refs.set("n1", coreEl);
    const viaCore = record(coreEl, types);
    new ActionDispatcher(refs).dispatch({ nodeId: "n1", action: "click" });

    document.body.innerHTML = "";
    const pageEl = build();
    const viaPage = record(pageEl, types);
    on(pageClick, pageEl);

    return { viaCore, viaPage };
  }

  it("clicks a plain button identically", () => {
    const { viaCore, viaPage } = bothWays(() => {
      const el = document.createElement("button");
      document.body.appendChild(el);
      return el;
    });
    expect(viaPage).toEqual(viaCore);
    expect(viaPage).toEqual(POINTER_SEQUENCE);
  });

  it("retargets a composite wrapper identically", () => {
    const { viaCore, viaPage } = bothWays(() => {
      const row = document.createElement("div");
      row.setAttribute("role", "menuitem");
      const link = document.createElement("a");
      link.setAttribute("href", "#go");
      row.appendChild(link);
      document.body.appendChild(row);
      return row;
    });
    // Both retarget to the inner link, so the wrapper sees the bubbled events
    // in the same order — and neither dispatches directly on the wrapper.
    expect(viaPage).toEqual(viaCore);
  });

  it("leaves focus in the same place as core's dispatcher", () => {
    const shapes = [
      `<input id="f"><button id="t">Save</button>`,
      `<input id="f"><button><span id="t">Save</span></button>`,
      `<input id="f"><h1 id="t">Order</h1>`,
      `<input id="f"><button id="t" onmousedown="event.preventDefault()">One</button>`,
    ];
    for (const html of shapes) {
      const landed: string[] = [];
      for (const viaPage of [false, true]) {
        document.body.innerHTML = html;
        (document.getElementById("f") as HTMLElement).focus();
        const target = document.getElementById("t") as Element;
        if (viaPage) {
          on(pageClick, target);
        } else {
          const refs = new ElementRefMap();
          refs.set("n1", target);
          new ActionDispatcher(refs).dispatch({
            nodeId: "n1",
            action: "click",
          });
        }
        const active = document.activeElement;
        landed.push(active?.id || active?.tagName || "none");
      }
      expect(landed[1], html).toBe(landed[0]);
    }
  });

  it("agrees on which elements accept text entry", () => {
    // core reports requiresInput; these report the same boolean (with a more
    // specific inputType, the one intentional divergence).
    const cases: [string, string | null][] = [
      ["input", "text"],
      ["input", "email"],
      ["input", "checkbox"],
      ["input", "image"],
      ["input", "file"],
      ["textarea", null],
      ["div", null],
    ];

    for (const [tag, type] of cases) {
      document.body.innerHTML = "";
      const build = () => {
        const el = document.createElement(tag);
        if (type) el.setAttribute("type", type);
        document.body.appendChild(el);
        return el;
      };

      const coreEl = build();
      const refs = new ElementRefMap();
      refs.set("n1", coreEl);
      const coreResult = new ActionDispatcher(refs).dispatch({
        nodeId: "n1",
        action: "focus",
      });

      document.body.innerHTML = "";
      const pageResult = on(pageFocus, build());

      expect(
        { tag, type, requiresInput: pageResult.requiresInput === true },
        `${tag}[type=${type}]`,
      ).toEqual({
        tag,
        type,
        requiresInput: coreResult.requiresInput === true,
      });
    }
  });

  it("types into a native input identically", () => {
    document.body.innerHTML = "";
    const coreEl = document.createElement("input");
    document.body.appendChild(coreEl);
    const refs = new ElementRefMap();
    refs.set("n1", coreEl);
    const coreSeen = record(coreEl, ["input", "change"]);
    new ActionDispatcher(refs).dispatch({
      nodeId: "n1",
      action: "type",
      payload: { value: "shared" },
    });

    document.body.innerHTML = "";
    const pageEl = document.createElement("input");
    document.body.appendChild(pageEl);
    const pageSeen = record(pageEl, ["input", "change"]);
    on(pageType, pageEl, "shared");

    expect(pageSeen).toEqual(coreSeen);
    expect(pageEl.value).toBe(coreEl.value);
  });

  it("composes the same typing events, so a document hears them from a shadow root", () => {
    // `input` and `beforeinput` are composed natively and `change` is not.
    // A field inside an open shadow root shows the difference: only a
    // composed event leaves the root and reaches the document.
    function typed(markup: string, act: (el: HTMLElement) => void): string[] {
      document.body.innerHTML = `<div id="host"></div>`;
      const shadow = document
        .getElementById("host")!
        .attachShadow({ mode: "open" });
      shadow.innerHTML = markup;
      const el = shadow.firstElementChild as HTMLElement;
      const heard: string[] = [];
      const types = ["beforeinput", "input", "change"];
      const listener = (event: Event): void => {
        heard.push(event.type);
      };
      for (const type of types) document.addEventListener(type, listener);
      try {
        act(el);
      } finally {
        for (const type of types) document.removeEventListener(type, listener);
      }
      return heard;
    }
    const viaCore = (el: HTMLElement): void => {
      const refs = new ElementRefMap();
      refs.set("n1", el);
      new ActionDispatcher(refs).dispatch({
        nodeId: "n1",
        action: "type",
        payload: { value: "shared" },
      });
    };
    const viaPage = (el: HTMLElement): void => {
      on(pageType, el, "shared");
    };

    for (const markup of [
      `<input>`,
      `<textarea></textarea>`,
      `<div contenteditable="true"></div>`,
    ]) {
      const core = typed(markup, viaCore);
      expect(typed(markup, viaPage), markup).toEqual(core);
      expect(core, markup).toEqual(
        markup.startsWith("<div") ? ["beforeinput", "input"] : ["input"],
      );
    }
  });

  it("leaves an editor in a shadow root alone when the document cancels its beforeinput, as core does", () => {
    function cancelled(act: (el: HTMLElement) => void): string {
      document.body.innerHTML = `<div id="host"></div>`;
      const shadow = document
        .getElementById("host")!
        .attachShadow({ mode: "open" });
      shadow.innerHTML = `<div contenteditable="true">original</div>`;
      const el = shadow.firstElementChild as HTMLElement;
      const cancel = (e: Event): void => e.preventDefault();
      document.addEventListener("beforeinput", cancel);
      try {
        act(el);
      } finally {
        document.removeEventListener("beforeinput", cancel);
      }
      return el.textContent ?? "";
    }
    const viaCore = cancelled((el) => {
      const refs = new ElementRefMap();
      refs.set("n1", el);
      new ActionDispatcher(refs).dispatch({
        nodeId: "n1",
        action: "type",
        payload: { value: "typed" },
      });
    });
    expect(viaCore).toBe("original");
    expect(cancelled((el) => on(pageType, el, "typed"))).toBe(viaCore);
  });
});
