import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
} from "vitest";

// In-memory stand-in for the Storybook preview channel so we can drive the
// preview-side event handlers its `beforeAll` annotation registers. Created via
// vi.hoisted so it exists before the (hoisted) vi.mock factory references it.
const { channel, observerState, extractorState } = vi.hoisted(() => {
  const handlers = new Map<string, ((...args: unknown[]) => void)[]>();
  return {
    channel: {
      on: (event: string, cb: (...args: unknown[]) => void) => {
        const list = handlers.get(event) ?? [];
        list.push(cb);
        handlers.set(event, list);
      },
      off: (event: string, cb: (...args: unknown[]) => void) => {
        handlers.set(
          event,
          (handlers.get(event) ?? []).filter((listener) => listener !== cb),
        );
      },
      emit: (event: string, ...args: unknown[]) => {
        // A copy, so a listener that unsubscribes mid-emit can't skip another.
        for (const cb of [...(handlers.get(event) ?? [])]) cb(...args);
      },
      /** How many listeners `event` has. */
      count: (event: string) => handlers.get(event)?.length ?? 0,
    },
    observerState: {
      constructed: 0,
      started: 0,
      stopped: 0,
      /** The debounced callback the live observer was constructed with. */
      fire: null as ((change?: unknown) => void) | null,
      reset() {
        this.constructed = 0;
        this.started = 0;
        this.stopped = 0;
        // Drop the callback too, so a test that fires before REQUEST_TREE
        // drives nothing rather than passing vacuously against a stale one.
        this.fire = null;
      },
    },
    extractorState: {
      constructed: 0,
      refreshCalls: 0,
      /**
       * Accessible name the mock extractor reports for the root node. Tests
       * change it to simulate a mutation that actually altered the tree, and
       * leave it alone to simulate one that did not.
       */
      rootName: "",
      /** The mode the extractor was constructed with or last switched to. */
      mode: "",
      /** Rows the mock extractor reports under the root, by id. */
      rows: [] as string[],
      /** Which of them are of the page around the story (`rootRowScope`). */
      outside: [] as string[],
      /** The story root's id: "root", unless a test widens the read past it. */
      storyRootId: "root",
      reset() {
        this.constructed = 0;
        this.refreshCalls = 0;
        this.rootName = "";
        this.mode = "";
        this.rows = [];
        this.outside = [];
        this.storyRootId = "root";
      },
    },
  };
});

vi.mock("storybook/preview-api", () => ({
  addons: { getChannel: () => channel },
}));

vi.mock("@real-a11y-dev/core", async (importOriginal) => {
  // The real module under the mocks: `watchUserInput`, so what it hears is
  // what these tests dispatch, and what the timeline's recorder and its
  // serializer read (`preview-timeline.test.ts` tests those).
  const actual = await importOriginal<typeof import("@real-a11y-dev/core")>();
  class DomObserver {
    constructor(
      _root: Element,
      cb: (change?: unknown) => void,
      _debounce: number,
    ) {
      observerState.constructed += 1;
      observerState.fire = cb;
    }
    start() {
      observerState.started += 1;
    }
    stop() {
      observerState.stopped += 1;
    }
  }

  class LiveTreeExtractor {
    constructor(_root: Element, options: { mode: string }) {
      extractorState.constructed += 1;
      extractorState.mode = options.mode;
    }
    refresh() {
      extractorState.refreshCalls += 1;
      // A fresh object graph every call, exactly like the real extractor: the
      // payloads are only ever equal by VALUE, never by identity.
      const row = (id: string): [string, unknown] => [
        id,
        {
          id,
          a11y: { role: "button", name: id, states: {}, properties: {} },
          ui: {},
        },
      ];
      return {
        nodes: new Map<string, unknown>([
          ...extractorState.rows.map(row),
          [
            "root",
            {
              id: "root",
              a11y: {
                role: "generic",
                name: extractorState.rootName,
                description: "",
                states: {},
                properties: {},
              },
              ui: {
                expanded: false,
                highlighted: false,
                matchesFilter: false,
                selected: false,
              },
            },
          ],
        ]),
        rootId: "root",
      };
    }
    setMode(mode: string) {
      extractorState.mode = mode;
    }
  }

  class FocusManager {
    destroy() {}
    highlightElement() {}
    clearHighlight() {}
  }

  class ActionDispatcher {
    dispatch() {}
  }

  return {
    ...actual,
    DomObserver,
    LiveTreeExtractor,
    FocusManager,
    ActionDispatcher,
    getElementRefs: () => new WeakMap(),
    getNodeId: () => extractorState.storyRootId,
    rootRowScope: () => ({
      has: (id: string) => !extractorState.outside.includes(id),
      isRoot: (id: string) => id === "root",
    }),
  };
});

