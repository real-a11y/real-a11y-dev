import {
  PANEL_HOST_ATTRIBUTE,
  type SemanticNode,
  type TreeViewMode,
  type ActionRequest,
  type ActionResult,
} from "@real-a11y-dev/core";
import {
  createInspector,
  type InspectorInstance,
} from "@real-a11y-dev/inspector";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

import { PanelControls, followPointer, keepFocus } from "./panel-controls.js";
import {
  COLLAPSED_H,
  FRAME_BORDER,
  MIN_W,
  TITLE_H,
  fitPanel,
  maxPanelSize,
  readViewport,
  type PanelState,
} from "./panel-geometry.js";
import {
  useTargetElement,
  type SemanticTreeTarget,
} from "./useSemanticTree.js";

// ─── Panel constants ──────────────────────────────────────────────────────────

const PANEL_GAP = 16; // px gap from viewport edges
const HANDLE_SIZE = 6; // px — resize grip thickness

// Marks the whole floating panel as this project's own chrome, which the walk
// skips. The inspector marks only its container inside the panel, so once the
// tree widened to <body> (a toast or a menu portaled outside the root), the
// wrapper's landmark, title and Collapse button showed up as page content, in
// search and in TAB view. `react` already bundles core, so this costs no copy.
const PANEL_HOST_PROPS = { [PANEL_HOST_ATTRIBUTE]: "" };

// ─── Props ────────────────────────────────────────────────────────────────────

export interface SemanticNavigatorProps {
  /**
   * The root element whose subtree is extracted: the element itself, or a
   * React ref holding it (see {@link SemanticTreeTarget}).
   *
   * A ref is read after every commit of this component, so a root that mounts
   * later, after a loading state or a lazy route, attaches once the component
   * re-renders. When the root can mount or be replaced without anything
   * re-rendering the navigator, pass the element instead, from a callback ref
   * kept in state.
   */
  root: SemanticTreeTarget;

  /**
   * The view the panel starts on, `"a11y"` by default. A new value switches
   * the panel to it. In between, the user's pick in the toolbar holds, also
   * through a remount the other props cause; `onViewModeChange` reports it.
   */
  mode?: TreeViewMode;
  /** Mount mode: "shadow" (default, isolates CSS) or "light". */
  mount?: "shadow" | "light";
  /**
   * Color theme of the tree and, in floating mode, of the frame around it.
   * `"auto"` follows `prefers-color-scheme`. Default "auto".
   */
  theme?: "light" | "dark" | "auto";
  /** Enable interactive actions. Default true. */
  interactive?: boolean;

  /** Draw an overlay on the real element when a tree node is hovered. Default false. */
  highlightOnHover?: boolean;
  /** Scroll the host element into view on select. Default false. */
  scrollHostOnSelect?: boolean;
  /**
   * Gate actions that move focus on the host page. Default `false`.
   *
   * When `false` the panel skips:
   *   - the bare `"focus"` action
   *   - `"increment"` / `"decrement"` for sliders/spinbuttons (widgets
   *     like Radix Slider focus their own thumb on value change; in a
   *     same-document panel that pulls focus off the panel button)
   *
   * Other actions (`click`, `toggle`, `submit`, `select`, `type`) are
   * always dispatched regardless of this flag.
   */
  focusHostOnActivate?: boolean;
  /**
   * Surface a DevTools-style "select an element in the page" picker
   * (⦿ toolbar button + Ctrl/Cmd+Shift+C shortcut). When on, clicking
   * an element on the host page selects the matching tree row and
   * scrolls it into view. Default `false` — the picker captures
   * clicks at the document level while active, so opt-in only.
   */
  enablePicker?: boolean;
  /**
   * Mark what each update of the tree changed. Default `true`. A new or
   * changed row keeps a coloured edge and flashes as it comes, tags say what
   * changed, a bar under the tree counts it and lists the rows removed,
   * Alt+N and Alt+Shift+N go from change to change, and what a click, a key
   * or an action of the user's changed is said to a screen reader. `false`
   * marks nothing until the toolbar's checkpoint (⎌) is pressed, which marks
   * everything since, either way.
   */
  markChanges?: boolean;
  /**
   * Start with names in the tree shown in full, the tree widening to fit a
   * long one and scrolling sideways. Default `false`: a long name ends in an
   * ellipsis, and the tree fits the panel. Only where the panel starts: the
   * user turns it on and off from the panel's Settings (⚙), and their choice
   * then holds for the life of the page, whatever remounts the component.
   */
  defaultShowFullNames?: boolean;
  /**
   * CSS selectors for what is on the page but not the page's: a dev overlay,
   * a chat widget. Every match in the root's document goes from the panel's
   * tree with everything under it, in each view. A match inside a shadow root
   * or a frame is not found. An overlay in the list never widens the tree to
   * `<body>`, and a change inside one reads nothing again. The panel lists
   * each selector over the tree with how many elements it matched: none is no
   * error, since an overlay is often not there yet. A string that is not a
   * selector throws when the panel mounts.
   *
   * The list is compared by what it holds, so `exclude={["#dev-overlay"]}`
   * written inline is fine. A list that changes remounts the panel, as the
   * other props do.
   */
  exclude?: readonly string[];
  /** Optional CSP nonce applied to the injected style. */
  styleNonce?: string;

