/**
 * What a live tree reads across the edge of what it leaves out (`exclude`),
 * apart from the names and values its splice follows. An element in there can
 * decide, for a node outside:
 *
 * - its role, when an owner in there names it in `aria-owns`;
 * - whether a choice in it is withheld, when it is the popup a sensitive
 *   field in there names in `aria-controls` or `aria-activedescendant`;
 * - whether it is rendered, when it is an `<area>` of a `<map>` that an image
 *   in there uses;
 * - its `expanded` state, when it is a control that shows and hides an
 *   element in there (`popovertarget`, `commandfor`);
 * - its form owner, when its `form` names one in there: a radio's group
 *   follows it, and so does whether a button submits;
 * - whether it is a tab stop, when it is a radio in a group with a radio in
 *   there: the group has one stop, on either side.
 *
 * A whole read settles all of it before it cuts. A live tree has to hear the
 * change that moves any, so `LiveTreeExtractor.readFrom` counts such an
 * element as read from, and then follows a change in it as it would if
 * nothing were left out.
 */

import { elementById } from "../extraction/aria-owner.js";
import {
  idScopeQuerySelectorAll,
  safeContains,
  safeGetAttribute,
} from "../extraction/clobber-safe.js";
import { getElementRefs } from "../extraction/dom-extractor.js";
import { excludedAround } from "../extraction/exclude.js";
import { deepQuerySelectorAll, idScope } from "../extraction/flat-tree.js";
import { mapsUsedWithin } from "../extraction/image-map.js";
import { namedByInvoker } from "../extraction/popover-expanded.js";
import { radioGroupKey } from "../extraction/radio-group.js";
import type { SemanticNode } from "../types.js";

/** The references by which an element decides something of what it names. */
const DECIDES = ["aria-owns", "aria-controls", "aria-activedescendant"];

/**
 * Each control in `nodes` that names something to show and hide, with its
 * node. The attributes find one linked from script too: setting its
 * `popoverTargetElement` or `commandForElement` sets the attribute to "", as
 * the browser e2e pins.
 */
export function* invokersIn(
  nodes: ReadonlyMap<string, SemanticNode>,
): Generator<[Element, SemanticNode]> {
  const refs = getElementRefs();
  for (const [id, node] of nodes) {
    const tag = node.dom?.tagName;
    if (tag !== "button" && tag !== "input") continue;
    const el = refs.get(id);
    if (el?.hasAttribute("popovertarget") || el?.hasAttribute("commandfor"))
      yield [el, node];
  }
}

/** Every element `selector` matches under `scope`, shadow roots included, and
 *  outside `leftOut`. */
function keptIn(
  scope: Element,
  leftOut: ReadonlySet<Element>,
  selector: string,
): Element[] {
  return deepQuerySelectorAll(scope, selector).filter(
    (element) => !excludedAround(element, leftOut),
  );
}

/** The key of each radio button group with one of `inputs` in it. */
function radioGroupsOf(inputs: readonly Element[]): Set<string> {
  // Any named input: `radioGroupKey` says which of them is a radio.
  const keys = inputs.map(radioGroupKey);
  return new Set(keys.filter((key) => key !== undefined));
}

/**
 * The key of each radio button group with a radio that is `element` or inside
 * it. A group lives in one tree, and `exclude` names elements of the
 * document's, so a radio it parts from its group is in the document's tree
 * too: no shadow root is searched.
 */
const radioGroupsIn = (element: Element): Set<string> =>
  radioGroupsOf(idScopeQuerySelectorAll(element, "input[name]"));

/**
 * Which of `leftOut` hold a radio of a group that has one outside as well, in
 * a tree read from `scope`.
 */
function partRadioGroups(
  scope: Element,
  leftOut: ReadonlySet<Element>,
): Element[] {
  // Read only once a radio is left out at all, which is seldom.
  let kept: Set<string> | undefined;
  return [...leftOut].filter((element) =>
    [...radioGroupsIn(element)].some((group) =>
      (kept ??= radioGroupsOf(keptIn(scope, leftOut, "input[name]"))).has(
        group,
      ),
    ),
  );
}

/** Whether leaving out `leftOut` parts a radio button group of `scope`. */
export function partsRadioGroup(
  scope: Element,
  leftOut: ReadonlySet<Element>,
): boolean {
  return partRadioGroups(scope, leftOut).length > 0;
}

/** Whether `element`, or one inside it, decides something of an element
 *  outside it: names it in {@link DECIDES}, or is an image using its map. */
function decidesOutside(element: Element, scope: Element): boolean {
  const outside = (named: Element | null): boolean =>
    named !== null && !safeContains(element, named);
  return (
    DECIDES.some((attr) =>
      idScopeQuerySelectorAll(element, `[${attr}]`).some((from) =>
        (safeGetAttribute(from, attr) ?? "")
          .split(/\s+/)
          .some((id) => id !== "" && outside(elementById(idScope(from), id))),
      ),
    ) || mapsUsedWithin(element, scope).some(outside)
  );
}

/**
 * Which of `leftOut` a tree read from `scope` reads from in one of the ways
 * above. Asked of the page, not of the tree's nodes: the observer asks before
 * the tree reads the change it is about to report, and the answer has to hold
 * for the tree after it. The innermost of `leftOut` around a target counts,
 * as it does for the observer.
 */
export function reachedAcross(
  scope: Element,
  leftOut: ReadonlySet<Element>,
): Set<Element> {
  const reached = new Set(partRadioGroups(scope, leftOut));
  const reach = (target: Element | null): void => {
    const around = target && excludedAround(target, leftOut);
    if (around) reached.add(around);
  };
  const naming = "[popovertarget], [commandfor], [form]";
  for (const el of keptIn(scope, leftOut, naming)) {
    namedByInvoker(el).forEach(reach);
    reach(elementById(idScope(el), safeGetAttribute(el, "form") ?? ""));
  }
  for (const element of leftOut) {
    if (decidesOutside(element, scope)) reached.add(element);
  }
  return reached;
}
