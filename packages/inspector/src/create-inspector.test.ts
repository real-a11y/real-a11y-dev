import { describe, it, expect, beforeEach } from "vitest";

import { fullNamesChoice as pageChoice } from "./full-names-choice.js";

import {
  createInspector,
  type ActionRequest,
  type ActionResult,
} from "./index.js";

function mountDoc(html: string): { root: HTMLElement; container: HTMLElement } {
  document.body.innerHTML = "";
  const root = document.createElement("div");
  root.innerHTML = html;
  const container = document.createElement("div");
  document.body.appendChild(root);
  document.body.appendChild(container);
  return { root, container };
}

/**
 * Preact flushes effect-driven state updates over several async hops (prop →
 * sync effect → setState → rerender → re-extract → rerender), so poll rather
 * than wait a fixed time — see TreeView.test.tsx.
 */
async function waitUntil(fn: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
}

const shadowOf = (el: HTMLElement) => el.shadowRoot!;
const tree = (el: HTMLElement) =>
  shadowOf(el).querySelector<HTMLElement>('[role="tree"]');
/** Whether the panel in `el` shows names in full. */
const fullNames = (el: HTMLElement) =>
  tree(el)?.classList.contains("sn-tree--full-names");
/** The user switching "Show full names", from the panel's Settings. */
async function toggleInSettings(el: HTMLElement): Promise<void> {
  const settings = () =>
    shadowOf(el).querySelector('[role="group"][aria-label="Settings"]');
  if (!settings()) {
    shadowOf(el)
      .querySelector<HTMLButtonElement>('button[aria-label="Settings"]')!
      .click();
    await waitUntil(() => settings() !== null);
  }
  shadowOf(el)
    .querySelector<HTMLInputElement>('input[type="checkbox"]')!
    .click();
}
const newContainer = () =>
  document.body.appendChild(document.createElement("div"));

