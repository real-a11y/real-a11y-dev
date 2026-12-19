/**
 * Which native-tree roles are actionable, and how — shared between the
 * dev-only `DogfoodPanel.tsx` debug harness and the production side panel's
 * tree. It carries no `chrome.debugger` use of its own, and stays under
 * `native/` with the rest of Chrome's tree.
 *
 * Extracted from `DogfoodPanel.tsx`, where these predicates originated
 * across rounds 4-15 of the live dogfood exercise (see `DOGFOOD.md`'s
 * "Findings from real-use dogfooding" for the full history of each one).
 * Kept as one shared module rather than duplicated so a future fix lands in
 * one place, not two that can drift.
 */

import type { RelationKey } from "@real-a11y-dev/core";

/**
 * A native tree node, as the `NATIVE_READ` wire response shapes it
 * (`native/index.ts`). Flat and self-contained — no `parentId`, since a
 * consumer that wants one derives it once from every node's `childIds`.
 */
export type NativeNode = {
  id: string;
  role: string;
  name: string;
  depth: number;
  childIds?: string[];
  states?: Record<string, string | boolean>;
  properties?: Record<string, string>;
  /** What a screen reader announces for the node (ADR-0001): Chromium's AX
   *  value — a `<select>`'s option label, an editor's text — or a range
   *  widget's `aria-valuetext`, collapsed and capped. A sensitive field
   *  reads `native-core.ts`'s `NATIVE_REDACTED_VALUE` sentinel — never the
   *  raw secret. */
  value?: string;
  /** Set when `value` is that sentinel for a sensitive field — the one
   *  reliable test, since an editor can hold the sentinel's text as
   *  ordinary content. */
  redacted?: boolean;
  /** The raw live value of a non-sensitive `<input>`/`<textarea>`/
   *  `<select>` (`"es"` where `value` is `"Spain"`) — what a retype starts
   *  from. Never displayed, never set for a sensitive field. */
  rawValue?: string;
  /** The field's static placeholder hint — page-authored, never redacted.
   *  Present only for a value-bearing role that has one set. */
  placeholder?: string;
  /** The node's accessible description — Chromium's own
   *  `aria-describedby`/`aria-description` resolution. Empty string, not
   *  undefined, when there is none (matches `A11yInfo.description`). */
  description?: string;
  /** The IDREF relations (`controls`, `details`, `errormessage`, `flowto`,
   *  `activedescendant`) as the ids of rows present in the tree, as Chromium
   *  resolves them. Absent when no key resolves. */
  relations?: Partial<Record<RelationKey, string[]>>;
  /** The field's value is withheld (sensitive, inside a sensitive field, or
   *  unclassified); false only for a field classified as not sensitive.
   *  Absent counts as withheld — see `pickerCurrentOption`. */
  valueWithheld?: boolean;
  /** Its element's number in the read's walk of its document, which the
   *  content script in that document's frame reports focus by
   *  (`page-keys.ts`). Only when the read numbered that document. */
  pageKey?: number;
  /** The frame whose document numbered `pageKey`, when not the top frame. */
  pageFrame?: number;
  /** On an `html-iframe` row: the frame it shows, when the read numbered that
   *  frame's document. */
  embedsPageFrame?: number;
};

