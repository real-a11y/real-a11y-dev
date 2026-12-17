import { safeGetAttribute, safeTagName } from "./clobber-safe.js";
import { getExplicitRole } from "./role-map.js";

/**
 * Get the heading level for heading elements: {@link headingLevel} of the
 * element's own tag, role and `aria-level`.
 */
export function getHeadingLevel(element: Element): number | null {
  return headingLevel(
    safeTagName(element),
    getExplicitRole(element),
    safeGetAttribute(element, "aria-level"),
  );
}

/**
 * The heading level of an element with this tag, authored role and
 * `aria-level`.
 *
 * A valid `aria-level` wins over an `h1`-`h6` tag number (ARIA 1.2 §8.4 lets
 * authors set it on an implicit heading). Core-AAM §3.6.3 maps `0` and
 * negatives to 1. The rest follows Chromium 153, probed over CDP:
 *
 * - an empty attribute is unset;
 * - a value that does not parse (`abc`, a blank string) or overflows 32 bits
 *   reads as 1, on `role="heading"` and on an `hN` alike;
 * - a level of 10 or more is ignored, as if unset: an `hN` keeps its tag
 *   number, and a `role="heading"` gets no level (Chromium says 2 there, the
 *   default this producer does not model);
 * - trailing garbage and fractions are cut off, as `parseInt` does (`3abc` is
 *   3, `2.5` is 2, `1e2` is 1).
 *
 * The result is `null` or an integer of 1 or more, never `NaN`.
 */
export function headingLevel(
  tagName: string,
  role: string | undefined,
  ariaLevel: string | null | undefined,
): number | null {
  const match = tagName.match(/^H([1-6])$/i);
  const tagLevel = match ? parseInt(match[1], 10) : null;
  if (tagLevel === null && role !== "heading") return null;

  // An hN given another role (`<h2 role="tab">`) is not a heading any more:
  // its aria-level is not a heading level, so the tag number stays as before.
  if (tagLevel !== null && role !== undefined && role !== "heading") {
    return tagLevel;
  }

  if (ariaLevel) {
    const parsed = parseInt(ariaLevel, 10);
    if (!Number.isFinite(parsed) || parsed > 2147483647) return 1;
    if (parsed < 10) return Math.max(parsed, 1);
  }

  return tagLevel;
}
