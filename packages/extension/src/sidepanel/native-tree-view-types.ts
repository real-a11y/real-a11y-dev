import type { TreeChangesProp } from "@real-a11y-dev/semantic-navigator-ui";

import type { TabCapability } from "../native/capability.js";
import type { NativeNode } from "../native/native-actions.js";

import type { NativeTabOrder, NativeView } from "./NativeTabView.js";
import type { SendKey } from "./SendKeyBar.js";

/** A native pick to reveal. `nonce` changes on every pick result, even a
 *  repeated pick of the same node, so the reveal runs again rather than
 *  bailing out on an unchanged `nodeId`. */
export interface NativeReveal {
  nodeId: string;
  /**
   * Nearest-first fallback chain — the picked node's own DOM ancestors — for
   * when `nodeId` itself was never kept in the AX tree (an unnamed wrapper,
   * padding inside a labelled group). Tried in order; the first one present
   * in `nodes` wins.
   */
  ancestorIds?: string[];
  nonce: number;
}

export interface NativeTreeViewProps {
  nodes: Map<string, NativeNode>;
  rootId: string;
  busy: boolean;
  /** Set only while native cannot attach here — see `capability.ts`. */
  capability: TabCapability | undefined;
  /** One line: node count on success, or an error/refusal description. */
  status: string;
  onRefresh: () => void;
  onActivate: (
    node: NativeNode,
    explicitAction?: "increment" | "decrement" | "select",
  ) => void;
  /** A native pick just resolved: reveal and select that node. */
  reveal?: NativeReveal;
  /** The pick resolved to nothing in this tree: the page changed since the
   *  last read, or the element sits where the native read doesn't reach. */
  onRevealMiss?: () => void;
  /**
   * Focus sync: the page's focus moved to this row's element. The row is
   * selected and brought into view, and nothing is done on the page: focus is already there. `nonce` changes on every
   * report, so focusing the same element again after scrolling away brings
   * its row back. `ancestorIds` is unused.
   */
  pageFocus?: NativeReveal;
  /**
   * The user settled on this node as the selection (a click, arrow keys, a
   * pick, the role-filter list): App reveals it on the page, with the
   * outline a TAB row's selection draws too. Optional, so a host that doesn't
   * care about the page can leave it out.
   */
  onSelectionReveal?: (nodeId: string) => void;
  /**
   * The pointer is resting on this row (after a short dwell), or `null` once
   * it has left one — App.tsx outlines the row's element on the page in
   * place, a hover preview. Optional for the same reason as
   * `onSelectionReveal`.
   */
  onHoverPreview?: (nodeId: string | null) => void;
  /**
   * The subtree the tree is scoped to, or null for the whole tree. Held by
   * App.tsx (Copy exports the same subtree) and changed through `onScope`:
   * double-click on a row with children that has no action of its own,
   * `Ctrl`/`Cmd`+`Enter` on any row with children, and the breadcrumb bar.
   * An id this tree doesn't have is treated as no scope.
   */
  scopedRootId?: string | null;
  onScope?: (id: string | null) => void;
  /** A pick is armed: Escape belongs to cancelling it, not to leaving scope. */
  pickArmed?: boolean;
  /**
   * Send a key to the page — the keyboard bar under the tree. Left out
   * without it.
   */
  onSendKey?: SendKey;
  /** The dialog indicator's **Press ESC**, for the open modal dialog with
   *  this id. The indicator is left out without it. */
  onDialogEscape?: (dialogId: string) => void;
  /** The "Follow page changes" setting: whether the tree reads itself again
   *  after every burst of page changes, not only after a navigation. The
   *  toggle is left out without `onToggleFollowPageChanges`. */
  followPageChanges?: boolean;
  onToggleFollowPageChanges?: () => void;
  /** The "Show full names" setting: a long name widens the tree, rather than
   *  ending in an ellipsis with the tree fitting the panel. */
  showFullNames?: boolean;
  /**
   * The page's tab order, from the page's own walk. With it and
   * `onViewChange`, the toolbar offers A11Y and TAB, and TAB shows the tab
   * order in the tree's place.
   */
  tabOrder?: NativeTabOrder;
  /** Which of the two shows. */
  view?: NativeView;
  onViewChange?: (view: NativeView) => void;
  /**
   * What the read on screen found new, changed or removed since the read
   * before it, marked on the rows (the ui package's `tree-changes.ts`), and
   * which document it is of. Left out, nothing is marked, and every read is
   * taken to be of one document.
   */
  changes?: TreeChangesProp;
}
