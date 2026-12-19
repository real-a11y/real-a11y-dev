/**
 * Whether an in-page walk would say, by where it starts or by what it leaves
 * out, which choice a withheld value holds (ADR-0001).
 *
 * The tab order names no item of a sensitive field's popup, yet under a
 * roving `tabindex` the popup's one stop is its chosen item. A walk that
 * starts at one option has a stop or has none, and so does one that leaves
 * one out, so asking about each option in turn says which is chosen. A
 * recording inside one option answers as well, when the popup opens and focus
 * moves to the chosen one. Only a walk that holds everything a choice is made
 * in, or none of it, reads the same whatever was chosen.
 *
 * The answer here may not hang on the choice either, or a refusal would say
 * it. So this reads what a page is made of (which fields withhold a choice,
 * what they control and own, which elements are lists and options) and never
 * what is chosen: not a state, not a `tabindex`, and not where the active
 * option is. A field that names a popup is taken at its word.
 */

import { elementById } from "./aria-owner.js";
import {
  deepQuery,
  elementsWithId,
  holdsMoreThanField,
  isSensitiveChoiceHost,
  isWithin,
  pageScopes,
  withReadIndexes,
} from "./choice-withholding.js";
import { safeGetAttribute } from "./clobber-safe.js";
import { exclusionOf } from "./exclude.js";
import { flatParentElement, idScope } from "./flat-tree.js";
import { getImplicitRole } from "./role-map.js";
import {
  CHOICE_ITEM_ROLES,
  isSensitiveField,
  POPUP_CHOICE_ROLES,
} from "./sensitivity.js";
import type { RedactInputOption } from "./strict-mode.js";

/** The elements one choice is made in, together: a list box and the options
 *  it owns elsewhere, or the two lists one field controls. */
type Group = readonly Element[];

/** What a choice can be made in or among, by tag or by a role of its own. */
const CHOICES = "[role], select, datalist, option, input";

/** The ids, or the roles, `element` names in `attribute`. */
function tokensOf(element: Element, attribute: string): string[] {
  const value = safeGetAttribute(element, attribute) ?? "";
  return value.split(/\s+/).filter((token) => token !== "");
}

/**
 * `element`'s role is in `roles`, as the tree has it or as the page wrote it:
 * an option in no list box is none in the tree, and still one of the page's
 * choices.
 */
const hasRole = (element: Element, roles: ReadonlySet<string>): boolean =>
  roles.has(getImplicitRole(element)) ||
  tokensOf(element, "role").some((role) => roles.has(role.toLowerCase()));

const OPTION: ReadonlySet<string> = new Set(["option"]);
/** The popups whose items may have a role that marks no choice. */
const PLAIN_ITEM_POPUPS: ReadonlySet<string> = new Set([
  "grid",
  "treegrid",
  "menu",
]);
/** What a grid's or a menu's choice is made among, as a list's is among its
 *  options: a cell, a plain menu item. Not a row or a header: a grid with
 *  only those holds no choice yet, as a list with no option holds none. */
const PLAIN_ITEM_ROLES: ReadonlySet<string> = new Set([
  "gridcell",
  "cell",
  "menuitem",
]);
const COMBOBOX: ReadonlySet<string> = new Set(["combobox"]);
const LIST_BOX: ReadonlySet<string> = new Set(["listbox"]);

/** What the page is made of, as far as a choice goes. */
interface PageChoices {
  /** Every list, grid or menu, and every item of one. */
  parts: Element[];
  /** Every element with an `aria-owns`. */
  owners: Element[];
}

/** `pieces`, and what any of them, or anything in one, owns elsewhere. */
function withOwned(pieces: Group, { owners }: PageChoices): Group {
  const all = new Set(pieces);
  // A set's iteration reaches what is added on the way.
  for (const piece of all) {
    for (const owner of owners) {
      if (!isWithin(owner, piece)) continue;
      for (const id of tokensOf(owner, "aria-owns")) {
        const owned = elementById(idScope(owner), id);
        if (owned && !isWithin(owner, owned)) all.add(owned);
      }
    }
  }
  return [...all];
}

/**
 * True when `target`, which `host` names, is one item of a choice or sits in
 * a list, grid or menu without being one: a page that names the chosen option
 * there says nothing about the rest of the popup. A container around `host`
 * is not its popup.
 */
