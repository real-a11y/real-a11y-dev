import { overflowsAsScroller, safeParentElement } from "@real-a11y-dev/core";

/** Check if an element can receive focus */
export function isFocusable(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if ((el as HTMLInputElement).disabled) return false;
  if (el.hasAttribute("tabindex")) return true;
  // The rule core's tab sequence follows: an editing host takes focus on its
  // own, and a link inside editable content can't be focused at all. This
  // script only runs in Chrome, so `isContentEditable` is the browser's own
  // answer, inherited editability included. The parent is read clobber-safely:
  // a `<form>`'s control named `parentElement` inherits the form's
  // editability, so an editable form would never count as the host.
  const parent = safeParentElement(el) as HTMLElement | null;
  if (el.isContentEditable && !parent?.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "A" || tag === "AREA") {
    return el.hasAttribute("href") && !el.isContentEditable;
  }
  if (["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(tag)) return true;
  if (tag === "DETAILS" || tag === "SUMMARY") return true;
  // A scroller the TAB view lists as a stop takes focus from script.
  return overflowsAsScroller(el, getComputedStyle(el));
}