  onNodeSelect?: (node: SemanticNode) => void;
  onAction?: (request: ActionRequest, result: ActionResult) => void;
  /**
   * Called when the user picks another view in the panel's toolbar (DOM,
   * A11Y or TAB), with that view. Not called for a change of `mode`.
   */
  onViewModeChange?: (mode: TreeViewMode) => void;

  // ── Inline (default) mode ──────────────────────────────────────────────────
  /** Optional className on the outer host div (inline mode only). */
  className?: string;
  /** Optional inline style on the outer host div (inline mode only). */
  style?: React.CSSProperties;

  // ── Floating panel mode ────────────────────────────────────────────────────
  /**
   * Render as a floating panel (fixed-position, draggable, resizable,
   * collapsible) instead of an inline div.
   *
   * The panel is injected into `document.body` via a React portal so it is
   * never clipped by ancestor `overflow` or `transform` styles, or into
   * {@link SemanticNavigatorProps.container} when one is given.
   *
   * @default false
   */
  floating?: boolean;

  /**
   * Where the floating panel is portaled: an element, or a React ref holding
   * one (read as {@link SemanticNavigatorProps.root} is). Floating mode only.
   * Default `document.body`, which is also where the panel goes while this is
   * `null` or a ref holding nothing.
   *
   * A modal dialog puts a panel portaled into `<body>` out of reach, as it
   * must: `showModal()` makes everything outside the `<dialog>` inert, and a
   * modal library that sets `aria-hidden` on `<body>`'s other children hides
   * the panel from screen readers and keeps Tab out of it. Pass the open
   * dialog here, and `null` once it closes, and the panel stays usable by
   * mouse, keyboard and screen reader alike. A closed `<dialog>` renders
   * nothing, the panel included.
   *
   * For a library's dialog, pass the element that carries `role="dialog"`
   * and the focus trap, not the portal around it: a panel beside the content
   * is still outside the trap, and a click on it counts as an outside click.
   * That element mounts in the library's own portal, so pass it from a
   * callback ref kept in state: a ref object is only read when this
   * component commits, and would miss it.
   *
   * Changing it moves the panel, which remounts it: position, size and the
   * tree's selection and expansion start over. A container that is (or sits
   * inside) an element with a `transform`, `filter`, `perspective`,
   * `backdrop-filter`, `contain` or `will-change` that creates a containing
   * block (a dialog's enter animation, say) holds the panel instead of the
   * viewport: it is placed, and clipped, within that element's box.
   */
  container?: SemanticTreeTarget;

  /** Panel title shown in the title bar. Default "Semantic Navigator". */
  panelTitle?: string;
  /**
   * Initial panel width in px, its border included. Default 380. The panel is
   * drawn no wider than the viewport less `panelGap` on each side, and no
   * narrower than 260 unless the viewport is.
   */
  panelWidth?: number;
  /**
   * Initial panel height in px, its border included. Default 420. The panel
   * is drawn no taller than the viewport less `panelGap` above and below.
   */
  panelHeight?: number;
  /**
   * Gap between the panel and the viewport edges in px. Default 16. The
   * panel starts this far from the bottom-right corner, and its size is
   * capped so the gap fits on both sides. Moving it can close the gap, never
   * take it off screen. When the window shrinks the panel shrinks or slides
   * to stay inside it, and returns to its size and place when the window
   * grows again.
   */
  panelGap?: number;
}

// ─── Floating panel shell ─────────────────────────────────────────────────────

