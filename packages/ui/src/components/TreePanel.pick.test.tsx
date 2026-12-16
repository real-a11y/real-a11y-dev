import {
  extractA11yTree,
  extractDomTree,
  type ExtractionResult,
} from "@real-a11y-dev/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { TreePanel } from "./TreePanel.js";

/**
 * A pick in the TAB view and in the role-filter list. Both lists keep their own
 * selected row, so a pick used to be acknowledged there and then dropped: the
 * selection stayed where it was, and nothing said why.
 */
describe("TreePanel pick in the list views", () => {
  let host: HTMLElement;
  let container: HTMLElement;
  let originalScrollIntoView: typeof Element.prototype.scrollIntoView;

  beforeEach(() => {
    host = document.createElement("div");
    host.innerHTML = `
      <main>
        <h1>Orders</h1>
        <label>Search <input id="search"></label>
        <button id="open-aria">Delete order (ARIA modal)</button>
        <button id="open-native">Delete order (native dialog)</button>
        <a href="/home" id="home"><img id="logo" src="logo.png" alt="Home"></a>
      </main>
    `;
    document.body.appendChild(host);
    container = document.createElement("div");
    document.body.appendChild(container);
    originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () {};
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    host.remove();
    Element.prototype.scrollIntoView = originalScrollIntoView;
  });

  function panel(
    treeData: ExtractionResult,
    props: Record<string, unknown> = {},
  ) {
    act(() => {
      render(
        <TreePanel
          treeData={treeData}
          viewMode="a11y"
          onViewModeChange={() => {}}
          enablePicker
          {...props}
        />,
        container,
      );
    });
  }

  function idOf(tree: ExtractionResult, elementId: string): string {
    const node = [...tree.nodes.values()].find(
      (n) =>
        "dom" in n &&
        (n as { dom?: { attributes?: Record<string, string> } }).dom?.attributes
          ?.id === elementId,
    );
    if (!node) throw new Error(`no node for #${elementId}`);
    return node.id;
  }

  function idByRole(tree: ExtractionResult, role: string): string {
    const node = [...tree.nodes.values()].find((n) => n.a11y.role === role);
    if (!node) throw new Error(`no ${role} node`);
    return node.id;
  }

  const selectedOption = () =>
    container.querySelector('[role="option"][aria-selected="true"]')
      ?.textContent ?? null;
  const status = () =>
    container.querySelector('[role="status"]')?.textContent ?? null;

  it("selects a picked tab stop's row in the TAB view", () => {
    const tree = extractA11yTree(host);
    const handled = vi.fn();
    panel(tree, { viewMode: "tab", onPickedNodeHandled: handled });
    expect(selectedOption()).toContain("Search");

    panel(tree, {
      viewMode: "tab",
      pickedNodeId: idOf(tree, "open-native"),
      onPickedNodeHandled: handled,
    });

    expect(handled).toHaveBeenCalled();
    expect(selectedOption()).toContain("Delete order (native dialog)");
    expect(selectedOption()).toMatch(/^3/);
    expect(status()).toBe("");
  });

  it("says so when the picked element isn't a tab stop, and keeps the selection", () => {
    const tree = extractA11yTree(host);
    panel(tree, { viewMode: "tab" });
    panel(tree, {
      viewMode: "tab",
      pickedNodeId: idByRole(tree, "heading"),
    });

    expect(selectedOption()).toContain("Search");
    expect(status()).toBe('The picked heading "Orders" is not a tab stop.');
  });

  it("selects the tab stop a picked element sits inside, and names both", () => {
    const tree = extractA11yTree(host);
    panel(tree, { viewMode: "tab" });
    panel(tree, { viewMode: "tab", pickedNodeId: idOf(tree, "logo") });

    expect(selectedOption()).toMatch(/^4link/);
    expect(status()).toBe(
      'The picked img "Home" is inside tab stop 4, link "Home".',
    );
  });

  it("selects a picked tab stop plainly when the tab data is a separate read", () => {
    const tree = extractA11yTree(host);
    const dom = extractDomTree(host);
    panel(tree, { viewMode: "tab", tabData: dom });
    panel(tree, {
      viewMode: "tab",
      tabData: dom,
      pickedNodeId: idOf(tree, "open-native"),
    });

    expect(selectedOption()).toContain("Delete order (native dialog)");
    expect(status()).toBe("");
  });

  it("climbs from an icon to its link through the tab data's own parents", () => {
    const tree = extractA11yTree(host);
    const dom = extractDomTree(host);
    panel(tree, { viewMode: "tab", tabData: dom });
    panel(tree, {
      viewMode: "tab",
      tabData: dom,
      pickedNodeId: idOf(tree, "logo"),
    });

    expect(selectedOption()).toMatch(/link/);
    expect(status()).toContain("is inside tab stop");
  });

  it("selects the row of a ghost stop the a11y tree dropped", () => {
    host.innerHTML = `<main><div aria-hidden="true"><button id="ghost">Close</button></div><button id="end">End</button></main>`;
    const tree = extractA11yTree(host);
    const dom = extractDomTree(host);
    expect(tree.nodes.has(idOf(dom, "ghost"))).toBe(false);
    panel(tree, { viewMode: "tab", tabData: dom });
    panel(tree, {
      viewMode: "tab",
      tabData: dom,
      pickedNodeId: idOf(dom, "ghost"),
    });

    expect(selectedOption()).toContain("Close");
    expect(status()).toBe("");
  });

  it("clears a search that hides the picked tab stop", () => {
    const tree = extractA11yTree(host);
    panel(tree, { viewMode: "tab" });
    const search = container.querySelector<HTMLInputElement>(
      'input[aria-label="Search tree nodes"]',
    )!;
    act(() => {
      search.value = "ARIA modal";
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(selectedOption()).toContain("Delete order (ARIA modal)");

    panel(tree, { viewMode: "tab", pickedNodeId: idOf(tree, "open-native") });

    expect(search.value).toBe("");
    expect(selectedOption()).toContain("Delete order (native dialog)");
  });

  it("selects a picked row in the role-filter list", () => {
    const tree = extractA11yTree(host);
    panel(tree, { defaultRoleFilter: "button" });
    expect(selectedOption()).toContain("Delete order (ARIA modal)");

    panel(tree, {
      defaultRoleFilter: "button",
      pickedNodeId: idOf(tree, "open-native"),
    });

    expect(selectedOption()).toContain("Delete order (native dialog)");
  });

  it("shows a pick outside the role-filter list in the tree", () => {
    const tree = extractA11yTree(host);
    const heading = idByRole(tree, "heading");
    panel(tree, { defaultRoleFilter: "button" });
    panel(tree, { defaultRoleFilter: "button", pickedNodeId: heading });

    expect(container.querySelector('[role="listbox"]')).toBeNull();
    expect(
      container.querySelector(
        `[data-node-id="${heading}"][aria-selected="true"]`,
      ),
    ).not.toBeNull();
  });

  it("doesn't replay an old pick when the TAB view mounts again", () => {
    const tree = extractA11yTree(host);
    const picked = idOf(tree, "open-native");
    panel(tree, { viewMode: "tab" });
    panel(tree, { viewMode: "tab", pickedNodeId: picked });
    expect(selectedOption()).toContain("Delete order (native dialog)");

    panel(tree, { viewMode: "a11y", pickedNodeId: null });
    panel(tree, { viewMode: "tab", pickedNodeId: null });

    expect(selectedOption()).toContain("Search");
  });

  it("selects the row a pick sits inside in the role-filter list", () => {
    const tree = extractA11yTree(host);
    panel(tree, { defaultRoleFilter: "link" });
    panel(tree, {
      defaultRoleFilter: "link",
      pickedNodeId: idOf(tree, "logo"),
    });

    expect(selectedOption()).toContain("Home");
    expect(status()).toBe('The picked img "Home" is inside link "Home".');
  });

  it("clears a search that would hide a pick shown in the tree", () => {
    const tree = extractA11yTree(host);
    const input = idOf(tree, "search");
    panel(tree, { defaultRoleFilter: "heading" });
    const search = container.querySelector<HTMLInputElement>(
      'input[aria-label="Search tree nodes"]',
    )!;
    act(() => {
      search.value = "orders";
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    panel(tree, { defaultRoleFilter: "heading", pickedNodeId: input });

    expect(search.value).toBe("");
    expect(
      container.querySelector(
        `[data-node-id="${input}"][aria-selected="true"]`,
      ),
    ).not.toBeNull();
  });

  it("says nothing of which option a sensitive field's popup has chosen", () => {
    host.innerHTML =
      `<input role="combobox" aria-label="Month" aria-expanded="true" aria-controls="lb" autocomplete="cc-exp-month">` +
      `<ul role="listbox" id="lb" aria-label="Months">` +
      `<li role="option" id="jan" tabindex="-1">01</li>` +
      `<li role="option" id="mar" tabindex="0" aria-selected="true">03</li></ul>`;
    const tree = extractA11yTree(host);
    panel(tree, { viewMode: "tab" });
    const before = selectedOption();

    const answers = ["mar", "jan"].map((id) => {
      panel(tree, { viewMode: "tab", pickedNodeId: idOf(tree, id) });
      return [selectedOption(), status()];
    });

    // The chosen option (03, the tab stop) and another one get one answer.
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]).toEqual([
      before,
      "The picked option is in a field whose choice is withheld, so the TAB view doesn't say whether it is a tab stop.",
    ]);
    expect(container.textContent).not.toContain("03");
  });

  it("opens the tree to a pick made in the TAB view", () => {
    const tree = extractA11yTree(host);
    const button = idOf(tree, "open-native");
    for (const node of tree.nodes.values()) {
      if (node.ui && node.childIds.length > 0) node.ui.expanded = false;
    }
    panel(tree, { viewMode: "tab" });
    panel(tree, { viewMode: "tab", pickedNodeId: button });
    panel(tree, { viewMode: "a11y", pickedNodeId: null });

    expect(
      container.querySelector(
        `[data-node-id="${button}"][aria-selected="true"]`,
      ),
    ).not.toBeNull();
  });

  it("gives the tree focus when a pick clears the focused role-filter list", async () => {
    const tree = extractA11yTree(host);
    panel(tree, { defaultRoleFilter: "button" });
    act(() => {
      container.querySelector<HTMLElement>('[role="listbox"]')!.focus();
    });
    panel(tree, {
      defaultRoleFilter: "button",
      pickedNodeId: idByRole(tree, "heading"),
    });
    await new Promise((r) => requestAnimationFrame(() => r(null)));

    expect(document.activeElement?.getAttribute("role")).toBe("tree");
  });

  it("leaves focus on a list box of the page's own", async () => {
    const pageList = document.createElement("div");
    pageList.setAttribute("role", "listbox");
    pageList.tabIndex = 0;
    document.body.appendChild(pageList);
    const tree = extractA11yTree(host);
    panel(tree, { defaultRoleFilter: "button" });
    pageList.focus();
    panel(tree, {
      defaultRoleFilter: "button",
      pickedNodeId: idByRole(tree, "heading"),
    });
    await new Promise((r) => requestAnimationFrame(() => r(null)));

    expect(document.activeElement).toBe(pageList);
    pageList.remove();
  });
});