describe("createInspector", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    delete pageChoice().on;
    pageChoice().panels.clear();
  });

  it.each(["shadow", "light"] as const)(
    "keeps its own panel out of the tree when mounted inside the root (%s)",
    (mount) => {
      document.body.innerHTML = "<main><h1>App</h1></main>";
      const container = document.createElement("div");
      document.body.appendChild(container);
      const nav = createInspector({ root: document.body, container, mount });
      nav.mount();

      const roles = Array.from(nav.getTree().nodes.values()).map(
        (n) => n.a11y.role,
      );
      expect(roles).toContain("main");
      // The panel's toolbar buttons, search box and tree must not appear.
      expect(roles).not.toContain("button");
      expect(roles).not.toContain("searchbox");
      expect(roles).not.toContain("tree");

      nav.unmount();
      expect(container.hasAttribute("data-real-a11y-panel")).toBe(false);
      // mount: "light" puts its stylesheet in <head>; don't leak it.
      document.getElementById("sn-styles")?.remove();
    },
  );

  it("mounts inside a ShadowRoot by default", () => {
    const { root, container } = mountDoc("<h1>Hi</h1>");
    const nav = createInspector({ root, container });
    nav.mount();

    expect(container.shadowRoot).not.toBeNull();
    // Style isolation: the <style> lives in the shadow root, not in head.
    expect(document.getElementById("sn-styles")).toBeNull();
    expect(container.shadowRoot!.querySelector("style")).not.toBeNull();

    nav.unmount();
  });

  it("mount: 'light' injects a document-level <style> and renders in-place", () => {
    const { root, container } = mountDoc("<h1>Hi</h1>");
    const nav = createInspector({
      root,
      container,
      mount: "light",
    });
    nav.mount();

    expect(container.shadowRoot).toBeNull();
    expect(document.getElementById("sn-styles")).not.toBeNull();

    nav.unmount();
  });

  it("getTree() returns an ExtractionResult without requiring mount()", () => {
    const { root, container } = mountDoc(`
      <main><h1>Title</h1><button>Go</button></main>
    `);
    const nav = createInspector({ root, container, viewMode: "a11y" });

    const tree = nav.getTree();
    expect(tree.nodes.size).toBeGreaterThan(0);
    const roles = new Set(
      Array.from(tree.nodes.values()).map((n) => n.a11y.role),
    );
    expect(roles.has("heading")).toBe(true);
    expect(roles.has("button")).toBe(true);
  });

  it("setRoot() swaps the observed subtree on the next getTree()", () => {
    const { root, container } = mountDoc("<h1>First</h1>");
    const other = document.createElement("section");
    other.innerHTML = "<h2>Second</h2>";
    document.body.appendChild(other);

    const nav = createInspector({ root, container });
    const before = nav.getTree();
    const headingBefore = Array.from(before.nodes.values()).find(
      (n) => n.a11y.role === "heading",
    );
    expect(headingBefore?.a11y.name).toBe("First");

    nav.setRoot(other);
    const after = nav.getTree();
    const headingAfter = Array.from(after.nodes.values()).find(
      (n) => n.a11y.role === "heading",
    );
    expect(headingAfter?.a11y.name).toBe("Second");
  });

  it("setViewMode() updates the rendered tree, not just getTree()", async () => {
    const { root, container } = mountDoc(
      `<main><h1>Title</h1><button>Go</button></main>`,
    );
    const nav = createInspector({ root, container, viewMode: "a11y" });
    nav.mount();

    const pressed = () => {
      const btns = Array.from(
        container.shadowRoot!.querySelectorAll(".sn-toggle-btn"),
      );
      const find = (label: string) =>
        btns.find((b) => b.textContent?.trim() === label);
      return {
        dom: find("DOM")?.getAttribute("aria-pressed"),
        a11y: find("A11Y")?.getAttribute("aria-pressed"),
      };
    };

    await waitUntil(() => pressed().a11y === "true");
    expect(pressed()).toEqual({ dom: "false", a11y: "true" });

    nav.setViewMode("dom");
    await waitUntil(() => pressed().dom === "true");

    // The UI must follow the API. Previously the toolbar stayed on A11Y while
    // getTree() already reported DOM, so the data API and the rendered tree
    // silently disagreed after any post-mount setViewMode().
    expect(pressed()).toEqual({ dom: "true", a11y: "false" });
    expect(nav.getTree().nodes.size).toBeGreaterThan(0);

    nav.unmount();
  });

  describe("the view the user picks in the toolbar", () => {
    const PAGE = `<main><h1>Orders</h1><label>Search <input></label><button>Delete order</button></main>`;
    const buttons = (container: HTMLElement) =>
      Array.from(
        container.shadowRoot!.querySelectorAll<HTMLButtonElement>(
          ".sn-toggle-btn",
        ),
      );
    const pressedView = (container: HTMLElement) =>
      buttons(container)
        .find((b) => b.getAttribute("aria-pressed") === "true")
        ?.textContent?.trim();
    /** The user pressing DOM, A11Y or TAB in the panel's toolbar. */
    async function press(container: HTMLElement, label: string) {
      await waitUntil(() => buttons(container).length > 0);
      buttons(container)
        .find((b) => b.textContent?.trim() === label)!
        .click();
      await waitUntil(() => pressedView(container) === label);
    }

    it("is the instance's view: getViewMode() and getTree() follow it", async () => {
      const { root, container } = mountDoc(PAGE);
      const nav = createInspector({ root, container });
      nav.mount();
      expect(nav.getViewMode()).toBe("a11y");
      const a11ySize = nav.getTree().nodes.size;

      await press(container, "DOM");
      expect(nav.getViewMode()).toBe("dom");
      // The DOM view's tree, as `setViewMode("dom")` gives.
      expect(nav.getTree().nodes.size).toBeGreaterThan(a11ySize);

      await press(container, "TAB");
      expect(nav.getViewMode()).toBe("tab");
      nav.unmount();
    });

    it("survives refresh(), setRoot() and unmount(); mount()", async () => {
      const { root, container } = mountDoc(PAGE);
      const nav = createInspector({ root, container });
      nav.mount();

      await press(container, "DOM");
      nav.refresh();
      await new Promise((r) => setTimeout(r, 30));
      expect(pressedView(container)).toBe("DOM");

      nav.setRoot(root);
      await new Promise((r) => setTimeout(r, 30));
      expect(pressedView(container)).toBe("DOM");

      await press(container, "TAB");
      nav.unmount();
      nav.mount();
      await waitUntil(() => pressedView(container) !== undefined);
      expect(pressedView(container)).toBe("TAB");
      nav.unmount();
    });

    it("lets setViewMode() take the panel back to the view the API set last", async () => {
      const { root, container } = mountDoc(PAGE);
      const nav = createInspector({ root, container });
      nav.mount();

      await press(container, "DOM");
      nav.setViewMode("a11y");
      await waitUntil(() => pressedView(container) === "A11Y");
      expect(pressedView(container)).toBe("A11Y");
      expect(nav.getViewMode()).toBe("a11y");
      nav.unmount();
    });

    it("calls onViewModeChange for the user's choice, not for setViewMode() or a press of the current view", async () => {
      const { root, container } = mountDoc(PAGE);
      const seen: string[] = [];
      const nav = createInspector({
        root,
        container,
        onViewModeChange: (mode) => seen.push(mode),
      });
      nav.mount();

      await press(container, "A11Y");
      await press(container, "DOM");
      await press(container, "TAB");
      nav.setViewMode("a11y");
      await waitUntil(() => pressedView(container) === "A11Y");
      expect(seen).toEqual(["dom", "tab"]);
      nav.unmount();
    });
  });

  it("defaultShowFullNames sets how a panel starts; the user's choice holds for the page", async () => {
    const { root, container } = mountDoc(
      `<main><a href="#a">A link whose name runs well past the panel's edge</a></main>`,
    );

    // Until the user chooses, `defaultShowFullNames: true` starts a panel
    // with them on…
    const first = newContainer();
    const full = createInspector({
      root,
      container: first,
      defaultShowFullNames: true,
    });
    full.mount();
    await waitUntil(() => tree(first) !== null);
    expect(fullNames(first)).toBe(true);
    full.unmount();

    // …and a panel without it starts with names clipped.
    const nav = createInspector({ root, container });
    nav.mount();
    await waitUntil(() => tree(container) !== null);
    expect(fullNames(container)).toBe(false);

    // The user turns them on in Settings…
    await toggleInSettings(container);
    await waitUntil(() => fullNames(container) === true);
    expect(fullNames(container)).toBe(true);

    // …and `refresh()`, which reads the tree again, and `setRoot()`, which
    // re-keys the panel, keep it on.
    nav.refresh();
    await waitUntil(() => tree(container) !== null);
    expect(fullNames(container)).toBe(true);
    nav.setRoot(root.querySelector("main")!);
    await waitUntil(() => tree(container) !== null);
    expect(fullNames(container)).toBe(true);
    nav.unmount();

    // So does every inspector made after it, on any container: React makes
    // a new one whenever a prop changes, and a new host whenever it remounts.
    const remounted = newContainer();
    const again = createInspector({ root, container: remounted });
    again.mount();
    await waitUntil(() => tree(remounted) !== null);
    expect(fullNames(remounted)).toBe(true);

    // The user's choice also wins over a panel's default.
    await toggleInSettings(remounted);
    await waitUntil(() => fullNames(remounted) === false);
    again.unmount();
    const latest = newContainer();
    const defaultOn = createInspector({
      root,
      container: latest,
      defaultShowFullNames: true,
    });
    defaultOn.mount();
    await waitUntil(() => tree(latest) !== null);
    expect(fullNames(latest)).toBe(false);
    defaultOn.unmount();

    // It is the page's choice, which another copy of this package reads too.
    expect(pageChoice().on).toBe(false);
  });

  it("keeps every open inspector on the user's Show full names choice", async () => {
    const { root } = mountDoc(
      `<main><a href="#a">A link whose name runs well past the panel's edge</a></main>`,
    );
    const [one, two] = [newContainer(), newContainer()];
    const first = createInspector({ root, container: one });
    // Its own default holds only until the user chooses.
    const second = createInspector({
      root,
      container: two,
      defaultShowFullNames: true,
    });
    first.mount();
    second.mount();
    await waitUntil(() => tree(one) !== null && tree(two) !== null);
    expect([fullNames(one), fullNames(two)]).toEqual([false, true]);

    // A choice in either panel reaches the other, which keeps its own state:
    // here, the row selected in it.
    const selectedInTwo = () =>
      shadowOf(two).querySelector('[role="treeitem"][aria-selected="true"]')
        ?.textContent;
    shadowOf(two).querySelector<HTMLElement>('[role="treeitem"]')!.click();
    await waitUntil(() => selectedInTwo() !== undefined);
    const selected = selectedInTwo();
    expect(selected).toBeTruthy();
    await toggleInSettings(one);
    await waitUntil(() => fullNames(one) === true);
    expect([fullNames(one), fullNames(two)]).toEqual([true, true]);
    expect(selectedInTwo()).toBe(selected);
    await toggleInSettings(two);
    await waitUntil(() => fullNames(two) === false);
    expect([fullNames(one), fullNames(two)]).toEqual([false, false]);

    // An inspector stops following once unmounted, and leaves nothing behind.
    first.unmount();
    await toggleInSettings(two);
    await waitUntil(() => fullNames(two) === true);
    expect(tree(one)).toBeNull();
    expect(pageChoice().panels.size).toBe(1);
    second.unmount();
    expect(pageChoice().panels.size).toBe(0);
  });

  it("leaves an inspector that failed to mount out of the open panels", async () => {
    const { root } = mountDoc(`<main><a href="#a">A link</a></main>`);
    // A <form> can't host a shadow root.
    const form = document.body.appendChild(document.createElement("form"));
    expect(() => createInspector({ root, container: form }).mount()).toThrow();
    expect(pageChoice().panels.size).toBe(0);

    // So the next one's switch still works, rather than throw on its behalf.
    const host = newContainer();
    const nav = createInspector({ root, container: host });
    nav.mount();
    await waitUntil(() => tree(host) !== null);
    await toggleInSettings(host);
    await waitUntil(() => fullNames(host) === true);
    expect(fullNames(host)).toBe(true);
    nav.unmount();
  });

  it("unmount() is idempotent and clears the shadow render", () => {
    const { root, container } = mountDoc("<h1>Hi</h1>");
    const nav = createInspector({ root, container });
    nav.mount();
    expect(() => {
      nav.unmount();
      nav.unmount();
      nav.destroy();
    }).not.toThrow();
  });

  it("undoes a mount() whose first render throws", () => {
    const { root, container } = mountDoc(
      '<form><input aria-label="Email"></form>',
    );
    const form = root.querySelector("form")!;
    const nav = createInspector({ root, container: form });

    // A <form> can't host a shadow root, so the default mount throws.
    const notSupported = expect.objectContaining({ name: "NotSupportedError" });
    expect(() => nav.mount()).toThrow(notSupported);

    // Still marked, the form would read as panel chrome: every other tree on
    // the page would leave it, and everything in it, out.
    expect(form.hasAttribute("data-real-a11y-panel")).toBe(false);
    const names = Array.from(
      createInspector({ root, container }).getTree().nodes.values(),
    ).map((n) => n.a11y.name);
    expect(names).toContain("Email");

    // Nor is the instance left half-mounted: mount() tries again, rather than
    // return as though the first attempt had worked.
    expect(() => nav.mount()).toThrow(notSupported);
  });

  it("leaves another panel's marker when its own mount() throws", async () => {
    document.body.innerHTML = "<main><h1>App</h1><form></form></main>";
    const form = document.querySelector("form")!;
    // mount: "light" renders into a <form>; the default shadow mount can't.
    const light = createInspector({
      root: document.body,
      container: form,
      mount: "light",
    });
    light.mount();
    // Preact fills the panel in over several async hops; wait for its
    // buttons, which are what would leak into the tree.
    const deadline = Date.now() + 2000;
    while (!form.querySelector("button") && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(form.querySelector("button")).not.toBeNull();

    expect(() =>
      createInspector({ root: document.body, container: form }).mount(),
    ).toThrow(expect.objectContaining({ name: "NotSupportedError" }));

    // The light panel still renders in the form, so it stays out of the tree.
    expect(form.hasAttribute("data-real-a11y-panel")).toBe(true);
    const roles = Array.from(light.getTree().nodes.values()).map(
      (n) => n.a11y.role,
    );
    expect(roles).toContain("main");
    expect(roles).not.toContain("button");

    light.unmount();
    expect(form.hasAttribute("data-real-a11y-panel")).toBe(false);
    document.getElementById("sn-styles")?.remove();
  });

  it("marks a <form> container whose controls shadow its methods", () => {
    const methods = ["hasAttribute", "setAttribute", "removeAttribute"];
    document.body.innerHTML = `<main><form>${methods
      .map((m) => `<input name="${m}">`)
      .join("")}</form></main>`;
    const form = document.querySelector("form")!;
    // In a browser a form's control shadows the form's own member of the
    // same name, so `form.setAttribute` is the <input>. jsdom doesn't, so
    // stand in for it.
    for (const method of methods) {
      const named = form.querySelector(`[name="${method}"]`)!;
      Object.defineProperty(form, method, {
        configurable: true,
        get: () => named,
      });
    }
    const nav = createInspector({
      root: document.body,
      container: form,
      mount: "light",
    });

    nav.mount();
    expect(form.getAttribute("data-real-a11y-panel")).toBe("");
    nav.unmount();
    expect(form.getAttribute("data-real-a11y-panel")).toBeNull();
    document.getElementById("sn-styles")?.remove();
  });
});