// The frame's colours: the tree's own tokens from
// packages/ui/src/styles/themes.css, so the frame and the tree read as one
// panel. The frame can't read the --sn-* variables themselves: they're
// defined inside the inspector's shadow root, and custom properties inherit
// down into a shadow tree, never up out of one. A test holds these to
// themes.css. Plain colours rather than CSS light-dark(), which a browser
// without it would drop, leaving a frame with no background or border.
export const FRAME_THEMES = {
  light: {
    background: "#ffffff", // --sn-bg
    border: "rgba(0,0,0,0.12)",
    titleBar: "#f9fafb", // --sn-bg-toolbar
    titleBarEdge: "#e5e7eb", // --sn-border
    title: "#111827", // --sn-text
    glyph: "#6b7280", // --sn-text-muted, 4.63:1 on the title bar
  },
  dark: {
    background: "#1a1a2e",
    // --sn-border: a translucent black edge vanishes on a dark page.
    border: "#334155",
    titleBar: "#16162a",
    titleBarEdge: "#334155",
    title: "#e2e8f0",
    glyph: "#94a3b8", // 6.93:1 on the title bar
  },
} as const;

// `auto` follows prefers-color-scheme, as `.sn-theme-auto` does for the tree,
// and changes with it while the panel is open.
const DARK_SCHEME = "(prefers-color-scheme: dark)";
const canMatchMedia = () => typeof window.matchMedia === "function";
function subscribeToScheme(onChange: () => void): () => void {
  if (!canMatchMedia()) return () => {};
  const query = window.matchMedia(DARK_SCHEME);
  // An old WebView's MediaQueryList has only addListener: the frame then
  // keeps the scheme it opened with rather than throwing.
  if (typeof query.addEventListener !== "function") return () => {};
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const noSubscription = () => () => {};
const prefersDark = () =>
  canMatchMedia() && window.matchMedia(DARK_SCHEME).matches;

function useFrameScheme(theme: string): "light" | "dark" {
  // Anything but "light" or "dark" is `auto`, the inspector's default: a
  // theme from untyped config must not leave the frame without colours.
  const fixed = theme === "light" || theme === "dark" ? theme : null;
  const dark = useSyncExternalStore(
    fixed ? noSubscription : subscribeToScheme,
    prefersDark,
    () => false,
  );
  return fixed ?? (dark ? "dark" : "light");
}

interface FloatingPanelProps {
  title: string;
  theme: "light" | "dark" | "auto";
  initialWidth: number;
  initialHeight: number;
  gap: number;
  children: React.ReactNode;
}

function FloatingPanel({
  title,
  theme,
  initialWidth,
  initialHeight,
  gap,
  children,
}: FloatingPanelProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const colors = FRAME_THEMES[useFrameScheme(theme)];
  const [panel, setPanel] = useState<PanelState>({
    w: initialWidth,
    h: initialHeight,
    bottom: gap,
    right: gap,
    collapsed: false,
    savedH: initialHeight,
  });
  // True while the user is actively dragging — disables CSS transition so
  // each frame paints immediately without lag.
  const [dragging, setDragging] = useState(false);
  // The one pointer a drag follows; another finger doesn't join or end it.
  const activePointer = useRef<number | null>(null);

  // The panel is drawn fitted to the viewport, and refitted as it changes.
  const [viewport, setViewport] = useState(readViewport);
  useEffect(() => {
    const onResize = () => setViewport(readViewport());
    window.addEventListener("resize", onResize);
    // A scroll bar that appears as the page grows narrows the viewport with
    // no window resize, but it does resize the root element.
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(onResize)
        : null;
    observer?.observe(document.documentElement);
    return () => {
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, []);
  const shown = fitPanel(panel, viewport, gap);

  // ── Resize drag ────────────────────────────────────────────────────────────
  // The panel is anchored at the bottom-right corner, so:
  //   drag top edge UP   → increase height
  //   drag left edge LEFT → increase width

  const startResize = useCallback(
    (e: React.PointerEvent, axis: "x" | "y" | "both") => {
      const startX = e.clientX;
      const startY = e.clientY;
      // Capture the drawn box at drag start (avoid stale closure). The panel
      // grows up and to the left from its bottom-right corner, so it may grow
      // as far as the viewport edge, and no further than the fitted maximum.
      const rect = wrapperRef.current?.getBoundingClientRect();
      const startW = rect ? rect.width : shown.w;
      const startH = rect ? rect.height : shown.h;
      const start = readViewport();
      const edgeW = rect ? rect.right : start.vw - shown.right;
      const edgeH = rect ? rect.bottom : start.vh - shown.bottom;

      const onMove = (ev: PointerEvent) => {
        setPanel((prev) => {
          const max = maxPanelSize(readViewport(), gap);
          const maxW = Math.min(max.maxW, edgeW);
          const maxH = Math.min(max.maxH, edgeH);
          const next = { ...prev };

          if (axis === "y" || axis === "both") {
            next.h = Math.min(
              maxH,
              Math.max(COLLAPSED_H, startH - (ev.clientY - startY)),
            );
            // Dragging the top edge downward past the title bar auto-expands.
            if (next.h > COLLAPSED_H && prev.collapsed) {
              next.collapsed = false;
              next.savedH = next.h;
            }
          }
          if (axis === "x" || axis === "both") {
            next.w = Math.min(
              maxW,
              Math.max(MIN_W, startW - (ev.clientX - startX)),
            );
          }
          return next;
        });
      };

      if (!followPointer(e, activePointer, onMove, () => setDragging(false)))
        return;
      e.preventDefault();
      e.stopPropagation();
      setDragging(true);
      // Resizing moves the edge being dragged, so start from where the panel
      // is drawn: a window that shrank may have slid it from where it was put.
      setPanel((prev) => ({
        ...prev,
        right: shown.right,
        bottom: shown.bottom,
      }));
    },
    // shown.* are used only as fallbacks if the ref isn't ready yet.
    [shown.w, shown.h, shown.right, shown.bottom, gap],
  );

  // ── Drag to move ───────────────────────────────────────────────────────────

  const startMove = useCallback((e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const rect = wrapperRef.current!.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    // Track how far the panel is from the viewport edges, and keep all of it
    // on screen: off the left or top edge, its title bar is out of reach.
    const start = readViewport();
    const startRight = start.vw - rect.right;
    const startBottom = start.vh - rect.bottom;

    const onMove = (ev: PointerEvent) => {
      const { vw, vh } = readViewport();
      const clamp = (value: number, max: number) =>
        Math.min(Math.max(0, value), Math.max(0, max));
      setPanel((prev) => ({
        ...prev,
        right: clamp(startRight - (ev.clientX - startX), vw - rect.width),
        bottom: clamp(startBottom - (ev.clientY - startY), vh - rect.height),
      }));
    };

    if (!followPointer(e, activePointer, onMove, () => setDragging(false)))
      return;
    e.preventDefault();
    setDragging(true);
  }, []);

  // ── Collapse / expand ──────────────────────────────────────────────────────

  const handleCollapse = () => {
    setPanel((prev) =>
      prev.collapsed
        ? { ...prev, collapsed: false, h: prev.savedH }
        : { ...prev, collapsed: true, savedH: prev.h, h: COLLAPSED_H },
    );
  };

  // ─ Render ──────────────────────────────────────────────────────────────────

  const hs = HANDLE_SIZE;
  const titleId = useId();
  const contentId = useId();

  return (
    <div
      ref={wrapperRef}
      {...PANEL_HOST_PROPS}
      role="complementary"
      aria-labelledby={titleId}
      style={{
        position: "fixed",
        bottom: shown.bottom,
        right: shown.right,
        width: shown.w,
        height: shown.h,
        // The border counts in the size, so a fitted size is the drawn one.
        boxSizing: "border-box",
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        borderRadius: 10,
        boxShadow: "0 8px 32px rgba(0,0,0,0.18), 0 2px 8px rgba(0,0,0,0.10)",
        border: `${FRAME_BORDER}px solid ${colors.border}`,
        background: colors.background,
        overflow: "hidden",
        fontFamily: "system-ui, -apple-system, sans-serif",
        userSelect: "none",
        // Disable transition while dragging so every frame renders instantly.
        transition: dragging ? "none" : "height 150ms ease",
      }}
    >
      {/* ── Resize handles ──────────────────────────────────────────────── */}

      {/* Top edge */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          top: 0,
          left: hs,
          right: 0,
          height: hs,
          cursor: "n-resize",
          zIndex: 10,
          touchAction: "none",
        }}
        onMouseDown={keepFocus}
        onPointerDown={(e) => startResize(e, "y")}
      />
      {/* Left edge */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          top: hs,
          left: 0,
          bottom: 0,
          width: hs,
          cursor: "w-resize",
          zIndex: 10,
          touchAction: "none",
        }}
        onMouseDown={keepFocus}
        onPointerDown={(e) => startResize(e, "x")}
      />
      {/* Top-left corner */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: hs,
          height: hs,
          cursor: "nw-resize",
          zIndex: 10,
          touchAction: "none",
        }}
        onMouseDown={keepFocus}
        onPointerDown={(e) => startResize(e, "both")}
      />

      {/* ── Title bar ───────────────────────────────────────────────────── */}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: `0 10px 0 ${hs + 8}px`,
          height: TITLE_H,
          flexShrink: 0,
          background: colors.titleBar,
          borderBottom: panel.collapsed
            ? "none"
            : `1px solid ${colors.titleBarEdge}`,
          cursor: "move",
          // A touch drag moves the panel instead of scrolling the page.
          touchAction: "none",
        }}
        onMouseDown={keepFocus}
        onPointerDown={startMove}
      >
        {/* Accent dot */}
        <span
          aria-hidden
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: "#2e79ff",
            flexShrink: 0,
          }}
        />
        <span
          id={titleId}
          style={{
            flex: 1,
            fontSize: 12,
            fontWeight: 600,
            color: colors.title,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {title}
        </span>
        <PanelControls
          collapsed={panel.collapsed}
          onCollapse={handleCollapse}
          contentId={contentId}
          glyphColor={colors.glyph}
          setPanel={setPanel}
          gap={gap}
          initial={{ w: initialWidth, h: initialHeight }}
          drawn={shown}
        />
      </div>

      {/* ── Content ─────────────────────────────────────────────────────── */}

      <div
        id={contentId}
        style={{
          flex: 1,
          minHeight: 0,
          overflow: "hidden",
          // Keep the tree mounted when collapsed so the SN instance stays alive;
          // just hide it visually so it takes no space.
          display: panel.collapsed ? "none" : "block",
        }}
      >
        {children}
      </div>
    </div>
  );
}

