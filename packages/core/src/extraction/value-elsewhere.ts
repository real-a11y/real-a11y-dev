/**
 * Whether a non-native text field leaves its value elsewhere. Split from
 * `field-text.ts`, which is held to a ceiling on its length.
 */
import { safeTagName } from "./clobber-safe.js";
import { isUnfocusableAriaCombobox } from "./focusability.js";
import { getCachedComputedStyle, type StyleCache } from "./role-map.js";
import { VALUELESS_INPUT_TYPES } from "./sensitivity.js";

/** True when `element` wraps a text-entry control that holds the value
 *  itself. Hidden, checkbox, radio, button and file inputs don't. */
function wrapsTextControl(element: Element): boolean {
  return Array.from(element.querySelectorAll("input, select, textarea")).some(
    (control) => {
      // Tag-checked, not `instanceof`, which fails across realms.
      if (safeTagName(control) !== "input") return true;
      const type = (control as HTMLInputElement).type;
      return !VALUELESS_INPUT_TYPES.has(type) && type !== "file";
    },
  );
}

/**
 * True when a non-native text field holds no value of its own: it wraps a
 * text-entry control, or it is an ARIA combobox that cannot take focus (unless `ignoreFocus`, for a
 * reference), which
 * Chromium gives no value (and lends nothing from, to a name around it). A
 * non-focusable textbox still holds its text.
 */
export function valueLivesElsewhere(
  element: Element,
  role: string,
  styleCache?: StyleCache,
  ignoreFocus?: boolean,
): boolean {
  return (
    wrapsTextControl(element) ||
    (!ignoreFocus &&
      isUnfocusableAriaCombobox(element, role, () =>
        getCachedComputedStyle(element, styleCache),
      ))
  );
}
