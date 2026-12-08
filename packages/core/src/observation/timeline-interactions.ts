// The timeline's interactions (ADR-0002): what the page received from the
// user, a click, a key that types no text, or typing into a field, as
// events. Never a character (ADR-0001): no key that types one, nothing from
// `input` or `beforeinput` data, no clipboard content. Kept apart from the
// recorder, which places these among the block's changes as it places focus.

import { buildA11yTree } from "../extraction/a11y-extractor.js";
import { ariaOwner } from "../extraction/aria-owner.js";
import { ariaInvalid } from "../extraction/aria-tokens.js";
import { withReadIndexes } from "../extraction/choice-withholding.js";
import {
  safeDocumentElement,
  safeDefaultView,
  safeGetAttribute,
  safeNodeType,
  safeOwnerDocument,
  safeParentElement,
  safeShadowRoot,
  safeTagName,
} from "../extraction/clobber-safe.js";
import { extractDomTree, getElementRefs } from "../extraction/dom-extractor.js";
import { renderingParent } from "../extraction/flat-tree.js";
import { isFocusable } from "../extraction/focusability.js";
import { NAMED_WIDGET_ROLES } from "../extraction/name-spacing.js";
import { getExplicitRole, getImplicitRole } from "../extraction/role-map.js";
import { isSensitiveField } from "../extraction/sensitivity.js";
import {
  holdsTypedText,
  withholdsChoiceItem,
} from "../extraction/strict-mode.js";
import { asStop } from "../query/tab-sequence.js";
import type { A11yInfo, ExtractionResult, SemanticNode } from "../types.js";

import {
  type TimelineEvent,
  type TimelineInteractionEvent,
  type TimelineModifier,
  type TimelinePressEvent,
  unreached,
} from "./timeline-events.js";
import { hiddenAbove, holds, rendersIn } from "./timeline-regions.js";

/** The events an interaction is read from, each listened to on the
 *  document in the capture phase, so the page's own listeners can't hide it. */
// `beforeinput` too: an editor that applies typing itself cancels it, and
// no `input` follows. Neither's `data` is ever read (ADR-0001).
export const INTERACTION_TYPES = [
  "click",
  "keydown",
  "beforeinput",
  "input",
] as const;

/**
 * Add or remove the interaction listeners on `target`, a document or an
 * open shadow root, in the capture phase, through the prototype's methods,
 * which a named element can't shadow. With the document goes its window's
 * capture phase, which runs ahead of every listener on the document,
 * whenever the page registered it: a focus trap's capture `keydown` would
 * otherwise move focus before the recorder hears the Tab. The window's own
 * methods there: jsdom refuses the prototype's on a window, and no named
 * element shadows what the window's prototype chain holds.
 */
export function listenForActs(
  doc: Document,
  target: EventTarget,
  listener: EventListener,
  add: boolean,
): void {
  const method = add
    ? EventTarget.prototype.addEventListener
    : EventTarget.prototype.removeEventListener;
  // Through the getter: a frame named `defaultView` shadows the document's.
  const win = target === doc ? safeDefaultView(doc) : null;
  for (const type of INTERACTION_TYPES) {
    method.call(target, type, listener, true);
    if (win) method.call(win, type, listener, true);
  }
}

/**
 * Will a listener further out on `event`'s path than this one, one
 * `listened` says the recorder has, hear it in this dispatch? Capture runs
 * from the outside in, so that one heard it first. Read from the path of
 * this dispatch: the same event sent again, from wherever, is another.
 */
export function heardFurtherOut(
  event: Event,
  listened: (target: EventTarget) => boolean,
): boolean {
  const path = event.composedPath();
  const at = path.indexOf(event.currentTarget!);
  return at >= 0 && path.slice(at + 1).some(listened);
}

/**
 * Is `element` a native checkbox or radio? A click on it, or any click while
 * its own is being dispatched, finds it toggled already, and put back if
 * that click is cancelled, so what it shows then is no state it had: its
 * focus line is read once the block settles instead.
 */
export function togglesOnClick(element: Element): boolean {
  if (safeTagName(element) !== "input") return false;
  const type = (element as HTMLInputElement).type;
  return type === "checkbox" || type === "radio";
}