function isOneItem(target: Element, host: Element, page: PageChoices) {
  if (hasRole(target, CHOICE_ITEM_ROLES)) return true;
  if (hasRole(target, POPUP_CHOICE_ROLES)) return false;
  return page.parts.some(
    (el) =>
      hasRole(el, POPUP_CHOICE_ROLES) &&
      isWithin(target, el) &&
      !isWithin(host, el),
  );
}

/**
 * What of `host` bounds the choice made inside it, apart from what a popup in
 * `popups` already does: each list, grid or menu it holds, and `host` itself
 * only for an item in none of them. A combobox around its field and its list
 * box is not part of the choice: the list box is.
 */
function heldBy(
  host: Element,
  popups: readonly Element[],
  { parts }: PageChoices,
): Element[] {
  const inside = parts.filter(
    (el) =>
      el !== host &&
      isWithin(el, host) &&
      !popups.some((popup) => isWithin(el, popup)),
  );
  const lists = inside.filter((el) => hasRole(el, POPUP_CHOICE_ROLES));
  const loose = inside.some((el) => !lists.some((one) => isWithin(el, one)));
  return [...(loose ? [host] : []), ...lists];
}

/**
 * True when one of `pieces` holds something a choice is made among: an
 * option, a tree item, a radio, a cell of a grid, or an item of a menu.
 * Which of them is chosen, or active, is not read.
 */
function holdItems(pieces: Group, { parts }: PageChoices): boolean {
  return parts.some(
    (el) =>
      pieces.some((piece) => isWithin(el, piece)) &&
      (hasRole(el, CHOICE_ITEM_ROLES) ||
        (hasRole(el, PLAIN_ITEM_POPUPS) &&
          deepQuery(el, "[role], td").some(
            (inside) => inside !== el && hasRole(inside, PLAIN_ITEM_ROLES),
          ))),
  );
}

/** `host`, and a combobox around it: in the ARIA 1.1 pattern the wrapper
 *  names the popup, for the field inside it too. */
function namersOf(host: Element): Element[] {
  for (let el = flatParentElement(host); el; el = flatParentElement(el)) {
    if (hasRole(el, COMBOBOX)) return [host, el];
  }
  return [host];
}

/** What `host` names in `aria-controls` and `aria-owns`, each id read in its
 *  namer's tree scope: every element with it, the first being the one meant. */
const namedBy = (host: Element): Element[][] =>
  namersOf(host).flatMap((namer) =>
    [...tokensOf(namer, "aria-controls"), ...tokensOf(namer, "aria-owns")]
      .map((id) => elementsWithId(idScope(namer), id))
      .filter((elements) => elements.length > 0),
  );

/**
 * What the choice of the sensitive field `host` is made in: what it names in
 * `aria-controls` and `aria-owns`, taken at its word, and what it holds
 * itself ({@link heldBy}). A second element with a named id is the same popup
 * in another copy of the form, so a group of its own.
 *
 * A combobox around its field that names no list and holds none is the group
 * itself when it holds anything more than the field: its popup is in there,
 * made of elements no role tells apart, such as a dialog's buttons.
 *
 * A field with an active option (`aria-activedescendant`) that names no
 * element with an item in it ({@link holdItems}), or names the chosen option,
 * names no popup that stays the same from one choice to the next. Any list on
 * the page may then be it, so they are one group together: those the page
 * gives a role, since a native drop-down or radio is no popup. Where the
 * active option is, is never asked: a field that names a list, a grid or a
 * menu with items in it is taken at its word.
 */
function groupsOf(host: Element, page: PageChoices): Group[] {
  const named = namedBy(host);
  const targets = named.flat();
  // A named item bounds nothing: which one is named hangs on the choice.
  const popups = targets.filter((el) => !isOneItem(el, host, page));
  const held = heldBy(host, popups, page);
  const bounded =
    held.length > 0 ||
    isSensitiveField(host) ||
    page.parts.some((el) => targets.some((target) => isWithin(el, target)));
  const own = bounded || !holdsMoreThanField(host) ? held : [host];
  const groups = [
    [...own, ...named.map(([first]) => first!)],
    ...named.flatMap(([, ...copies]) => copies.map((copy) => [copy])),
  ].map((pieces) => withOwned(pieces, page));

  const unnamed =
    tokensOf(host, "aria-activedescendant").length > 0 &&
    !holdItems(groups.flat(), page);
  const oneItem = popups.length < targets.length;
  if (!unnamed && !oneItem) return groups;
  const lists = page.parts.filter((el) => tokensOf(el, "role").length > 0);
  return [...groups, withOwned(lists, page)];
}

