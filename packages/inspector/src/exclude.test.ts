/**
 * `createInspector({ exclude })`: the panel's tree leaves out what the list
 * names, never widens for it, says what it left out, and reads nothing again
 * when it changes.
 */

import { LiveTreeExtractor } from "@real-a11y-dev/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createInspector, type InspectorInstance } from "./index.js";

/** A page wrapper, with a dev overlay beside it that announces things. */
const PAGE = `
  <div id="app">
    <main><h1>Orders</h1><button id="refresh">Refresh</button></main>
  </div>
  <aside id="dev-overlay">
    <div role="status" id="status">3 queries</div>
    <button>Toggle panel</button>
  </aside>
`;

const app = (): HTMLElement => document.getElementById("app")!;
const overlay = (): HTMLElement => document.getElementById("dev-overlay")!;

/** Poll: Preact renders an update over several async hops. */
async function waitUntil(fn: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Longer than the observer's debounce: a read it scheduled has run. */
const pastDebounce = () => new Promise((r) => setTimeout(r, 450));

let container: HTMLElement;
let nav: InspectorInstance | undefined;

function mount(
  root: Element,
  exclude?: readonly string[],
  viewMode: "a11y" | "dom" | "tab" = "a11y",
): InspectorInstance {
  nav = createInspector({ root, container, exclude, viewMode });
  nav.mount();
  return nav;
}

const panel = () => container.shadowRoot!;
/** The panel's rows, as the text each shows: a tree's, or the TAB view's. */
const panelText = () =>
  panel().querySelector('[role="tree"], [role="listbox"]')?.textContent ?? "";
/** The lines of the panel's note on what it left out. */
const excludedLines = () =>
  Array.from(panel().querySelectorAll(".sn-excluded li")).map((li) =>
    li.textContent!.replace(/\s+/g, " ").trim(),
  );
const roles = (instance: InspectorInstance) =>
  Array.from(instance.getTree().nodes.values()).map((n) => n.a11y.role);

beforeEach(() => {
  nav?.unmount();
  nav = undefined;
  document.body.innerHTML = PAGE;
  container = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createInspector({ exclude })", () => {
  it("widens to the overlay beside the root when it is not in the list", async () => {
    mount(app());
    await waitUntil(() => panelText().includes("Orders"));

    expect(panelText()).toContain("3 queries");
    expect(excludedLines()).toEqual([]);
  });

  it("neither shows an excluded overlay nor widens the tree for it", async () => {
    const instance = mount(app(), ["#dev-overlay"]);
    await waitUntil(() => panelText().includes("Orders"));

    expect(panelText()).toContain("Refresh");
    expect(panelText()).not.toContain("3 queries");
    expect(panelText()).not.toContain("Toggle panel");
    expect(roles(instance)).not.toContain("status");
    expect(roles(instance)).not.toContain("complementary");
  });

  it("says what it left out, over the tree", async () => {
    mount(document.body, ["#dev-overlay", ".chat-widget"]);
    await waitUntil(() => panelText().includes("Orders"));

    expect(excludedLines()).toEqual([
      "Excluded: #dev-overlay (1 element)",
      "Excluded: .chat-widget (0 elements)",
    ]);
    const note = panel().querySelector(".sn-excluded")!;
    expect(note.getAttribute("aria-label")).toBe("Left out of this tree");
    // Before the tree, as the command prints it.
    expect(
      note.compareDocumentPosition(panel().querySelector('[role="tree"]')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([
    // Each view, a row of the page's, and the overlay's it would show.
    ["dom", "<main>", "dev-overlay"],
    ["tab", "Refresh", "Toggle panel"],
  ] as const)("leaves it out of the %s view too", async (view, kept, gone) => {
    mount(document.body, undefined, view);
    await waitUntil(() => panelText().includes(gone));
    expect(panelText()).toContain(gone);
    nav!.unmount();

    mount(document.body, ["#dev-overlay"], view);
    await waitUntil(() => panelText().includes(kept));

    expect(panelText()).toContain(kept);
    expect(panelText()).not.toContain(gone);
    expect(excludedLines()).toEqual(["Excluded: #dev-overlay (1 element)"]);
  });

  it("leaves it out of getTree(), with or without a mount", () => {
    const instance = createInspector({
      root: document.body,
      container,
      exclude: ["#dev-overlay"],
    });

    const tree = instance.getTree();

    expect(roles(instance)).not.toContain("status");
    expect(tree.source?.exclude).toEqual([
      { selector: "#dev-overlay", elements: 1 },
    ]);
  });

  it("reads nothing again when what it left out changes", async () => {
    // Every read the panel takes after its first goes through `refresh`.
    const refresh = vi.spyOn(LiveTreeExtractor.prototype, "refresh");
    mount(document.body, ["#dev-overlay"]);
    await waitUntil(() => panelText().includes("Orders"));
    const reads = refresh.mock.calls.length;

    document.getElementById("status")!.textContent = "4 queries";
    overlay().insertAdjacentHTML("beforeend", `<button>Clear cache</button>`);
    await pastDebounce();

    expect(refresh).toHaveBeenCalledTimes(reads);
    expect(panelText()).not.toContain("Clear cache");

    // The page's own change is still one read.
    document.getElementById("refresh")!.textContent = "Reload";
    await waitUntil(() => panelText().includes("Reload"));
    expect(refresh).toHaveBeenCalledTimes(reads + 1);
  });

  it("reads again for the same change when the overlay is not in the list", async () => {
    const refresh = vi.spyOn(LiveTreeExtractor.prototype, "refresh");
    mount(document.body);
    await waitUntil(() => panelText().includes("Orders"));
    const reads = refresh.mock.calls.length;

    document.getElementById("status")!.textContent = "4 queries";
    await waitUntil(() => panelText().includes("4 queries"));

    expect(refresh).toHaveBeenCalledTimes(reads + 1);
  });

  it("follows a name the page takes from inside what it left out", async () => {
    document
      .getElementById("refresh")!
      .setAttribute("aria-labelledby", "status");
    mount(document.body, ["#dev-overlay"]);
    await waitUntil(() => panelText().includes("3 queries"));

    // The button's name is the overlay's text: kept, and kept current.
    document.getElementById("status")!.textContent = "4 queries";
    await waitUntil(() => panelText().includes("4 queries"));

    expect(panelText()).toContain("4 queries");
    expect(panelText()).not.toContain("status");
  });

  it("shows nothing of it as the preview of the element around it", async () => {
    // A wrapper whose only content is left out is a leaf, and a leaf's row
    // previews the text beneath it.
    const wrap = document.createElement("div");
    const held = overlay();
    held.replaceWith(wrap);
    wrap.append(held);
    mount(document.body, ["#dev-overlay"], "dom");
    await waitUntil(() => panelText().includes("Orders"));

    expect(panelText()).not.toContain("3 queries");
    expect(panelText()).not.toContain("Toggle panel");
  });

  it("still follows the page, and counts an overlay that mounts later", async () => {
    const mounted = overlay();
    mounted.remove();
    mount(document.body, ["#dev-overlay"]);
    await waitUntil(() => panelText().includes("Orders"));
    expect(excludedLines()).toEqual(["Excluded: #dev-overlay (0 elements)"]);

    document.body.insertBefore(mounted, container);
    document.getElementById("refresh")!.textContent = "Reload";
    await waitUntil(() => panelText().includes("Reload"));

    expect(excludedLines()).toEqual(["Excluded: #dev-overlay (1 element)"]);
    expect(panelText()).not.toContain("Toggle panel");
  });

  it("shows nothing for a root in the list, whatever mounts beside it", async () => {
    overlay().remove();
    const instance = mount(app(), ["#app"]);
    await waitUntil(() => excludedLines().length > 0);
    expect(panelText()).toBe("Empty tree");

    // A toast that is none of the list's widens any root there is to read.
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div role="status" id="toast">Saved</div>`,
    );
    await pastDebounce();

    expect(panelText()).toBe("Empty tree");
    expect(excludedLines()).toEqual(["Excluded: #app (1 element)"]);
    expect(instance.getTree().nodes.size).toBe(0);
  });

  it("follows a selector that matches by a data attribute", async () => {
    mount(document.body, ["[data-dev-overlay]"]);
    await waitUntil(() => panelText().includes("Toggle panel"));

    // The attribute alone: no class, no child and no text changes with it.
    overlay().setAttribute("data-dev-overlay", "");
    await waitUntil(() => !panelText().includes("Toggle panel"));
    expect(panelText()).toContain("Orders");
    expect(excludedLines()).toEqual([
      "Excluded: [data-dev-overlay] (1 element)",
    ]);

    overlay().removeAttribute("data-dev-overlay");
    await waitUntil(() => panelText().includes("Toggle panel"));
    expect(excludedLines()).toEqual([
      "Excluded: [data-dev-overlay] (0 elements)",
    ]);
  });

  it("gives a kept radio no tab stop when its group's is left out", async () => {
    overlay().innerHTML = `<input type="radio" name="plan" aria-label="Pro" checked>`;
    app().insertAdjacentHTML(
      "beforeend",
      `<input type="radio" name="plan" id="basic" aria-label="Basic">`,
    );
    mount(document.body, ["#dev-overlay"], "tab");
    await waitUntil(() => panelText().includes("Refresh"));
    expect(panelText()).toContain("Refresh");
    expect(panelText()).not.toContain("Basic");

    // A new name for it reads it again: still no stop.
    document.getElementById("basic")!.setAttribute("aria-label", "Basic plan");
    await pastDebounce();

    expect(panelText()).toContain("Refresh");
    expect(panelText()).not.toContain("Basic");
  });

  it("holds the list as it was given", async () => {
    const exclude = ["#dev-overlay"];
    const instance = mount(document.body, exclude);
    exclude.length = 0;

    expect(roles(instance)).not.toContain("status");
  });

  it("refuses a string that is not a selector, when it is created", () => {
    expect(() =>
      createInspector({ root: app(), container, exclude: ["##"] }),
    ).toThrow('Invalid exclude: "##".');
  });

  it("refuses a list that is not one", () => {
    expect(() =>
      createInspector({
        root: app(),
        container,
        exclude: "#dev-overlay" as unknown as string[],
      }),
    ).toThrow("createInspector: exclude must be an array of CSS selectors.");
  });
});
