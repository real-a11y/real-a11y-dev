/**
 * A page's name for a one-line label, with the root it was read at.
 *
 * The CI-facing outputs (workflow annotations, the step summary, JUnit, SARIF)
 * name a page on one line and have nowhere else to say it was scoped. Without
 * the root, "Checkout: 0 issues" reads as the page being clean when only
 * `main` was read, and two entries at one URL with two roots look like one
 * page reported twice. A whole-page read keeps its bare name.
 */

import { DEFAULT_ROOT, sanitizeText } from "@real-a11y-dev/snapshot";

export function pageLabel(page: { name: string; root?: string }): string {
  return isScoped(page.root)
    ? `${page.name} (root: ${sanitizeText(page.root, { singleLine: true })})`
    : page.name;
}

/** Whether a recorded root is one element rather than the whole document. */
export function isScoped(root: string | undefined): root is string {
  return root !== undefined && root !== "" && root !== DEFAULT_ROOT;
}
