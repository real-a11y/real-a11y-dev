/**
 * The advice differs by element: only `<img>` has an `alt` attribute.
 *
 * @internal
 */
export function imageAltMessage(tag: string | undefined): string {
  if (!tag)
    return `Image has no accessible name — add alt text, or mark it decorative with alt="".`;
  const lead = `Image has no accessible name: <${tag}> —`;
  if (tag === "img")
    return `${lead} add alt text, or mark it decorative with alt="".`;
  if (tag === "svg")
    return `${lead} add a <title> or aria-label, or aria-hidden="true" if it is decorative.`;
  return `${lead} add aria-label or aria-labelledby, or aria-hidden="true" if it is decorative.`;
}
