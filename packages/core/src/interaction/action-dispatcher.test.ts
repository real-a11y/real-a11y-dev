import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { ElementRefMap } from "../utils/element-ref.js";

import { ActionDispatcher } from "./action-dispatcher.js";

describe("ActionDispatcher", () => {
  let refs: ElementRefMap;
  let dispatcher: ActionDispatcher;

  beforeEach(() => {
    document.body.innerHTML = "";
    refs = new ElementRefMap();
    dispatcher = new ActionDispatcher(refs);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  describe("click moves focus as a real press does", () => {
    it("focuses the target before its click handler runs", () => {
      document.body.innerHTML = `<input id="name"><button id="save">Save</button>`;
      const save = document.getElementById("save") as Element;
      refs.set("n1", save);
      let activeInClick: Element | null = null;
      save.addEventListener("click", () => {
        activeInClick = document.activeElement;
      });
      expect(dispatcher.dispatch({ nodeId: "n1", action: "click" })).toEqual({
        success: true,
      });
      expect(activeInClick).toBe(save);
    });

    it("focuses the nearest focusable ancestor of the target", () => {
      document.body.innerHTML = `<button id="b"><span id="s">go</span></button>`;
      refs.set("n1", document.getElementById("s") as Element);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(document.activeElement).toBe(document.getElementById("b"));
    });

    it("takes focus off a field when nothing under the press can take it", () => {
      document.body.innerHTML = `<input id="name"><h1 id="h">Order</h1>`;
      (document.getElementById("name") as HTMLElement).focus();
      refs.set("n1", document.getElementById("h") as Element);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(document.activeElement).toBe(document.body);
    });

    it("keeps focus where it is when the page cancels mousedown", () => {
      document.body.innerHTML = `<input id="name"><button id="opt">One</button>`;
      const name = document.getElementById("name") as HTMLElement;
      const opt = document.getElementById("opt") as Element;
      opt.addEventListener("mousedown", (e) => e.preventDefault());
      name.focus();
      refs.set("n1", opt);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(document.activeElement).toBe(name);
    });

    it("focuses the control a composite wrapper's click goes to", () => {
      document.body.innerHTML = `<div role="tab" id="t"><a href="#x" id="x">X</a></div>`;
      refs.set("n1", document.getElementById("t") as Element);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(document.activeElement).toBe(document.getElementById("x"));
    });

    it("focuses the slotted target's focusable ancestor across a shadow root", () => {
      document.body.innerHTML = `<x-card><span id="s">go</span></x-card>`;
      const host = document.querySelector("x-card") as Element;
      const shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `<button id="inner"><slot></slot></button>`;
      refs.set("n1", document.getElementById("s") as Element);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(shadow.activeElement).toBe(shadow.getElementById("inner"));
    });

    it("climbs past a form whose controls shadow parentNode and focus", () => {
      document.body.innerHTML = `<div tabindex="-1" id="outer"><form>
        <input name="parentNode"><input name="focus"><input name="assignedSlot">
        <span id="s">text</span></form></div>`;
      refs.set("n1", document.getElementById("s") as Element);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(document.activeElement).toBe(document.getElementById("outer"));
    });

    it("leaves focus where a focus trap sends it back", () => {
      document.body.innerHTML = `<input id="name"><div tabindex="-1"><button id="b">go</button></div>`;
      const name = document.getElementById("name") as HTMLElement;
      name.focus();
      const trap = (e: FocusEvent): void => {
        if (e.target !== name) name.focus();
      };
      document.addEventListener("focusin", trap);
      refs.set("n1", document.getElementById("b") as Element);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      document.removeEventListener("focusin", trap);
      expect(document.activeElement).toBe(name);
    });

    it("moves nothing for a target no pointer can reach (inert)", () => {
      document.body.innerHTML = `<input id="name"><div inert><button id="b">go</button></div>`;
      const name = document.getElementById("name") as HTMLElement;
      name.focus();
      refs.set("n1", document.getElementById("b") as Element);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(document.activeElement).toBe(name);
    });

    it("takes focus off the deepest holder, inside a shadow root", () => {
      document.body.innerHTML = `<x-field></x-field><h1 id="h">Order</h1>`;
      const shadow = (
        document.querySelector("x-field") as Element
      ).attachShadow({ mode: "open" });
      shadow.innerHTML = `<input id="inner">`;
      (shadow.getElementById("inner") as HTMLElement).focus();
      refs.set("n1", document.getElementById("h") as Element);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(shadow.activeElement).toBeNull();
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
      refs.set("n1", bold);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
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
      refs.set("n1", shadow.getElementById("two") as Element);
      dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(shadow.activeElement).toBe(shadow.getElementById("two"));
    });

    it("leaves focus alone with moveFocusOnClick: false, and still clicks", () => {
      document.body.innerHTML = `<input id="name"><button id="save">Save</button>`;
      const name = document.getElementById("name") as HTMLElement;
      const save = document.getElementById("save") as Element;
      const clicked = vi.fn();
      save.addEventListener("click", clicked);
      name.focus();
      refs.set("n1", save);
      new ActionDispatcher(refs, { moveFocusOnClick: false }).dispatch({
        nodeId: "n1",
        action: "click",
      });
      expect(clicked).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(name);
    });
  });

  describe("click action", () => {
    it("fires the full pointer/mouse/click sequence in order", () => {
      // Regression: handleClick used to dispatch only a synthetic
      // MouseEvent("click"). Google apps (Drive, Gmail) wire their handlers
      // through jsaction + Material ripple, which expects pointerdown →
      // mousedown → pointerup → mouseup → click. Bare clicks no-op'd silently
      // on every treeitem and tab in the Drive side panel.
      const el = document.createElement("button");
      document.body.appendChild(el);
      refs.set("n1", el);

      const seen: string[] = [];
      for (const type of [
        "pointerdown",
        "mousedown",
        "pointerup",
        "mouseup",
        "click",
      ]) {
        el.addEventListener(type, () => seen.push(type));
      }

      const result = dispatcher.dispatch({ nodeId: "n1", action: "click" });

      expect(result.success).toBe(true);
      expect(seen).toEqual([
        "pointerdown",
        "mousedown",
        "pointerup",
        "mouseup",
        "click",
      ]);
    });

    it("triggers a pointerdown-only handler (the jsaction failure mode)", () => {
      const el = document.createElement("div");
      document.body.appendChild(el);
      refs.set("n1", el);

      const handler = vi.fn();
      el.addEventListener("pointerdown", handler);

      dispatcher.dispatch({ nodeId: "n1", action: "click" });

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it("bubbles so delegated listeners on ancestors fire", () => {
      const root = document.createElement("div");
      const target = document.createElement("button");
      root.appendChild(target);
      document.body.appendChild(root);
      refs.set("n1", target);

      const delegated = vi.fn();
      root.addEventListener("click", delegated);

      dispatcher.dispatch({ nodeId: "n1", action: "click" });

      expect(delegated).toHaveBeenCalledTimes(1);
    });

    it("redirects clicks on a treeitem container to its inner role=link descendant (Drive shape)", () => {
      // Regression: Drive's tree wraps each row in `<div role="treeitem">`
      // with no event handler. The actual click handler is delegated and
      // looks for `event.target.closest('[data-target="node"]')` on a
      // descendant `<div role="link" data-target="node">`. Dispatching on
      // the wrapper made event.target the wrapper, the closest() walk went
      // upward, the handler returned null, and every Drive tree click was
      // a silent no-op even after the pointer-sequence fix in #21. The
      // `role="tree"` matters: outside one, Chromium discards the treeitem
      // role, and so does the tree this dispatcher acts on.
      document.body.innerHTML = `
        <div role="tree"><div role="treeitem" id="row">
          <div role="link" data-target="node" id="link">
            <div data-target="expander" id="exp">▸</div>
            <span>Home</span>
          </div>
        </div></div>
      `;
      const row = document.getElementById("row")!;
      const link = document.getElementById("link")!;
      const exp = document.getElementById("exp")!;
      refs.set("n1", row);

      const linkClicks = vi.fn();
      const expanderClicks = vi.fn();
      link.addEventListener("click", (e) => linkClicks(e.target));
      exp.addEventListener("click", expanderClicks);

      dispatcher.dispatch({ nodeId: "n1", action: "click" });

      expect(linkClicks).toHaveBeenCalledTimes(1);
      // event.target should be the link (or a descendant of it), not the
      // expander — the resolver explicitly skips expander descendants.
      const target = linkClicks.mock.calls[0]![0] as Element;
      expect(link.contains(target)).toBe(true);
      expect(exp.contains(target)).toBe(false);
    });

    it("falls through to the wrapper when no interactive descendant is present", () => {
      // For well-formed ARIA where the treeitem itself owns the click
      // handler (ARIA Authoring Practices reference impl, Material UI),
      // the resolver should NOT redirect.
      document.body.innerHTML = `
        <div role="treeitem" id="row">
          <span>Home</span>
        </div>
      `;
      const row = document.getElementById("row")!;
      refs.set("n1", row);

      const onClick = vi.fn();
      row.addEventListener("click", (e) => onClick(e.target));

      dispatcher.dispatch({ nodeId: "n1", action: "click" });

      expect(onClick).toHaveBeenCalledTimes(1);
      expect(onClick.mock.calls[0]![0]).toBe(row);
    });

    // `TREEITEM` is a treeitem to the browser and the tree; the redirect
    // reads the same resolved role.
    it("redirects a composite child whose role is written in another case", () => {
      document.body.innerHTML = `
        <div role="tree"><div role="TREEITEM" id="row">
          <a href="#home" id="link">Home</a>
        </div></div>
      `;
      refs.set("n1", document.getElementById("row")!);
      const onClick = vi.fn();
      document.getElementById("link")!.addEventListener("click", (e) => {
        e.preventDefault();
        onClick(e.target);
      });

      dispatcher.dispatch({ nodeId: "n1", action: "click" });

      expect(onClick).toHaveBeenCalledTimes(1);
    });

    // The descendant is found by the same resolved role: `LINK` and
    // `foo link` are links to the browser, the tree, and this redirect.
    it("redirects to a descendant whose link role is in another case or follows an unknown token", () => {
      for (const linkRole of ["LINK", "foo link"]) {
        document.body.innerHTML = `
          <div role="tree"><div role="TREEITEM" id="row">
            <div role="${linkRole}" data-target="node" id="link"><span>Home</span></div>
          </div></div>
        `;
        refs.set("n1", document.getElementById("row")!);
        const linkClicks = vi.fn();
        document
          .getElementById("link")!
          .addEventListener("click", (e) => linkClicks(e.target));

        dispatcher.dispatch({ nodeId: "n1", action: "click" });

        expect(linkClicks, linkRole).toHaveBeenCalledTimes(1);
        expect(linkClicks.mock.calls[0]![0], linkRole).toBe(
          document.getElementById("link"),
        );
      }
    });

    it("does not redirect for non-composite-child roles", () => {
      // A regular button containing a span shouldn't have its click
      // redirected to the span — the button is the natural target.
      document.body.innerHTML = `
        <button id="btn"><span id="inner">Click me</span></button>
      `;
      const btn = document.getElementById("btn")!;
      refs.set("n1", btn);

      const onClick = vi.fn();
      btn.addEventListener("click", (e) => onClick(e.target));

      dispatcher.dispatch({ nodeId: "n1", action: "click" });

      expect(onClick).toHaveBeenCalledTimes(1);
      expect(onClick.mock.calls[0]![0]).toBe(btn);
    });

    it("redirects menuitem container clicks to a nested role=button child", () => {
      // Same shape as treeitem — Gmail-style menuitem wrappers.
      document.body.innerHTML = `
        <div role="menuitem" id="row">
          <div role="button" id="action">Open</div>
        </div>
      `;
      const row = document.getElementById("row")!;
      const action = document.getElementById("action")!;
      refs.set("n1", row);

      const onAction = vi.fn();
      action.addEventListener("click", onAction);

      dispatcher.dispatch({ nodeId: "n1", action: "click" });

      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  describe("type action", () => {
    it("writes the value into an <input>", () => {
      const input = document.createElement("input");
      input.type = "text";
      document.body.appendChild(input);
      refs.set("n1", input);

      const result = dispatcher.dispatch({
        nodeId: "n1",
        action: "type",
        payload: { value: "hello" },
      });

      expect(result.success).toBe(true);
      expect(input.value).toBe("hello");
    });

    it("writes the value into a <textarea>", () => {
      // Regression: handleType used to pick HTMLInputElement.prototype.value's
      // setter unconditionally (the `||` short-circuit always returned it),
      // and calling that setter on a <textarea> throws TypeError because the
      // setter has internal-slot checks. The contact form on a11y-agency
      // surfaced this — its name/email <input>s worked but the message
      // <textarea> stayed empty.
      const ta = document.createElement("textarea");
      document.body.appendChild(ta);
      refs.set("n1", ta);

      const result = dispatcher.dispatch({
        nodeId: "n1",
        action: "type",
        payload: { value: "hello textarea" },
      });

      expect(result.success).toBe(true);
      expect(ta.value).toBe("hello textarea");
    });

    it("dispatches input and change events so frameworks observe the write", () => {
      const input = document.createElement("input");
      document.body.appendChild(input);
      refs.set("n1", input);

      const inputSpy = vi.fn();
      const changeSpy = vi.fn();
      input.addEventListener("input", inputSpy);
      input.addEventListener("change", changeSpy);

      dispatcher.dispatch({
        nodeId: "n1",
        action: "type",
        payload: { value: "x" },
      });

      expect(inputSpy).toHaveBeenCalledTimes(1);
      expect(changeSpy).toHaveBeenCalledTimes(1);
    });

    it("calls the prototype setter, bypassing instance-level setters (React-style)", () => {
      // React's controlled-input wrapper installs an instance-level setter on
      // the field that intercepts writes. The dispatcher must bypass that
      // and use the prototype's native setter so React's _valueTracker
      // notices the change on the next 'input' event.
      const input = document.createElement("input");
      document.body.appendChild(input);
      refs.set("n1", input);

      const proto = HTMLInputElement.prototype;
      const original = Object.getOwnPropertyDescriptor(proto, "value")!;
      const spy = vi.fn(function (this: HTMLInputElement, v: string) {
        original.set!.call(this, v);
      });
      Object.defineProperty(proto, "value", {
        ...original,
        set: spy,
      });

      try {
        const result = dispatcher.dispatch({
          nodeId: "n1",
          action: "type",
          payload: { value: "framework-aware" },
        });
        expect(result.success).toBe(true);
        expect(spy).toHaveBeenCalledWith("framework-aware");
      } finally {
        Object.defineProperty(proto, "value", original);
      }
    });

    it("returns an error when no string value is supplied", () => {
      const input = document.createElement("input");
      document.body.appendChild(input);
      refs.set("n1", input);

      expect(
        dispatcher.dispatch({ nodeId: "n1", action: "type", payload: {} })
          .success,
      ).toBe(false);
      expect(
        dispatcher.dispatch({
          nodeId: "n1",
          action: "type",
          payload: { value: 42 as unknown as string },
        }).success,
      ).toBe(false);
    });

    it("returns an error when the element is no longer in the DOM", () => {
      const result = dispatcher.dispatch({
        nodeId: "missing",
        action: "type",
        payload: { value: "x" },
      });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/no longer in DOM/i);
    });

    it("returns an error when the resolved element is disconnected", () => {
      const el = document.createElement("button");
      document.body.appendChild(el);
      refs.set("n1", el);
      document.body.innerHTML = "";

      expect(el.isConnected).toBe(false);
      const result = dispatcher.dispatch({ nodeId: "n1", action: "click" });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/disconnected/i);
    });

    it("writes into a contenteditable custom textbox without throwing (ProseMirror/Lexical shape)", () => {
      // The extractor assigns `type` to ARIA textboxes, which in real apps are
      // usually contenteditable <div>s. The old handleType called the native
      // HTMLInputElement value setter on them, which brand-checks its receiver
      // and threw an uncaught "Illegal invocation" TypeError out of dispatch.
      const editor = document.createElement("div");
      editor.setAttribute("role", "textbox");
      editor.setAttribute("contenteditable", "true");
      document.body.appendChild(editor);
      refs.set("n1", editor);

      const inputSpy = vi.fn();
      editor.addEventListener("input", inputSpy);

      const result = dispatcher.dispatch({
        nodeId: "n1",
        action: "type",
        payload: { value: "hello editor" },
      });

      expect(result.success).toBe(true);
      expect(editor.textContent).toBe("hello editor");
      expect(inputSpy).toHaveBeenCalledTimes(1);
    });

    it("lets a model-driven editor own the insertion (beforeinput preventDefault)", () => {
      // ProseMirror/Lexical/Draft consume a cancelable beforeinput and insert
      // into their own document model. The dispatcher must NOT clobber the DOM
      // textContent underneath them (that write would just be reverted) — when
      // the event is handled it leaves the DOM alone and fires no `input`.
      const editor = document.createElement("div");
      editor.setAttribute("role", "textbox");
      editor.setAttribute("contenteditable", "true");
      editor.textContent = "existing";
      document.body.appendChild(editor);
      refs.set("n1", editor);

      const beforeInputSpy = vi.fn((e: Event) => e.preventDefault());
      const inputSpy = vi.fn();
      editor.addEventListener("beforeinput", beforeInputSpy as EventListener);
      editor.addEventListener("input", inputSpy);

      const result = dispatcher.dispatch({
        nodeId: "n1",
        action: "type",
        payload: { value: "new value" },
      });

      expect(result.success).toBe(true);
      expect(beforeInputSpy).toHaveBeenCalledTimes(1);
      // Not overwritten — the editor owns its model update.
      expect(editor.textContent).toBe("existing");
      // And no redundant `input` from us; the editor emits its own.
      expect(inputSpy).not.toHaveBeenCalled();
    });

    it("fails gracefully (no throw) for a non-editable, non-input element", () => {
      // A role="textbox" that is neither contenteditable nor a form control:
      // we can't type into it, but we must return a result, never throw.
      const div = document.createElement("div");
      div.setAttribute("role", "textbox");
      document.body.appendChild(div);
      refs.set("n1", div);

      const result = dispatcher.dispatch({
        nodeId: "n1",
        action: "type",
        payload: { value: "nope" },
      });

      expect(result.success).toBe(false);
      expect(result.error).toBeTruthy();
    });
  });

  // Slider / spinbutton stepping. Two paths share one entry point:
  //   - Native <input type="range"|"number">: use the .stepUp/.stepDown
  //     API + emit input/change. No keystrokes needed.
  //   - Custom ARIA widgets (Radix `<span role="slider">`, Headless UI):
  //     focus the element and dispatch ArrowRight/ArrowLeft keydown+keyup.
  describe("increment / decrement actions", () => {
    it("steps a native <input type='range'> up via .stepUp + input/change events", () => {
      const input = document.createElement("input");
      input.type = "range";
      input.min = "0";
      input.max = "100";
      input.step = "1";
      input.value = "50";
      document.body.appendChild(input);
      refs.set("n1", input);

      const inputSpy = vi.fn();
      const changeSpy = vi.fn();
      input.addEventListener("input", inputSpy);
      input.addEventListener("change", changeSpy);

      const result = dispatcher.dispatch({ nodeId: "n1", action: "increment" });

      expect(result.success).toBe(true);
      expect(input.value).toBe("51");
      expect(inputSpy).toHaveBeenCalledTimes(1);
      expect(changeSpy).toHaveBeenCalledTimes(1);
    });

    it("steps a native <input type='number'> down via .stepDown", () => {
      const input = document.createElement("input");
      input.type = "number";
      input.value = "10";
      document.body.appendChild(input);
      refs.set("n1", input);

      const result = dispatcher.dispatch({ nodeId: "n1", action: "decrement" });

      expect(result.success).toBe(true);
      expect(input.value).toBe("9");
    });

    it("dispatches ArrowRight keydown+keyup directly on a custom [role='slider'] without stealing focus", () => {
      // Radix Slider renders a <span role="slider"> that listens for arrow
      // keys on itself — dispatching directly on the element fires the
      // handler regardless of which element currently has focus. The
      // dispatcher must NOT call element.focus(): that would yank focus out
      // of the panel button the user just clicked and leave the next
      // keystroke landing on whatever follows the slider in tab order.
      const focusBefore = document.createElement("button");
      focusBefore.textContent = "panel button";
      document.body.appendChild(focusBefore);
      focusBefore.focus();

      const slider = document.createElement("span");
      slider.setAttribute("role", "slider");
      slider.tabIndex = 0;
      document.body.appendChild(slider);
      refs.set("n1", slider);

      const seen: Array<{ type: string; key: string }> = [];
      slider.addEventListener("keydown", (e) =>
        seen.push({ type: "keydown", key: (e as KeyboardEvent).key }),
      );
      slider.addEventListener("keyup", (e) =>
        seen.push({ type: "keyup", key: (e as KeyboardEvent).key }),
      );

      const result = dispatcher.dispatch({ nodeId: "n1", action: "increment" });

      expect(result.success).toBe(true);
      expect(seen).toEqual([
        { type: "keydown", key: "ArrowRight" },
        { type: "keyup", key: "ArrowRight" },
      ]);
      // Focus stays on the original element — the panel button keeps it,
      // which keeps the panel's keyboard ergonomics intact.
      expect(document.activeElement).toBe(focusBefore);
    });

    it("dispatches ArrowLeft on decrement for a custom [role='slider']", () => {
      const slider = document.createElement("span");
      slider.setAttribute("role", "slider");
      slider.tabIndex = 0;
      document.body.appendChild(slider);
      refs.set("n1", slider);

      const keys: string[] = [];
      slider.addEventListener("keydown", (e) =>
        keys.push((e as KeyboardEvent).key),
      );

      dispatcher.dispatch({ nodeId: "n1", action: "decrement" });

      expect(keys).toEqual(["ArrowLeft"]);
    });

    it("restores focus on the next tick when the widget re-focuses itself asynchronously (Radix shape)", async () => {
      // Radix Slider grabs focus on its own re-render after a state change —
      // a microtask boundary AFTER dispatchEvent returns. The synchronous
      // restore above runs too early and the slider thumb ends up with
      // focus, which is exactly what the user reported in the React app.
      // Defending against that requires a deferred (setTimeout 0) restore.
      const focusBefore = document.createElement("button");
      focusBefore.textContent = "panel button";
      document.body.appendChild(focusBefore);
      focusBefore.focus();

      const slider = document.createElement("span");
      slider.setAttribute("role", "slider");
      slider.tabIndex = 0;
      document.body.appendChild(slider);
      refs.set("n1", slider);

      // Simulate Radix: focus the slider on a microtask boundary, AFTER
      // the keydown handler has returned and our synchronous restore has
      // already run.
      slider.addEventListener("keydown", () => {
        queueMicrotask(() => slider.focus());
      });

      dispatcher.dispatch({ nodeId: "n1", action: "increment" });

      // Wait one task so the deferred setTimeout(0) restore lands.
      await new Promise((r) => setTimeout(r, 0));

      expect(document.activeElement).toBe(focusBefore);
    });

    it("works under the Screen Curtain (no reliance on visibility)", () => {
      // The Screen Curtain hides the page from the user but leaves the DOM
      // intact. The dispatcher must still drive the slider — focus + keydown
      // is the same code path regardless of visual occlusion.
      const slider = document.createElement("span");
      slider.setAttribute("role", "slider");
      slider.tabIndex = 0;
      document.body.appendChild(slider);
      refs.set("n1", slider);

      let value = 5;
      slider.addEventListener("keydown", (e) => {
        if ((e as KeyboardEvent).key === "ArrowRight") value++;
        if ((e as KeyboardEvent).key === "ArrowLeft") value--;
      });

      dispatcher.dispatch({ nodeId: "n1", action: "increment" });
      dispatcher.dispatch({ nodeId: "n1", action: "increment" });
      dispatcher.dispatch({ nodeId: "n1", action: "decrement" });

      expect(value).toBe(6);
    });
  });

  describe("error handling", () => {
    it("converts a synchronous handler throw into a failed result instead of propagating", () => {
      // A handler can throw synchronously (a native setter's brand check, or
      // a page API like scrollIntoView blowing up). dispatch() must never let
      // that escape — in the extension it would crash out of the content-
      // script message handler and hang the panel's action.
      const el = document.createElement("div");
      document.body.appendChild(el);
      refs.set("n1", el);

      const original = el.scrollIntoView;
      el.scrollIntoView = () => {
        throw new Error("scroll boom");
      };
      try {
        const result = dispatcher.dispatch({ nodeId: "n1", action: "scroll" });
        expect(result.success).toBe(false);
        expect(result.error).toMatch(/boom/);
      } finally {
        el.scrollIntoView = original;
      }
    });
  });

  // `requiresInput` tells the consumer to open a text-entry affordance
  // after focusing. That's only honest for elements that accept text —
  // focus is also the sole action for media-with-controls and file
  // inputs, where a text prompt would be meaningless.
  describe("focus action — requiresInput honesty", () => {
    it("advertises text entry for a text input", () => {
      const el = document.createElement("input");
      el.type = "text";
      document.body.appendChild(el);
      refs.set("n1", el);

      const result = dispatcher.dispatch({ nodeId: "n1", action: "focus" });
      expect(result.success).toBe(true);
      expect(result.requiresInput).toBe(true);
      expect(result.inputType).toBe("text");
    });

    it("advertises text entry for contenteditable and role=textbox widgets", () => {
      const ce = document.createElement("div");
      ce.setAttribute("contenteditable", "true");
      document.body.appendChild(ce);
      refs.set("ce", ce);
      expect(
        dispatcher.dispatch({ nodeId: "ce", action: "focus" }).requiresInput,
      ).toBe(true);

      const tb = document.createElement("div");
      tb.setAttribute("role", "textbox");
      tb.tabIndex = 0;
      document.body.appendChild(tb);
      refs.set("tb", tb);
      expect(
        dispatcher.dispatch({ nodeId: "tb", action: "focus" }).requiresInput,
      ).toBe(true);
    });

    // The extractor gives `role="foo textbox"` a type action, so a focus
    // dispatch must agree that it takes text: one parse of `role`.
    it("reads the role the browser resolves, not the raw attribute", () => {
      for (const role of ["foo textbox", "SEARCHBOX"]) {
        const el = document.createElement("div");
        el.setAttribute("role", role);
        el.tabIndex = 0;
        document.body.appendChild(el);
        refs.set(role, el);
        expect(
          dispatcher.dispatch({ nodeId: role, action: "focus" }).requiresInput,
          role,
        ).toBe(true);
      }
    });

    it("focuses a <video controls> WITHOUT advertising text entry", () => {
      const video = document.createElement("video");
      video.setAttribute("controls", "");
      document.body.appendChild(video);
      refs.set("v", video);

      const result = dispatcher.dispatch({ nodeId: "v", action: "focus" });
      expect(result.success).toBe(true);
      expect(result.requiresInput).toBeUndefined();
    });

    it("focuses an <input type=file> WITHOUT advertising text entry", () => {
      const file = document.createElement("input");
      file.type = "file";
      document.body.appendChild(file);
      refs.set("f", file);

      const result = dispatcher.dispatch({ nodeId: "f", action: "focus" });
      expect(result.success).toBe(true);
      expect(result.requiresInput).toBeUndefined();
    });
  });
});
