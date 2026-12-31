/**
 * The DOM producer's reader for `a11y.properties` beyond a heading's level
 * and a media element's `captions`. Keys come from the one table in
 * `a11y-properties.ts`; a key is added here and there together.
 *
 * `valuenow` and `valuetext` are never read: a value has one home,
 * `a11y.value`, where the sensitivity policy applies.
 */
import { ariaOwner } from "./aria-owner.js";
import { ariaBoolean } from "./aria-tokens.js";
import { safeGetAttribute, safeTagName } from "./clobber-safe.js";
import { flatParentElement } from "./flat-tree.js";
import { getExplicitRole, inputHasDatalist } from "./role-map.js";

/**
 * Attributes {@link getAriaProperties} reads, for the observer's
 * `attributeFilter`: an attribute the extractor reads but the observer does
 * not watch leaves a live tree stale. `min` and `max` are the HTML bounds of
 * `<input>`, `<meter>` and `<progress>`.
 */
export const ARIA_PROPERTY_ATTRIBUTES: readonly string[] = [
  "aria-valuemin",
  "aria-valuemax",
  "min",
  "max",
  "aria-roledescription",
  "aria-orientation",
  "aria-autocomplete",
  "aria-keyshortcuts",
  "aria-atomic",
  "aria-relevant",
  // `<select multiple>` is the implicit `true`; `multiple` itself is already
  // observed, as it decides the select's shape.
  "aria-multiselectable",
  // A state, not a property, read by `getAriaStates`.
  "aria-multiline",
  // `<input list>` is the implicit `autocomplete=list`.
  "list",
  "aria-posinset",
  "aria-setsize",
  "aria-sort",
  "aria-colindex",
  "aria-colcount",
  "aria-colspan",
  "aria-rowindex",
  "aria-rowcount",
  "aria-rowspan",
  // `placeholder` is already a key attribute, and `aria-placeholder` is
  // already observed for the last-resort name.
];

/** Roles that take authored `aria-valuemin`/`aria-valuemax`. */
const BOUNDED_ROLES: ReadonlySet<string> = new Set([
  "slider",
  "scrollbar",
  "separator",
  "spinbutton",
  "meter",
  "progressbar",
]);

/** Roles ARIA 1.2 gives an implicit 0 to 100 range. */
const DEFAULT_RANGE_ROLES: ReadonlySet<string> = new Set([
  "slider",
  "scrollbar",
  "separator",
  "meter",
  "progressbar",
]);

