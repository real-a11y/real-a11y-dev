/**
 * The row a list-navigation key moves a flat listbox's selection to from
 * `current`, in a list of `count` rows: ArrowDown and ArrowUp step one row,
 * clamped at either end, and Home and End go to the first and last. `null`
 * for any other key, which the list handles itself.
 *
 * Not clamped for an empty list: ArrowDown and End give -1 there, which
 * selects no row.
 *
 * @internal Shared by the ui package's flat lists. Not part of the versioned
 * public API — see docs/STABILITY.md.
 */
export function listNavIndex(
  key: string,
  current: number,
  count: number,
): number | null {
  switch (key) {
    case "ArrowDown":
      return Math.min(current + 1, count - 1);
    case "ArrowUp":
      return Math.max(current - 1, 0);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
