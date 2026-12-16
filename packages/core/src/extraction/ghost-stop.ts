/**
 * Whether keyboard focus can reach an element that a screen reader does not
 * announce, because it or an ancestor carries `aria-hidden="true"` (in the flat
 * tree, shadow hosts included). `aria-hidden="false"` inside one stays hidden.
 *
 * Read from the live element: a descendant of an `aria-hidden` element is
 * itself exposed (`a11y.isExposedToAT` is true), so the tree cannot say.
 * Recorded on `interaction.ariaHidden` for a focusable node only.
 */

import { isAriaHiddenValue } from "./aria-tokens.js";
import { safeGetAttribute, safeParentElement } from "./clobber-safe.js";

export function inAriaHiddenSubtree(element: Element): boolean {
  try {
    for (let e: Element | null = element; e;) {
      if (isAriaHiddenValue(safeGetAttribute(e, "aria-hidden"))) return true;
      const parent = safeParentElement(e);
      if (parent) {
        e = parent;
        continue;
      }
      const root = e.getRootNode();
      e = root instanceof ShadowRoot ? root.host : null;
    }
  } catch {
    // A page that breaks a read here is not a ghost stop we can name.
  }
  return false;
}
