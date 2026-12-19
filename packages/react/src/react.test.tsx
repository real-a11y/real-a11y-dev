import { realmSingleton } from "@real-a11y-dev/core";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { describe, it, expect, afterEach } from "vitest";

import { useTargetElement } from "./useSemanticTree.js";

import {
  SemanticNavigator,
  useSemanticTree,
  useActiveModal,
  type SemanticTreeTarget,
} from "./index.js";

afterEach(() => {
  cleanup();
  // The user's Show full names choice holds for the page (the inspector's
  // `fullNamesChoice`), so a test that makes one must not hand it to the next.
  delete realmSingleton<{ on?: boolean; panels: Set<() => void> }>(
    "inspector.full-names-choice",
    "full-names-choice@1",
    () => ({ panels: new Set() }),
  ).on;
});

// Wait on the condition, never on a fixed sleep. The panel's tree renders only
// after Preact's deferred effect chain (next frame, or its 35ms fallback
// timer), and the hooks re-extract on a 300ms debounce — so a sleep sized to
// an idle machine loses the race under a loaded `pnpm verify`. Generous on
// purpose: `waitFor` returns as soon as the condition holds.
const WAIT = { timeout: 3000 };

/**
 * Polls the navigator's shadow root until `selector` matches, and returns the
 * match. Until the tree has been extracted the panel shows only an
 * "Extracting tree…" placeholder, so nothing inside the toolbar exists yet.
 */
function findInPanel(host: Element, selector: string): Promise<Element> {
  return waitFor(() => {
    const el = host.shadowRoot?.querySelector(selector) ?? null;
    expect(el).not.toBeNull();
    return el!;
  }, WAIT);
}

/**
 * The `index`th div in `container`, failing the test if it never rendered.
 * The app's own root is the first; each navigator's host follows it.
 */
function divAt(container: ParentNode, index: number): HTMLDivElement {
  const div = container.querySelectorAll("div")[index];
  if (!div) throw new Error(`expected a div at index ${index}`);
  return div;
}

function Harness({
  html,
  child,
}: {
  html: string;
  child?: (ref: React.RefObject<HTMLDivElement | null>) => React.ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <div
        ref={rootRef}
        data-testid="page-root"
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {child?.(rootRef)}
    </>
  );
}