const DECIMAL = /^[+-]?(\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
/** An input's number grammar: no whitespace, no leading `+`. */
const HTML_NUMBER = /^-?(\d+(?:\.\d+)?|\.\d+)([eE][+-]?\d+)?$/;

/** A bound as a string key value, or `null` when unparsable or empty. */
function parseBound(raw: string | null, grammar = DECIMAL): string | null {
  if (raw === null) return null;
  // Decimal floating point only: `Number` would also take "0x10" and "0b1".
  // ARIA values are trimmed; an HTML attribute is not.
  if (!grammar.test(grammar === DECIMAL ? raw.trim() : raw)) return null;
  const n = Number(raw);
  // String(Number(raw)): "1e2" is "100" and "0.5" is "0.5", as native gives them.
  return Number.isFinite(n) ? String(n) : null;
}

/**
 * The effective HTML bounds of the elements that carry them, defaults and the
 * min-raises-max rule included, so an ARIA override of one bound never moves
 * the other. `null` where HTML says nothing.
 */
function htmlBounds(
  element: Element,
  tag: string,
  role: string,
): { min: string | null; max: string | null } {
  // An input's bounds follow its type's number grammar, while <meter> and
  // <progress> take HTML's lenient floating-point parse, as Chromium does:
  // a leading space or `+` is accepted there and rejected on an input.
  const grammar = tag === "input" ? HTML_NUMBER : DECIMAL;
  const attr = (name: string) =>
    parseBound(safeGetAttribute(element, name), grammar);
  const min = attr("min");
  const max = attr("max");
  // HTML raises an effective max that falls below the min, as Chromium does.
  const effective = (defMin: number, defMax: number) => {
    const lo = min === null ? defMin : Number(min);
    const hi = max === null ? defMax : Number(max);
    return { min: String(lo), max: String(Math.max(lo, hi)) };
  };
  if (tag === "input") {
    const type = (safeGetAttribute(element, "type") ?? "").toLowerCase();
    if (type === "range" && role === "slider") return effective(0, 100);
    if (type === "number" && role === "spinbutton") return { min, max };
  } else if (tag === "meter" && role === "meter") {
    return effective(0, 1);
  } else if (tag === "progress" && role === "progressbar") {
    // A progress bar always starts at 0, and its max defaults to 1, also
    // when it is indeterminate (HTML-AAM, and what Chromium reports).
    return { min: "0", max: max !== null && Number(max) > 0 ? max : "1" };
  }
  return { min: null, max: null };
}

/**
 * The range bounds of an element, as `valuemin`/`valuemax`.
 *
 * Precedence, per bound: the authored `aria-valuemin`/`aria-valuemax`, then
 * HTML `min`/`max` (ARIA in HTML tells authors not to write both, and
 * Chromium lets ARIA win), then the implicit default. The defaults are ARIA
 * 1.2's 0 and 100 for slider, scrollbar, a focusable separator, meter and
 * progressbar, and HTML's own for `<input type=range>`, `<meter>` and
 * `<progress>`. A `spinbutton` and `<input type=number>` get no default. An
 * unparsable or empty bound counts as absent.
 */
function rangeBounds(
  element: Element,
  role: string,
  focusable: boolean,
): Record<string, string> {
  if (!BOUNDED_ROLES.has(role)) return {};
  // ARIA 1.2 supports the bounds on a separator only when it is focusable.
  if (role === "separator" && !focusable) return {};
  const html = htmlBounds(element, safeTagName(element), role);
  const implicit = DEFAULT_RANGE_ROLES.has(role);
  const min =
    parseBound(safeGetAttribute(element, "aria-valuemin")) ??
    html.min ??
    (implicit ? "0" : null);
  const max =
    parseBound(safeGetAttribute(element, "aria-valuemax")) ??
    html.max ??
    (implicit ? "100" : null);
  const out: Record<string, string> = {};
  if (min !== null) out["valuemin"] = min;
  if (max !== null) out["valuemax"] = max;
  return out;
}

/** Roles with no semantics of their own, which prohibit `aria-roledescription`. */
const NO_ROLEDESCRIPTION: ReadonlySet<string> = new Set([
  "",
  "generic",
  "none",
  "presentation",
]);

/** Roles ARIA 1.2 lists for `aria-haspopup`, with those that inherit them. */
const HASPOPUP_ROLES: ReadonlySet<string> = new Set([
  "application",
  "button",
  "combobox",
  "gridcell",
  "columnheader",
  "rowheader",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "slider",
  "tab",
  "textbox",
  "searchbox",
  "treeitem",
]);

const HASPOPUP_TOKENS: ReadonlySet<string> = new Set([
  "menu",
  "listbox",
  "tree",
  "grid",
  "dialog",
]);

/** Roles that take `aria-orientation`, and the value each one implies. */
const IMPLICIT_ORIENTATION: Readonly<Record<string, string>> = {
  listbox: "vertical",
  menu: "vertical",
  tree: "vertical",
  scrollbar: "vertical",
  menubar: "horizontal",
  tablist: "horizontal",
  toolbar: "horizontal",
  separator: "horizontal",
  slider: "horizontal",
};
/** Supported, with no implicit value. */
const ORIENTATION_ROLES: ReadonlySet<string> = new Set([
  ...Object.keys(IMPLICIT_ORIENTATION),
  "treegrid",
]);

const AUTOCOMPLETE_ROLES: ReadonlySet<string> = new Set([
  "combobox",
  "textbox",
  "searchbox",
]);

function token(element: Element, name: string): string | null {
  const raw = safeGetAttribute(element, name);
  const t = raw === null ? "" : raw.trim().toLowerCase();
  return t === "" ? null : t;
}

function textProperties(element: Element, role: string) {
  const out: Record<string, string> = {};
  const description = safeGetAttribute(element, "aria-roledescription");
  if (description !== null && description.trim() !== "") {
    if (!NO_ROLEDESCRIPTION.has(role)) out["roledescription"] = description;
  }
  const shortcuts = safeGetAttribute(element, "aria-keyshortcuts");
  if (shortcuts !== null && shortcuts.trim() !== "") {
    out["keyshortcuts"] = shortcuts.trim();
  }
  return out;
}

function popupProperty(element: Element, role: string): Record<string, string> {
  if (!HASPOPUP_ROLES.has(role)) return {};
  const t = token(element, "aria-haspopup");
  if (t === "true") return { haspopup: "menu" };
  if (t !== null && HASPOPUP_TOKENS.has(t)) return { haspopup: t };
  // `false`, empty and unknown tokens are false. A combobox popping up
  // nothing authored still pops a listbox.
  if (role === "combobox" && t === null) return { haspopup: "listbox" };
  return {};
}

function orientationProperty(
  element: Element,
  role: string,
  style: CSSStyleDeclaration | null | undefined,
): Record<string, string> {
  if (!ORIENTATION_ROLES.has(role)) return {};
  const t = token(element, "aria-orientation");
  if (t === "horizontal" || t === "vertical") return { orientation: t };
  // A native range input drawn vertically by CSS, as Chromium reports it.
  if (
    role === "slider" &&
    safeTagName(element) === "input" &&
    typeof style?.writingMode === "string" &&
    style.writingMode.startsWith("vertical")
  ) {
    return { orientation: "vertical" };
  }
  const implicit = IMPLICIT_ORIENTATION[role];
  return implicit ? { orientation: implicit } : {};
}

/** Roles that take `aria-multiselectable`. */
const MULTISELECTABLE_ROLES: ReadonlySet<string> = new Set([
  "grid",
  "listbox",
  "tablist",
  "tree",
  "treegrid",
]);

/**
 * `multiselectable`, as Chromium sends it on each of those roles: the
 * authored `aria-multiselectable`, else `true` for `<select multiple>`, else
 * `false`. A `menu` and a single (combobox) `<select>` carry none.
 */
function multiselectableProperty(
  element: Element,
  role: string,
): Record<string, string> {
  if (!MULTISELECTABLE_ROLES.has(role)) return {};
  const authored = ariaBoolean(
    safeGetAttribute(element, "aria-multiselectable"),
  );
  if (authored !== null) return { multiselectable: String(authored) };
  const multiple =
    safeTagName(element) === "select" &&
    safeGetAttribute(element, "multiple") !== null;
  return { multiselectable: String(multiple) };
}

/** What a live-region role implies, as Chromium sends it. */
const IMPLICIT_LIVE: Readonly<
  Record<string, { live: string; atomic: string }>
> = {
  status: { live: "polite", atomic: "true" },
  alert: { live: "assertive", atomic: "true" },
  log: { live: "polite", atomic: "false" },
};
const RELEVANT_TOKENS: ReadonlySet<string> = new Set([
  "additions",
  "removals",
  "text",
  "all",
]);

/**
 * `live`, `atomic` and `relevant` of a live region, on its root only.
 *
 * The authored `aria-live` (`polite` or `assertive`; `off` makes it none)
 * wins over the role's implicit value, and `atomic` and `relevant` default
 * to `false` and `additions text` under it, as Chromium sends them. An
 * authored `aria-atomic` or `aria-relevant` overrides either. Two values
 * follow the spec rather than Chromium: an invalid `aria-live` counts as
 * absent, so a bare element gets no keys, and an `aria-relevant` with no
 * valid token is the default `additions text`. `relevant` keeps its valid
 * tokens, lowercased, in authored order.
 */
function liveProperties(
  element: Element,
  role: string,
): Record<string, string> {
  const liveToken = token(element, "aria-live");
  const authoredLive =
    liveToken === "off" || liveToken === "polite" || liveToken === "assertive"
      ? liveToken
      : null;
  const implicit = Object.prototype.hasOwnProperty.call(IMPLICIT_LIVE, role)
    ? IMPLICIT_LIVE[role]!
    : undefined;
  const live = authoredLive ?? implicit?.live ?? "off";
  if (live === "off") return {};
  const atomicToken = token(element, "aria-atomic");
  const atomic =
    atomicToken === "true" || atomicToken === "false"
      ? atomicToken
      : (implicit?.atomic ?? "false");
  const tokens = (token(element, "aria-relevant") ?? "")
    .split(/\s+/)
    .filter((t) => RELEVANT_TOKENS.has(t));
  return {
    live,
    atomic,
    relevant: tokens.length > 0 ? tokens.join(" ") : "additions text",
  };
}

function autocompleteProperty(
  element: Element,
  role: string,
): Record<string, string> {
  if (!AUTOCOMPLETE_ROLES.has(role)) return {};
  const t = token(element, "aria-autocomplete");
  if (t === "inline" || t === "list" || t === "both") {
    return { autocomplete: t };
  }
  // Only a list the browser resolves to a <datalist> offers suggestions.
  if (
    t === null &&
    safeTagName(element) === "input" &&
    inputHasDatalist(element)
  ) {
    return { autocomplete: "list" };
  }
  return {};
}

/** The roles ARIA 1.2 lists for each integer property, with those inheriting. */
const POSITION_ROLES: ReadonlySet<string> = new Set([
  "article",
  "listitem",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "row",
  "tab",
  "treeitem",
]);
const SORT_ROLES: ReadonlySet<string> = new Set(["columnheader", "rowheader"]);
const INDEX_ROLES: ReadonlySet<string> = new Set([
  "cell",
  "row",
  "columnheader",
  "gridcell",
  "rowheader",
]);
const SPAN_ROLES: ReadonlySet<string> = new Set([
  "cell",
  "columnheader",
  "gridcell",
  "rowheader",
]);
const COUNT_ROLES: ReadonlySet<string> = new Set(["table", "grid", "treegrid"]);
const PLACEHOLDER_ROLES: ReadonlySet<string> = new Set([
  "textbox",
  "searchbox",
  "combobox",
  // `<input type=number>` takes an HTML placeholder, but not aria-placeholder.
  "spinbutton",
]);

/**
 * Authored integer attributes, each with the roles that support it and its
 * lowest valid value. `-1` is kept where ARIA defines it as "unknown".
 */
const INTEGER_PROPERTIES: ReadonlyArray<{
  key: string;
  roles: ReadonlySet<string>;
  min: number;
}> = [
  { key: "posinset", roles: POSITION_ROLES, min: 1 },
  { key: "setsize", roles: POSITION_ROLES, min: -1 },
  { key: "colindex", roles: INDEX_ROLES, min: 1 },
  { key: "colcount", roles: COUNT_ROLES, min: -1 },
  { key: "colspan", roles: SPAN_ROLES, min: 1 },
  { key: "rowindex", roles: INDEX_ROLES, min: 1 },
  { key: "rowcount", roles: COUNT_ROLES, min: -1 },
  { key: "rowspan", roles: SPAN_ROLES, min: 0 },
];

const INTEGER = /^[+-]?\d+$/;

/**
 * Reads one attribute of an element by its content-attribute name, or `null`
 * when it has none. The DOM producer reads the live element; a native
 * transport reads the attribute list CDP gave it.
 */
export type AttributeReader = (name: string) => string | null | undefined;

/**
 * A text field's placeholder: the HTML `placeholder` of an `<input>` or
 * `<textarea>` when not empty, else `aria-placeholder` on a textbox or
 * searchbox, which are the roles ARIA 1.2 lists for it. The HTML attribute is
 * read on those two tags only: a custom element with `role="textbox"` may
 * expose any `placeholder` it likes.
 */
function placeholderProperty(
  attr: AttributeReader,
  tag: string,
  role: string,
): string {
  if (tag === "input" || tag === "textarea") {
    const html = attr("placeholder");
    // A non-empty attribute wins even when it is only whitespace
    // (HTML-AAM), so test it before trimming.
    if (typeof html === "string" && html !== "") return html.trim();
  }
  if (role !== "textbox" && role !== "searchbox") return "";
  return attr("aria-placeholder")?.trim() ?? "";
}

function attributeToken(attr: AttributeReader, name: string): string | null {
  const raw = attr(name);
  const t = raw === null || raw === undefined ? "" : raw.trim().toLowerCase();
  return t === "" ? null : t;
}

/**
 * The attributes {@link pageProperties} reads, plus `aria-current`: what a
 * native transport records from its page walk, since CDP never sends them.
 */
export const PAGE_READ_ATTRIBUTES: readonly string[] = [
  "aria-current",
  "aria-sort",
  "aria-posinset",
  "aria-setsize",
  "aria-colindex",
  "aria-colcount",
  "aria-colspan",
  "aria-rowindex",
  "aria-rowcount",
  "aria-rowspan",
  "aria-placeholder",
  "placeholder",
];

/**
 * The properties CDP never sends: authored positions and spans, `sort`, and
 * `placeholder`. Anything that is not an integer at or above its minimum, or
 * not on a role that supports it, is absent. One decoder for both producers:
 * the DOM producer reads the element, a native transport the attributes its
 * page walk recorded.
 */
export function pageProperties(
  attr: AttributeReader,
  tag: string,
  role: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { key, roles, min } of INTEGER_PROPERTIES) {
    if (!roles.has(role)) continue;
    const raw = attr(`aria-${key}`)?.trim();
    if (raw === undefined || !INTEGER.test(raw)) continue;
    const n = Number(raw);
    if (Number.isSafeInteger(n) && n >= min) out[key] = String(n);
  }
  if (SORT_ROLES.has(role)) {
    const t = attributeToken(attr, "aria-sort");
    if (t === "ascending" || t === "descending" || t === "other") {
      out["sort"] = t;
    }
  }
  if (PLACEHOLDER_ROLES.has(role)) {
    const placeholder = placeholderProperty(attr, tag, role);
    if (placeholder !== "") out["placeholder"] = placeholder;
  }
  return out;
}

