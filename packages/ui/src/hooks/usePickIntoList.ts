import type {
  DomSemanticNode,
  ExtractionResult,
  RoleFilter,
  SemanticNode,
  TreeViewMode,
} from "@real-a11y-dev/core";
import { getTabSequence } from "@real-a11y-dev/core";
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
  viewMode: TreeViewMode;
  roleFilter: RoleFilter;
  query: string;
  updateQuery: (query: string) => void;
  setSelectedId: (id: string) => void;
  setRoleFilter: (filter: RoleFilter) => void;
}

interface PickIntoList {
  /** Apply a pick; `false` when the tree should show it instead. */
  pickIntoList: (node: DomSemanticNode) => boolean;
  /** The row the TAB view or the role-filter list should select. */
  listReveal: ListReveal | null;
  /** What the last pick did, when it couldn't just select its row. */
  pickNotice: PickNotice | null;
  clearPickNotice: () => void;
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

/**
 * Apply a pick to the TAB view or the role-filter list. Returns `true` when
 * the pick is handled there, `false` when the tree should show it (the A11Y
 * and DOM views, or a pick outside the role filter, which clears it).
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

  // A notice describes the view the pick was made in.
  useEffect(clearPickNotice, [options.viewMode, options.roleFilter]);

  const pickIntoList = useCallback((node: DomSemanticNode): boolean => {
    const {
      treeData,
      viewMode,
      roleFilter,
      query,
      updateQuery,
      setSelectedId,
      setRoleFilter,
    } = latest.current;
    const nonce = ++pickCount.current;
    setPickNotice(null);
    const reveal = (id: string, hiddenBySearch: boolean) => {
      // A search that hides the row would leave nothing to select, so it
      // goes, as the extension's panel clears its search on a pick.
      if (hiddenBySearch) updateQuery("");
      setSelectedId(id);
      setListReveal({ id, nonce });
    };
    const notice = (text: string) => setPickNotice({ text, key: nonce });

    if (viewMode === "tab") {
      const sequence = getTabSequence(treeData) as DomSemanticNode[];
      const position = new Map(sequence.map((stop, i) => [stop.id, i]));
      // The picked element, or the tab stop it sits inside: an icon in a
      // link is reached by Tab through the link.
      let stop: DomSemanticNode | undefined = node;
      while (stop && !position.has(stop.id)) {
        stop = stop.parentId
          ? asDom(treeData.nodes.get(stop.parentId))
          : undefined;
      }
      if (!stop) {
        notice(`The picked ${describePicked(node)} is not a tab stop.`);
        return true;
      }
      const target = stop;
      reveal(
        target.id,
        !filterTabStops(sequence, query).some((n) => n.id === target.id),
      );
      if (target !== node) {
        notice(
          `The picked ${describePicked(node)} is inside tab stop ${
            position.get(target.id)! + 1
          }, ${describePicked(target)}.`,
        );
      }
      return true;
    }

    if (roleFilter) {
      const inList = (q: string) =>
        filteredListMatches(treeData.nodes, roleFilter, q).some(
          (n) => n.id === node.id,
        );
      if (inList("")) {
        reveal(node.id, !inList(query));
        return true;
      }
      // Not one of the list's rows: show it in the tree, as the extension's
      // panel does for any pick.
      setRoleFilter(null);
    }
    return false;
  }, []);

  return { pickIntoList, listReveal, pickNotice, clearPickNotice };
}
