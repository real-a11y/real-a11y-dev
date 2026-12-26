import {
  safeActiveElement,
  safeAssignedSlot,
  safeBody,
  safeNodeType,
  safeParentNode,
  safeRootNode,
  safeShadowRoot,
  safeTagName,
} from "../extraction/clobber-safe.js";
import { isEditable, isEditingHost } from "../extraction/editing.js";
import { hasLinkHref } from "../extraction/link-href.js";
import { getExplicitRole } from "../extraction/role-map.js";
import type { ActionRequest, ActionResult } from "../types.js";
import { ElementRefMap } from "../utils/element-ref.js";

/**
 * ARIA composite-widget child roles. Elements with these roles are commonly
 * implemented as containers — the actual click handler lives on a more
 * specific descendant (a `role="link"`, an `<a href>`, or a Google-style
 * `[data-target="node"]` hint).
 */
const COMPOSITE_CHILD_ROLES = new Set([
  "treeitem",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "tab",
  "row",
  "gridcell",
  "cell",
]);

/**
 * Pick the element the page is actually listening for a click on.
 *
 * Composite-widget children (treeitem, menuitem, option, tab, …) are
 * commonly implemented as containers wrapping an interactive descendant —
 * a `role="link"` / `role="button"`, an `<a href>`, or a `<button>`. The
 * wrapper itself often has no handler; delegated handlers look for the
 * descendant via `event.target.closest(…)`. Dispatching on the wrapper
 * sets `event.target = wrapper`, the `closest()` walk goes upward (away
 * from the descendant), the handler returns null, and the click no-ops.
 *
 * The first match in document order is the outermost interactive
 * descendant — typically the row's primary action, not an inner secondary
 * control like an expand/collapse chevron. If nothing matches (well-formed
 * ARIA where the wrapper itself is interactive — Reach UI, Radix UI, ARIA
 * APG reference impl), return the wrapper unchanged.
 */
export function resolveClickTarget(element: Element): Element {
  const role = getExplicitRole(element);
  if (!role || !COMPOSITE_CHILD_ROLES.has(role)) return element;
  return firstClickableDescendant(element) ?? element;
}

/**
 * The first `<a href>`, `<button>`, or link/button role under `root`, in
 * document order. A walk rather than a `[role="link"]` selector, so a
 * descendant role resolves the way the tree resolves it (`LINK`,
 * `foo link`), and one that stops at the first match: a treeitem can hold
 * a whole nested group.
 */
