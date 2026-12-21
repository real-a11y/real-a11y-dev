/**
 * The native tree view's toolbar (search box, match count, view toggle,
 * refresh / expand / collapse, the follow-page-changes toggle, the read's
 * status line) and its role-filter bar. Pure presentation: every piece of
 * state is `NativeTreeView`'s, passed in.
 */

import { ROLE_FILTER_LABELS, type RoleFilter } from "@real-a11y-dev/core";
import {
  ChangeNoticeRegion,
  type ChangeNotice,
} from "@real-a11y-dev/semantic-navigator-ui";
import type { RefObject } from "preact";

import { NativeViewToggle, type NativeView } from "./NativeTabView.js";
import { matchCountLabel } from "./scope.js";

const ROLE_FILTER_KEYS = Object.keys(ROLE_FILTER_LABELS) as Array<
  Exclude<RoleFilter, null>
>;

interface NativeToolbarButtonsProps {
  busy: boolean;
  /** Expand all / Collapse all are unavailable. */
  disabled: boolean;
  onRefresh: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  followPageChanges: boolean | undefined;
  onToggleFollowPageChanges: (() => void) | undefined;
}

function NativeToolbarButtons({
  busy,
  disabled,
  onRefresh,
  onExpandAll,
  onCollapseAll,
  followPageChanges,
  onToggleFollowPageChanges,
}: NativeToolbarButtonsProps) {
  return (
    <>
      <button
        class="sn-toolbar-btn"
        onClick={onRefresh}
        disabled={busy}
        aria-label="Refresh native tree"
        title="Refresh native tree"
      >
        {busy ? "…" : "↻"}
      </button>
      <button
        class="sn-toolbar-btn"
        onClick={onExpandAll}
        disabled={disabled}
        aria-label="Expand all"
        title="Expand all"
      >
        +
      </button>
      <button
        class="sn-toolbar-btn"
        onClick={onCollapseAll}
        disabled={disabled}
        aria-label="Collapse all"
        title="Collapse all"
      >
        -
      </button>
      {onToggleFollowPageChanges && (
        <button
          class="sn-toolbar-btn"
          onClick={onToggleFollowPageChanges}
          aria-pressed={followPageChanges}
          aria-label="Follow page changes"
          title="Follow page changes: read the tree again whenever the page changes, not only after it navigates. Each read shows Chrome's debugging bar."
        >
          ⟳
        </button>
      )}
    </>
  );
}

export interface NativeToolbarProps {
  searchInputRef: RefObject<HTMLInputElement>;
  query: string;
  onQueryChange: (query: string) => void;
  /** The TAB view shows in the tree's place. */
  showsTabOrder: boolean;
  tabMatchLabel: string | false;
  hasFilter: boolean;
  matchCount: number;
  scoped: boolean;
  /** The page's tab order is available, so the view toggle can show. */
  hasTabOrder: boolean;
  view: NativeView;
  onViewChange: ((view: NativeView) => void) | undefined;
  busy: boolean;
  nodeCount: number;
  onRefresh: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  followPageChanges: boolean | undefined;
  onToggleFollowPageChanges: (() => void) | undefined;
  status: string;
  changeNotice: ChangeNotice | null;
}

export function NativeToolbar({
  searchInputRef,
  query,
  onQueryChange,
  showsTabOrder,
  tabMatchLabel,
  hasFilter,
  matchCount,
  scoped,
  hasTabOrder,
  view,
  onViewChange,
  busy,
  nodeCount,
  onRefresh,
  onExpandAll,
  onCollapseAll,
  followPageChanges,
  onToggleFollowPageChanges,
  status,
  changeNotice,
}: NativeToolbarProps) {
  return (
    <>
      {/* Wraps in a narrow panel (toolbar.css): it holds a view toggle
          too. */}
      <div
        class="sn-toolbar sn-toolbar--wrap"
        role="toolbar"
        aria-label="Native tree controls"
      >
        <input
          ref={searchInputRef}
          class="sn-search"
          type="search"
          placeholder="Search nodes..."
          aria-label={
            showsTabOrder ? "Search tab stops" : "Search native tree nodes"
          }
          value={query}
          onInput={(e) => onQueryChange((e.target as HTMLInputElement).value)}
        />
        {/* Mounted before there is a count to report: a live region that
            arrives already holding text is not announced by most screen
            reader/browser pairs. */}
        <span class="sn-search-count" aria-live="polite">
          {showsTabOrder
            ? tabMatchLabel
            : hasFilter && matchCountLabel(matchCount, scoped)}
        </span>
        {hasTabOrder && onViewChange && (
          <NativeViewToggle view={view} onViewChange={onViewChange} />
        )}
        <NativeToolbarButtons
          busy={busy}
          disabled={nodeCount === 0 || showsTabOrder}
          onRefresh={onRefresh}
          onExpandAll={onExpandAll}
          onCollapseAll={onCollapseAll}
          followPageChanges={followPageChanges}
          onToggleFollowPageChanges={onToggleFollowPageChanges}
        />
        <span class="sn-page-url" aria-live="polite">
          {status}
        </span>
        <ChangeNoticeRegion notice={changeNotice} />
      </div>
    </>
  );
}

export interface NativeRoleFilterBarProps {
  roleFilter: RoleFilter;
  onRoleFilterChange: (roleFilter: RoleFilter) => void;
  disabled: boolean;
}

export function NativeRoleFilterBar({
  roleFilter,
  onRoleFilterChange,
  disabled,
}: NativeRoleFilterBarProps) {
  return (
    <div class="sn-filters" role="toolbar" aria-label="Filter by role">
      {ROLE_FILTER_KEYS.map((key) => (
        <button
          key={key}
          class="sn-filter-btn"
          aria-pressed={roleFilter === key}
          disabled={disabled}
          onClick={() => onRoleFilterChange(roleFilter === key ? null : key)}
        >
          {ROLE_FILTER_LABELS[key]}
        </button>
      ))}
    </div>
  );
}
