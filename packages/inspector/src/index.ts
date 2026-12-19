import {
  exclusionOf,
  extractDomTree,
  extractA11yTree,
  PANEL_HOST_ATTRIBUTE,
  type SemanticNode,
  type TreeViewMode,
  type ActionRequest,
  type ActionResult,
  type ExtractionResult,
  type SemanticNavigatorConfig,
} from "@real-a11y-dev/core";
import { TreeView } from "@real-a11y-dev/semantic-navigator-ui";
import { render, h } from "preact";

import { fullNamesChoice, rememberShowFullNames } from "./full-names-choice.js";

declare const __SN_STYLES__: string;

/**
 * The bundled stylesheet, referenced exactly once.
 *
 * `__SN_STYLES__` is an esbuild `define`, so every occurrence of the
 * identifier is replaced with the **entire stylesheet literal** at build
 * time. Reading it directly from both injection sites (shadow root and light
 * DOM) shipped two full copies — ~33 kB of duplicated CSS in the bundle, and
 * gzip could not fold them together because the copies sit further apart than
 * its window. Binding it here keeps the define at one site; the two injection
 * paths read this constant instead.
 */
const SN_STYLES: string = __SN_STYLES__;

// Re-export core types for convenience
export type {
  SemanticNode,
  TreeViewMode,
  ActionRequest,
  ActionResult,
  SemanticNavigatorConfig,
};

/** Public handle returned by `createInspector`. */
export interface InspectorInstance {
  /** Mount the tree view into the container (no-op if already mounted). */
  mount(): void;
  /** Unmount and clean up; safe to call more than once. */
  unmount(): void;
  /** Alias for `unmount()` — retained for backwards compatibility. */
  destroy(): void;
  /** Switch the panel to the DOM, A11Y or TAB view. */
  setViewMode(mode: TreeViewMode): void;
  /**
   * The view the panel shows: the last one the user picked in its toolbar,
   * or set through `setViewMode()`, whichever came later.
   */
  getViewMode(): TreeViewMode;
  /** Swap the observed root element without tearing down the instance. */
  setRoot(root: Element): void;
  /** Force a fresh extraction of the current root (e.g. after a test mutation). */
  refresh(): void;
  /**
   * Extract the tree of the view on screen again, without rendering: the DOM
   * view's tree in DOM, the A11Y view's in A11Y and TAB (the TAB view lists
   * its stops beside that tree). Useful from tests, or from a host app that
   * wants the tree data alongside the UI.
   */
  getTree(): ExtractionResult;
}

/** `config.exclude` as a list of its own, or a refusal of what is not one. */
function excludeList(exclude: unknown): string[] {
  if (exclude === undefined) return [];
  if (Array.isArray(exclude) && exclude.every((s) => typeof s === "string")) {
    return [...(exclude as string[])];
  }
  throw new TypeError(
    "createInspector: exclude must be an array of CSS selectors.",
  );
}

/**
 * Create a Semantic Navigator instance.
 *
 * By default the tree view is mounted inside a ShadowRoot so the host app's
 * CSS cannot leak in and the SN styles cannot leak out. Host-app side effects
 * — highlight overlay, scroll, focus — are opt-in; pass the corresponding
 * flags in the config when you want them.
 *
 * @example
 * ```ts
 * const nav = createInspector({
 *   root: document.getElementById("app")!,
 *   container: document.getElementById("tree-panel")!,
 *   viewMode: "a11y",
 * });
 * nav.mount();
 * ```
 */