/** A node as a line names it: its a11y facet without its value, and whether
 *  assistive tech can reach it. */
export interface Named {
  stop: Omit<A11yInfo, "value">;
  hidden: boolean;
}

/** An interaction, and the element it names, if any: typing into one field
 *  is one event however many `input` events it takes. */
export interface Act {
  event: TimelineInteractionEvent;
  el: Element | null;
}

/** An interaction as the recorder notes it: before record `k` of its
 *  block, with `n` focus moves noted there before it. */
export interface NotedAct extends Act {
  k: number;
  n: number;
}

/** Where a block's focus line goes, and how many of its moves had been
 *  noted when focus came to rest on what it names. */
export interface FocusLine {
  at: number;
  moves: number;
  /** No move noted put focus on what the line names: it came to rest there
   *  by one no event told of, sometime after the last change noted, as on a
   *  page without system focus. Read at the block's end. */
  unheard: boolean;
}

/**
 * Where in its block `act` goes, given where each of the block's focus moves
 * was noted (`moves`) and its focus line, if any: a quarter after `2k` when
 * a move noted there came before it, as a click's follows the
 * `pointerdown`'s move, and a quarter before otherwise, as a Tab's `keydown`
 * comes before the move it makes. Before the line, when the move focus came
 * to rest with was noted after it, though another move there came first.
 */
export function placeAct(
  act: NotedAct,
  moves: readonly number[],
  line: FocusLine | null,
): number {
  const at = 2 * act.k;
  // A line no noted move accounts for comes after everything noted where it
  // is read, interactions too: a click handler's own `focus()` is one.
  const after =
    act.n > 0 &&
    moves[act.n - 1] === act.k &&
    (line?.at !== at || (!line.unheard && act.n >= line.moves));
  return at + (after ? 0.25 : -0.25);
}

/**
 * Where in the block focus came to rest on `named`, what it rests on now: the
 * first of the moves, and records that removed the element focus was on
 * (jsdom fires no event for that), after which it named nothing else.
 * Without one, the end of the block. `from` is where the last focus event
 * left it.
 */
export function focusSettled(
  records: readonly MutationRecord[],
  moves: readonly { at: number; to: Element | null }[],
  from: Element | null,
  named: Element | null,
): FocusLine {
  // Where, the element, and how many moves had been noted by then.
  const changes: [at: number, to: Element | null, moves: number][] = [];
  let current = from;
  let next = 0;
  const moveTo = (i: number): void => {
    while (next < moves.length && moves[next]!.at <= i) {
      current = moves[next]!.to;
      changes.push([2 * moves[next]!.at, current, ++next]);
    }
  };
  records.forEach((record, i) => {
    moveTo(i);
    if (current && removes(record, current)) {
      current = null;
      changes.push([2 * i + 1, null, next]);
    }
  });
  moveTo(Infinity);
  const line = { at: 2 * records.length, moves: moves.length, unheard: true };
  for (let i = changes.length; i-- && changes[i]![1] === named;) {
    [line.at, , line.moves] = changes[i]!;
    line.unheard = false;
  }
  return line;
}

/** Did this record take `element` out of the document with it? */
function removes(record: MutationRecord, element: Element): boolean {
  if (record.type !== "childList") return false;
  for (const node of record.removedNodes) {
    if (holds(node, element)) return true;
  }
  return false;
}

/** Is the node `id`, and everything above it, exposed to assistive tech? */
function exposed(tree: ExtractionResult, id: string): boolean {
  for (let n = tree.nodes.get(id); n;) {
    if (!n.a11y.isExposedToAT) return false;
    n = n.parentId === null ? undefined : tree.nodes.get(n.parentId);
  }
  return true;
}

/**
 * What a click on `element` names, and its node id: what it activates
 * ({@link activated}), or null when the DOM view doesn't hold that, and the
 * click names `element` itself.
 */
function clicked(
  root: Element,
  element: Element,
  kept: Map<string, SemanticNode>,
  dom: ExtractionResult,
): [Element, string] | null {
  const target = activated(root, element, kept);
  const targetId = target && getElementRefs().findId(target);
  return target && targetId && dom.nodes.has(targetId)
    ? [target, targetId]
    : null;
}

