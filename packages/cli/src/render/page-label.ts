/**
 * A page's name for a one-line label, with the root it was read at and what
 * the read left out.
 *
 * The CI-facing outputs (workflow annotations, the step summary, JUnit, SARIF)
 * name a page on one line and have nowhere else to say it was scoped. Without
 * the root, "Checkout: 0 issues" reads as the page being clean when only
 * `main` was read, and two entries at one URL with two roots look like one
 * page reported twice. The same goes for a read that left something out. A
 * whole-page read keeps its bare name.
 */

import type { ExcludedSelector } from "@real-a11y-dev/core";
import { DEFAULT_ROOT } from "@real-a11y-dev/snapshot";

import { shownSelector } from "../exclude.js";

export function pageLabel(page: {
  name: string;
  root?: string;
  exclude?: readonly ExcludedSelector[];
}): string {
  const scope = [
    ...(isScoped(page.root) ? [`root: ${shownSelector(page.root)}`] : []),
    ...(page.exclude?.length
      ? [
          `excluded: ${page.exclude.map((e) => shownSelector(e.selector)).join(", ")}`,
        ]
      : []),
  ];
  return scope.length > 0 ? `${page.name} (${scope.join("; ")})` : page.name;
}

/** Whether a recorded root is one element rather than the whole document. */
export function isScoped(root: string | undefined): root is string {
  return root !== undefined && root !== "" && root !== DEFAULT_ROOT;
}
