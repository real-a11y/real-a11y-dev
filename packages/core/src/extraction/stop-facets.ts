/**
 * The `interaction` facets that describe a tab stop beyond focusability: the
 * radio button group a native radio is in, and whether a focusable node sits
 * inside `aria-hidden`. Both read the live element, which only the DOM
 * producer holds.
 */

import { nativeChecked } from "./element-state.js";
import { inAriaHiddenSubtree } from "./ghost-stop.js";
import { radioGroupKey } from "./radio-group.js";
import { withholdsState } from "./strict-mode.js";

export function stopFacets(
  element: Element,
  focusable: boolean,
  redactInput: boolean,
  role: string,
): { radioGroup?: string; radioChecked?: true; ariaHidden?: true } {
  const radioGroup = radioGroupKey(element);
  // The group's stop is its checked radio whatever role the author gave it,
  // and an authored role can move the checkedness off `states.checked`
  // (a `role=button` radio records `pressed`). Withheld wherever the node's own `checked` or `pressed` is, for the role it has.
  const radioChecked =
    radioGroup !== undefined &&
    nativeChecked(element) === true &&
    !(
      withholdsState(element, role, "checked", redactInput) ||
      withholdsState(element, role, "pressed", redactInput)
    );
  return {
    ...(radioGroup !== undefined ? { radioGroup } : {}),
    ...(radioChecked ? { radioChecked: true as const } : {}),
    ...(focusable && inAriaHiddenSubtree(element) ? { ariaHidden: true } : {}),
  };
}