/**
 * `element`, which the root holds, as the tab order singles it out. One the
 * a11y view folds away (a `<div tabindex="-1">` with no name) falls back to
 * the DOM view's node. With `climb`, it names what a click on `element`
 * activates instead ({@link activated}), so a click on a button's icon names
 * the button. One
 * assistive tech can't reach is `hidden`, since a screen reader meets
 * nothing there: inside `aria-hidden`, `inert` or hidden content, above the
 * root as well as in it, or somewhere the tree doesn't walk at all (jsdom
 * lets a `hidden` element take focus).
 *
 * `strict` reads the name as a strict tree does. `redactInput`, the user's
 * strict mode, implies it and also keeps strict mode's wider rule for a
 * list's option ({@link choiceMarked}).
 */
export function nodeStop(
  root: Element,
  element: Element,
  { climb = false, strict = false, redactInput = false } = {},
): Named {
  // Partial, so the root is read as it is: never widened to a portaled
  // overlay or narrowed to a modal, which would make what counts as inside
  // it hang on the rest of the page.
  const dom = extractDomTree(root, {
    nodes: new Map(),
    includeFocused: false,
    redactInput: strict || redactInput,
  });
  const refs = getElementRefs();
  const id = refs.findId(element);
  const node = id ? dom.nodes.get(id) : undefined;
  if (!id || !node) {
    return { stop: unreached(getImplicitRole(element)), hidden: true };
  }
  const kept = buildA11yTree(
    dom.nodes,
    dom.rootId,
    undefined,
    dom.source,
  ).nodes;
  const [namedEl, targetId] = (climb && clicked(root, element, kept, dom)) || [
    element,
    id,
  ];
  const named = kept.get(targetId) ?? dom.nodes.get(targetId) ?? node;
  // Singling a node out says what it is, so a sensitive field's choice is
  // withheld here as the tab order withholds it (ADR-0001). The line never
  // prints a value, and an event carries none either.
  // Read with the extraction's indexes, so a field in another tree scope
  // than its popup counts as it does for the tab order.
  const marked = withReadIndexes(root, () =>
    choiceMarked(named, namedEl, redactInput),
  );
  const { value: _value, ...stop } = asStop(marked).a11y;
  // What is named decides: a click on a button's `aria-hidden` icon is a
  // click on the button.
  const reachable =
    (kept.has(targetId) || exposed(dom, targetId)) && !hiddenAbove(root);
  return { stop, hidden: !reachable };
}

/** Roles a click activates, though the element can't take focus, beside
 *  {@link NAMED_WIDGET_ROLES}. Not spread into one set: a spread at module
 *  scope can't be tree-shaken, and would ride into every bundle of core. */
const CLICKED_ITEM_ROLES: ReadonlySet<string> = new Set([
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "tab",
  "treeitem",
]);

/**
 * What a click on `element` activates: the nearest element from it up, in
 * the root, that can take focus or has a role a click activates, such as the
 * button around an icon. Null when none does: the click names its target.
 */
function activated(
  root: Element,
  element: Element,
  kept: Map<string, SemanticNode>,
): Element | null {
  const refs = getElementRefs();
  for (let el: Element | null = element; el;) {
    const id = refs.findId(el);
    const role = id ? kept.get(id)?.a11y.role : undefined;
    const clicked =
      role && (NAMED_WIDGET_ROLES.has(role) || CLICKED_ITEM_ROLES.has(role));
    if (isFocusable(el) || clicked) return el;
    el = el === root ? null : renderingParent(el);
  }
  return null;
}

/**
 * `node`, read from `element`, marked `choiceWithheld` exactly when a
 * sensitive field's choice would show in its name. The extraction marks only
 * a node that can take focus, since the tab order singles out nothing else,
 * but a click singles out an option that can't (a native `<option>`, one in
 * an `aria-activedescendant` popup). Strict mode's wider rule, which
 * withholds an option in any choice field, is set aside for an option when
 * a line is only read strictly: a line names an ordinary list's option
 * whether or not it takes focus. Under `redactInput`, the user's strict
 * mode, it holds, as it does in a strict tab order.
 */