import type { TreeUpdatePayload } from "./constants.js";

let EVENTS: typeof import("./constants.js").EVENTS;
let preview: typeof import("./preview.js");
/** What importing the module, before any `beforeAll` ran, left on the channel. */
let onImport: { requestTreeListeners: number; readyEmitted: boolean };
/** The cleanup the module's `beforeAll` annotation returned. */
let cleanup: (() => void) | undefined;

beforeAll(async () => {
  ({ EVENTS } = await import("./constants.js"));
  let readyEmitted = false;
  channel.on(EVENTS.PREVIEW_READY, () => {
    readyEmitted = true;
  });
  preview = await import("./preview.js");
  onImport = {
    requestTreeListeners: channel.count(EVENTS.REQUEST_TREE),
    readyEmitted,
  };
  // What Storybook does once it has composed the project annotations.
  cleanup = preview.beforeAll();
});

beforeEach(() => {
  observerState.reset();
  extractorState.reset();
  // Ensure a clean stop between tests (panel closed).
  channel.emit(EVENTS.STOP_TREE);
  observerState.reset();
  extractorState.reset();
});

afterEach(() => {
  channel.emit(EVENTS.STOP_TREE);
});

describe("preview channel bootstrap", () => {
  it("does not throw when SET_MODE or REQUEST_TREE arrives before anything else", () => {
    expect(() => channel.emit(EVENTS.SET_MODE, "dom")).not.toThrow();
    expect(() => channel.emit(EVENTS.REQUEST_TREE)).not.toThrow();
  });

  it("does not start observing on storyRendered while the panel is closed", () => {
    channel.emit("storyRendered");
    expect(observerState.constructed).toBe(0);
    expect(extractorState.constructed).toBe(0);
  });

  it("starts observing on REQUEST_TREE and emits TREE_UPDATED once", () => {
    const updates: unknown[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) => updates.push(payload));

    channel.emit(EVENTS.REQUEST_TREE);

    expect(observerState.started).toBe(1);
    expect(extractorState.constructed).toBe(1);
    expect(updates).toHaveLength(1);
  });

  it("stops observing on STOP_TREE so a later storyRendered stays idle", () => {
    channel.emit(EVENTS.REQUEST_TREE);
    expect(observerState.started).toBe(1);

    channel.emit(EVENTS.STOP_TREE);
    expect(observerState.stopped).toBe(1);

    observerState.reset();
    extractorState.reset();
    channel.emit("storyRendered");
    expect(observerState.constructed).toBe(0);
    expect(extractorState.constructed).toBe(0);
  });

  it("restarts the observer on storyRendered while the panel is open", () => {
    channel.emit(EVENTS.REQUEST_TREE);
    const startedAfterRequest = observerState.started;

    channel.emit("storyRendered");
    // stop() then start() — a new observer is constructed and started.
    expect(observerState.stopped).toBeGreaterThanOrEqual(1);
    expect(observerState.started).toBeGreaterThan(startedAfterRequest);
  });

  it("restarts after a simulated preview reload when REQUEST_TREE is re-sent", () => {
    // Manager stays mounted across an iframe reload; the reloaded preview
    // module has panelWantsTree === false until REQUEST_TREE arrives again
    // (manager listens for PREVIEW_READY and re-emits REQUEST_TREE).
    channel.emit(EVENTS.REQUEST_TREE);
    expect(observerState.started).toBe(1);

    // Simulate iframe teardown without manager STOP_TREE (module state lost).
    channel.emit(EVENTS.STOP_TREE);
    observerState.reset();
    extractorState.reset();

    channel.emit("storyRendered");
    expect(observerState.constructed).toBe(0);

    channel.emit(EVENTS.REQUEST_TREE);
    expect(observerState.started).toBe(1);
    expect(extractorState.constructed).toBe(1);
  });

  it("does not double-publish when REQUEST_TREE arrives while already running", () => {
    const updates: unknown[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) => updates.push(payload));

    channel.emit(EVENTS.REQUEST_TREE);
    expect(updates).toHaveLength(1);

    channel.emit(EVENTS.REQUEST_TREE);
    expect(updates).toHaveLength(1);
    expect(observerState.started).toBe(1);
  });

  it("starts the extractor in the mode REQUEST_TREE carries", () => {
    // A reloaded preview starts over in "a11y"; the panel may be showing DOM.
    channel.emit(EVENTS.SET_MODE, "a11y");
    const updates: TreeUpdatePayload[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) =>
      updates.push(payload as TreeUpdatePayload),
    );

    channel.emit(EVENTS.REQUEST_TREE, "dom");

    expect(extractorState.mode).toBe("dom");
    expect(updates).toHaveLength(1);
    expect(updates[0]!.mode).toBe("dom");
  });

  it("does not re-publish for a REQUEST_TREE in the mode it is already in", () => {
    channel.emit(EVENTS.REQUEST_TREE, "dom");
    const updates: unknown[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) => updates.push(payload));

    channel.emit(EVENTS.REQUEST_TREE, "dom");

    expect(updates).toHaveLength(0);
    expect(observerState.started).toBe(1);
  });

  it("re-extracts in the mode a REQUEST_TREE carries while already running", () => {
    channel.emit(EVENTS.REQUEST_TREE, "a11y");
    const updates: TreeUpdatePayload[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) =>
      updates.push(payload as TreeUpdatePayload),
    );

    channel.emit(EVENTS.REQUEST_TREE, "dom");

    expect(observerState.started).toBe(1);
    expect(extractorState.mode).toBe("dom");
    expect(updates).toHaveLength(1);
    expect(updates[0]!.mode).toBe("dom");
  });
});