describe("<SemanticNavigator />", () => {
  it("mounts and attaches a shadow root to its host div", async () => {
    function App() {
      const rootRef = useRef<HTMLDivElement>(null);
      return (
        <>
          <div ref={rootRef}>
            <button>Go</button>
          </div>
          {/* Pass the ref object directly — the component reads .current after commit */}
          <SemanticNavigator root={rootRef} />
        </>
      );
    }
    const { container } = render(<App />);
    // The host div is the second div in the container; `divAt` fails the
    // test if it isn't there.
    const host = divAt(container, 1);
    // Shadow DOM should be attached (mode: "shadow" is the default).
    await waitFor(() => expect(host.shadowRoot).not.toBeNull(), WAIT);
  });

  it("renders the picker toolbar button only when enablePicker is true", async () => {
    function App({ enablePicker }: { enablePicker: boolean }) {
      const rootRef = useRef<HTMLDivElement>(null);
      return (
        <>
          <div ref={rootRef}>
            <button>Go</button>
          </div>
          <SemanticNavigator root={rootRef} enablePicker={enablePicker} />
        </>
      );
    }

    // enablePicker={false} (default) → no picker button. Wait for the toolbar
    // first: before it renders the button is absent whatever the prop says.
    const off = render(<App enablePicker={false} />);
    const offHost = divAt(off.container, 1);
    const offToolbar = await findInPanel(offHost, ".sn-toolbar");
    expect(offToolbar.querySelector(".sn-pick-btn")).toBeNull();
    off.unmount();

    // enablePicker={true} → picker button rendered with aria-pressed="false"
    const on = render(<App enablePicker={true} />);
    const onHost = divAt(on.container, 1);
    const pickBtn = await findInPanel(onHost, ".sn-pick-btn");
    expect(pickBtn.getAttribute("aria-pressed")).toBe("false");
    expect(pickBtn.getAttribute("aria-label")).toBe("Pick element in page");
  });

  it("starts the tree with full names only when defaultShowFullNames is set", async () => {
    function App({ defaultShowFullNames }: { defaultShowFullNames?: boolean }) {
      const rootRef = useRef<HTMLDivElement>(null);
      return (
        <>
          <div ref={rootRef}>
            <a href="#a">A link whose name runs well past the panel's edge</a>
          </div>
          <SemanticNavigator
            root={rootRef}
            defaultShowFullNames={defaultShowFullNames}
          />
        </>
      );
    }

    // By default a long name ends in an ellipsis: no full-names class.
    const off = render(<App />);
    const offTree = await findInPanel(divAt(off.container, 1), '[role="tree"]');
    expect(offTree.classList.contains("sn-tree--full-names")).toBe(false);
    off.unmount();

    const on = render(<App defaultShowFullNames />);
    const onTree = await findInPanel(divAt(on.container, 1), '[role="tree"]');
    expect(onTree.classList.contains("sn-tree--full-names")).toBe(true);
  });

  it("marks changes unless markChanges is false", async () => {
    function App({ markChanges }: { markChanges?: boolean }) {
      const rootRef = useRef<HTMLDivElement>(null);
      return (
        <>
          <div ref={rootRef}>
            <button>Go</button>
          </div>
          <SemanticNavigator root={rootRef} markChanges={markChanges} />
        </>
      );
    }

    // The tree offers the change keys only while it marks changes.
    const on = render(<App />);
    const onTree = await findInPanel(divAt(on.container, 1), '[role="tree"]');
    expect(onTree.getAttribute("aria-keyshortcuts")).toContain("Alt+N");
    on.unmount();

    const off = render(<App markChanges={false} />);
    const offTree = await findInPanel(divAt(off.container, 1), '[role="tree"]');
    expect(offTree.getAttribute("aria-keyshortcuts")).not.toContain("Alt+N");
  });

  it("keeps the user's Show full names through a remount, its own included", async () => {
    function App({
      theme,
      shown = true,
    }: {
      theme: "light" | "dark";
      shown?: boolean;
    }) {
      const rootRef = useRef<HTMLDivElement>(null);
      return (
        <>
          <div ref={rootRef}>
            <a href="#a">A link whose name runs well past the panel's edge</a>
          </div>
          {shown && <SemanticNavigator root={rootRef} theme={theme} />}
        </>
      );
    }
    const view = render(<App theme="light" />);
    const host = divAt(view.container, 1);
    await findInPanel(host, '[role="tree"]');

    // The user turns it on in Settings…
    act(() => {
      host
        .shadowRoot!.querySelector<HTMLButtonElement>(
          'button[aria-label="Settings"]',
        )!
        .click();
    });
    const box = (await findInPanel(
      host,
      '[role="group"][aria-label="Settings"] input[type="checkbox"]',
    )) as HTMLInputElement;
    act(() => box.click());
    await waitFor(() => {
      expect(
        host
          .shadowRoot!.querySelector('[role="tree"]')
          ?.classList.contains("sn-tree--full-names"),
      ).toBe(true);
    }, WAIT);

    // …a theme change, which remounts the navigator, keeps it on…
    view.rerender(<App theme="dark" />);
    await waitFor(() => {
      const tree = host.shadowRoot!.querySelector('[role="tree"]');
      expect(tree?.closest(".sn-theme-dark")).not.toBeNull();
      expect(tree?.classList.contains("sn-tree--full-names")).toBe(true);
    }, WAIT);

    // …and so does unmounting the component and mounting it again, which
    // gives the navigator a new host.
    view.rerender(<App theme="dark" shown={false} />);
    view.rerender(<App theme="dark" />);
    const newHost = divAt(view.container, 1);
    expect(newHost).not.toBe(host);
    const tree = await findInPanel(newHost, '[role="tree"]');
    expect(tree.classList.contains("sn-tree--full-names")).toBe(true);
  });

  it("keeps the view the user picks through a remount, reports it, and still follows `mode`", async () => {
    const seen: string[] = [];
    function App({
      theme,
      mode,
    }: {
      theme: "light" | "dark";
      mode: "a11y" | "tab";
    }) {
      const rootRef = useRef<HTMLDivElement>(null);
      return (
        <>
          <div ref={rootRef}>
            <h1>Orders</h1>
            <button>Delete order</button>
          </div>
          <SemanticNavigator
            root={rootRef}
            theme={theme}
            mode={mode}
            onViewModeChange={(m) => seen.push(m)}
          />
        </>
      );
    }
    const pressed = (host: Element) =>
      Array.from(host.shadowRoot!.querySelectorAll(".sn-toggle-btn"))
        .find((b) => b.getAttribute("aria-pressed") === "true")
        ?.textContent?.trim();

    const view = render(<App theme="light" mode="a11y" />);
    const host = divAt(view.container, 1);
    const dom = Array.from(
      (await findInPanel(host, ".sn-toggle-group")).querySelectorAll("button"),
    ).find((b) => b.textContent?.trim() === "DOM")!;
    act(() => dom.click());
    await waitFor(() => expect(pressed(host)).toBe("DOM"), WAIT);
    expect(seen).toEqual(["dom"]);

    // A theme change remounts the navigator; the user's view stays.
    view.rerender(<App theme="dark" mode="a11y" />);
    await waitFor(() => {
      const tree = host.shadowRoot!.querySelector('[role="tree"]');
      expect(tree?.closest(".sn-theme-dark")).not.toBeNull();
      expect(pressed(host)).toBe("DOM");
    }, WAIT);

    // A new `mode` still switches the view.
    view.rerender(<App theme="dark" mode="tab" />);
    await waitFor(() => expect(pressed(host)).toBe("TAB"), WAIT);
    expect(seen).toEqual(["dom"]);
  });

  it("shows the user's Show full names in every navigator on the page", async () => {
    function App() {
      const rootRef = useRef<HTMLDivElement>(null);
      return (
        <>
          <div ref={rootRef}>
            <a href="#a">A link whose name runs well past the panel's edge</a>
          </div>
          <SemanticNavigator root={rootRef} />
          <SemanticNavigator root={rootRef} />
        </>
      );
    }
    const view = render(<App />);
    const first = divAt(view.container, 1);
    const second = divAt(view.container, 2);
    await findInPanel(first, '[role="tree"]');
    await findInPanel(second, '[role="tree"]');
    const fullNames = (host: Element) =>
      host
        .shadowRoot!.querySelector('[role="tree"]')
        ?.classList.contains("sn-tree--full-names");

    // Turned on in one, while both are open…
    act(() => {
      first
        .shadowRoot!.querySelector<HTMLButtonElement>(
          'button[aria-label="Settings"]',
        )!
        .click();
    });
    const box = (await findInPanel(
      first,
      '[role="group"][aria-label="Settings"] input[type="checkbox"]',
    )) as HTMLInputElement;
    act(() => box.click());

    // …it is on in both.
    await waitFor(() => {
      expect([fullNames(first), fullNames(second)]).toEqual([true, true]);
    }, WAIT);
  });

  it("picks up enablePicker toggled after mount", async () => {
    // Regression: config flags used to be frozen in the createInspector effect
    // (deps were only root/mount/host), so flipping enablePicker at runtime
    // silently did nothing.
    function App() {
      const rootRef = useRef<HTMLDivElement>(null);
      const [enablePicker, setEnablePicker] = useState(false);
      return (
        <>
          <div ref={rootRef}>
            <button>Go</button>
          </div>
          <button type="button" onClick={() => setEnablePicker(true)}>
            enable picker
          </button>
          <SemanticNavigator root={rootRef} enablePicker={enablePicker} />
        </>
      );
    }

    const { container, getByText } = render(<App />);
    const host = divAt(container, 1);
    // Absent from a toolbar that has rendered — not merely from the
    // "Extracting tree…" placeholder, where it would be absent regardless.
    const toolbar = await findInPanel(host, ".sn-toolbar");
    expect(toolbar.querySelector(".sn-pick-btn")).toBeNull();

    await act(async () => {
      getByText("enable picker").click();
    });
    // Rejects if the button never appears, which is what the regression did.
    await findInPanel(host, ".sn-pick-btn");
  });

  it("invokes the latest onNodeSelect after the parent recreates the callback", async () => {
    // Regression: onNodeSelect was closed over at mount, so a parent that
    // recreates the callback to capture new state kept invoking the stale one.
    const seen: string[] = [];
    function App() {
      const rootRef = useRef<HTMLDivElement>(null);
      const [tag, setTag] = useState("v1");
      return (
        <>
          <div ref={rootRef}>
            <button>Go</button>
          </div>
          <button type="button" onClick={() => setTag("v2")}>
            bump
          </button>
          <SemanticNavigator
            root={rootRef}
            onNodeSelect={() => {
              seen.push(tag);
            }}
          />
        </>
      );
    }

    const { container, getByText } = render(<App />);
    const host = divAt(container, 1);
    await findInPanel(host, '[role="treeitem"]');

    const clickFirstRow = () => {
      const row =
        host.shadowRoot?.querySelector<HTMLElement>('[role="treeitem"]');
      expect(row).not.toBeNull();
      row!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    };

    await act(async () => {
      clickFirstRow();
    });
    expect(seen).toEqual(["v1"]);

    await act(async () => {
      getByText("bump").click();
    });
    await act(async () => {
      clickFirstRow();
    });
    expect(seen).toEqual(["v1", "v2"]);
  });

  it("attaches the inspector in floating mode when the root is already set on first render", async () => {
    // The common `{open && <SemanticNavigator floating />}` pattern: by the time
    // the navigator first renders, `root.current` is ALREADY populated, and the
    // floating host lives in a portal that only appears on a later commit. The
    // panel used to render its title-bar chrome with an empty body because the
    // create-inspector effect never re-ran once the host existed.
    function App() {
      const rootRef = useRef<HTMLDivElement>(null);
      const [open, setOpen] = useState(false);
      return (
        <>
          <div ref={rootRef}>
            <button>Go</button>
          </div>
          <button onClick={() => setOpen(true)}>Open panel</button>
          {open && <SemanticNavigator root={rootRef} floating />}
        </>
      );
    }

    const { getByText } = render(<App />);
    // First commit populates rootRef; now toggle the navigator on.
    await act(async () => {
      getByText("Open panel").click();
    });

    // The floating panel portals into document.body — its host div must have a
    // shadow root, i.e. the inspector actually mounted.
    await waitFor(() => {
      const mounted = Array.from(document.body.querySelectorAll("div")).some(
        (d) => d.shadowRoot !== null,
      );
      expect(mounted).toBe(true);
    }, WAIT);
  });

  it("attaches to a root that mounts after it", async () => {
    // The root sits behind a loading state, so it attaches in a later commit
    // than the navigator's first. The create effect used to depend on
    // `root.current` as read during render, which was null on every render,
    // so it never ran and the panel stayed blank with nothing logged.
    function App() {
      const rootRef = useRef<HTMLElement>(null);
      const [ready, setReady] = useState(false);
      return (
        <>
          {ready ? (
            <main ref={rootRef}>
              <h1>Loaded</h1>
            </main>
          ) : (
            <p>Loading…</p>
          )}
          <button type="button" onClick={() => setReady(true)}>
            load
          </button>
          <div data-testid="panel">
            <SemanticNavigator root={rootRef} />
          </div>
        </>
      );
    }

    const { getByText, getByTestId } = render(<App />);
    const host = getByTestId("panel").firstElementChild!;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(host.shadowRoot).toBeNull(); // nothing to observe yet

    await act(async () => {
      getByText("load").click();
    });
    await waitFor(() => {
      expect(host.shadowRoot?.textContent).toContain("Loaded");
    }, WAIT);
  });

  it("attaches to a root element that a sibling mounts later", async () => {
    // A ref object only re-resolves when the navigator re-renders. A root
    // another component mounts on its own state change doesn't re-render it,
    // so that case passes the element, from a callback ref kept in state.
    function Lazy({ onRoot }: { onRoot: (el: HTMLElement | null) => void }) {
      const [ready, setReady] = useState(false);
      return ready ? (
        <main ref={onRoot}>
          <h1>From a sibling</h1>
        </main>
      ) : (
        <button type="button" onClick={() => setReady(true)}>
          load
        </button>
      );
    }
    function App() {
      const [root, setRoot] = useState<HTMLElement | null>(null);
      return (
        <>
          <Lazy onRoot={setRoot} />
          <div data-testid="panel">
            <SemanticNavigator root={root} />
          </div>
        </>
      );
    }

    const { getByText, getByTestId } = render(<App />);
    const host = getByTestId("panel").firstElementChild!;
    await act(async () => {
      getByText("load").click();
    });
    await waitFor(() => {
      expect(host.shadowRoot?.textContent).toContain("From a sibling");
    }, WAIT);
  });

  it("renders an empty panel for an undefined root instead of throwing", async () => {
    // Reading `root.current` threw on `undefined`, which plain JS, or a
    // `useState<HTMLElement>()` passed through a cast, hands the navigator
    // before the element exists.
    const { getByTestId } = render(
      <div data-testid="panel">
        <SemanticNavigator root={undefined as unknown as null} />
      </div>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const host = getByTestId("panel").querySelector("div");
    expect(host).not.toBeNull();
    expect(host!.shadowRoot).toBeNull();
  });

  it("keeps the floating panel's own chrome out of a tree widened to the body", async () => {
    // A toast portaled to <body> widens the tree to <body>, where the
    // floating panel is portaled too. Only the inspector's container inside
    // the panel was marked as panel chrome, so the wrapper's landmark and its
    // Collapse button were listed as rows of the page. (Portaled, because a
    // status rendered in place beside the root does not widen.)
    function App() {
      const rootRef = useRef<HTMLDivElement>(null);
      return (
        <>
          {createPortal(<p role="status">Saved</p>, document.body)}
          <div ref={rootRef}>
            <button>Go</button>
          </div>
          <SemanticNavigator root={rootRef} floating />
        </>
      );
    }

    render(<App />);
    const panel = await waitFor(() => {
      const el = document.querySelector(
        '[role="complementary"][data-real-a11y-panel]',
      );
      expect(el).not.toBeNull();
      return el!;
    }, WAIT);
    const host = await waitFor(() => {
      const el = Array.from(panel.querySelectorAll("div")).find(
        (d) => d.shadowRoot !== null,
      );
      expect(el).toBeDefined();
      return el!;
    }, WAIT);

    await waitFor(() => {
      const text = host.shadowRoot!.textContent ?? "";
      // The tree did widen: the status region outside the root is in it.
      expect(text).toContain("Saved");
      expect(text).not.toContain("Move panel");
      expect(text).not.toContain("Panel contents");
    }, WAIT);
  });

  it("leaves `exclude` out of the tree, without widening for it or remounting for a list written inline", async () => {
    // A dev overlay portaled to <body>: its status region widens the tree to
    // <body> unless the list names it.
    function App({ exclude }: { exclude?: string[] }) {
      const rootRef = useRef<HTMLDivElement>(null);
      return (
        <>
          {createPortal(
            <aside id="dev-overlay">
              <p role="status">3 queries</p>
            </aside>,
            document.body,
          )}
          <div ref={rootRef}>
            <button>Go</button>
          </div>
          <SemanticNavigator root={rootRef} exclude={exclude} />
        </>
      );
    }
    const { container, rerender } = render(<App exclude={["#dev-overlay"]} />);
    const host = divAt(container, 1);
    const tree = await findInPanel(host, '[role="tree"]');

    expect(tree.textContent).toContain("Go");
    expect(tree.textContent).not.toContain("3 queries");
    expect(
      host.shadowRoot!.querySelector(".sn-excluded")!.textContent,
    ).toContain("Excluded: #dev-overlay (1 element)");

    // A new array holding the same selectors: the same panel.
    rerender(<App exclude={["#dev-overlay"]} />);
    expect(host.shadowRoot!.querySelector('[role="tree"]')).toBe(tree);

    // Another list is another panel, and this one widens to the overlay.
    rerender(<App />);
    await waitFor(() => {
      expect(host.shadowRoot!.textContent).toContain("3 queries");
      expect(host.shadowRoot!.querySelector(".sn-excluded")).toBeNull();
    }, WAIT);
  });

  it("colours the floating panel's frame by `theme`, live under `auto`", async () => {
    // The frame used to be white with a light title bar whatever `theme` was,
    // so a dark tree sat in a white frame. jsdom has no matchMedia, so a stub
    // stands in for prefers-color-scheme.
    let dark = false;
    const listeners = new Set<() => void>();
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      get matches() {
        return query === "(prefers-color-scheme: dark)" && dark;
      },
      media: query,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    })) as unknown as typeof window.matchMedia;

    try {
      function App({ theme }: { theme?: "light" | "dark" | "auto" }) {
        const rootRef = useRef<HTMLDivElement>(null);
        return (
          <>
            <div ref={rootRef}>
              <button>Go</button>
            </div>
            <SemanticNavigator
              root={rootRef}
              floating
              panelTitle="Tree"
              theme={theme}
            />
          </>
        );
      }

      const view = render(<App />);
      const frame = await waitFor(() => {
        const el = document.querySelector<HTMLElement>(
          '[role="complementary"][data-real-a11y-panel]',
        );
        expect(el).not.toBeNull();
        return el!;
      }, WAIT);
      const colours = () => {
        const title = Array.from(frame.querySelectorAll("span")).find(
          (s) => s.textContent === "Tree",
        )!;
        const glyph = frame.querySelector<HTMLElement>(
          '[aria-label="Panel contents"]',
        )!;
        return {
          frame: frame.style.backgroundColor,
          edge: frame.style.borderColor,
          titleBar: title.parentElement!.style.backgroundColor,
          title: title.style.color,
          glyph: glyph.style.color,
        };
      };
      const LIGHT = {
        frame: "rgb(255, 255, 255)",
        edge: "rgba(0, 0, 0, 0.12)",
        titleBar: "rgb(249, 250, 251)",
        title: "rgb(17, 24, 39)",
        // Was #9ca3af on #f8f9fa, 2.41:1.
        glyph: "rgb(107, 114, 128)",
      };
      const DARK = {
        frame: "rgb(26, 26, 46)",
        edge: "rgb(51, 65, 85)",
        titleBar: "rgb(22, 22, 42)",
        title: "rgb(226, 232, 240)",
        glyph: "rgb(148, 163, 184)",
      };

      // `auto`, the default, follows the OS, and changes with it.
      expect(colours()).toEqual(LIGHT);
      dark = true;
      act(() => listeners.forEach((fn) => fn()));
      expect(colours()).toEqual(DARK);

      // An explicit theme wins over the OS, either way.
      view.rerender(<App theme="light" />);
      expect(colours()).toEqual(LIGHT);
      dark = false;
      act(() => listeners.forEach((fn) => fn()));
      view.rerender(<App theme="dark" />);
      expect(colours()).toEqual(DARK);

      // A theme outside the three, from untyped config, is `auto`, as the
      // inspector treats it, rather than a frame with no colours.
      view.rerender(<App theme={"system" as unknown as "auto"} />);
      expect(colours()).toEqual(LIGHT);
    } finally {
      window.matchMedia = original;
    }
  });

  describe("floating `container`", () => {
    // The panel and the inspector's host inside it: the shadow-root div.
    function findPanel(): Promise<{ panel: Element; host: Element }> {
      return waitFor(() => {
        const panel = document.querySelector(
          '[role="complementary"][data-real-a11y-panel]',
        );
        expect(panel).not.toBeNull();
        const host = Array.from(panel!.querySelectorAll("div")).find(
          (d) => d.shadowRoot !== null,
        );
        expect(host).toBeDefined();
        return { panel: panel!, host: host! };
      }, WAIT);
    }

    it("portals the panel into the container element it is given", async () => {
      // A modal dialog makes everything outside it inert, or a modal library
      // aria-hides <body>'s other children: only a panel inside the dialog
      // stays reachable while it is open.
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.appendChild(dialog);
      try {
        function App() {
          const rootRef = useRef<HTMLDivElement>(null);
          return (
            <>
              <div ref={rootRef}>
                <button>Go</button>
              </div>
              <SemanticNavigator root={rootRef} floating container={dialog} />
            </>
          );
        }
        render(<App />);
        const { panel, host } = await findPanel();
        expect(panel.parentElement).toBe(dialog);
        await waitFor(() => {
          expect(host.shadowRoot!.textContent ?? "").toContain("Go");
        }, WAIT);
      } finally {
        dialog.remove();
      }
    });

    it("takes a ref, and portals into <body> while the ref holds nothing", async () => {
      function App() {
        const rootRef = useRef<HTMLDivElement>(null);
        const layerRef = useRef<HTMLDivElement>(null);
        const [open, setOpen] = useState(false);
        return (
          <>
            <div ref={rootRef}>
              <button onClick={() => setOpen(true)}>Open</button>
            </div>
            {open && <div ref={layerRef} data-testid="layer" />}
            <SemanticNavigator root={rootRef} floating container={layerRef} />
          </>
        );
      }
      const { getByText, getByTestId } = render(<App />);
      const before = await findPanel();
      expect(before.panel.parentElement).toBe(document.body);

      await act(async () => {
        getByText("Open").click();
      });
      // The ref is read after the commit that attaches it, and the panel moves.
      await waitFor(() => {
        const panel = document.querySelector(
          '[role="complementary"][data-real-a11y-panel]',
        );
        expect(panel?.parentElement).toBe(getByTestId("layer"));
      }, WAIT);
      const after = await findPanel();
      await waitFor(() => {
        expect(after.host.shadowRoot!.textContent ?? "").toContain("Open");
      }, WAIT);
    });

    it("moves back to <body> when the container is taken away, as when a dialog closes", async () => {
      // A closed <dialog> renders nothing, its descendants included, so an
      // app hands the panel the dialog only while it is open. The panel has
      // to come back, with a live inspector, when the container goes.
      function App() {
        const rootRef = useRef<HTMLDivElement>(null);
        const [dialog, setDialog] = useState<HTMLElement | null>(null);
        const [open, setOpen] = useState(true);
        return (
          <div ref={rootRef}>
            <button onClick={() => setOpen(false)}>Close</button>
            {open && <div role="dialog" aria-label="Edit" ref={setDialog} />}
            <SemanticNavigator
              root={rootRef}
              floating
              container={open ? dialog : null}
            />
          </div>
        );
      }
      const { getByText, getByRole } = render(<App />);
      await waitFor(() => {
        const panel = document.querySelector(
          '[role="complementary"][data-real-a11y-panel]',
        );
        expect(panel?.parentElement).toBe(getByRole("dialog"));
      }, WAIT);

      await act(async () => {
        getByText("Close").click();
      });
      const { panel, host } = await findPanel();
      expect(panel.parentElement).toBe(document.body);
      await waitFor(() => {
        const text = host.shadowRoot!.textContent ?? "";
        expect(text).toContain("Close");
        expect(text).not.toContain("Edit");
      }, WAIT);
    });

    it("keeps the tree live inside a library dialog portaled outside the root once the panel moves into it", async () => {
      // A library renders its dialog in a portal on <body>, outside the app's
      // root, and the app hands it to the panel. Moving the panel remounts
      // the inspector while that dialog is already open, so its observer has
      // to adopt the open overlay rather than wait for it to mount.
      function App() {
        const rootRef = useRef<HTMLDivElement>(null);
        const [dialog, setDialog] = useState<HTMLElement | null>(null);
        const [label, setLabel] = useState("Before");
        return (
          <>
            <div ref={rootRef}>
              <button>Trigger</button>
            </div>
            {createPortal(
              <div>
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Edit"
                  ref={setDialog}
                >
                  <button onClick={() => setLabel("After")}>{label}</button>
                </div>
              </div>,
              document.body,
            )}
            <SemanticNavigator root={rootRef} floating container={dialog} />
          </>
        );
      }
      const { getByText, getByRole } = render(<App />);
      await waitFor(() => {
        const panel = document.querySelector(
          '[role="complementary"][data-real-a11y-panel]',
        );
        expect(panel?.parentElement).toBe(getByRole("dialog"));
      }, WAIT);
      const { host } = await findPanel();
      await waitFor(() => {
        expect(host.shadowRoot!.textContent ?? "").toContain("Before");
      }, WAIT);

      await act(async () => {
        getByText("Before").click();
      });
      await waitFor(() => {
        const text = host.shadowRoot!.textContent ?? "";
        expect(text).toContain("After");
        expect(text).not.toContain("Before");
      }, WAIT);
    });

    it("keeps its own chrome out of the tree when the container is inside the root", async () => {
      // The dialog an app hands the panel is usually part of the page under
      // inspection, so the panel then sits inside the root it shows.
      function App() {
        const rootRef = useRef<HTMLDivElement>(null);
        const [dialog, setDialog] = useState<HTMLElement | null>(null);
        return (
          <div ref={rootRef}>
            <div role="dialog" aria-label="Delete this order?" ref={setDialog}>
              <button>Cancel</button>
            </div>
            <SemanticNavigator root={rootRef} floating container={dialog} />
          </div>
        );
      }
      const { getByRole } = render(<App />);
      await waitFor(() => {
        const panel = document.querySelector(
          '[role="complementary"][data-real-a11y-panel]',
        );
        expect(panel?.parentElement).toBe(getByRole("dialog"));
      }, WAIT);
      const { host } = await findPanel();
      await waitFor(() => {
        const text = host.shadowRoot!.textContent ?? "";
        expect(text).toContain("Delete this order?");
        expect(text).toContain("Cancel");
        expect(text).not.toContain("Move panel");
        expect(text).not.toContain("Panel contents");
      }, WAIT);
    });
  });
});