function choiceMarked(
  node: SemanticNode,
  element: Element,
  redactInput: boolean,
): SemanticNode {
  const { role, choiceWithheld } = node.a11y;
  const withheld =
    withholdsChoiceItem(element, role, redactInput) ||
    (redactInput && inChoiceOption(element)) ||
    (choiceWithheld === true && (redactInput || role !== "option"));
  if (withheld === (choiceWithheld === true)) return node;
  const { choiceWithheld: _mark, ...a11y } = node.a11y;
  return {
    ...node,
    a11y: withheld ? { ...a11y, choiceWithheld: true } : a11y,
  };
}

/** Where an element sits among a choice field's options. */
interface ChoicePlace {
  field: Element;
  option: Element;
}

/**
 * Which focus moves print no line under `redactInput`: one between options
 * of one choice field (a roving-tabindex listbox), since one line per arrow
 * would count the steps from the first option, which is the choice. The
 * move into the field prints, a move within one option (to a link inside
 * it) prints, and so does the move out. Where focus rested is remembered as
 * it lands, so a list that re-renders its options under focus is still
 * known for the one it was.
 *
 * @internal The recorder's own. Not a stability promise.
 */
export class ChoiceRun {
  private at: ChoicePlace | null = null;

  /** Does a move to `to` print no line? `moved` is false when focus stayed
   *  put, which prints nothing either way. */
  silent(to: Element | null, moved: boolean, redactInput: boolean): boolean {
    if (!moved) return true;
    const from = this.at;
    this.at = redactInput && to ? choicePlace(to) : null;
    return (
      this.at !== null &&
      from !== null &&
      this.at.field === from.field &&
      this.at.option !== from.option
    );
  }
}

/** The next element up from `el`: its `aria-owns` owner, unless that was
 *  already climbed through, then its rendered parent. */
function climb(el: Element, seen: Set<Element>): Element | null {
  const owner = ariaOwner(el);
  return owner && !seen.has(owner) ? owner : renderingParent(el);
}

/** The option of a choice field `element` is or sits in, and its listbox or
 *  combobox, across `aria-owns` as well as the rendered tree; null for
 *  anything else. */
function choicePlace(element: Element): ChoicePlace | null {
  let option: Element | null = null;
  // An `aria-owns` cycle (a button that owns itself) would climb for ever
  // and freeze the page: an owner already seen gives way to the rendered
  // parent, which always ends at the document.
  const seen = new Set<Element>();
  for (let el: Element | null = element; el; el = climb(el, seen)) {
    seen.add(el);
    const role = getImplicitRole(el);
    if (role === "option" && !option) {
      if (!withholdsChoiceItem(el, role, true)) return null;
      option = el;
    } else if (role === "listbox" || role === "combobox") {
      return option ? { field: el, option } : null;
    }
  }
  return null;
}

/** Is `element` inside an option of a choice field, such as a link in a
 *  suggestion list's `<li role="option">`? Named, it says which option. */
function inChoiceOption(element: Element): boolean {
  for (let el = renderingParent(element); el; el = renderingParent(el)) {
    const role = getImplicitRole(el);
    if (role === "option") return withholdsChoiceItem(el, role, true);
    if (role === "listbox" || role === "combobox") return false;
  }
  return false;
}

/** The element an event was aimed at, inside open shadow roots, or null when
 *  it was the document or the window. */
function targetOf(event: Event): Element | null {
  const node = (event.composedPath()[0] ?? event.target) as Node | null;
  if (!node) return null;
  // Through the getter: a form's control named `nodeType` shadows the
  // form's own. It throws on a window, the one target that is no node.
  let type: number;
  try {
    type = safeNodeType(node);
  } catch {
    return null;
  }
  return type === Node.ELEMENT_NODE
    ? (node as Element)
    : safeParentElement(node);
}

/** `<input>` types that hold no typed text. */
const UNTYPED_INPUTS = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** Does what a user types into `element` become text it holds: a text field,
 *  a `<textarea>`, or an editor? */