describe("preview: redundant tree publishes", () => {
  /** Drive the observer's debounced callback the way a DOM mutation would. */
  function mutate() {
    observerState.fire?.({ full: false });
  }

  it("does not re-emit TREE_UPDATED when the extracted tree is unchanged", () => {
    const updates: unknown[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) => updates.push(payload));

    channel.emit(EVENTS.REQUEST_TREE);
    expect(updates).toHaveLength(1);

    // Two mutations that extract to a byte-identical tree — an animation
    // frame rewriting inline `style`, a change inside an aria-hidden subtree.
    mutate();
    mutate();

    expect(updates).toHaveLength(1);
  });

  it("still re-extracts on every mutation so element refs stay fresh", () => {
    channel.emit(EVENTS.REQUEST_TREE);
    const afterStart = extractorState.refreshCalls;

    mutate();
    mutate();

    expect(extractorState.refreshCalls).toBe(afterStart + 2);
  });

  it("emits when the mutation actually changed the tree", () => {
    const updates: unknown[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) => updates.push(payload));

    channel.emit(EVENTS.REQUEST_TREE);
    expect(updates).toHaveLength(1);

    extractorState.rootName = "Saved";
    mutate();
    expect(updates).toHaveLength(2);

    // …and goes quiet again once it stops changing.
    mutate();
    expect(updates).toHaveLength(2);
  });

  it("emits on SET_MODE even when the tree bytes are identical", () => {
    // `currentMode` is module state that outlives a single test, so pin the
    // starting mode rather than assuming the default. This publishes nothing
    // (no extractor yet).
    channel.emit(EVENTS.SET_MODE, "a11y");

    const updates: TreeUpdatePayload[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) =>
      updates.push(payload as TreeUpdatePayload),
    );

    channel.emit(EVENTS.REQUEST_TREE);
    expect(updates).toHaveLength(1);

    channel.emit(EVENTS.SET_MODE, "dom");

    // The mock extractor returns the same nodes for either mode, but `mode`
    // is part of the payload — suppressing this would leave a listener
    // reading `payload.mode` on the mode the user just switched away from.
    expect(updates).toHaveLength(2);
    expect(updates[1]!.mode).toBe("dom");

    // Re-selecting the mode the panel is already in carries nothing new.
    channel.emit(EVENTS.SET_MODE, "dom");
    expect(updates).toHaveLength(2);
  });

  it("re-emits the first tree after a restart, unchanged or not", () => {
    const updates: unknown[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) => updates.push(payload));

    channel.emit(EVENTS.REQUEST_TREE);
    expect(updates).toHaveLength(1);

    // A story render tears the extractor down and stands a new one up. The
    // manager may have remounted with no tree at all, so the first publish
    // after a restart must never be suppressed as a duplicate.
    channel.emit("storyRendered");

    expect(updates).toHaveLength(2);
  });
});