describe("useSemanticTree", () => {
  it("returns a tree and updates after a DOM mutation", async () => {
    let latest: ReturnType<typeof useSemanticTree> = null;

    function Subject() {
      const ref = useRef<HTMLDivElement>(null);
      latest = useSemanticTree(ref);
      return (
        <div ref={ref}>
          <button>First</button>
        </div>
      );
    }

    const { container } = render(<Subject />);
    // Wait for the effect + first flush.
    await waitFor(() => expect(latest).not.toBeNull(), WAIT);
    const initialButtons = Array.from(latest!.nodes.values()).filter(
      (n) => n.a11y.role === "button",
    );
    expect(initialButtons).toHaveLength(1);

    // Mutate: append a second button, wait for the debounced observer.
    await act(async () => {
      const newBtn = document.createElement("button");
      newBtn.textContent = "Second";
      container.firstElementChild!.appendChild(newBtn);
    });

    await waitFor(() => {
      const afterButtons = Array.from(latest!.nodes.values()).filter(
        (n) => n.a11y.role === "button",
      );
      expect(afterButtons.length).toBeGreaterThanOrEqual(2);
    }, WAIT);
  });

  it("attaches to a root that mounts after the first commit", async () => {
    // Data-gated / conditional UI: the root doesn't exist on first render.
    // Passing the ELEMENT (via a callback ref in state) lets the hook re-attach
    // when it appears — a stable ref object cannot signal that.
    let latest: ReturnType<typeof useSemanticTree> = null;
    function Subject() {
      const [root, setRoot] = useState<HTMLDivElement | null>(null);
      const [show, setShow] = useState(false);
      latest = useSemanticTree(root);
      return (
        <>
          <button onClick={() => setShow(true)}>show</button>
          {show && (
            <div ref={setRoot}>
              <button>Late</button>
            </div>
          )}
        </>
      );
    }

    const { getByText } = render(<Subject />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(latest).toBeNull(); // nothing to observe yet

    await act(async () => {
      getByText("show").click();
    });
    await waitFor(() => {
      expect(latest).not.toBeNull();
      const names = Array.from(latest!.nodes.values()).map((n) => n.a11y.name);
      expect(names).toContain("Late");
    }, WAIT);
  });

  it("attaches to a ref whose root mounts after the first commit", async () => {
    // The same shape with a ref object. Nothing tells the hook `.current`
    // changed, and an effect that depends on the ref never runs again for a
    // stable one, so the ref is read after every commit of its component.
    let latest: ReturnType<typeof useSemanticTree> = null;
    function Subject() {
      const ref = useRef<HTMLDivElement>(null);
      const [show, setShow] = useState(false);
      latest = useSemanticTree(ref);
      return (
        <>
          <button onClick={() => setShow(true)}>show</button>
          {show && (
            <div ref={ref}>
              <button>Late</button>
            </div>
          )}
        </>
      );
    }

    const { getByText } = render(<Subject />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(latest).toBeNull();

    await act(async () => {
      getByText("show").click();
    });
    await waitFor(() => {
      const names = Array.from(latest?.nodes.values() ?? []).map(
        (n) => n.a11y.name,
      );
      expect(names).toContain("Late");
    }, WAIT);
  });

  it("observes an element that has a `current` property of its own", async () => {
    // A custom element can define `current`, a carousel's slide index say.
    // Telling a ref from an element by `current` read such a root as a ref.
    const root = document.createElement("div");
    Object.defineProperty(root, "current", { value: 0 });
    root.innerHTML = "<button>Slide</button>";
    document.body.appendChild(root);
    let latest: ReturnType<typeof useSemanticTree> = null;
    function Subject() {
      latest = useSemanticTree(root);
      return null;
    }

    try {
      render(<Subject />);
      await waitFor(() => {
        const names = Array.from(latest?.nodes.values() ?? []).map(
          (n) => n.a11y.name,
        );
        expect(names).toContain("Slide");
      }, WAIT);
    } finally {
      root.remove();
    }
  });

  it("costs the caller no extra render per update", async () => {
    // The effect that reads a ref runs after every commit. Setting state there
    // even to the value it holds rendered the caller a second time after every
    // update, which useSemanticTree's consumers paid on every DOM flush.
    const root = document.createElement("main");
    let renders = 0;
    function Subject() {
      const [count, setCount] = useState(0);
      useTargetElement(root);
      renders++;
      return <button onClick={() => setCount(count + 1)}>bump</button>;
    }

    const { getByText } = render(<Subject />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const afterMount = renders;
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        getByText("bump").click();
      });
    }
    expect(renders - afterMount).toBe(5);
  });

  it("keeps observing when an element target is handed over as a ref to it", async () => {
    // Only the form naming the root changes, so the observer, and the tree it
    // built, must stay rather than be cleared and extracted again.
    const root = document.createElement("div");
    root.innerHTML = "<button>Same</button>";
    document.body.appendChild(root);
    let latest: ReturnType<typeof useSemanticTree> = null;
    function Subject({ target }: { target: SemanticTreeTarget }) {
      latest = useSemanticTree(target);
      return null;
    }

    try {
      const { rerender } = render(<Subject target={root} />);
      await waitFor(() => expect(latest).not.toBeNull(), WAIT);
      const before = latest;

      rerender(<Subject target={{ current: root }} />);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
      expect(latest).toBe(before);
    } finally {
      root.remove();
    }
  });

  it("returns null for an undefined target instead of throwing", async () => {
    // Plain JS, or a `useState<HTMLElement>()` passed through a cast, hands
    // the hook `undefined` before the element exists.
    let latest: ReturnType<typeof useSemanticTree> | undefined;
    function Subject() {
      latest = useSemanticTree(undefined as unknown as null);
      return null;
    }

    render(<Subject />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(latest).toBeNull();
  });

  it("re-attaches when the root element is replaced", async () => {
    // A `key` change swaps the DOM node. The observer must move to the new
    // element instead of continuing to watch the detached one.
    let latest: ReturnType<typeof useSemanticTree> = null;
    function Subject() {
      const [root, setRoot] = useState<HTMLDivElement | null>(null);
      const [k, setK] = useState(0);
      latest = useSemanticTree(root);
      return (
        <>
          <button onClick={() => setK(1)}>swap</button>
          <div key={k} ref={setRoot}>
            <button>{k === 0 ? "First" : "Second"}</button>
          </div>
        </>
      );
    }

    const { getByText } = render(<Subject />);
    await waitFor(() => {
      expect(latest).not.toBeNull();
      expect(
        Array.from(latest!.nodes.values()).map((n) => n.a11y.name),
      ).toContain("First");
    }, WAIT);

    await act(async () => {
      getByText("swap").click();
    });
    await waitFor(() => {
      expect(
        Array.from(latest!.nodes.values()).map((n) => n.a11y.name),
      ).toContain("Second");
    }, WAIT);
  });

  it("clears the tree when the observed root is removed", async () => {
    // The store's tree is only written by the observer's flush, so tearing the
    // observer down must also drop it — otherwise consumers keep being served
    // a tree describing content that is no longer on the page.
    let latest: ReturnType<typeof useSemanticTree> = null;
    function Subject() {
      const [root, setRoot] = useState<HTMLDivElement | null>(null);
      const [show, setShow] = useState(true);
      latest = useSemanticTree(root);
      return (
        <>
          <button onClick={() => setShow(false)}>hide</button>
          {show && (
            <div ref={setRoot}>
              <button>Inside</button>
            </div>
          )}
        </>
      );
    }

    const { getByText } = render(<Subject />);
    await waitFor(() => expect(latest).not.toBeNull(), WAIT);

    await act(async () => {
      getByText("hide").click();
    });
    await waitFor(() => expect(latest).toBeNull(), WAIT);
  });
});

describe("useActiveModal", () => {
  it("returns null when no dialog is open and the dialog once it appears", async () => {
    let latest: ReturnType<typeof useActiveModal> = null;
    function Subject() {
      const ref = useRef<HTMLDivElement>(null);
      latest = useActiveModal(ref);
      return <div ref={ref} />;
    }
    const { container } = render(<Subject />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(latest).toBeNull();

    await act(async () => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-label", "Confirm");
      container.firstElementChild!.appendChild(dialog);
    });
    // The observer re-extracts after its 300ms debounce.
    await waitFor(() => expect(latest?.a11y.name).toBe("Confirm"), WAIT);
  });

  it("stops reporting a dialog once its root is removed", async () => {
    // App code that reacts to modal presence must not keep believing a dialog
    // is open after the element holding it has been unmounted.
    let latest: ReturnType<typeof useActiveModal> = null;
    function Subject() {
      const [root, setRoot] = useState<HTMLDivElement | null>(null);
      const [show, setShow] = useState(true);
      latest = useActiveModal(root);
      return (
        <>
          <button onClick={() => setShow(false)}>hide</button>
          {show && (
            <div ref={setRoot}>
              <div role="dialog" aria-label="Confirm" />
            </div>
          )}
        </>
      );
    }

    const { getByText } = render(<Subject />);
    await waitFor(() => expect(latest?.a11y.name).toBe("Confirm"), WAIT);

    await act(async () => {
      getByText("hide").click();
    });
    await waitFor(() => expect(latest).toBeNull(), WAIT);
  });
});

// Silence "unused import" lints from Harness when not used
void Harness;
