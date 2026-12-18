// The three views as this package prints them. The text format is
// `@real-a11y-dev/serialize`'s; what is added here is one rule about
// `exclude`.

import {
  serializeOutline,
  serializeTabSequence,
  serializeTree,
  type SerializeInput,
  type SerializeOptions,
} from "@real-a11y-dev/serialize";

/**
 * `options`, with the list a tree was read with when none was passed. So a
 * snapshot of a tree read with `exclude` opens with its `Excluded:` lines
 * whether or not the caller repeats the list, as a snapshot of the page read
 * with the same list does.
 *
 * The serializers print the lines for the list they are given and no other:
 * the CLI and MCP write their own, counted ones over the same trees. A list
 * that is passed is checked against the tree's there, as before.
 */
function saying(
  input: SerializeInput,
  options: SerializeOptions | undefined,
): SerializeOptions | undefined {
  if (options?.exclude !== undefined) return options;
  const own = isTree(input) ? input.source?.exclude : undefined;
  if (!Array.isArray(own) || own.length === 0) return options;
  return { ...options, exclude: own.map((left) => left.selector) };
}

/** An extracted tree, and not an element or anything else. */
function isTree(input: unknown): input is { source?: { exclude?: unknown } } {
  return (
    typeof input === "object" &&
    input !== null &&
    typeof (input as { rootId?: unknown }).rootId === "string"
  );
}

/**
 * The accessibility tree as indented text, one node per line. Takes a DOM
 * root or an extracted tree. See `SerializeOptions` for what it can print.
 */
export function treeSnapshot(
  input: SerializeInput,
  options?: SerializeOptions,
): string {
  return serializeTree(input, saying(input, options));
}

/** The heading outline, `h1` to `h6` in document order, indented by level. */
export function outlineSnapshot(
  input: SerializeInput,
  options?: SerializeOptions,
): string {
  return serializeOutline(input, saying(input, options));
}

/** The tab sequence: one stop per line, in the order Tab reaches them. */
export function tabSequenceSnapshot(
  input: SerializeInput,
  options?: SerializeOptions,
): string {
  return serializeTabSequence(input, saying(input, options));
}