export function typesText(element: Element): boolean {
  const tag = safeTagName(element);
  if (tag === "textarea") return true;
  if (tag === "input") {
    // The property, as `isSensitiveField` reads it: an unknown type is text.
    return !UNTYPED_INPUTS.has((element as HTMLInputElement).type);
  }
  return holdsTypedText(element);
}

/**
 * Is `event` typing into `target`: an `input`, or a `beforeinput`, which an
 * editor that applies the text itself cancels, aimed at a field. Or aimed at
 * anything else as an `InputEvent`, which an edit sends (its `inputType`,
 * never the text): typing in a closed shadow root arrives aimed at its host,
 * while a checkbox or a `<select>` there sends a plain `Event`.
 */
function typedInto(event: Event, target: Element): boolean {
  if (event.type !== "input" && event.type !== "beforeinput") return false;
  if (typesText(target)) return true;
  // A native control it sees, a slider or a `<select>`, takes no typing,
  // whatever event `fireEvent.input` sends it.
  if (NATIVE_CONTROLS.has(safeTagName(target))) return false;
  // An `InputEvent`, even one a test sent with no `inputType`: a toggle
  // sends a plain `Event`, which has none.
  return typeof (event as Partial<InputEvent>).inputType === "string";
}

/** Does `Enter` in `element` type a line break: a `<textarea>` or an
 *  editor, but not a one-line field, where it submits? */
function breaksLines(element: Element): boolean {
  return (
    safeTagName(element) === "textarea" ||
    holdsTypedText(element) ||
    unseenField(element)
  );
}

/** Native controls, whose tag decides what a key types in them. */
const NATIVE_CONTROLS: ReadonlySet<string> = new Set([
  "input",
  "textarea",
  "select",
  "button",
]);

/** Roles of an element a script may type text into without
 *  `contenteditable`, as a custom editor does. */
const TEXT_ROLES: ReadonlySet<string> = new Set([
  "textbox",
  "searchbox",
  "combobox",
]);

/**
 * Could `element` be taking typed text the recorder can't see? A custom
 * editor with a text role; a custom element with no open shadow root and no
 * widget role; or an element that can't take focus: a keydown goes to the
 * focused element, so one aimed at an element that can't take focus came out
 * of a closed shadow root, where the field it was typed into, password or
 * not, is out of sight. Counted as a field, so its `Space` and `Enter` print
 * nothing (ADR-0001). Never a native control, whatever role it carries: its
 * tag says what a key types into it. Nor a widget that takes focus, such as
 * an Angular `<mat-expansion-panel-header role="button" tabindex="0">`: its
 * role says the keys activate it.
 */
function unseenField(element: Element): boolean {
  const tag = safeTagName(element);
  if (NATIVE_CONTROLS.has(tag)) return false;
  // As the role map resolves it, so `role="foo button"` is a button.
  const role = getExplicitRole(element);
  if (role && TEXT_ROLES.has(role)) return true;
  const focusable = isFocusable(element);
  const widget =
    role && (NAMED_WIDGET_ROLES.has(role) || CLICKED_ITEM_ROLES.has(role));
  if (widget && focusable) return false;
  if (tag.includes("-") && !safeShadowRoot(element)) return true;
  return tag !== "body" && tag !== "html" && !focusable;
}

/**
 * Keys that type nothing and name themselves. A list, not a pattern such as
 * "longer than one character": a synthetic `keydown` can carry any string as
 * its key, and a word a test typed must not pass for a key's name.
 */
/** Does `key` move through a sensitive field's choices or text, or, under
 *  `redactInput`, through what strict mode withholds ({@link strictMoved})?
 *  How far it moved is the choice: three `ArrowDown`s in a card's expiry
 *  month are March. */
function movesWithheld(
  key: string,
  target: Element,
  redactInput: boolean,
): boolean {
  if (!NAVIGATION_KEY.test(key)) return false;
  return isSensitiveField(target) || (redactInput && strictMoved(target));
}

/** Roles whose choice or value strict mode withholds, so a key that moves
 *  through them says what it withholds. */
