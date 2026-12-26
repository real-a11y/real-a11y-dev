/**
 * Full-featured tree view that handles its own DOM extraction and observation.
 *
 * For a version that accepts pre-extracted data (e.g. in the Storybook addon
 * manager panel), use `TreePanel` directly.
 */
import type {
  SemanticNode,
  TreeViewMode,
  ActionType,
  ActionRequest,
  ActionResult,
  ExtractionResult,
  Picker,
  TreeChange,
} from "@real-a11y-dev/core";
import {
  ActionDispatcher,
  FocusManager,
  DomObserver,
  LiveTreeExtractor,
  TEXT_RUN_ROLE,
  createPicker,
  getElementRefs,
  rootRowScope,
} from "@real-a11y-dev/core";
import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
} from "preact/hooks";

import { shownChanges, usePageChanges } from "../hooks/usePageChanges.js";
import { preserveExpandedState } from "../preserve-expanded.js";
import { semanticTreeRules } from "../semantic-tree-diff.js";

import { TreePanel } from "./TreePanel.js";

/**
 * Copy the result's node Map so a later incremental splice cannot rewrite
 * the membership of an update the change marks still compare with, or of
 * the checkpoint (delete/re-add entries on the live Map):
 * `LiveTreeExtractor.currentResult()` returns its internal Map. The nodes
 * themselves can be shared: a splice replaces a node it changes rather than
 * writing to it.
 */
function snapshotResult(result: ExtractionResult): ExtractionResult {
  return {
    ...result,
    nodes: new Map(result.nodes),
  };
}

/** The DOM view the TAB view reads (it keeps `aria-hidden` stops), else none. */
function tabDataOf(
  live: LiveTreeExtractor,
  viewMode: TreeViewMode,
): ExtractionResult | undefined {
  return viewMode === "tab" ? snapshotResult(live.domResult()) : undefined;
}

export interface TreeViewProps {
  /** The root DOM element to extract the tree from */
  root: Element;
  /** Initial view mode */
  initialViewMode?: TreeViewMode;
  /** Enable interactive actions (click, navigate, etc.) */
  interactive?: boolean;
  /** Theme */
  theme?: "light" | "dark" | "auto";
  /**
   * Draw a highlight overlay on the real DOM element when the user hovers a
   * tree node. Defaults to `false` so the embedded TreeView does not disturb
   * the host app.
   */
  highlightOnHover?: boolean;
  /**
   * Scroll the host element into view when a tree node is selected.
   * Defaults to `false`.
   */
  scrollHostOnSelect?: boolean;
  /**
   * Gate actions that move focus on the host page. When `false` (default)
   * these are silently skipped to keep the panel a passive observer:
   *
   *   - `"focus"`: would call `.focus()` on the host element directly.
   *   - `"increment"` / `"decrement"`: dispatch a keydown that custom
   *     ARIA widgets (Radix Slider thumb, Headless UI date pickers, …)
   *     respond to by focusing themselves — so in same-document panels
   *     the focus ring ends up on the page even though we never asked
   *     for it.
   *
   * Other actions (`click`, `toggle`, `submit`, `select`, `type`) are
   * always dispatched regardless of this flag. A `click` moves focus to
   * its target first, as a real pointer press does, only when this is
   * `true`; when `false` it clicks and leaves focus where it was.
   */
  focusHostOnActivate?: boolean;
  /**
   * Surface a DevTools-style "select an element in the page" picker:
   * a toolbar button (⦿) + Ctrl/Cmd+Shift+C shortcut that lets the
   * user click any host-page element to jump to its tree row. Off by
   * default — the picker captures clicks at the document level and
   * preventDefaults them while active, so opt-in only.
   */
  enablePicker?: boolean;
  /**
   * Mark what each update of the tree changed: a new or changed row keeps a
   * coloured edge and flashes as it comes, tags say what changed, a bar under
   * the tree sums it up and lists the rows removed, Alt+N goes from change to
   * change, and what a click, a key or an action of the user's changed is
   * said. Defaults to `true`; `false` marks nothing until a checkpoint is
   * taken.
   */
  markChanges?: boolean;
  /**
   * Show the toolbar's checkpoint button: capture the tree, interact with the
   * page, and everything that changed since is marked the same way, until
   * the button is pressed again. Defaults to `true` — it is a passive,
   * read-only capture that never touches the host page.
   */
  enableDiff?: boolean;
  /**
   * Start with names in the tree shown in full, the tree widening to fit a
   * long one, rather than ending it in an ellipsis. Defaults to `false`. Read
   * when the panel mounts: after that the user changes it from Settings.
   */
  defaultShowFullNames?: boolean;
  /**
   * Whether names show in full now, for a caller that keeps the choice
   * itself (see `TreePanelProps.showFullNames`).
   */
  showFullNames?: boolean;
  /** Called when the user turns "Show full names" on or off in Settings. */
  onShowFullNamesChange?: (showFullNames: boolean) => void;
  /**
   * Bump to read the tree again now, as the inspector's `refresh()` does,
   * rather than at the page's next change: what the read finds is marked as
   * any update's is, and nothing else in the panel starts over.
   */
  refreshKey?: number;
  /**
   * CSS selectors for what the tree leaves out: every match in the root's
   * document, with everything under it (core's `ExcludeOption`). The panel
   * lists them over the tree. The list is compared by what it holds, so a new
   * array of the same selectors reads nothing again.
   */
  exclude?: readonly string[];
  /**
   * Called when the user picks another view in the toolbar, with that view.
   * Not called when `initialViewMode` changes, nor for a press of the view
   * already showing.
   */
  onViewModeChange?: (mode: TreeViewMode) => void;
  /** Callback when a node is selected */
  onNodeSelect?: (node: SemanticNode) => void;
  /**
   * Callback when an action is dispatched, carrying the dispatcher's own
   * result — including the failures (`{ success: false, error }`) a caller
   * needs to see. Not called when no dispatch happened — the `interactive`
   * and `focusHostOnActivate` gates in `handleActivate` return first.
   */
  onAction?: (request: ActionRequest, result: ActionResult) => void;
}

