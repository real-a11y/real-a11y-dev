import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
} from "vitest";

import { EVENTS, PANEL_ID, TIMELINE_PANEL_ID } from "./constants.js";

// In-memory stand-ins for the manager channel, the panels Storybook registers,
// the manager's addon state, and the ResizeObserver the panel reads its own
// visibility from. Created via vi.hoisted so they exist before the (hoisted)
// vi.mock factories run.
const sb = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;
  const listeners = new Map<string, Set<Listener>>();
  return {
    /** Every event put on the channel, from either side, in order. */
    emitted: [] as { event: string; args: unknown[] }[],
    /** Panels registered through `addons.add`, by id. */
    panels: new Map<
      string,
      { render: (props: { active?: boolean }) => React.ReactElement | null }
    >(),
    /**
     * What `useAddonState` keeps in the manager's store, by id. It outlives
     * every panel, so a panel mounted afresh reads back what the last one set.
     */
    addonState: new Map<string, unknown>(),
    /** The current story's parameters, by key (`useParameter`). */
    parameters: new Map<string, unknown>(),
    channel: {
      on(event: string, cb: Listener) {
        const set = listeners.get(event) ?? new Set();
        set.add(cb);
        listeners.set(event, set);
      },
      off(event: string, cb: Listener) {
        listeners.get(event)?.delete(cb);
      },
      emit(event: string, ...args: unknown[]) {
        sb.emitted.push({ event, args });
        for (const cb of listeners.get(event) ?? []) cb(...args);
      },
    },
  };
});

vi.mock("storybook/manager-api", () => ({
  addons: {
    register: (_id: string, cb: () => void) => cb(),
    add: (
      id: string,
      config: {
        render: (props: { active?: boolean }) => React.ReactElement | null;
      },
    ) => sb.panels.set(id, config),
    getChannel: () => sb.channel,
  },
  types: { PANEL: "panel" },
  useAddonState<S>(id: string, initial: S) {
    const [state, setState] = React.useState<S>(() =>
      sb.addonState.has(id) ? (sb.addonState.get(id) as S) : initial,
    );
    // Stable, like Storybook's own setter.
    const set = React.useCallback(
      (next: S) => {
        sb.addonState.set(id, next);
        setState(next);
      },
      [id],
    );
    return [state, set] as const;
  },
  useParameter<S>(key: string, initial: S) {
    return sb.parameters.has(key) ? (sb.parameters.get(key) as S) : initial;
  },
}));

// The real tree is a Preact app (`story-tree.test.ts` renders it); what these
// tests are about is when the panel asks for a tree, in which mode, and which
// updates it hands the tree to compare, so it only records its props.
const ui = vi.hoisted(() => ({
  props: null as null | {
    read: { payload: unknown; tree: unknown; generation: number };
    markChanges: boolean;
    viewMode: string;
    onViewModeChange: (mode: string) => void;
    defaultShowFullNames?: boolean;
    onShowFullNamesChange?: (showFullNames: boolean) => void;
  },
  preserveExpandedState: vi.fn(),
}));

vi.mock("./story-tree.js", () => ({
  StoryTree: (props: NonNullable<typeof ui.props>) => {
    ui.props = props;
    return null;
  },
}));

vi.mock("@real-a11y-dev/semantic-navigator-ui", () => ({
  preserveExpandedState: ui.preserveExpandedState,
}));

/** Live fake ResizeObservers; `resize()` reports a new box to each of them. */
const observers = new Set<{ cb: ResizeObserverCallback }>();

class FakeResizeObserver {
  constructor(public cb: ResizeObserverCallback) {}
  observe() {
    observers.add(this);
  }
  unobserve() {}
  disconnect() {
    observers.delete(this);
  }
}

/** Storybook laying the panel out at `width` × `height` (0 when it hides it). */
async function resize(width: number, height: number) {
  await act(async () => {
    for (const o of [...observers]) {
      o.cb(
        [{ contentRect: { width, height } } as ResizeObserverEntry],
        o as unknown as ResizeObserver,
      );
    }
  });
}

/** A minimal TREE_UPDATED payload, as the preview would send it. */
function treeUpdate(mode = "a11y") {
  return {
    tree: {
      nodes: [["n1", { id: "n1", a11y: { role: "button", name: "Go" } }]],
      rootId: "n1",
    },
    mode,
    extractedAt: 0,
  };
}

/** The manager → preview requests on the channel since the last `clear()`. */
function requests() {
  const short = (event: string) => event.split("/").pop();
  return sb.emitted
    .filter(({ event }) =>
      [EVENTS.SET_MODE, EVENTS.REQUEST_TREE, EVENTS.STOP_TREE].includes(
        event as never,
      ),
    )
    .map(({ event, args }) =>
      args[0] === undefined
        ? short(event)
        : `${short(event)}:${String(args[0])}`,
    );
}

function clear() {
  sb.emitted.length = 0;
}

let host: HTMLDivElement;
let root: Root;

/** Renders the registered panel the way Storybook does. */
async function renderPanel(active = true) {
  const panel = sb.panels.get(PANEL_ID);
  if (!panel) throw new Error("panel not registered");
  await act(async () => {
    root.render(panel.render({ active }));
  });
}

