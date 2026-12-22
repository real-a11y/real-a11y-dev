/**
 * Whether keyboard focus can reach an element that a screen reader does not
 * announce, because it or an ancestor carries `aria-hidden="true"` (in the flat
 * tree, shadow hosts and the slots that render it included).
 * `aria-hidden="false"` inside one stays hidden.
 *
 * Read from the live element: a descendant of an `aria-hidden` element is
 * itself exposed (`a11y.isExposedToAT` is true), so the tree cannot say.
 * Recorded on `interaction.ariaHidden` for a focusable node only. The one
 * exception is what an `aria-hidden` *slot* renders: no attribute on its
 * light-DOM ancestors says so, so the walk marks that element and everything
 * under it `isExposedToAT: false` too.
 */

import { isAriaHiddenValue } from "./aria-tokens.js";
import { safeGetAttribute } from "./clobber-safe.js";
import { renderingParent } from "./flat-tree.js";

export function inAriaHiddenSubtree(element: Element): boolean {
  try {
    for (let e: Element | null = element; e;) {
      if (isAriaHiddenValue(safeGetAttribute(e, "aria-hidden"))) return true;
      // The element that renders `e` (its slot, else its parent, else its
      // shadow host), so a wrapper around a slot in a shadow tree counts.
      e = renderingParent(e);
    }
  } catch {
    // A page that breaks a read here is not a ghost stop we can name.
  }
  return false;
}