const STRICT_MOVED_ROLES: ReadonlySet<string> = new Set([
  "combobox",
  "listbox",
  "slider",
  "spinbutton",
]);

/** Is `target` a choice field or a value strict mode withholds: a
 *  `<select>`, listbox or combobox, an option of one, a slider or a
 *  spinbutton? */
function strictMoved(target: Element): boolean {
  const role = getImplicitRole(target);
  return (
    STRICT_MOVED_ROLES.has(role) || withholdsChoiceItem(target, role, true)
  );
}

/** Keys that move through a field's choices or text. */
const NAVIGATION_KEY =
  /^(?:Arrow(?:Up|Down|Left|Right)|Home|End|Page(?:Up|Down))$/;

const NAMED_KEY =
  /^(?:Enter|Tab|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|ContextMenu|Arrow(?:Up|Down|Left|Right)|F(?:[1-9]|1\d|2[0-4]))$/;

const MODIFIERS: readonly [TimelineModifier, keyof KeyboardEvent][] = [
  ["Ctrl", "ctrlKey"],
  ["Alt", "altKey"],
  ["Shift", "shiftKey"],
  ["Meta", "metaKey"],
];

/** Is a character key held as a shortcut, so it types nothing? `AltGr`
 *  reports `Ctrl` and `Alt` together, and types a character. */
function shortcut(event: KeyboardEvent): boolean {
  if (!event.ctrlKey && !event.metaKey) return false;
  return !event.altKey && !event.getModifierState?.("AltGraph");
}

/** The name a press line gives `key` held as a shortcut. Under strict
 *  mode, `Ctrl+ArrowDown` moves through a list as a plain arrow does, so it
 *  is withheld as one is; without it, a shortcut prints as ever. */
function shortcutName(
  key: string,
  target: Element | null,
  redactInput: boolean,
): string | null {
  if (redactInput && target && movesWithheld(key, target, true)) return null;
  if (NAMED_KEY.test(key)) return key;
  if (key === " ") return "Space";
  return [...key].length === 1 ? key.toUpperCase() : null;
}

/** The name a press line gives `key`, or null for one that types, or
 *  could type, a character ({@link pressOf}). */
function keyName(
  key: string,
  event: KeyboardEvent,
  target: Element | null,
  redactInput: boolean,
): string | null {
  // Held as a shortcut, a key types nothing wherever it is pressed.
  if (shortcut(event)) return shortcutName(key, target, redactInput);
  if (key === "Enter") return target && breaksLines(target) ? null : key;
  if (target && movesWithheld(key, target, redactInput)) return null;
  if (NAMED_KEY.test(key)) return key;
  if (key !== " ") return null;
  return target && (typesText(target) || unseenField(target)) ? null : "Space";
}

/**
 * A press event for a `keydown`, or null for a key that types, or could
 * type, a character: one with no `Ctrl` or `Meta`, a `Space` in a field,
 * an `Enter` in a `<textarea>` or an editor (either of them in a field the
 * recorder can't see, {@link unseenField}), a key composing text through an
 * IME, a modifier on its own, or a key the recorder doesn't name
 * ({@link NAMED_KEY}). Under `redactInput`, also a key that moves through a
 * choice or value strict mode withholds ({@link movesWithheld}).
 */
export function pressOf(
  event: KeyboardEvent,
  target: Element | null,
  redactInput = false,
): TimelinePressEvent | null {
  const key = event.key;
  if (event.isComposing || typeof key !== "string") return null;
  const name = keyName(key, event, target, redactInput);
  if (name === null) return null;
  const modifiers = MODIFIERS.filter(([, flag]) => event[flag] === true).map(
    ([modifier]) => modifier,
  );
  return { kind: "press", key: name, modifiers };
}

/** What renders `element`, if it is a `<slot>`: a pointer on text slotted
 *  into a component is aimed at the slot, which the DOM view passes
 *  through, so the click names what is around it. */
function unslotted(element: Element, root: Element): Element {
  let el = element;
  while (el !== root && safeTagName(el) === "slot") {
    const parent = renderingParent(el);
    if (!parent) break;
    el = parent;
  }
  return el;
}