async function fromPreview(event: string, payload?: unknown) {
  await act(async () => sb.channel.emit(event, payload));
}

/** The panel's own container, if it is mounted. */
function container(): HTMLElement | null {
  return host.querySelector("div");
}

beforeAll(async () => {
  await import("./manager.js");
});

beforeEach(() => {
  sb.emitted.length = 0;
  // A fresh manager per test: the store would otherwise carry one test's mode
  // into the next.
  sb.addonState.clear();
  sb.parameters.clear();
  observers.clear();
  ui.props = null;
  ui.preserveExpandedState.mockClear();
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__SN_STYLES__", "");
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("registration", () => {
  // `timeline-panel.test.tsx` tests what the second panel shows.
  it("registers the tree panel and the Semantic Timeline panel", () => {
    expect([...sb.panels.keys()]).toEqual([PANEL_ID, TIMELINE_PANEL_ID]);
  });
});

describe("panel visibility", () => {
  // Storybook 10.1+ renders every addon panel at once with `active: true` and
  // `display: none` on the unselected ones, so visibility is the box's area.
  it("asks for a tree only while the panel has an area", async () => {
    await renderPanel(true);
    expect(container()).not.toBeNull();
    expect(requests()).toEqual([]);

    await resize(600, 300);
    expect(requests()).toEqual(["request-tree:a11y"]);

    clear();
    await resize(0, 0);
    expect(requests()).toEqual(["stop-tree"]);

    // Storybook 9 collapses a bottom panel to zero height at full width.
    clear();
    await resize(1100, 0);
    expect(requests()).toEqual([]);

    await resize(600, 300);
    expect(requests()).toEqual(["request-tree:a11y"]);
  });

  it("keeps its tree and expansion while hidden", async () => {
    await renderPanel(true);
    await resize(600, 300);
    await fromPreview(EVENTS.TREE_UPDATED, treeUpdate());
    const first = ui.props!.read.tree;

    await resize(0, 0);
    await resize(600, 300);
    // Still mounted, so still showing the last tree until the fresh one lands…
    expect(ui.props!.read.tree).toBe(first);

    await fromPreview(EVENTS.TREE_UPDATED, treeUpdate());
    // …which inherits the rows collapsed in it.
    expect(ui.preserveExpandedState).toHaveBeenLastCalledWith(
      first,
      ui.props!.read.tree,
    );
  });

  it("leaves a reloaded preview idle while hidden", async () => {
    await renderPanel(true);
    await resize(600, 300);
    await resize(0, 0);
    clear();
    await fromPreview(EVENTS.PREVIEW_READY);
    expect(requests()).toEqual([]);
  });

  // Storybook 9 unmounts an unselected panel instead.
  it("stops when Storybook unmounts it", async () => {
    await renderPanel(true);
    await resize(600, 300);
    clear();
    await renderPanel(false);
    expect(requests()).toEqual(["stop-tree"]);
  });

  it("renders nothing for an inactive panel", async () => {
    await renderPanel(false);
    expect(container()).toBeNull();
    expect(requests()).toEqual([]);
  });

  it("fills its tab panel in flow rather than over the tab bar", async () => {
    await renderPanel(true);
    const style = container()!.style;
    expect(style.position).toBe("relative");
    expect(style.height).toBe("100%");
  });
});

describe("Show full names", () => {
  // Storybook unmounts the panel on a docs page (Storybook 9 behind another
  // addon tab as well), so a choice only the panel held would start over.
  it("keeps the choice when Storybook mounts the panel again", async () => {
    await renderPanel(true);
    await resize(600, 300);
    await fromPreview(EVENTS.TREE_UPDATED, treeUpdate());
    expect(ui.props!.defaultShowFullNames).toBe(false);

    await act(async () => ui.props!.onShowFullNamesChange!(true));

    await renderPanel(false);
    ui.props = null;
    await renderPanel(true);
    await resize(600, 300);
    await fromPreview(EVENTS.TREE_UPDATED, treeUpdate());
    expect(ui.props!.defaultShowFullNames).toBe(true);
  });
});

describe("change marks", () => {
  /** The generation of each update handed to the tree, in order. */
  const generations: number[] = [];
  async function update(mode = "a11y") {
    await fromPreview(EVENTS.TREE_UPDATED, treeUpdate(mode));
    generations.push(ui.props!.read.generation);
  }
  /** Whether each update starts a run of its own: the first always does. */
  const freshness = () =>
    generations.map((g, i) => i === 0 || g !== generations[i - 1]);

  beforeEach(() => {
    generations.length = 0;
  });

  it("compares each update with the one before it", async () => {
    await renderPanel(true);
    await resize(600, 300);
    await update();
    await update();
    await update();
    expect(freshness()).toEqual([true, false, false]);
  });

  // Nothing the story did while the panel was hidden was heard.
  it("starts over when the panel is shown again", async () => {
    await renderPanel(true);
    await resize(600, 300);
    await update();
    await resize(0, 0);
    await resize(600, 300);
    await update();
    expect(freshness()).toEqual([true, true]);
  });

  // Another story's elements share no ids with this one's.
  it("starts over at another story", async () => {
    await renderPanel(true);
    await resize(600, 300);
    await update();
    await fromPreview("storyChanged", "button--secondary");
    await update();
    await update();
    expect(freshness()).toEqual([true, true, false]);
  });

  // A reloaded preview names its elements afresh, from the same ids.
  it("starts over when the preview reloads", async () => {
    await renderPanel(true);
    await resize(600, 300);
    await update();
    await fromPreview(EVENTS.PREVIEW_READY);
    await update();
    expect(freshness()).toEqual([true, true]);
    // Nor are the rows opened in the old tree carried by id to the new one.
    expect(ui.preserveExpandedState).toHaveBeenCalledTimes(0);
  });

  // React renders updates that come at once as one, which only the last
  // reaches the tree of.
  it("keeps a new run when React renders two of its updates as one", async () => {
    await renderPanel(true);
    await resize(600, 300);
    await update();
    await act(async () => {
      sb.channel.emit("storyChanged", "button--secondary");
      sb.channel.emit(EVENTS.TREE_UPDATED, treeUpdate());
      sb.channel.emit(EVENTS.TREE_UPDATED, treeUpdate());
    });
    generations.push(ui.props!.read.generation);
    expect(freshness()).toEqual([true, true]);
  });

  it("marks changes unless the story's parameters turn them off", async () => {
    await renderPanel(true);
    await resize(600, 300);
    await update();
    expect(ui.props!.markChanges).toBe(true);

    sb.parameters.set("realA11y", { markChanges: false });
    await renderPanel(true);
    expect(ui.props!.markChanges).toBe(false);
  });
});

describe("extraction mode", () => {
  async function openWithTree() {
    await renderPanel(true);
    await resize(600, 300);
    await fromPreview(EVENTS.TREE_UPDATED, treeUpdate());
    expect(ui.props?.viewMode).toBe("a11y");
  }

  it("asks for the tree in the mode the panel is showing", async () => {
    await openWithTree();
    clear();
    await act(async () => ui.props!.onViewModeChange("dom"));
    expect(requests()).toEqual(["set-mode:dom"]);

    clear();
    await resize(0, 0);
    await resize(600, 300);
    expect(requests()).toEqual(["stop-tree", "request-tree:dom"]);
    expect(ui.props?.viewMode).toBe("dom");
  });

  it("keeps the tab view on the extraction it was showing", async () => {
    await openWithTree();
    await act(async () => ui.props!.onViewModeChange("dom"));
    clear();
    await act(async () => ui.props!.onViewModeChange("tab"));
    // "tab" is a client-side view of the current tree: nothing to re-extract.
    expect(requests()).toEqual([]);

    await resize(0, 0);
    await resize(600, 300);
    expect(requests()).toEqual(["stop-tree", "request-tree:dom"]);
    expect(ui.props?.viewMode).toBe("tab");
  });

  it("reads the DOM tree for the tab view, and the picked mode again after it", async () => {
    await openWithTree();
    clear();
    // The a11y tree has dropped a focusable control inside aria-hidden.
    await act(async () => ui.props!.onViewModeChange("tab"));
    expect(requests()).toEqual(["set-mode:dom"]);
    clear();
    await act(async () => ui.props!.onViewModeChange("a11y"));
    expect(requests()).toEqual(["set-mode:a11y"]);
  });

  it("re-requests in its mode when a reloaded preview announces itself", async () => {
    await openWithTree();
    await act(async () => ui.props!.onViewModeChange("dom"));
    clear();
    // A canvas reload re-runs the preview module, whose mode starts at "a11y".
    await fromPreview(EVENTS.PREVIEW_READY);
    expect(requests()).toEqual(["request-tree:dom"]);
  });

  /** Storybook unmounting the panel and mounting a new one, then showing it. */
  async function remount() {
    await renderPanel(false);
    // The props the old panel last rendered with must not pass for the new one's.
    ui.props = null;
    clear();
    await renderPanel(true);
    await resize(600, 300);
  }

  // Storybook unmounts the panel on a docs page, and Storybook 9 behind another
  // addon tab as well, so the panel mounted on the way back has to read its
  // mode from the manager's store.
  it("comes back in its mode when Storybook mounts it afresh", async () => {
    await openWithTree();
    await act(async () => ui.props!.onViewModeChange("dom"));
    await remount();
    // The first request already carries it: the preview would otherwise
    // extract an A11Y tree under the DOM toggle.
    expect(requests()).toEqual(["request-tree:dom"]);

    await fromPreview(EVENTS.TREE_UPDATED, treeUpdate("dom"));
    expect(ui.props?.viewMode).toBe("dom");
  });

  it("comes back on the tab view over the extraction it was showing", async () => {
    await openWithTree();
    await act(async () => ui.props!.onViewModeChange("dom"));
    await act(async () => ui.props!.onViewModeChange("tab"));
    await remount();
    expect(requests()).toEqual(["request-tree:dom"]);

    await fromPreview(EVENTS.TREE_UPDATED, treeUpdate("dom"));
    expect(ui.props?.viewMode).toBe("tab");
  });
});
