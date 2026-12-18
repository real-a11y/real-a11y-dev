import {
  extractA11yTree,
  extractDomTree,
  requireRootKept,
  type ExcludeOption,
  type ExtractionResult,
  type RedactInputOption,
  type TreeViewMode,
} from "@real-a11y-dev/core";

/**
 * Pick the right extractor for the requested view mode. Defaults to the A11y
 * tree because that's what most serialization targets care about.
 *
 * `options.exclude` leaves parts of the page out of the read: each match of
 * its CSS selectors in the root's document, with everything under it. The
 * tree's `source.exclude` says what went. A root inside one throws.
 */
export function extract(
  root: Element,
  mode: TreeViewMode = "a11y",
  options: RedactInputOption & ExcludeOption = {},
): ExtractionResult {
  return extractFor("extract", root, mode, options);
}

/** {@link extract}, for the helper `fn`, which a refusal names. */
export function extractFor(
  fn: string,
  root: Element,
  mode: TreeViewMode,
  options: RedactInputOption & ExcludeOption,
): ExtractionResult {
  requireRootKept(fn, root, options.exclude);
  return mode === "dom"
    ? extractDomTree(root, options)
    : extractA11yTree(root, options);
}