/** How a click names what it activates: the user's own typing never names
 *  it, since a click line is one step from a type line. */
const STRICT_CLIMB = { climb: true, strict: true } as const;

/**
 * `stop` without an `invalid` the field's constraints computed from its
 * value: named at its first keystroke, a field reads invalid for what was
 * typed so far, so the line would hang on the first character typed. An
 * `aria-invalid` the page wrote stays.
 */
function withoutTypedValidity(
  stop: Omit<A11yInfo, "value">,
  field: Element,
): Omit<A11yInfo, "value"> {
  if (!("invalid" in stop.states)) return stop;
  // As the extractor reads it: an authored token decides, not validity.
  if (ariaInvalid(safeGetAttribute(field, "aria-invalid")) !== null) {
    return stop;
  }
  const { invalid: _invalid, ...states } = stop.states;
  return { ...stop, states };
}

/** A sensitive field's stop with no more than its role and name. */
function roleAndName(stop: Omit<A11yInfo, "value">): Omit<A11yInfo, "value"> {
  return { ...stop, description: "", states: {}, properties: {} };
}

/**
 * The interaction `event` is, aimed at something `root` renders, or null.
 * A press with focus resting nowhere (on `<body>`) counts, as a `(none)`
 * focus line does. `typing` is the last field typed into and how it was
 * named, reused while the same field takes more text. `redactInput` is the
 * user's strict mode ({@link nodeStop}).
 */
export function interactionOf(
  event: Event,
  root: Element,
  typing: Act | null,
  redactInput = false,
): Act | null {
  const inRoot = (element: Element) => rendersIn(root, element);
  const target = targetOf(event);
  if (event.type === "keydown") {
    const doc = safeOwnerDocument(root);
    const nowhere =
      !target ||
      safeTagName(target) === "body" ||
      target === safeDocumentElement(doc);
    if (!nowhere && !inRoot(target)) return null;
    const press = pressOf(event as KeyboardEvent, target, redactInput);
    return press && { event: press, el: null };
  }
  if (!target || !inRoot(target)) return null;
  if (event.type === "click") {
    const from = unslotted(target, root);
    const { stop, hidden } = nodeStop(root, from, {
      ...STRICT_CLIMB,
      redactInput,
    });
    return { event: { kind: "click", target: stop, hidden }, el: target };
  }
  if (!typedInto(event, target)) return null;
  if (typing?.el === target) return typing;
  const { stop, hidden } = nodeStop(root, target, {
    strict: true,
    redactInput,
  });
  const named = isSensitiveField(target)
    ? roleAndName(stop)
    : withoutTypedValidity(stop, target);
  return { event: { kind: "type", target: named, hidden }, el: target };
}

/**
 * Typing into one field as one type event, however many `input` events it
 * took: a type event for the field the last event handed over typed into,
 * with nothing between, adds nothing, in its block or a later one.
 */
export class TypingRun {
  /** The field the last event handed over typed into. */
  private field: Element | null = null;
  /** The last type interaction recorded, reused while its field takes more
   *  text, so a keystroke reads no tree ({@link interactionOf}). */
  last: NotedAct | null = null;

  /**
   * The last type interaction, if its name still holds before record `k`:
   * nothing changed the page since it in its block, or it came from an
   * earlier block whose events left its field the last typed into and
   * nothing has changed the page yet in this one. A change
   * between two inputs in one block, such as a validation's `aria-invalid`,
   * names the field afresh.
   */
  reusable(k: number): Act | null {
    const last = this.last;
    return last && (last.k === k || (last.k < 0 && k === 0)) ? last : null;
  }

  /** Is `event`, naming `el`, handed over? Called for each, in order. */
  keeps(event: TimelineEvent, el: Element | null | undefined): boolean {
    if (event.kind !== "type") {
      this.field = null;
      return true;
    }
    if (el === this.field) return false;
    this.field = el ?? null;
    return true;
  }

  /** Once a block's events are out: a field typed into, then left for
   *  something else, is named afresh. */
  settled(): void {
    if (this.last?.el !== this.field) this.last = null;
    else if (this.last) this.last = { ...this.last, k: -1 };
  }
}