// ─── SemanticNavigator ────────────────────────────────────────────────────────

/**
 * React wrapper around `createInspector`.
 *
 * **Inline mode (default):** renders an empty host `div` that the caller
 * positions via CSS. The Preact tree view mounts into a shadow root inside
 * that div.
 *
 * **Floating mode (`floating`):** renders a fixed-position panel (draggable,
 * resizable, collapsible) injected into `document.body` via a React portal —
 * so it is never clipped by ancestor `overflow` or `transform` styles. Pass
 * `container` to portal it into an open modal dialog instead, which a panel in
 * `<body>` can't be reached through.
 *
 * @example Inline
 * ```tsx
 * <aside style={{ width: 380, height: "100vh" }}>
 *   <SemanticNavigator root={rootRef} style={{ height: "100%" }} />
 * </aside>
 * ```
 *
 * @example Floating panel
 * ```tsx
 * <SemanticNavigator root={rootRef} floating highlightOnHover />
 * ```
 */
export function SemanticNavigator({
  root,
  mode = "a11y",
  mount = "shadow",
  theme = "auto",
  interactive = true,
  highlightOnHover = false,
  scrollHostOnSelect = false,
  focusHostOnActivate = false,
  enablePicker = false,
  markChanges = true,
  defaultShowFullNames = false,
  exclude,
  styleNonce,
  onNodeSelect,
  onAction,
  onViewModeChange,
  className,
  style,
  // Floating panel props
  floating = false,
  panelTitle = "Semantic Navigator",
  panelWidth = 380,
  panelHeight = 420,
  panelGap = PANEL_GAP,
  container,
}: SemanticNavigatorProps) {
  // The host element is tracked in STATE via a callback ref, not a plain ref:
  // React notifies us when the node actually attaches, which is what drives the
  // create-inspector effect below. A `useRef` can't do that — in floating mode
  // the host lives inside a portal that only renders on a later commit, so the
  // effect's first pass would see `null` and never re-run.
  const [hostEl, setHostEl] = useState<HTMLDivElement | null>(null);
  const instanceRef = useRef<InspectorInstance | null>(null);

  // Keep the latest callbacks in refs and pass stable wrappers into
  // createInspector. Otherwise a parent that recreates onNodeSelect/onAction
  // each render leaves the inspector calling a stale closure forever — the
  // create effect intentionally does not depend on the callback identities.
  const onNodeSelectRef = useRef(onNodeSelect);
  const onActionRef = useRef(onAction);
  const onViewModeChangeRef = useRef(onViewModeChange);
  onNodeSelectRef.current = onNodeSelect;
  onActionRef.current = onAction;
  onViewModeChangeRef.current = onViewModeChange;
  // The view on screen: `mode`, then the user's pick, whichever came later.
  // A remount for another prop starts the new inspector on it, so the user
  // keeps their view; the `mode` effect below writes a new `mode` here.
  const viewModeRef = useRef(mode);
  const handleViewModeChange = useCallback((picked: TreeViewMode) => {
    viewModeRef.current = picked;
    onViewModeChangeRef.current?.(picked);
  }, []);

  const handleNodeSelect = useCallback((node: SemanticNode) => {
    onNodeSelectRef.current?.(node);
  }, []);
  const handleAction = useCallback(
    (request: ActionRequest, result: ActionResult) => {
      onActionRef.current?.(request, result);
    },
    [],
  );

  // `floating` mode portals into `document.body`, which isn't available during
  // SSR. Delay the portal render until after the first client commit.
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => {
    if (floating) setPortalReady(true);
  }, [floating]);

  // The observed root: the element itself, or what a ref holds, read after
  // every commit (see useTargetElement). The create effect below used to
  // depend on `root.current` as read while rendering, which never saw a root
  // that mounts later than this component.
  const rootEl = useTargetElement(root);
  // Where the floating panel goes, read the same way. Always called, so the
  // hook order holds when `floating` toggles; inline mode never reads it.
  const containerEl = useTargetElement(container ?? null);

  // By what it holds: `exclude={["#dev-overlay"]}` is a new array on every
  // render, and must not build a new inspector on each.
  const excludeKey = JSON.stringify(exclude ?? []);

  // Build / tear down when the observed root, mount mode, host, or inspector
  // config flags change. `mode` is intentionally omitted — setViewMode below
  // swaps it without remounting. Callbacks use the stable wrappers above.
  useEffect(() => {
    if (!rootEl || !hostEl) return;

    const instance = createInspector({
      root: rootEl,
      container: hostEl,
      viewMode: viewModeRef.current,
      mount,
      theme,
      interactive,
      highlightOnHover,
      scrollHostOnSelect,
      focusHostOnActivate,
      enablePicker,
      markChanges,
      defaultShowFullNames,
      exclude: JSON.parse(excludeKey) as string[],
      styleNonce,
      onNodeSelect: handleNodeSelect,
      onAction: handleAction,
      onViewModeChange: handleViewModeChange,
    });
    instance.mount();
    instanceRef.current = instance;

    return () => {
      instance.unmount();
      instanceRef.current = null;
    };
    // `mode` / `styleNonce` / `defaultShowFullNames` are intentionally omitted
    // from deps (no react-hooks exhaustive-deps rule in this repo). `mode` is
    // applied via setViewMode (no remount); on remount from other deps the
    // new inspector starts on the view on screen (`viewModeRef`), which is
    // `mode` unless the user has picked another since. `styleNonce` is mount-only:
    // createInspector injects <style nonce> once into a reused shadow root (or
    // once into #sn-styles in light mount), so a remount on the same host
    // cannot change it. `defaultShowFullNames` is only where the panel starts:
    // after that the setting is the user's, which the inspector keeps for
    // this host across a remount.
  }, [
    rootEl,
    mount,
    hostEl,
    theme,
    interactive,
    highlightOnHover,
    scrollHostOnSelect,
    focusHostOnActivate,
    enablePicker,
    markChanges,
    excludeKey,
    handleNodeSelect,
    handleAction,
    handleViewModeChange,
  ]);

  // Cheap prop update — swap view mode without remounting.
  useEffect(() => {
    viewModeRef.current = mode;
    instanceRef.current?.setViewMode(mode);
  }, [mode]);

  // The host div is shared by both rendering paths.
  // In inline mode it IS the returned element.
  // In floating mode it lives inside the FloatingPanel content area.
  const hostDiv = (
    <div
      ref={setHostEl}
      className={floating ? undefined : className}
      style={floating ? { height: "100%", flex: 1, minHeight: 0 } : style}
    />
  );

  if (floating) {
    if (!portalReady) return null;
    // Portal to document.body ensures position:fixed is relative to the
    // viewport and can never be clipped by ancestor overflow/transform. A
    // `container` (an open modal dialog, say) takes its place, so the panel
    // escapes the inertness and aria-hiding the modal puts on the rest of the
    // page. A new target remounts the portal's content, so the host div is
    // new and the create effect above rebuilds the inspector on it.
    return createPortal(
      <FloatingPanel
        title={panelTitle}
        theme={theme}
        initialWidth={panelWidth}
        initialHeight={panelHeight}
        gap={panelGap}
      >
        {hostDiv}
      </FloatingPanel>,
      containerEl ?? document.body,
    );
  }

  return hostDiv;
}
