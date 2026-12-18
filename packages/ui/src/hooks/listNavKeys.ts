import type { ActionType, DomSemanticNode } from "@real-a11y-dev/core";
import { getPrimaryAction } from "@real-a11y-dev/core";

import { resolveStepperKeyAction } from "./stepperKeys.js";
import {
  type TypeAheadBuffer,
  findTypeAheadIndex,
  isTypeAheadKey,
} from "./typeAhead.js";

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
  if (key === "ArrowDown") return Math.min(current + 1, count - 1);
  if (key === "ArrowUp") return Math.max(current - 1, 0);
  if (key === "Home") return 0;
  return key === "End" ? count - 1 : null;
}

/**
 * Enter on a flat list's row. A row with an action activates: Shift+Enter
 * names the step down for a slider or spinbutton, and plain Enter names no
 * action, so the panel picks the row's primary one. A row with nothing to do
 * is selected instead.
 *
 * @internal Shared by the ui package's flat lists. Not part of the versioned
 * public API — see docs/STABILITY.md.
 */
export function activateListRow(
  e: KeyboardEvent,
  row: DomSemanticNode,
  onActivate: (nodeId: string, action?: ActionType) => void,
  onSelect: (nodeId: string) => void,
): void {
  const step = resolveStepperKeyAction(e, row.interaction.actions);
  const action = step ?? getPrimaryAction(row.interaction.actions);
  if (action) onActivate(row.id, step ?? undefined);
  else onSelect(row.id);
}

/**
 * The row a type-ahead key moves a flat list's selection to from `current`,
 * matched against each row's name, else its text, else its role. `-1` when
 * the key isn't a type-ahead one, the list is empty, or no row matches. A key
 * that is one is claimed (`preventDefault`) and joins `typeAhead`'s buffer,
 * whether or not a row matches.
 *
 * @internal Shared by the ui package's flat lists. Not part of the versioned
 * public API — see docs/STABILITY.md.
 */
export function typeAheadRowIndex(
  e: KeyboardEvent,
  typeAhead: TypeAheadBuffer,
  rows: readonly DomSemanticNode[],
  current: number,
): number {
  if (!isTypeAheadKey(e) || rows.length === 0) return -1;
  e.preventDefault();
  const buffer = typeAhead.push(e.key);
  const labels = rows.map(
    (n) => n.a11y.name || n.dom.textContent?.trim() || n.a11y.role || "",
  );
  return findTypeAheadIndex(labels, buffer, current);
}