/**
 * Roles worth offering a one-click action for during a dogfood session.
 *
 * Sourced from the DOM producer's own role→action mapping (`getActions` in
 * `core/src/extraction/dom-extractor.ts`, the "ARIA role-based actions"
 * branch) — the authoritative answer to "is this role actionable" in this
 * codebase, since it drives `interaction.isInteractive` for the shared
 * panel's tree. A role missing here after
 * DOM's own list carries it is exactly the "not interactive on native tree"
 * class of bug: the widget IS actionable, the panel just never learned it.
 *
 * Every wrapper-composite role here (`treeitem`, `menuitemcheckbox`,
 * `menuitemradio`, `gridcell` — `tab`/`menuitem` were already present) is
 * also in `pageClick`'s own `composite` redirect list below, so the dispatch
 * mechanism was already correct for all of them; only the panel's own
 * allowlist was behind. `nativeIdOf`-lockstep note applies the same way
 * here — kept in step by hand, asserted by the test that stringifies
 * `pageClick` and checks each composite role appears in it.
 *
 * Deliberately excludes `slider`: the DOM producer gives it `focus`,
 * `increment`, `decrement` — never `click` or `type` — so it gets no wide
 * button here at all, only the step buttons `isSteppableRole` renders
 * separately below. Includes `spinbutton`, unlike `slider`: `getActions`
 * gives it `focus, type, increment, decrement`, so it gets both the wide
 * type-button (via `isTypableRole` below) and the step buttons. This split
 * used to exclude both roles entirely — `dispatchNative`'s `NativeAction`
 * union had no `increment`/`decrement` at all, so offering any button for
 * either would have dispatched the wrong action rather than a missing one.
 * That gap is closed (`pageStep` in `native-core.ts`); this list and
 * `isTypableRole` were updated to match. Also excludes bare `cell` (present
 * in `pageClick`'s composite list for redirect-safety, but the DOM producer
 * itself never treats a plain table cell as actionable — only
 * `gridcell`/`columnheader`/`rowheader` are).
 *
 * Deliberately excludes `row`, `listbox`, `option` too, despite `getActions`
 * having a click branch for each: unlike the wrapper-composite roles above,
 * these three are also the IMPLICIT ARIA role of a plain native element —
 * `<tr>` → `row`, `<select multiple>` → `listbox`, `<option>` → `option`
 * (`core/src/extraction/role-map.ts`), and Chromium's own AX tree computes
 * the identical implicit role via HTML-AAM, with no ARIA authoring needed.
 * `getActions` only fires those three branches off the ELEMENT'S LITERAL
 * `role` ATTRIBUTE (`element.getAttribute("role")`, not the computed role),
 * and `tag === "select"` is checked earlier in its if/else-if chain — so a
 * plain `<tr>` or native `<select multiple>`/`<option>` never reaches those
 * branches at all; only an explicitly `role="row"`/`"listbox"`/`"option"`
 * custom widget does. A native-tree node carries no tag, only the role
 * string, so it cannot tell a plain `<tr>` apart from a `role="row"` ARIA
 * grid row. Offering CLICK on every table row and native `<select>`/
 * `<option>` (virtually any page with a data table or dropdown) would fire a
 * synthetic pointer sequence nothing is listening for — same "worse than the
 * current gap" call as `slider`/`spinbutton` above, not a fix for the
 * (rarer) custom-widget case.
 *
 * `option` still isn't added here, but it isn't stuck at "no action" either
 * — see `isSelectableRole` below. A generic CLICK stays wrong for it even
 * once the ambiguity above is resolved: a synthetic pointer sequence on a
 * real `<option>` is a no-op, because the open list is OS chrome, not DOM a
 * click reaches. `isSelectableRole` offers a dedicated `select` action
 * instead, verified in-page against the live element (`this instanceof
 * HTMLOptionElement` in `native-core.ts`'s `pageSelectOption`) rather than
 * guessed from the role string — the one place this codebase actually can
 * tell a real `<option>` apart from a custom `role="option"` widget, unlike
 * `row`/`listbox` above, which stay excluded with no such per-dispatch check
 * to lean on.
 */
export const ACTABLE = new Set([
  "button",
  "link",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "treeitem",
  "gridcell",
  "textbox",
  "searchbox",
  "combobox",
  "spinbutton",
]);

/**
 * Is this node one where "act" means typing text, as opposed to a click?
 *
 * `textbox`, `searchbox`, and `spinbutton` — the roles the DOM producer's
 * own `getActions` gives `type` for — are unconditionally typable. `combobox`
 * is not one of them, but it isn't unconditionally NOT typable either.
 *
 * ARIA overloads `combobox` across two shapes: an EDITABLE combobox
 * (autocomplete text input) and a SELECT-ONLY combobox — the ARIA APG
 * "Combobox (Select-Only)" pattern, a non-editable trigger that behaves like
 * a `<select>`. When this function took only a role, role+name+depth alone
 * genuinely couldn't tell them apart, so every combobox defaulted to a
 * click — correct for the select-only case (round 4's original fix:
 * prompting for text there opened a browser `prompt()` for nothing, since
 * `pageType` would refuse it as `not-a-text-field`), but silently wrong for
 * an editable one: on a NATIVE `<input role="combobox">` (Google's,
 * YouTube's, and most real-world search boxes are built exactly this way),
 * `getActions`'s `tag === "input"` branch fires before it ever reaches the
 * ARIA `role === "combobox"` branch — so the DOM producer already gives
 * these `focus, type`, and always defaulting to click here left them
 * strictly worse to act on than the in-page tree that sat next to them.
 *
 * The native tree's own `editable` state — part of the states/properties
 * enrichment `axFacets` (`native-core.ts`) attaches to every node, not
 * something the later value read-back added — is precisely Chromium's own
 * answer to "does this AX node accept typed text": present (e.g.
 * `"plaintext"`) for a native input or contenteditable-backed combobox,
 * absent for a select-only trigger — confirmed against both shapes in a
 * real headed Chromium. That makes the ambiguity actually resolvable now,
 * so `combobox` consults it instead of guessing; every other typable role
 * ignores `states` entirely, since none of them have this ambiguity to
 * resolve.
 */
export function isTypableRole(
  role: string,
  states?: Record<string, string | boolean>,
): boolean {
  if (role === "textbox" || role === "searchbox" || role === "spinbutton") {
    return true;
  }
  if (role === "combobox") return Boolean(states?.["editable"]);
  return false;
}

/**
 * Roles that step by one unit via `increment`/`decrement` rather than (or in
 * addition to) a click/type action — `slider` and `spinbutton`, the two
 * roles the DOM producer's `getActions` gives those actions for. Rendered as
 * a pair of step buttons alongside whatever `ACTABLE`/`isTypableRole` already
 * offer for the role (nothing, for `slider`; a type button, for
 * `spinbutton`), never instead of them — a spinbutton is both typable and
 * steppable at once, matching `getActions`'s own `focus, type, increment,
 * decrement` for it.
 */
