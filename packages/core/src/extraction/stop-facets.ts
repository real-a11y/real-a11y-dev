/**
 * The `interaction` facets that describe a tab stop beyond focusability: the
 * radio button group a native radio is in, and whether a focusable node sits
 * inside `aria-hidden`. Both read the live element, which only the DOM
 * producer holds.
 */

import { inAriaHiddenSubtree } from "./ghost-stop.js";
import { radioGroupKey } from "./radio-group.js";

export function stopFacets(
  element: Element,
  focusable: boolean,
): { radioGroup?: string; ariaHidden?: true } {
  const radioGroup = radioGroupKey(element);
  return {
    ...(radioGroup !== undefined ? { radioGroup } : {}),
    ...(focusable && inAriaHiddenSubtree(element) ? { ariaHidden: true } : {}),
  };
}
