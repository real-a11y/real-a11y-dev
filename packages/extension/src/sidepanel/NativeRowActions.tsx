/**
 * A native tree row's action buttons: the activate button (⏎) for a row that
 * has an action, and the decrement / increment pair for a slider or
 * spinbutton. Pure presentation: whether it acts is `NativeTreeView`'s.
 */

import type { NativeNode } from "../native/native-actions.js";

export interface NativeRowActionsProps {
  node: NativeNode;
  /** The row's primary action label, if it has one. */
  label: string | undefined;
  steppable: boolean;
  busy: boolean;
  selectAction: "select" | undefined;
  onActivate: (
    node: NativeNode,
    explicitAction?: "increment" | "decrement" | "select",
  ) => void;
}

export function NativeRowActions({
  node,
  label,
  steppable,
  busy,
  selectAction,
  onActivate,
}: NativeRowActionsProps) {
  return (
    <>
      {label && (
        <button
          class="sn-action sn-action--visible"
          tabIndex={-1}
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onActivate(node, selectAction);
          }}
          title={`${label} (Enter)`}
        >
          {"⏎"}
        </button>
      )}

      {steppable && (
        <span class="sn-action-pair">
          <button
            class="sn-action sn-action--visible sn-action--step"
            tabIndex={-1}
            disabled={busy}
            aria-label={`Decrement "${node.name || node.role}"`}
            title="Decrement"
            onClick={(e) => {
              e.stopPropagation();
              onActivate(node, "decrement");
            }}
          >
            {"▼"}
          </button>
          <button
            class="sn-action sn-action--visible sn-action--step"
            tabIndex={-1}
            disabled={busy}
            aria-label={`Increment "${node.name || node.role}"`}
            title="Increment"
            onClick={(e) => {
              e.stopPropagation();
              onActivate(node, "increment");
            }}
          >
            {"▲"}
          </button>
        </span>
      )}
    </>
  );
}