export function isSteppableRole(role: string): boolean {
  return role === "slider" || role === "spinbutton";
}

/**
 * Live dogfood finding: "combobox options are not interactive" — Amazon's
 * department dropdown is a real `<select>`; Chromium normalizes it to
 * `combobox` → `option` on the native tree, and each
 * `option` row had no action at all, next to the in-page tree's own picker
 * UI (`InputPanel.tsx`'s `SelectPicker`) for the identical element.
 * `option` is deliberately absent from `ACTABLE` (see its own docstring) —
 * this is not a reversal of that, it's the dedicated action that exclusion
 * was always missing: `native-core.ts`'s `pageSelectOption` verifies
 * `instanceof HTMLOptionElement` in-page before doing anything, so a row
 * that turns out to be a custom `role="option"` widget refuses cleanly
 * rather than misfiring.
 */
export function isSelectableRole(role: string): boolean {
  return role === "option";
}

/** Popup roles a custom `role="combobox"` owns; a real `<select>` has none. */
const POPUP_ROLES: ReadonlySet<string> = new Set([
  "listbox",
  "tree",
  "grid",
  "dialog",
]);

/**
 * The option rows of a native `<select>`, in document order — what the
 * panel's option picker (`InputPanel`'s `SelectPicker`) lists for it, as a
 * TAB row's `GET_FIELD_STATE` does for the same element. Empty for every
 * other node.
 *
 * Chromium puts a `MenuListPopup` between a real `<select>` and its options,
 * but the normalizer flattens it (`NATIVE_AX_DROP_ROLES`), so the signal is
 * the shape left behind: a `combobox` whose children ARE the options, or
 * `group`s of them for an `<optgroup>`. Other children a real select can
 * hold (an `<hr>` separator) are skipped. A custom `role="combobox"` keeps its
 * click, because what it owns is a popup (`listbox`, `tree`, `grid` or
 * `dialog`), never bare options. The options come from the tree already read,
 * with no round trip. Choosing one dispatches the existing `select` action on
 * it, whose in-page `instanceof HTMLOptionElement` check stays the final
 * word, so a custom widget that did look like this would refuse cleanly.
 */
export function nativeSelectOptions(
  node: NativeNode,
  nodes: Map<string, NativeNode>,
): NativeNode[] {
  if (node.role !== "combobox" || node.states?.["editable"]) return [];
  const options: NativeNode[] = [];
  for (const id of node.childIds ?? []) {
    const child = nodes.get(id);
    if (!child) continue;
    if (child.role === "option") options.push(child);
    else if (child.role === "group") {
      for (const inner of child.childIds ?? []) {
        const grandchild = nodes.get(inner);
        if (grandchild?.role === "option") options.push(grandchild);
      }
    } else if (POPUP_ROLES.has(child.role)) return [];
  }
  return options;
}

/**
 * The option a native `<select>`'s picker marks as the current one — or
 * none, when the select's value is withheld (ADR-0001): a sensitive select
 * (`autocomplete="cc-exp-month"`), one inside a sensitive field, or one the
 * in-page read couldn't classify, as a TAB row's picker
 * (`computeFieldState`) marks none for a sensitive select. Fails closed: only
 * a select classified as not sensitive (`valueWithheld === false`) shows one.
 * A redaction gate — `scripts/pr-risk.mjs` grades a change to it as such.
 */
export function pickerCurrentOption(
  select: NativeNode,
  options: NativeNode[],
): NativeNode | undefined {
  if (select.valueWithheld !== false) return undefined;
  return (
    options.find((o) => o.states?.["selected"] === true) ??
    options.find((o) => o.name === select.value)
  );
}

/**
 * Whether the panel's edit box for a typable row hides what is typed into it,
 * as a TAB row's box does (`domTextInputState`): for every field whose
 * value is withheld (ADR-0001), empty or not. That takes in a password nobody has
 * typed yet, an empty card field, a field inside a sensitive one, and one the
 * in-page read couldn't classify. `redacted` alone misses every empty one,
 * because only a sensitive field that holds something reads `[redacted]`.
 * Fails closed, as {@link pickerCurrentOption} does: only a field classified
 * as not sensitive (`valueWithheld === false`) shows its typing, and a row
 * never read as a field counts as withheld. A row that reads `[redacted]`
 * masks whatever its verdict says, although the read never sends the two
 * apart. The same rows open the box empty, and an untouched Enter there
 * cancels rather than type `""` over what the field holds, which the tree
 * may not show at all (`handleNativeActivate` in `App.tsx`).
 * A redaction gate — `scripts/pr-risk.mjs` grades a change to it as such.
 *
 * @internal
 */
export function masksRetype(
  node: Pick<NativeNode, "redacted" | "valueWithheld">,
): boolean {
  return node.redacted === true || node.valueWithheld !== false;
}