/** Every option among `parts`, and every element around one. */
function aroundOptions(parts: readonly Element[]): ReadonlySet<Element> {
  const around = new Set<Element>();
  for (const part of parts) {
    if (!hasRole(part, OPTION)) continue;
    let el: Element | null = part;
    for (; el && !around.has(el); el = flatParentElement(el)) around.add(el);
  }
  return around;
}

/** Every group a withheld choice on `root`'s page is made in; in strict mode
 *  also each list box and combobox that holds options. */
function withheldGroups(root: Element, redactInput: boolean): Group[] {
  const onPage = (selector: string) =>
    pageScopes(root).flatMap((scope) => deepQuery(scope, selector));
  const candidates = onPage(`${CHOICES}, textarea`);
  const hosts = candidates.filter(isSensitiveChoiceHost);
  if (hosts.length === 0 && !redactInput) return [];
  const page: PageChoices = {
    parts: candidates.filter(
      (el) => hasRole(el, POPUP_CHOICE_ROLES) || hasRole(el, CHOICE_ITEM_ROLES),
    ),
    owners: onPage("[aria-owns]"),
  };
  const groups = hosts.flatMap((host) => groupsOf(host, page));
  if (!redactInput) return groups;
  const around = aroundOptions(page.parts);
  const lists = candidates.filter((el) => hasRole(el, LIST_BOX));
  const boxes = candidates.filter(
    (el) => hasRole(el, COMBOBOX) && !lists.includes(el),
  );
  // Of each, the elements that hold an option: the field of a list it owns
  // elsewhere holds none itself, and a combobox around its list box is no
  // part of the choice made in it. A sensitive field's own groups stay whole:
  // its popup may be a grid, a menu or a dialog's buttons, with no option.
  const ordinary = [
    ...lists.map((list) => withOwned([list], page)),
    ...boxes.map((box) =>
      withOwned([box], page).flatMap((el) =>
        el === box ? heldBy(box, [], page) : [el],
      ),
    ),
  ].map((group) => group.filter((el) => around.has(el)));
  return [...groups, ...ordinary];
}

/** `tops` and what they hold meet `group` at all. */
const meets = (tops: readonly Element[], group: Group): boolean =>
  group.some((el) =>
    tops.some((top) => isWithin(el, top) || isWithin(top, el)),
  );

/** `tops` together hold part of `group` and not all of it. */
const splits = (tops: readonly Element[], group: Group): boolean =>
  meets(tops, group) &&
  !group.every((el) => tops.some((top) => isWithin(el, top)));

/** What {@link withheldChoicePart} found: the walk's root, or the first
 *  `exclude` selector that matches part of a choice. */
export type ChoicePart = { at: "root" } | { at: "exclude"; selector: string };

/**
 * What of a walk that starts at `root` and leaves `exclude` out holds part of
 * what a withheld choice is made in and not the whole of it, or `null` for
 * nothing: then the walk reads the same whatever was chosen. The answer
 * doesn't hang on the choice, so a caller may say it. `root` and what is left
 * out are asked about apart, since a walk widens past its root where another
 * popup is open. A selector that isn't one throws, as it does from the walk.
 *
 * @internal For a surface whose selectors come from a model (the MCP server),
 * through the page bundle. Not a stability promise.
 */
export function withheldChoicePart(
  root: Element,
  {
    exclude = [],
    redactInput,
  }: RedactInputOption & { exclude?: readonly string[] } = {},
): ChoicePart | null {
  return withReadIndexes(root, () => {
    const groups = withheldGroups(root, Boolean(redactInput));
    if (groups.some((group) => splits([root], group))) return { at: "root" };
    const leftOut = [...exclusionOf(root, exclude).elements];
    const split = groups.filter((group) => splits(leftOut, group));
    const selector = exclude.find((one) => {
      const elements = [...exclusionOf(root, [one]).elements];
      return split.some((group) => meets(elements, group));
    });
    return selector === undefined ? null : { at: "exclude", selector };
  });
}
