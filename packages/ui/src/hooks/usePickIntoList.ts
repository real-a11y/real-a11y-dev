import type {
  DomSemanticNode,
  ExtractionResult,
  RoleFilter,
  SemanticNode,
  TreeViewMode,
} from "@real-a11y-dev/core";
import { applySearchFilter, getTabSequence } from "@real-a11y-dev/core";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { filteredListMatches } from "../components/FilteredList.js";
import { filterTabStops } from "../components/TabSequenceView.js";

import type { ListReveal } from "./useListReveal.js";

/** What a pick in a list view did when it couldn't just select its row. */
export interface PickNotice {
  text: string;
  key: number;
}

interface PickIntoListOptions {
  treeData: ExtractionResult;
  /** The DOM view the TAB view reads: it holds a ghost stop `treeData` lacks. */
  tabData?: ExtractionResult;
  viewMode: TreeViewMode;
  roleFilter: RoleFilter;
  query: string;
  updateQuery: (query: string) => void;
  setSelectedId: (id: string) => void;
  setRoleFilter: (filter: RoleFilter) => void;
}

interface PickIntoList {
  /**
   * The node a pick names. A ghost stop (inside `aria-hidden`) is in the TAB
   * view's DOM read alone, so that view looks there when the tree lacks it.
   */
  pickedNode: (id: string) => SemanticNode | undefined;
  /** Apply a pick; `false` when the tree should show it instead. */
  pickIntoList: (node: DomSemanticNode) => boolean;
  /** The row the TAB view or the role-filter list should select. */
  listReveal: ListReveal | null;
  /** What the last pick did, when it couldn't just select its row. */
  pickNotice: PickNotice | null;
  clearPickNotice: () => void;
}

/** Where a pick lands in a list view. */
interface ListPick {
  /** The row to select; none when the pick has no row in this list. */
  rowId?: string;
  /** The search hides that row, so it has to go. */
  hiddenBySearch?: boolean;
  notice?: string;
}

const asDom = (n: SemanticNode | undefined): DomSemanticNode | undefined =>
  n as DomSemanticNode | undefined;

/** A node as a pick notice names it: its role, then its name or tag. */
function describePicked(node: DomSemanticNode): string {
  const name = node.a11y.name.trim();
  if (!name) return `${node.a11y.role} <${node.dom.tagName.toLowerCase()}>`;
  const shown = name.length > 60 ? `${name.slice(0, 57)}…` : name;
  return `${node.a11y.role} "${shown}"`;
}

/** The picked node, or the nearest ancestor of it, that `matches`. */
function nearest(
  node: DomSemanticNode,
  nodes: Map<string, SemanticNode>,
  matches: (n: DomSemanticNode) => boolean,
): DomSemanticNode | undefined {
  let cur: DomSemanticNode | undefined = node;
  while (cur && !matches(cur)) {
    cur = cur.parentId ? asDom(nodes.get(cur.parentId)) : undefined;
  }
  return cur;
}

/**
 * A pick in the TAB view: the picked tab stop, or the tab stop it sits inside
 * (an icon in a link is reached by Tab through the link), or a notice that it
 * is no tab stop.
 *
 * An item a withheld choice is made among (`choiceWithheld`, as the options of
 * a sensitive list box are) gets one answer whichever it is. Selecting the
 * chosen one, or saying "not a tab stop" of the others, would tell which
 * option is chosen, which the TAB view's own row withholds (`asStop`).
 */
function pickInTabView(
  picked: DomSemanticNode,
  treeData: ExtractionResult,
  query: string,
): ListPick {
  // The tree searched may be another read than the one the pick came from
  // (the a11y tree's nodes and parent links differ from the DOM tree's).
  const node = asDom(treeData.nodes.get(picked.id)) ?? picked;
  const withheld = nearest(
    node,
    treeData.nodes,
    (n) => !!n.a11y.choiceWithheld,
  );
  if (withheld) {
    return {
      notice: `The picked ${withheld.a11y.role} is in a field whose choice is withheld, so the TAB view doesn't say whether it is a tab stop.`,
    };
  }
  const sequence = getTabSequence(treeData) as DomSemanticNode[];
  const position = new Map(sequence.map((stop, i) => [stop.id, i]));
  const stop = nearest(node, treeData.nodes, (n) => position.has(n.id));
  if (!stop) {
    return { notice: `The picked ${describePicked(node)} is not a tab stop.` };
  }
  const index = position.get(stop.id)!;
  return {
    rowId: stop.id,
    hiddenBySearch: !filterTabStops(sequence, query).some(
      (n) => n.id === stop.id,
    ),
    // The stop as its row shows it.
    notice:
      stop === node
        ? undefined
        : `The picked ${describePicked(node)} is inside tab stop ${
            index + 1
          }, ${describePicked(sequence[index]!)}.`,
  };
}

