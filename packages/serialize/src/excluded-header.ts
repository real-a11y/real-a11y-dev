/**
 * How a snapshot says what its read left out (`SerializeOptions.exclude`):
 * one `Excluded:` line per selector, in the order given, then a blank line,
 * then the view.
 *
 *     Excluded: #dev-overlay
 *
 *     h1 Orders
 *
 * So a snapshot read with one list and compared with one read with another
 * shows the list changing, and not only the rows that came or went with it.
 *
 * The lines carry no count, where the CLI's do: a committed snapshot would
 * then change with whether the overlay was mounted when it was taken, which
 * is what a list is given to be free of. The tree's `source.exclude` has it.
 */

const LINE = "Excluded: ";

/** White space and control characters, line breaks among them, which a
 *  selector may hold between its parts: a header line is one line. */
// eslint-disable-next-line no-control-regex -- the characters to take out
const NOT_ONE_LINE = /[\s\u0000-\u001f\u007f]+/g;

/** `text` under the header for `exclude`. As it came when nothing was asked
 *  to be left out. */
export function underExcluded(
  text: string,
  exclude: readonly string[] | undefined,
): string {
  if (!exclude || exclude.length === 0) return text;
  const lines = exclude.map(
    (selector) => `${LINE}${selector.replace(NOT_ONE_LINE, " ").trim()}`,
  );
  return [...lines, "", text].join("\n");
}

/**
 * A snapshot's two parts: its `Excluded:` header, blank line included, and
 * the view under it. The header is empty for a snapshot without one. No row
 * of a view begins as a header line does: each begins with a role, an `h1`
 * to `h6`, or a parenthesis.
 */
export function splitExcluded(text: string): { header: string; view: string } {
  const end = text.indexOf("\n\n");
  const lines = end < 0 ? [] : text.slice(0, end).split("\n");
  if (lines.length === 0 || !lines.every((line) => line.startsWith(LINE))) {
    return { header: "", view: text };
  }
  return { header: text.slice(0, end + 2), view: text.slice(end + 2) };
}
