import type { ExcludedSelector } from "@real-a11y-dev/core";

/**
 * What the tree on screen was read without (`source.exclude`): one line per
 * selector, worded as the command prints it over a tree, so a tree that is
 * not all of the page says so wherever it is shown. Nothing for a tree that
 * was asked to leave nothing out.
 */
export function ExcludedNote({
  exclude,
}: {
  exclude: readonly ExcludedSelector[] | undefined;
}) {
  if (!exclude?.length) return null;
  return (
    <ul class="sn-excluded" aria-label="Left out of this tree">
      {exclude.map(({ selector, elements }, index) => (
        // By place: a list can name one selector twice.
        <li key={index}>
          Excluded: <code>{selector}</code> ({elements} element
          {elements === 1 ? "" : "s"})
        </li>
      ))}
    </ul>
  );
}