/**
 * A pick in the role-filter list: the picked row, or the row it sits inside
 * (an icon in a link, with the link filter on). Anything else has no row here.
 */
function pickInRoleList(
  node: DomSemanticNode,
  treeData: ExtractionResult,
  roleFilter: Exclude<RoleFilter, null>,
  query: string,
): ListPick {
  const all = filteredListMatches(treeData.nodes, roleFilter, "");
  const rows = new Map(all.map((row, i) => [row.id, i]));
  const row = nearest(node, treeData.nodes, (n) => rows.has(n.id));
  if (!row) return {};
  return {
    rowId: row.id,
    hiddenBySearch: !filteredListMatches(
      treeData.nodes,
      roleFilter,
      query,
    ).some((n) => n.id === row.id),
    notice:
      row === node
        ? undefined
        : `The picked ${describePicked(node)} is inside ${describePicked(row)}.`,
  };
}

/**
 * Apply a pick to the TAB view or the role-filter list. Returns `true` when
 * the pick is handled there, `false` when the tree should show it (the A11Y
 * and DOM views, or a pick with no row in the role-filter list, which clears
 * the filter, and the search too if it would hide the picked row).
 *
 * The view, filter and query are read through a ref: a pick is applied once,
 * when it arrives, and a later search or view switch mustn't apply it again.
 */
export function usePickIntoList(options: PickIntoListOptions): PickIntoList {
  const latest = useRef(options);
  latest.current = options;
  const pickCount = useRef(0);
  const [listReveal, setListReveal] = useState<ListReveal | null>(null);
  const [pickNotice, setPickNotice] = useState<PickNotice | null>(null);
  const clearPickNotice = useCallback(() => setPickNotice(null), []);

  // A notice describes the view, and the tree, the pick was made in. Not the
  // search: a pick clears a search that hides its row, in the same update as
  // it sets the notice.
  useEffect(clearPickNotice, [
    options.viewMode,
    options.roleFilter,
    options.treeData,
  ]);

  const pickIntoList = useCallback((node: DomSemanticNode): boolean => {
    const { treeData, tabData, viewMode, roleFilter, query, ...set } =
      latest.current;
    const nonce = ++pickCount.current;
    setPickNotice(null);
    if (viewMode !== "tab" && !roleFilter) return false;

    const pick =
      viewMode === "tab"
        ? pickInTabView(node, tabData ?? treeData, query)
        : pickInRoleList(node, treeData, roleFilter!, query);
    if (pick.notice) setPickNotice({ text: pick.notice, key: nonce });
    if (pick.rowId) {
      // A search that hides the row would leave nothing to select, so it
      // goes, as the extension's panel clears its search on a pick.
      if (pick.hiddenBySearch) set.updateQuery("");
      set.setSelectedId(pick.rowId);
      setListReveal({ id: pick.rowId, nonce });
      return true;
    }
    if (viewMode === "tab") return true;

    // No row in the role-filter list: show the pick in the tree, as the
    // extension's panel does for any pick. The filter is recomputed here, not
    // left to the panel's effect, so the row is there to scroll to at once.
    set.setRoleFilter(null);
    applySearchFilter(treeData.nodes, query, viewMode, null);
    if (query && !node.ui.matchesFilter) {
      set.updateQuery("");
      applySearchFilter(treeData.nodes, "", viewMode, null);
    }
    return false;
  }, []);

  const pickedNode = useCallback((id: string) => {
    const { treeData, tabData, viewMode } = latest.current;
    const node = treeData.nodes.get(id);
    return node ?? (viewMode === "tab" ? tabData?.nodes.get(id) : undefined);
  }, []);

  return { pickIntoList, pickedNode, listReveal, pickNotice, clearPickNotice };
}

/**
 * True when focus is on one of the panel's own list boxes (the TAB view or
 * the role-filter list). `anchor` is any element in the panel, which may sit
 * in a shadow root or, mounted in light DOM, share the page's document, so a
 * list box of the page's own doesn't count.
 */
export function listHasFocus(anchor: Element | null): boolean {
  const root = anchor?.getRootNode() as Document | ShadowRoot | undefined;
  const active = root?.activeElement;
  return (
    active?.getAttribute("role") === "listbox" &&
    !!anchor?.closest(".sn-root")?.contains(active)
  );
}
