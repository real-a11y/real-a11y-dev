import {
  extractA11yTree,
  LiveTreeExtractor,
  PANEL_HOST_ATTRIBUTE,
  type ExtractionResult,
} from "@real-a11y-dev/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TreePanel } from "./TreePanel.js";
import { TreeView } from "./TreeView.js";

/**
 * What a tree was read without (`source.exclude`), said over the tree in
 * every panel that shows one, and `TreeView` taking the list.
 */
describe("the panel's note on what its tree left out", () => {
  let host: HTMLElement;
  let container: HTMLElement;
  let originalScrollIntoView: typeof Element.prototype.scrollIntoView;

  beforeEach(() => {
    host = document.createElement("div");
    host.innerHTML = `
      <main><h1>Orders</h1><button>Refresh</button></main>
      <aside id="dev-overlay"><button>Toggle panel</button></aside>
      <aside class="chat"><button>Chat</button></aside>
      <aside class="chat"><button>Help</button></aside>
    `;
    document.body.appendChild(host);
    container = document.createElement("div");
    // As every panel's host is marked: out of the trees read here.
    container.setAttribute(PANEL_HOST_ATTRIBUTE, "");
    document.body.appendChild(container);
    originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () {};
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    host.remove();
    Element.prototype.scrollIntoView = originalScrollIntoView;
    vi.restoreAllMocks();
  });

  function panel(treeData: ExtractionResult): void {
    act(() => {
      render(
        <TreePanel
          treeData={treeData}
          viewMode="a11y"
          onViewModeChange={() => {}}
        />,
        container,
      );
    });
  }

  const lines = (): string[] =>
    Array.from(container.querySelectorAll(".sn-excluded li")).map((li) =>
      li.textContent!.replace(/\s+/g, " ").trim(),
    );

  async function waitUntil(fn: () => boolean, timeoutMs = 2000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("Timed out waiting for the panel");
  }

  it("lists each selector with what it matched, one or many or none", () => {
    panel(
      extractA11yTree(host, { exclude: ["#dev-overlay", ".chat", ".toast"] }),
    );

    expect(lines()).toEqual([
      "Excluded: #dev-overlay (1 element)",
      "Excluded: .chat (2 elements)",
      "Excluded: .toast (0 elements)",
    ]);
    expect(container.textContent).not.toContain("Toggle panel");
  });

  it("is a named list, with each selector as code", () => {
    panel(extractA11yTree(host, { exclude: ["#dev-overlay"] }));

    const note = container.querySelector(".sn-excluded")!;
    expect(note.tagName).toBe("UL");
    expect(note.getAttribute("aria-label")).toBe("Left out of this tree");
    expect(note.querySelector("code")!.textContent).toBe("#dev-overlay");
  });

  it("keeps a line for a selector the list names twice", () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});

    panel(extractA11yTree(host, { exclude: [".chat", ".chat"] }));

    expect(lines()).toEqual([
      "Excluded: .chat (2 elements)",
      "Excluded: .chat (2 elements)",
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("says nothing for a tree read with nothing left out", () => {
    panel(extractA11yTree(host));
    expect(container.querySelector(".sn-excluded")).toBeNull();

    panel(extractA11yTree(host, { exclude: [] }));
    expect(container.querySelector(".sn-excluded")).toBeNull();
  });

  it("is on a live tree read with `exclude`, which reads again only for another list", async () => {
    const refresh = vi.spyOn(LiveTreeExtractor.prototype, "refresh");
    const view = (exclude: string[]) =>
      render(<TreeView root={host} exclude={exclude} />, container);

    view(["#dev-overlay"]);
    await waitUntil(() => lines().length === 1);
    // The tree's own rows: the changes bar under it lists the rows removed.
    const rows = () => container.querySelector('[role="tree"]')!.textContent;
    expect(lines()).toEqual(["Excluded: #dev-overlay (1 element)"]);
    expect(rows()).not.toContain("Toggle panel");
    expect(rows()).toContain("Chat");
    const reads = refresh.mock.calls.length;

    // A new array holding the same selectors, as a caller's render makes.
    view(["#dev-overlay"]);
    await new Promise((r) => setTimeout(r, 60));
    expect(refresh).toHaveBeenCalledTimes(reads);

    view(["#dev-overlay", ".chat"]);
    await waitUntil(() => lines().length === 2);
    expect(refresh).toHaveBeenCalledTimes(reads + 1);
    expect(rows()).not.toContain("Chat");
  });
});