export function createInspector(
  config: SemanticNavigatorConfig,
): InspectorInstance {
  const {
    container,
    viewMode = "a11y",
    interactive = true,
    theme = "auto",
    mount: mountMode = "shadow",
    highlightOnHover = false,
    scrollHostOnSelect = false,
    focusHostOnActivate = false,
    enablePicker = false,
    markChanges = true,
    defaultShowFullNames = false,
    styleNonce,
    onNodeSelect,
    onAction,
    onViewModeChange,
  } = config;

  // Held as it was given: a caller's array changed later changes nothing
  // here. And refused now, where the caller can catch it, rather than when
  // the panel first reads the page.
  const exclude = excludeList(config.exclude);
  exclusionOf(config.root, exclude);

  let currentRoot = config.root;
  // The view on screen: set by `setViewMode()` and by the user's pick in the
  // toolbar, whichever came later. Per instance: two panels on one page may
  // show different views. It seeds the panel on every render, so `setRoot()`
  // and a later `mount()` keep it.
  let currentViewMode = viewMode;
  let mounted = false;
  // Whether mount() put the panel marker on the container. One already there
  // is another panel's, or the host's, and unmount() leaves it in place.
  let ownsMarker = false;
  let renderTarget: Element | ShadowRoot | null = null;
  let renderHost: HTMLElement | null = null;
  // Bumped by `setRoot()`: a new root remounts the panel, which shares
  // nothing with the old one's.
  let rootKey = 0;
  // Bumped by `refresh()`: the panel reads the tree again where it stands,
  // and marks what changed.
  let refreshKey = 0;

  function ensureRenderTarget(): Element | ShadowRoot {
    if (renderTarget) return renderTarget;

    if (mountMode === "shadow") {
      // Reuse an existing shadow root when available (e.g. React 18 StrictMode
      // runs effects twice: mount → cleanup → mount on the same container
      // element, and `attachShadow` throws if a root is already attached).
      const existingShadow = container.shadowRoot;
      const shadow =
        existingShadow ??
        (container.attachShadow
          ? container.attachShadow({ mode: "open" })
          : null);

      if (!shadow) {
        // Environment without shadow DOM support — fall back to light DOM.
        renderTarget = container;
      } else {
        if (!existingShadow) {
          // Fresh shadow root — inject styles once.
          const style = document.createElement("style");
          if (styleNonce) style.setAttribute("nonce", styleNonce);
          style.textContent = SN_STYLES;
          shadow.appendChild(style);
        }

        // Reuse the existing host div, or create one if this is the first mount.
        // Preact needs a real Element (not the ShadowRoot) as its mount point.
        const existingHost =
          shadow.querySelector<HTMLElement>(".sn-shadow-host");
        const host = existingHost ?? document.createElement("div");
        if (!existingHost) {
          host.className = "sn-shadow-host";
          // height:100% lets .sn-root resolve its own height:100% against the
          // shadow host element's computed size (set by the caller via flex/grid).
          // Without this the tree grows to fit content and never scrolls.
          host.style.cssText =
            "height:100%;display:flex;flex-direction:column;";
          shadow.appendChild(host);
        }
        renderHost = host;
        renderTarget = shadow;
      }
    } else {
      // Light DOM: inject the style into document.head once.
      if (!document.getElementById("sn-styles")) {
        const style = document.createElement("style");
        style.id = "sn-styles";
        if (styleNonce) style.setAttribute("nonce", styleNonce);
        style.textContent = SN_STYLES;
        document.head.appendChild(style);
      }
      renderTarget = container;
    }

    return renderTarget;
  }

  function pickViewMode(mode: TreeViewMode) {
    currentViewMode = mode;
    // Hand the pick back as `initialViewMode`, so the next `setViewMode()`
    // is a change the panel sees, whatever the API set before.
    renderTree();
    onViewModeChange?.(mode);
  }

  function renderTree() {
    if (!mounted) return;
    const target = ensureRenderTarget();
    // When rendering into a shadow root we use the inner host div so Preact's
    // reconciler has a stable Element parent.
    const mountPoint: Element = renderHost ?? (target as Element);

    render(
      h(TreeView, {
        // Re-keying remounts the inner TreeView when the root changes;
        // `refreshKey` has it read the tree again without remounting.
        key: `${currentRoot.tagName}-${rootKey}`,
        refreshKey,
        root: currentRoot,
        exclude,
        initialViewMode: currentViewMode,
        interactive,
        theme,
        highlightOnHover,
        scrollHostOnSelect,
        focusHostOnActivate,
        enablePicker,
        markChanges,
        // The page's choice once the user has made one, in this panel or
        // another: every open panel shows it.
        showFullNames: fullNamesChoice().on ?? defaultShowFullNames,
        onShowFullNamesChange: rememberShowFullNames,
        onViewModeChange: pickViewMode,
        onNodeSelect,
        onAction,
      }),
      mountPoint,
    );
    // Rendered, so one of the page's open panels, which all show the user's
    // choice. One that can't render (a container that can't host a shadow
    // root, say) stays out, rather than throw again on every choice.
    fullNamesChoice().panels.add(renderTree);
  }

  const instance: InspectorInstance = {
    mount() {
      if (mounted) return;
      mounted = true;
      try {
        // Keep the panel out of the tree it shows: extraction walks open
        // shadow roots now, and this container hosts one. Through
        // Element.prototype, as the extractor reads it: a <form> container's
        // controls shadow its methods (`<input name="setAttribute">`).
        ownsMarker = !Element.prototype.hasAttribute.call(
          container,
          PANEL_HOST_ATTRIBUTE,
        );
        if (ownsMarker) {
          Element.prototype.setAttribute.call(
            container,
            PANEL_HOST_ATTRIBUTE,
            "",
          );
        }
        renderTree();
      } catch (error) {
        // A container that can't take the panel (a <form> can't host a shadow
        // root) mustn't stay marked as one, or every other tree on the page
        // leaves it out, nor this instance read as mounted, which turns the
        // next mount() into a no-op. unmount() also tears down whatever the
        // render got through. A shadow root it did attach stays: none can be
        // removed, and the next mount() reuses it.
        instance.unmount();
        throw error;
      }
    },

    unmount() {
      if (!mounted) return;
      mounted = false;
      fullNamesChoice().panels.delete(renderTree);
      const mountPoint = renderHost ?? (renderTarget as Element | null);
      if (mountPoint) render(null, mountPoint);
      if (ownsMarker) {
        Element.prototype.removeAttribute.call(container, PANEL_HOST_ATTRIBUTE);
      }
      ownsMarker = false;
      // Drop references so the next mount() rebuilds cleanly.
      renderHost = null;
      renderTarget = null;
    },

    destroy() {
      instance.unmount();
    },

    setViewMode(mode: TreeViewMode) {
      currentViewMode = mode;
      renderTree();
    },

    getViewMode() {
      return currentViewMode;
    },

    setRoot(root: Element) {
      currentRoot = root;
      rootKey++;
      renderTree();
    },

    refresh() {
      refreshKey++;
      renderTree();
    },

    getTree() {
      return currentViewMode === "dom"
        ? extractDomTree(currentRoot, { exclude })
        : extractA11yTree(currentRoot, { exclude });
    },
  };

  return instance;
}
