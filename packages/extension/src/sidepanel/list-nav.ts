import type { ActionType } from "@real-a11y-dev/core";
import { getPrimaryAction } from "@real-a11y-dev/core";
import type { TypeAheadBuffer } from "@real-a11y-dev/semantic-navigator-ui";
import {
  findTypeAheadIndex,
  isTypeAheadKey,
  resolveStepperKeyAction,
} from "@real-a11y-dev/semantic-navigator-ui";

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

/**
 * Enter on a flat list's row. A row with an action activates: Shift+Enter
 * names the step down for a slider or spinbutton, and plain Enter names no
 * action, so the panel picks the row's primary one. A row with nothing to do
 * goes to `onNoAction` instead.
 */
export function activateListRow(
  e: KeyboardEvent,
  row: { id: string; actions: ActionType[] },
  onActivate: (nodeId: string, action?: ActionType) => void,
  onNoAction: (nodeId: string) => void,
): void {
  const step = resolveStepperKeyAction(e, row.actions);
  const action = step ?? getPrimaryAction(row.actions);
  if (action) onActivate(row.id, step ?? undefined);
  else onNoAction(row.id);
}

/**
 * The row a type-ahead key moves a flat list's selection to from `current`,
 * matched against each row's `labelOf`. `-1` when the key isn't a type-ahead
 * one, the list is empty, or no row matches. A key that is one is claimed
 * (`preventDefault`) and joins `typeAhead`'s buffer, whether or not a row
 * matches; an empty list claims none.
 */
export function typeAheadRowIndex<Row>(
  e: KeyboardEvent,
  typeAhead: TypeAheadBuffer,
  {
    rows,
    labelOf,
    current,
  }: { rows: readonly Row[]; labelOf: (row: Row) => string; current: number },
): number {
  if (!isTypeAheadKey(e) || rows.length === 0) return -1;
  e.preventDefault();
  const buffer = typeAhead.push(e.key);
  return findTypeAheadIndex(rows.map(labelOf), buffer, current);
}