/** A list of selectors as one string, to tell two lists apart by what they
 *  hold: a caller's list is often a new array on every render. */
const listKey = (list: readonly string[] = []): string => JSON.stringify(list);

export function TreeView({
  root,
  initialViewMode = "a11y",
  interactive = true,
  theme = "auto",
  highlightOnHover = false,
  scrollHostOnSelect = false,
  focusHostOnActivate = false,
  enablePicker = false,
  markChanges = true,
  enableDiff = true,
  defaultShowFullNames = false,
  showFullNames,
  onShowFullNamesChange,
  refreshKey,
  exclude,
  onViewModeChange,
  onNodeSelect,
  onAction,
}: TreeViewProps) {
  const excludeKey = listKey(exclude);
  const [viewMode, setViewMode] = useState<TreeViewMode>(initialViewMode);
  // `initialViewMode` seeds the state, but it must also SYNC when it changes
  // after mount — that is how `InspectorInstance.setViewMode()` (and the React
  // wrapper's `mode` prop) reach the rendered tree. Without this the prop is
  // only ever read as the useState initializer, so a post-mount mode change was
  // silently ignored while `getTree()` already reported the new mode. Syncing
  // here rather than re-keying the component preserves expansion state, and the
  // toolbar's own DOM/A11Y toggle still works between prop changes (this effect
  // only fires when the prop itself changes).
  useEffect(() => {
    setViewMode(initialViewMode);
  }, [initialViewMode]);
  // The user's pick in the toolbar. The host hears of it, so that a host
  // keeping the view (the inspector does) can pass it back as
  // `initialViewMode`; a later prop change then reaches the panel again.
  const pickViewMode = useCallback(
    (mode: TreeViewMode) => {
      if (mode === viewMode) return;
      setViewMode(mode);
      onViewModeChange?.(mode);
    },
    [viewMode, onViewModeChange],
  );
  const [treeData, setTreeData] = useState<ExtractionResult | null>(null);
  // The DOM view, for the TAB view only: it keeps a focusable control inside
  // `aria-hidden`, which the a11y view drops. Set in tab mode alone.
  const [tabData, setTabData] = useState<ExtractionResult | undefined>();

  // What each update found changed, or all of it since the checkpoint
  // (`usePageChanges`). The checkpoint is comparable only with the same kind
  // of extraction of the same subtree:
  //
  //   - mode: the DOM and a11y trees are built by different extractors and
  //     share almost no node ids.
  //   - root: node ids are per-element, so a different subtree yields a
  //     disjoint id set.
  //
  // Either mismatch would report nearly every row as added and every row of
  // the checkpoint as removed: the "diff into noise" this feature exists to
  // avoid. So both drop what was compared so far, the checkpoint with it,
  // and the button stops reading as pressed. Both can change by more than
  // one route: the mode moves through the toolbar OR through the
  // `initialViewMode` prop (that is how `InspectorInstance.setViewMode()` and
  // the React wrapper's `mode` prop arrive), and the root is swapped by
  // whoever renders us. `packages/inspector` happens to re-key TreeView on
  // `setRoot()`, which remounts and discards this state anyway, but TreeView
  // is a public export, and a consumer rendering it directly with a
  // changing `root` and no key gets no such help.
  //
  // The TAB view shows the A11Y view's tree, so moving between the two
  // keeps it all.
  //
  // Declared before the extraction effect below, so the first update after
  // either changes is compared with nothing from before. A pick of the
  // element picker is for the panel: the page never sees it.
  const extraction = viewMode === "dom" ? "dom" : "a11y";
  const pickerRef = useRef<Picker | null>(null);
  const rules = useMemo(
    () => semanticTreeRules(extraction, rootRowScope(root)),
    [extraction, root],
  );
  const changes = usePageChanges({
    rules,
    live: markChanges,
    doc: root.ownerDocument,
    ignoreInput: () => pickerRef.current?.isEnabled() ?? false,
  });
  const { pin, reset, noteRead } = changes;
  useEffect(() => {
    reset();
  }, [extraction, root, reset]);
  const toggleDiff = useCallback(() => {
    if (changes.pinned) pin(null);
    else if (treeData) pin(treeData);
  }, [changes.pinned, pin, treeData]);
  // Picker: panel-side mirror of the page-side createPicker state. The
  // picker itself owns the listeners + cursor; this state drives the
  // toolbar button's aria-pressed and the toggle.
  const [pickModeOn, setPickModeOn] = useState(false);
  const [pickedNodeId, setPickedNodeId] = useState<string | null>(null);

  const lastRead = useRef<{
    extraction: "dom" | "a11y";
    root: Element;
    tree: ExtractionResult;
  } | null>(null);
  const dispatcherRef = useRef<{
    focusing: ActionDispatcher;
    passive: ActionDispatcher;
  } | null>(null);
  const focusManagerRef = useRef<FocusManager | null>(null);
  const observerRef = useRef<DomObserver | null>(null);

  // Extract on mount / root / view-mode change, then patch incrementally on
  // DomObserver flushes. Tab mode shares the a11y extraction (same as before).
  // Without LiveTreeExtractor every keystroke paid a full-page walk — the
  // residual of audit finding #50 after the extension / useSemanticTree /
  // storybook-addon wiring landed in #182.
  useEffect(() => {
    const liveMode = viewMode === "dom" ? "dom" : "a11y";
    const leftOut = JSON.parse(excludeKey) as string[];
    const live = new LiveTreeExtractor(root, {
      mode: liveMode,
      exclude: leftOut,
    });

    // The last update: what the next one replaces, for the change marks.
    // Through a read again (`refreshKey`) or a picker turned on or off, the
    // tree on screen; none for a tree of another kind or root, which can't
    // be compared with it.
    const last = lastRead.current;
    let onScreen =
      last && last.extraction === liveMode && last.root === root
        ? last.tree
        : null;
    const flush = (change?: TreeChange) => {
      const next = snapshotResult(live.refresh(change));
      setTabData(tabDataOf(live, viewMode));
      // a11y mode rebuilds node wrappers on every refresh with
      // `expanded: depth < 3`, so without carrying the previous
      // ui.expanded forward a user's expand/collapse snaps back on any
      // host-page mutation the DomObserver sees (audit finding #103).
      setTreeData((prev) => {
        if (prev) preserveExpandedState(prev, next);
        return next;
      });
      noteRead(onScreen, next);
      onScreen = next;
      lastRead.current = { extraction: liveMode, root, tree: next };
    };

    flush();

    const refs = getElementRefs();
    // A click moves focus as a real press does, except while the panel keeps
    // focus off the host: a same-document panel would lose its own focus.
    // Both are made here, so turning the option leaves the tree alone.
    dispatcherRef.current = {
      focusing: new ActionDispatcher(refs),
      passive: new ActionDispatcher(refs, { moveFocusOnClick: false }),
    };
    focusManagerRef.current = new FocusManager(refs);

    observerRef.current = new DomObserver(
      root,
      flush,
      undefined,
      undefined,
      undefined,
      live,
    );
    observerRef.current.start();

    // A picker made afresh starts off, and so does its button: a read again
    // (`refreshKey`) or a picker turned on or off makes one.
    setPickModeOn(false);
    // Picker lifecycle is tied to the same effect so the same refs +
    // FocusManager are used for the highlight overlay. The picker
    // itself is inert until setEnabled(true) — creating it is cheap.
    if (enablePicker) {
      pickerRef.current = createPicker({
        doc: root.ownerDocument,
        // Same-document inline panels: no iframe layer, so isSubFrame is
        // always false (page-side picker handles its own iframe story
        // via window.top check; the React mount is always top-level).
        isSubFrame: false,
        findId: (el) => refs.findId(el),
        onHighlight: (nodeId) =>
          focusManagerRef.current?.highlightElement(nodeId, { scroll: false }),
        onClearHighlight: () => focusManagerRef.current?.clearHighlight(),
        onPicked: (nodeId) => setPickedNodeId(nodeId),
        onModeChange: (enabled) => setPickModeOn(enabled),
      });
    }

    return () => {
      observerRef.current?.stop();
      focusManagerRef.current?.destroy();
      pickerRef.current?.teardown();
      pickerRef.current = null;
    };
  }, [root, viewMode, enablePicker, noteRead, refreshKey, excludeKey]);

  const togglePickMode = useCallback(() => {
    pickerRef.current?.setEnabled(!pickModeOn);
  }, [pickModeOn]);

  // Ctrl/Cmd+Shift+C global toggle, matching DevTools' picker shortcut.
  // Bound to the host document so it fires whether the panel has focus
  // or the host page does — same behavior as the extension panel.
  useEffect(() => {
    if (!enablePicker) return;
    const doc = root.ownerDocument;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.shiftKey && (e.key === "C" || e.key === "c")) {
        e.preventDefault();
        pickerRef.current?.setEnabled(!pickerRef.current.isEnabled());
      }
    };
    doc.addEventListener("keydown", onKey);
    return () => doc.removeEventListener("keydown", onKey);
  }, [root, enablePicker]);

  // ── Callbacks wired to DOM side-effects ────────────────────────────────────

  // The row whose element stands for `nodeId` on the page. A `text` row has
  // no element of its own: it is a run of its parent's text, so the parent's
  // element is what to show for it.
  const elementRowId = useCallback(
    (nodeId: string): string => {
      const node = treeData?.nodes.get(nodeId);
      return node?.a11y.role === TEXT_RUN_ROLE && node.parentId
        ? node.parentId
        : nodeId;
    },
    [treeData],
  );

  const handleSelect = useCallback(
    (nodeId: string, _node: SemanticNode) => {
      if (highlightOnHover || scrollHostOnSelect) {
        focusManagerRef.current?.highlightElement(elementRowId(nodeId), {
          scroll: scrollHostOnSelect,
          overlay: highlightOnHover,
        });
      }
    },
    [highlightOnHover, scrollHostOnSelect, elementRowId],
  );

  const handleActivate = useCallback(
    (nodeId: string, action: ActionType) => {
      if (!interactive) return;
      // Gate every action that moves focus on the host. `focus` is the
      // obvious case; `increment`/`decrement` belong here too because
      // widgets like Radix Slider focus their own thumb on value change
      // — in a same-document panel that yanks focus away from the panel
      // button the user just clicked.
      if (
        !focusHostOnActivate &&
        (action === "focus" || action === "increment" || action === "decrement")
      ) {
        return;
      }
      const request: ActionRequest = { nodeId, action };
      // What the action changes on the page is the user's doing.
      changes.noteAction();
      const dispatchers = dispatcherRef.current;
      const dispatcher = focusHostOnActivate
        ? dispatchers?.focusing
        : dispatchers?.passive;
      const result = dispatcher?.dispatch(request);
      // Report what the dispatcher actually returned. Reporting a fabricated
      // success told every consumer the action worked even when the element
      // was gone from the DOM or a handler threw. No dispatcher means no
      // dispatch happened, so there is nothing truthful to report.
      if (result) onAction?.(request, result);
    },
    [interactive, focusHostOnActivate, onAction, changes.noteAction],
  );

  const handleHover = useCallback(
    (nodeId: string | null) => {
      if (!highlightOnHover) return;
      if (nodeId) {
        focusManagerRef.current?.highlightElement(elementRowId(nodeId), {
          scroll: false,
          overlay: true,
        });
      } else {
        focusManagerRef.current?.clearHighlight();
      }
    },
    [highlightOnHover, elementRowId],
  );

  // ── Loading state ──────────────────────────────────────────────────────────

  if (!treeData) {
    const themeClass =
      theme === "dark"
        ? "sn-theme-dark"
        : theme === "light"
          ? "sn-theme-light"
          : "sn-theme-auto";
    return (
      <div class={`sn-root ${themeClass}`}>
        <div class="sn-empty">Extracting tree…</div>
      </div>
    );
  }

  return (
    <TreePanel
      treeData={treeData}
      tabData={tabData}
      viewMode={viewMode}
      onViewModeChange={pickViewMode}
      theme={theme}
      changes={shownChanges(changes, markChanges)}
      enableDiff={enableDiff}
      diffActive={changes.pinned}
      onToggleDiff={toggleDiff}
      onSelect={handleSelect}
      onActivate={handleActivate}
      onHover={handleHover}
      onNodeSelect={onNodeSelect}
      enablePicker={enablePicker}
      pickModeOn={pickModeOn}
      onTogglePickMode={togglePickMode}
      pickedNodeId={pickedNodeId}
      onPickedNodeHandled={() => setPickedNodeId(null)}
      defaultShowFullNames={defaultShowFullNames}
      showFullNames={showFullNames}
      onShowFullNamesChange={onShowFullNamesChange}
    />
  );
}