describe("createInspector: onAction results", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  /** Mount an inspector over one button and return its row action button. */
  async function mountWithButton() {
    const { root, container } = mountDoc('<button id="btn">Press</button>');
    const seen: Array<[ActionRequest, ActionResult]> = [];
    const nav = createInspector({
      root,
      container,
      onAction: (request, result) => seen.push([request, result]),
    });
    nav.mount();

    const actionButton = () =>
      container.shadowRoot!.querySelector<HTMLButtonElement>(".sn-action");
    await waitUntil(() => actionButton() !== null);
    expect(actionButton()).not.toBeNull();

    return { root, nav, seen, actionButton };
  }

  it("reports the dispatcher's failure instead of a fabricated success", async () => {
    const { root, nav, seen, actionButton } = await mountWithButton();

    // Detach the host element after extraction: the ref map still holds it,
    // so the dispatcher answers `{ success: false }` rather than throwing.
    root.querySelector("#btn")!.remove();
    actionButton()!.click();

    expect(seen).toHaveLength(1);
    expect(seen[0]![1].success).toBe(false);
    expect(seen[0]![1].error).toMatch(/disconnected|no longer in DOM/i);

    nav.unmount();
  });

  it("still reports success when the action really is dispatched", async () => {
    const { root, nav, seen, actionButton } = await mountWithButton();

    let clicked = 0;
    root.querySelector("#btn")!.addEventListener("click", () => clicked++);
    actionButton()!.click();

    expect(clicked).toBe(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]![0].action).toBe("click");
    expect(seen[0]![1].success).toBe(true);

    nav.unmount();
  });
});