function firstClickableDescendant(root: Element): Element | null {
  const walker = root.ownerDocument.createTreeWalker(root, 1 /* ELEMENT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node as Element;
    const tag = safeTagName(el);
    if ((tag === "a" && hasLinkHref(el)) || tag === "button") {
      return el;
    }
    const descendantRole = getExplicitRole(el);
    if (descendantRole === "link" || descendantRole === "button") return el;
  }
  return null;
}

/** Input types that accept typed text (mirrors the extractor's "type" action pairing). */
const TEXT_ENTRY_INPUT_TYPES = new Set([
  "text",
  "email",
  "password",
  "tel",
  "url",
  "search",
  "number",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
  "color",
]);

/**
 * True when the focused element actually accepts text entry — the only
 * case where a `focus` dispatch should advertise `requiresInput`.
 * Focus is also the sole action for `<video controls>`/`<audio controls>`
 * and `<input type="file">`, none of which are typeable.
 */
function acceptsTextEntry(element: Element): boolean {
  const tag = safeTagName(element);
  if (tag === "textarea") return true;
  if (tag === "input") {
    const type = (element as HTMLInputElement).type || "text";
    return TEXT_ENTRY_INPUT_TYPES.has(type);
  }
  if (isEditingHost(element)) return true;
  // The extractor's parse, so a focus dispatch agrees with the `type`
  // action it offered (`role="foo textbox"` takes text).
  const role = getExplicitRole(element);
  return role === "textbox" || role === "searchbox" || role === "spinbutton";
}

/** The flat-tree parent: a slotted element's slot, a shadow root's host. */
function flatParent(node: Node): Node | null {
  const slot =
    safeNodeType(node) === 1 ? safeAssignedSlot(node as Element) : null;
  const parent = slot ?? safeParentNode(node);
  return parent instanceof ShadowRoot ? parent.host : parent;
}

/**
 * `focus` or `blur` from the element's prototype, never the element itself:
 * a `<form>` with a control named `focus` answers a plain read with the
 * control. The prototype also has it for SVG and MathML elements.
 */
function focusMethod(
  el: Node,
  name: "focus" | "blur",
): ((options?: FocusOptions) => void) | null {
  const proto = Object.getPrototypeOf(el) as Record<string, unknown> | null;
  const method = proto?.[name];
  return typeof method === "function"
    ? (method as (options?: FocusOptions) => void)
    : null;
}

/**
 * True when no pointer can reach `target`: it is inert, or an open modal
 * dialog doesn't hold it, read through every shadow root it sits in.
 */
function unreachable(target: Element, doc: Document): boolean {
  // Every open modal, not the first: stacked dialogs are all `:modal`, and
  // which is on top isn't readable, so any of them holding the target will do.
  let modals: Element[] = [];
  try {
    modals = Array.from(
      Document.prototype.querySelectorAll.call(doc, "dialog:modal"),
    );
  } catch {
    // an engine without `:modal`
  }
  let outside = modals.length > 0;
  for (let at: Element = target; ;) {
    if (modals.some((modal) => modal.contains(at))) outside = false;
    if (Element.prototype.closest.call(at, "[inert]")) return true;
    const root = safeRootNode(at);
    if (!(root instanceof ShadowRoot)) return outside;
    at = root.host;
  }
}

const NATIVELY_FOCUSABLE =
  /^(a|area|button|input|select|textarea|iframe|summary|audio|video|object|embed)$/;

/**
 * A scroll container that is focusable only because it scrolls: Tab stops
 * on it, but a press doesn't focus it (Chromium, checked with trusted
 * input), though `focus()` does. A clobbered read only answers "no".
 */
function scrollerOnly(el: Element): boolean {
  const html = el as HTMLElement;
  if (
    Element.prototype.hasAttribute.call(el, "tabindex") ||
    html.isContentEditable === true
  ) {
    return false;
  }
  if (NATIVELY_FOCUSABLE.test(safeTagName(el))) return false;
  const view = el.ownerDocument.defaultView;
  const style = view?.getComputedStyle(el);
  if (
    !style ||
    !/auto|scroll|overlay/.test(style.overflowX + style.overflowY)
  ) {
    return false;
  }
  return el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth;
}

/**
 * Already focused, focused now, or a focus event fired, wherever the page then
 * sent it. The listener sits on the element's own root: a move between two
 * controls of one shadow root never reaches the document. A page without
 * window focus fires no focus event, so the active element is read after too.
 */
function takesFocus(el: Element, doc: Document): boolean {
  const root = safeRootNode(el);
  const active = (): Element | null =>
    root instanceof ShadowRoot ? root.activeElement : safeActiveElement(doc);
  if (active() === el) return true;
  const focus = focusMethod(el, "focus");
  if (!focus) return false;
  let fired = false;
  const mark = (): void => {
    fired = true;
  };
  // The document too: a blur handler that sends focus out of a shadow root
  // is heard only there.
  const roots: Node[] = root === doc ? [root] : [root, doc];
  // Off the prototype: a `<form name="addEventListener">` shadows the
  // document's own.
  for (const at of roots) {
    EventTarget.prototype.addEventListener.call(at, "focus", mark, true);
  }
  try {
    focus.call(el, { preventScroll: true });
  } finally {
    for (const at of roots) {
      EventTarget.prototype.removeEventListener.call(at, "focus", mark, true);
    }
  }
  return fired || active() === el;
}

/** The open modal dialogs holding `node`, read through its shadow roots. */
function modalsHolding(node: Element | null, doc: Document): Element[] {
  let modals: Element[] = [];
  try {
    modals = Array.from(
      Document.prototype.querySelectorAll.call(doc, "dialog:modal"),
    );
  } catch {
    // an engine without `:modal`
  }
  const out: Element[] = [];
  for (let at = node; at;) {
    for (const m of modals) if (m.contains(at) && !out.includes(m)) out.push(m);
    const root = safeRootNode(at);
    at = root instanceof ShadowRoot ? root.host : null;
  }
  return out;
}

/**
 * Take focus off its deepest holder, through open shadow roots, except when
 * it sits in another open modal dialog than the target's: the press landed
 * in a covered dialog, which can't take focus from the front one.
 */
function blurDeepest(doc: Document, target: Element): void {
  const holder = safeActiveElement(doc);
  const targetModals = modalsHolding(target, doc);
  if (modalsHolding(holder, doc).some((m) => !targetModals.includes(m))) return;
  let held = holder;
  while (held) {
    const inner = safeShadowRoot(held)?.activeElement;
    if (!inner) break;
    held = inner;
  }
  if (held && held !== safeBody(doc)) focusMethod(held, "blur")?.call(held);
}

/**
 * Move focus the way a pointer press does. A real press runs the HTML
 * focusing steps with focus trigger "click" before the click event fires; a
 * dispatched `mousedown` has no default action, so a synthetic click has to
 * do it itself. Where focus lands follows Chromium, checked with trusted
 * input: the nearest focusable inclusive ancestor of the target in the flat
 * tree, passing a container focusable only because it scrolls, and when
 * there is none, focus leaves whatever had it. A target no pointer could
 * reach moves nothing. No scroll, as a press doesn't scroll.
 *
 * Focusability isn't readable from the DOM, so each candidate is tried with
 * `focus()`, which does nothing on an element that can't take focus.
 *
 * Mirrored in `browser`'s and the extension's in-page `pageFocusForPress`.
 */
function moveFocusForPress(target: Element): void {
  const doc = target.ownerDocument;
  if (unreachable(target, doc)) return;
  for (let node: Node | null = target; node; node = flatParent(node)) {
    if (safeNodeType(node) !== 1) continue;
    const el = node as Element;
    if (!focusMethod(el, "focus") || scrollerOnly(el)) continue;
    if (takesFocus(el, doc)) return;
  }
  blurDeepest(doc, target);
}

/** Options for {@link ActionDispatcher}. */
export interface ActionDispatcherOptions {
  /**
   * Whether a `click` (and `navigate`, and `toggle`'s click fallback) moves
   * focus as a real pointer press does, before the click event. Defaults to
   * `true`. A panel mounted in the page it inspects passes `false` while it
   * keeps focus off the host (`focusHostOnActivate: false`), so clicking an
   * action leaves focus on the panel.
   */
  moveFocusOnClick?: boolean;
}

/**
 * Maps tree actions to real DOM operations.
 * This is the bridge between the tree UI and the actual page.
 */
export class ActionDispatcher {
  private readonly moveFocusOnClick: boolean;

  constructor(
    private elementRefs: ElementRefMap,
    options: ActionDispatcherOptions = {},
  ) {
    this.moveFocusOnClick = options.moveFocusOnClick ?? true;
  }

  dispatch(request: ActionRequest): ActionResult {
    const element = this.elementRefs.get(request.nodeId);
    if (!element) {
      return { success: false, error: "Element no longer in DOM" };
    }
    // The ref map holds the Element object even after it is detached —
    // replacing `document.body.innerHTML` leaves a node that still exists,
    // still accepts events, and is invisible to the page. Dispatching on it
    // reports success for a click that could not have had an effect.
    if (!element.isConnected) {
      return {
        success: false,
        error: "Element is disconnected from the document",
      };
    }

    // Any handler can throw — a native setter's brand check on the wrong
    // element type, or a page's own event listener throwing during one of our
    // synthetic dispatches. Never let that escape: in the extension it would
    // blow out of the content-script message handler and leave the panel's
    // action hanging with no response.
    try {
      switch (request.action) {
        case "click":
          return this.handleClick(element);
        case "navigate":
          return this.handleNavigate(element);
        case "focus":
          return this.handleFocus(element);
        case "type":
          return this.handleType(element, request.payload);
        case "submit":
          return this.handleSubmit(element);
        case "toggle":
          return this.handleToggle(element);
        case "select":
          return this.handleSelect(element, request.payload);
        case "scroll":
          return this.handleScroll(element);
        case "increment":
          return this.handleStep(element, 1);
        case "decrement":
          return this.handleStep(element, -1);
        default:
          return {
            success: false,
            error: `Unknown action: ${request.action}`,
          };
      }
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private handleClick(element: Element): ActionResult {
    this.dispatchPointerSequence(resolveClickTarget(element));
    return { success: true };
  }

  private handleNavigate(element: Element): ActionResult {
    this.dispatchPointerSequence(resolveClickTarget(element));
    return { success: true };
  }

  // Many modern UIs (Google's jsaction, Material ripple, etc.) gate their
  // click handlers on a full pointer/mouse sequence rather than a bare
  // synthetic click. Fire the whole sequence so those handlers run, and move
  // focus at the press as a real one does, unless the page cancels
  // `pointerdown` or `mousedown` (custom selects, menus and editor toolbars
  // do, to keep focus where it is), as Chromium does.
  private dispatchPointerSequence(element: Element): void {
    const base = { bubbles: true, cancelable: true, composed: true, button: 0 };
    const pointer = { ...base, pointerType: "mouse", isPrimary: true };
    const pointed = element.dispatchEvent(
      new PointerEvent("pointerdown", pointer),
    );
    const pressed = element.dispatchEvent(new MouseEvent("mousedown", base));
    if (pointed && pressed && this.moveFocusOnClick) {
      moveFocusForPress(element);
    }
    element.dispatchEvent(new PointerEvent("pointerup", pointer));
    element.dispatchEvent(new MouseEvent("mouseup", base));
    element.dispatchEvent(new MouseEvent("click", base));
  }

  private handleFocus(element: Element): ActionResult {
    const htmlEl = element as HTMLElement;
    if (htmlEl.focus) {
      htmlEl.focus();
      // Only advertise a text-entry affordance when the element actually
      // accepts text. Focus is also the sole action for media elements
      // with native controls and <input type="file"> — prompting for
      // text there would be a lie the consumer acts on.
      if (acceptsTextEntry(element)) {
        return { success: true, requiresInput: true, inputType: "text" };
      }
      return { success: true };
    }
    return { success: false, error: "Element is not focusable" };
  }

  private handleType(
    element: Element,
    payload?: Record<string, unknown>,
  ): ActionResult {
    const value = payload?.["value"];
    if (typeof value !== "string") {
      return { success: false, error: "No value provided for type action" };
    }

    // Native <input>/<textarea>: write through the element's OWN prototype
    // setter so frameworks (React, Angular, Vue) see the change. The input
    // and textarea setters are NOT interchangeable — each brand-checks its
    // receiver and throws TypeError on the wrong element type — so match the
    // prototype to the element. The `instanceof` guard also keeps a custom
    // widget from ever reaching the native setter (that was an uncaught
    // "Illegal invocation" crash when the extractor assigned `type` to an
    // ARIA textbox that is really a contenteditable <div>).
    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement
    ) {
      const proto =
        element instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
      if (descriptor?.set) {
        descriptor.set.call(element, value);
      } else {
        element.value = value;
      }
      // `input` is composed, as the platform's own is, so a listener at the
      // document hears typing into a field inside an open shadow root.
      // `change` is not composed natively, and stays that way here.
      element.dispatchEvent(
        new Event("input", { bubbles: true, composed: true }),
      );
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return { success: true };
    }

    // Custom ARIA textbox / searchbox / spinbutton — in real apps these are
    // usually contenteditable <div>/<span>s. There's no `.value`, so drive the
    // platform text-insertion sequence: fire a cancelable `beforeinput`, and
    // only write `textContent` ourselves if nothing handled it. Model-driven
    // editors (ProseMirror, Lexical, Draft) consume `beforeinput` and insert
    // into their own document model — writing `textContent` under them would
    // just get reverted — so when the event is handled we leave the DOM alone.
    // Plain contenteditable has no such listener, so we do the write. This is
    // best-effort: an editor that only inserts from a real caret/Selection may
    // still need key simulation. `isContentEditable` covers real browsers;
    // `isEditable` is the same inherited rule from the attributes, for jsdom.
    const htmlEl = element as HTMLElement;
    if (htmlEl.isContentEditable || isEditable(htmlEl)) {
      const notHandled = htmlEl.dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          composed: true,
          inputType: "insertText",
          data: value,
        }),
      );
      if (notHandled) {
        htmlEl.textContent = value;
        htmlEl.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            composed: true,
            inputType: "insertText",
            data: value,
          }),
        );
      }
      return { success: true };
    }

    return { success: false, error: "Element does not accept text input" };
  }

  private handleSubmit(element: Element): ActionResult {
    const form =
      element.closest("form") ||
      (safeTagName(element) === "form" ? element : null);

    if (!form) {
      return { success: false, error: "No form found" };
    }

    (form as HTMLFormElement).requestSubmit();
    return { success: true };
  }

  private handleToggle(element: Element): ActionResult {
    const tag = safeTagName(element);

    if (tag === "details") {
      (element as HTMLDetailsElement).open = !(element as HTMLDetailsElement)
        .open;
      return { success: true };
    }

    if (tag === "summary") {
      const details = element.closest("details");
      if (details) {
        details.open = !details.open;
        return { success: true };
      }
    }

    // Fallback: click
    return this.handleClick(element);
  }

  private handleSelect(
    element: Element,
    payload?: Record<string, unknown>,
  ): ActionResult {
    const value = payload?.["value"];
    if (typeof value !== "string") {
      return { success: false, error: "No value provided for select action" };
    }

    const select = element as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));

    return { success: true };
  }

  private handleScroll(element: Element): ActionResult {
    (element as HTMLElement).scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
    return { success: true };
  }

  // Slider / spinbutton step. Native <input type="range"|"number"> have a
  // .stepUp() / .stepDown() API and emit input/change automatically — use
  // it so the DOM `value` and the visual thumb stay in sync without going
  // through the keyboard path. Custom ARIA widgets (Radix Slider span,
  // headless date pickers, etc.) listen for ArrowRight/ArrowLeft on the
  // element itself, so focus the element first and dispatch a full
  // keydown+keyup pair. Works under the Screen Curtain because nothing
  // here depends on the user seeing the page — the panel drives the value
  // change end-to-end.
  private handleStep(element: Element, delta: 1 | -1): ActionResult {
    const tag = safeTagName(element);
    if (tag === "input") {
      const input = element as HTMLInputElement;
      const type = input.type;
      if (type === "range" || type === "number") {
        try {
          if (delta > 0) input.stepUp();
          else input.stepDown();
        } catch {
          // stepUp/stepDown throw on invalid configurations — fall through
          // to the keyboard path so the user still gets feedback.
          return this.dispatchArrowStep(element, delta);
        }
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return { success: true };
      }
    }
    return this.dispatchArrowStep(element, delta);
  }

  // Dispatch ArrowRight/ArrowLeft on the slider widget. Custom ARIA
  // widgets (Radix Slider span, Headless UI, etc.) install the
  // keyboard listener on the slider element itself, so dispatching
  // directly on the element fires the handler regardless of which
  // element currently holds focus. We deliberately do NOT call
  // `element.focus()` here — that would steal focus from the panel
  // button the user just clicked, and (worse) advance focus to
  // whatever follows the slider in the document tab order once the
  // user's next keystroke goes anywhere but back to the panel.
  //
  // Focus restoration is done in two stages:
  //
  //   1. Synchronous, immediately after dispatch — covers widgets
  //      that move focus to themselves *inside* their keydown
  //      handler (which runs synchronously during dispatchEvent).
  //   2. Deferred via setTimeout(0) — covers Radix-style widgets
  //      that schedule a focus call through React state + re-render,
  //      which lands on a microtask/RAF boundary after dispatchEvent
  //      returns. Without this second stage the slider thumb steals
  //      focus from the panel button the user clicked.
  //
  // Both stages no-op when focus is already where we want it, so
  // doing both is idempotent and rapid clicks behave correctly.
  private dispatchArrowStep(element: Element, delta: 1 | -1): ActionResult {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const key = delta > 0 ? "ArrowRight" : "ArrowLeft";
    const code = delta > 0 ? "ArrowRight" : "ArrowLeft";
    const keyCode = delta > 0 ? 39 : 37;
    const init: KeyboardEventInit = {
      key,
      code,
      keyCode,
      bubbles: true,
      cancelable: true,
    };
    element.dispatchEvent(new KeyboardEvent("keydown", init));
    element.dispatchEvent(new KeyboardEvent("keyup", init));
    this.restoreFocus(previouslyFocused);
    setTimeout(() => this.restoreFocus(previouslyFocused), 0);
    return { success: true };
  }

  private restoreFocus(previouslyFocused: HTMLElement | null): void {
    if (
      previouslyFocused &&
      document.activeElement !== previouslyFocused &&
      previouslyFocused.isConnected
    ) {
      previouslyFocused.focus?.({ preventScroll: true });
    }
  }
}