describe("preview: the beforeAll annotation", () => {
  it("leaves the channel alone on import, so only a composed annotation wires it", () => {
    // A CSF Next preview composes only the addons it names. Code that ran on
    // import would run whether or not Storybook composed it, and twice when it
    // is both imported by `main.ts` and named in `definePreview`.
    expect(onImport).toEqual({ requestTreeListeners: 0, readyEmitted: false });
  });

  it("hands back a cleanup that unsubscribes and stops the observer", () => {
    channel.emit(EVENTS.REQUEST_TREE);
    expect(observerState.started).toBe(1);

    cleanup!();
    try {
      expect(observerState.stopped).toBe(1);
      expect(channel.count(EVENTS.REQUEST_TREE)).toBe(0);

      observerState.reset();
      channel.emit(EVENTS.REQUEST_TREE);
      channel.emit("storyRendered");
      expect(observerState.constructed).toBe(0);
    } finally {
      cleanup = preview.beforeAll();
    }
  });

  it("re-wires once after a hot reload, without doubling the listeners", () => {
    const ready = vi.fn();
    channel.on(EVENTS.PREVIEW_READY, ready);

    // Storybook runs the previous cleanup, then the reloaded `beforeAll`.
    cleanup!();
    cleanup = preview.beforeAll();

    // The announcement is what makes an open panel re-send REQUEST_TREE.
    expect(ready).toHaveBeenCalledTimes(1);
    expect(channel.count(EVENTS.REQUEST_TREE)).toBe(1);

    const updates: unknown[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) => updates.push(payload));
    channel.emit(EVENTS.REQUEST_TREE);
    expect(observerState.started).toBe(1);
    expect(updates).toHaveLength(1);
  });

  it("does nothing outside a DOM, and leaves a later beforeAll free to wire", () => {
    // Portable stories under a Node test environment compose it too.
    cleanup!();
    vi.stubGlobal("document", undefined);
    try {
      expect(preview.beforeAll()).toBeUndefined();
      expect(channel.count(EVENTS.REQUEST_TREE)).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      cleanup = preview.beforeAll();
    }
    expect(cleanup).toBeTypeOf("function");
    expect(channel.count(EVENTS.REQUEST_TREE)).toBe(1);
  });

  it("forgets an open panel on cleanup, so it waits for the next REQUEST_TREE", () => {
    channel.emit(EVENTS.REQUEST_TREE);

    cleanup!();
    cleanup = preview.beforeAll();
    observerState.reset();
    extractorState.reset();

    channel.emit("storyRendered");
    expect(observerState.constructed).toBe(0);
  });
});

describe("preview: what the panel's change marks need", () => {
  it("says which rows are the story's", () => {
    // A read widened to the page for a toast brings the page's header.
    extractorState.rows = ["story", "header", "toast"];
    extractorState.storyRootId = "story";
    extractorState.outside = ["header", "root"];
    const updates: TreeUpdatePayload[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) =>
      updates.push(payload as TreeUpdatePayload),
    );
    channel.emit(EVENTS.REQUEST_TREE);
    expect(updates[0]!.storyRows).toEqual({
      rootId: "story",
      outside: ["header", "root"],
    });
  });

  it("says whether the story had rendered when the tree was read", () => {
    const rendered: unknown[] = [];
    channel.on(EVENTS.TREE_UPDATED, (payload) =>
      rendered.push((payload as TreeUpdatePayload).storyRendered),
    );
    vi.useFakeTimers();
    try {
      channel.emit(EVENTS.REQUEST_TREE);
      channel.emit("storyChanged");
      // The story on its way in, read before it first renders…
      vi.advanceTimersByTime(50);
      // …and once it has.
      channel.emit("storyRendered");
      expect(rendered.slice(-2)).toEqual([false, true]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells the panel what the user does on the story, while it is open", () => {
    const inputs: unknown[] = [];
    channel.on(EVENTS.USER_INPUT, (input) => inputs.push(input));
    const button = document.body.appendChild(document.createElement("button"));
    const user = () => {
      button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      button.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Shift", bubbles: true }),
      );
      button.click();
    };
    try {
      user();
      expect(inputs).toEqual([]);

      channel.emit(EVENTS.REQUEST_TREE);
      user();
      // A modifier key on its own does nothing.
      expect(inputs).toEqual(["act", "click"]);

      channel.emit(EVENTS.STOP_TREE);
      user();
      expect(inputs).toEqual(["act", "click"]);
    } finally {
      button.remove();
    }
  });
});