/** {@link pageProperties} for a live element. */
function domOnlyProperties(element: Element, role: string) {
  const tag = safeTagName(element);
  return pageProperties(
    (name) => {
      // The IDL property of `<input>`/`<textarea>`, as before the split.
      if (name === "placeholder") {
        const html = (element as HTMLInputElement).placeholder;
        return typeof html === "string" ? html : null;
      }
      return safeGetAttribute(element, name);
    },
    tag,
    role,
  );
}

/**
 * The next ancestor in the accessibility tree: an `aria-owns` owner, else the
 * flat-tree parent (through shadow roots and slots), as role resolution climbs.
 */
function accessibleParent(element: Element): Element | null {
  return ariaOwner(element) ?? flatParentElement(element);
}

/** The ancestors of an element, nearest first, safe against ownership cycles. */
function* ancestors(element: Element): Generator<Element> {
  const seen = new Set<Element>([element]);
  for (let p = accessibleParent(element); p && !seen.has(p);) {
    seen.add(p);
    yield p;
    p = accessibleParent(p);
  }
}

/** A level an author wrote: a positive integer, as `parseInt` reads it. */
function authoredLevel(element: Element): string | null {
  const n = parseInt(safeGetAttribute(element, "aria-level") ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? String(n) : null;
}

/**
 * `level` beyond headings. A treeitem takes its authored level, else
 * 1 + the `group` ancestors between it and its tree; a treegrid row takes
 * its authored level. A list item never gets one.
 */
function levelProperty(element: Element, role: string): Record<string, string> {
  if (role === "treeitem") {
    const authored = authoredLevel(element);
    if (authored !== null) return { level: authored };
    let groups = 0;
    let inTree = false;
    for (const p of ancestors(element)) {
      const r = getExplicitRole(p);
      if (r === "tree" || r === "treegrid") {
        inTree = true;
        break;
      }
      if (r === "group") groups++;
    }
    // Outside a tree the role is dropped to its context anyway; give no level.
    return inTree ? { level: String(1 + groups) } : {};
  }
  if (role === "row") {
    const authored = authoredLevel(element);
    if (authored === null) return {};
    for (const p of ancestors(element)) {
      if (getExplicitRole(p) === "treegrid") return { level: authored };
    }
  }
  return {};
}

/**
 * The properties an element carries besides a heading's `level` and a media
 * element's `captions`, which `buildNode` still writes itself.
 */
export function getAriaProperties(
  element: Element,
  role: string,
  focusable: boolean,
  style?: CSSStyleDeclaration | null,
): Record<string, string> {
  return {
    ...rangeBounds(element, role, focusable),
    ...textProperties(element, role),
    ...popupProperty(element, role),
    ...orientationProperty(element, role, style),
    ...autocompleteProperty(element, role),
    ...multiselectableProperty(element, role),
    ...liveProperties(element, role),
    ...levelProperty(element, role),
    ...domOnlyProperties(element, role),
  };
}
