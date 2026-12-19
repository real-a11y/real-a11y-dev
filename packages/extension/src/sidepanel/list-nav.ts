/**
 * The row a list-navigation key moves a flat listbox's selection to from
 * `current`, in a list of `count` rows: ArrowDown and ArrowUp step one row,
 * clamped at either end, and Home and End go to the first and last. `null`
 * for any other key, which the list handles itself.
 *
 * Not clamped for an empty list: ArrowDown and End give -1 there, which
 * selects no row.
 *
 * The `ui` package's flat lists keep the same helper in `hooks/listNavKeys.ts`;
 * it is internal there, so the side panel's two lists share this one.
 */
export function listNavIndex(
  key: string,
  current: number,
  count: number,
): number | null {
  if (key === "ArrowDown") return Math.min(current + 1, count - 1);
  if (key === "ArrowUp") return Math.max(current - 1, 0);
  if (key === "Home") return 0;
  return key === "End" ? count - 1 : null;
}
