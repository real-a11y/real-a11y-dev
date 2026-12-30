import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, it, expect, beforeEach, afterEach } from "vitest";

import { FilteredListView, type FilteredListItem } from "./FilteredList.js";

/**
 * The panel's role-filtered list view — the heading outline, the link list, the
 * form-control list. Chrome's tree maps its matches onto `FilteredListItem`s
 * (`NativeTreeView.tsx`) and the list renders them. Written in JSX rather than
 * `h()` calls because the props are the interesting part of each case and JSX
 * keeps them readable.
 */

function item(id: string, label: string, level?: number): FilteredListItem {
  return { id, label, level, states: [], actions: [] };
}

const HEADINGS: FilteredListItem[] = [
  item("h1", "Overview", 1),
  item("h2", "Install", 2),
  item("h3", "Troubleshooting", 3),
];

describe("FilteredListView", () => {
  let container: HTMLDivElement;
  let originalScrollIntoView: typeof Element.prototype.scrollIntoView;

  beforeEach(() => {
    // jsdom does not implement scrollIntoView; stub so the
    // keep-the-selected-option-visible effect can run.
    originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () {};

    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    Element.prototype.scrollIntoView = originalScrollIntoView;
  });

  function options(): HTMLElement[] {
    return [...container.querySelectorAll('[role="option"]')] as HTMLElement[];
  }

  function listbox(): HTMLElement {
    const el = container.querySelector('[role="listbox"]');
    if (!el) throw new Error("no listbox rendered");
    return el as HTMLElement;
  }

  function noop() {}

  function show(
    props: Partial<Parameters<typeof FilteredListView>[0]> = {},
  ): void {
    act(() => {
      render(
        <FilteredListView
          items={HEADINGS}
          roleFilter="heading"
          query=""
          onHighlight={noop}
          onActivate={noop}
          onGoToTree={noop}
          {...props}
        />,
        container,
      );
    });
  }

  it("offers Move to only where the page can be highlighted", () => {
    const buttons = () =>
      [...container.querySelectorAll(".sn-list-action-btn")].map(
        (b) => b.textContent,
      );
    show();
    expect(buttons()).toEqual(["Activate", "Move to"]);
    show({ onHighlight: undefined });
    expect(buttons()).toEqual(["Activate"]);
  });

  describe("a scope change with the list showing", () => {
    // `h2` and `h3` sit under the scope; `h1` is outside it.
    const inScope = HEADINGS.slice(1);

    function selectedLabel(): string | null | undefined {
      return container.querySelector('[role="option"][aria-selected="true"]')
        ?.textContent;
    }

    it("keeps the selected item when leaving the scope adds matches ahead of it", () => {
      // Regression (Devin Review): the list kept its index, so leaving the
      // scope moved the selection from Troubleshooting to Install, and
      // Enter would have acted on a row nobody picked.
      show({ items: inScope, scopeRootId: "section" });
      act(() => {
        listbox().dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
        );
      });
      expect(selectedLabel()).toBe("H3Troubleshooting");

      show({ items: HEADINGS, scopeRootId: null });
      expect(options()).toHaveLength(3);
      expect(selectedLabel()).toBe("H3Troubleshooting");
    });

    it("falls back to the first item when the selected one leaves the scope", () => {
      show({ scopeRootId: null }); // Overview is selected
      show({ items: inScope, scopeRootId: "section" });
      expect(selectedLabel()).toBe("H2Install");
    });
  });

  it("says a scoped list is empty in this scope", () => {
    show({ items: [], scopeRootId: "p1" });
    expect(container.querySelector(".sn-empty")?.textContent).toBe(
      "No headings found in this scope",
    );
  });

  it("lists its items with heading levels", () => {
    show();
    expect(options().map((el) => el.textContent)).toEqual([
      "H1Overview",
      "H2Install",
      "H3Troubleshooting",
    ]);
    expect(container.textContent).toContain("3 items");

    // Level drives the indent, so the outline reads as a hierarchy.
    const indents = options().map((el) => el.style.paddingLeft);
    expect(indents).toEqual(["", "24px", "40px"]);
  });

  it("moves the selection with ArrowDown and reports each highlight", () => {
    const highlighted: string[] = [];
    show({ onHighlight: (id) => highlighted.push(id) });

    expect(options()[0]?.getAttribute("aria-selected")).toBe("true");

    act(() => {
      listbox().dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });

    expect(options()[1]?.getAttribute("aria-selected")).toBe("true");
    expect(highlighted).toEqual(["h2"]);
    // The rows never hold DOM focus, so the active option is announced through
    // aria-activedescendant on the container instead.
    expect(listbox().getAttribute("aria-activedescendant")).toBe(
      "sn-filtered-opt-1",
    );

    // End jumps to the last match rather than walking off it.
    act(() => {
      listbox().dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true }),
      );
    });
    expect(options()[2]?.getAttribute("aria-selected")).toBe("true");
    expect(highlighted).toEqual(["h2", "h3"]);
  });

  it("steps back with ArrowUp, jumps with Home, and stops at either end", () => {
    const highlighted: string[] = [];
    show({ onHighlight: (id) => highlighted.push(id) });
    const press = (key: string) => {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        listbox().dispatchEvent(event);
      });
      return event;
    };
    const selected = () =>
      options().findIndex((el) => el.getAttribute("aria-selected") === "true");

    // Already on the first row: ArrowUp stays there, and still claims the key
    // and reports the row.
    expect(press("ArrowUp").defaultPrevented).toBe(true);
    expect(selected()).toBe(0);
    expect(highlighted).toEqual(["h1"]);

    expect(press("End").defaultPrevented).toBe(true);
    expect(selected()).toBe(2);
    // ArrowDown stops at the last row.
    expect(press("ArrowDown").defaultPrevented).toBe(true);
    expect(selected()).toBe(2);
    press("ArrowUp");
    expect(selected()).toBe(1);
    expect(press("Home").defaultPrevented).toBe(true);
    expect(selected()).toBe(0);
    expect(highlighted).toEqual(["h1", "h3", "h3", "h2", "h1"]);

    // An arrow key drops a pending type-ahead: "i" finds Install, and after
    // the arrow "o" starts a new search rather than extending it to "io".
    press("i");
    expect(selected()).toBe(1);
    press("ArrowDown");
    expect(selected()).toBe(2);
    press("o");
    expect(selected()).toBe(0);

    // In an empty list the keys are claimed and select nothing.
    show({ items: [], onHighlight: (id) => highlighted.push(id) });
    const before = highlighted.length;
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
      expect(press(key).defaultPrevented).toBe(true);
    }
    expect(highlighted).toHaveLength(before);
  });

  it("runs a row's action on Enter and the stepper keys, and types ahead on the rest", () => {
    const calls: string[] = [];
    const props: Partial<Parameters<typeof FilteredListView>[0]> = {
      roleFilter: "form",
      items: [
        { ...item("vol", "Volume"), actions: ["increment", "decrement"] },
        { ...item("ok", "Accept"), actions: ["click"] },
        item("list", "Options"),
      ],
      onHighlight: (id) => calls.push(`highlight ${id}`),
      onActivate: (id, action) => calls.push(`activate ${id} ${action}`),
      onGoToTree: (id) => calls.push(`tree ${id}`),
    };
    const press = (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      act(() => {
        listbox().dispatchEvent(event);
      });
      return { claimed: event.defaultPrevented, calls: calls.splice(0) };
    };

    show(props);
    // Plain Enter names no action; the stepper keys name their step.
    expect(press("Enter")).toEqual({
      claimed: true,
      calls: ["activate vol undefined"],
    });
    expect(press("Enter", { shiftKey: true })).toEqual({
      claimed: true,
      calls: ["activate vol decrement"],
    });
    expect(press("+")).toEqual({
      claimed: true,
      calls: ["activate vol increment"],
    });

    // Held back while another action is in flight, and still claimed. It
    // doesn't fall back to a highlight or the tree.
    show({ ...props, activateDisabled: true });
    expect(press("Enter")).toEqual({ claimed: true, calls: [] });
    expect(press("+")).toEqual({ claimed: true, calls: [] });

    // Type-ahead claims a key that matches no row, and leaves one held with a
    // modifier to the browser.
    show(props);
    expect(press("a", { ctrlKey: true })).toEqual({
      claimed: false,
      calls: [],
    });
    expect(press("z")).toEqual({ claimed: true, calls: [] });
    press("Home");
    expect(press("a")).toEqual({ claimed: true, calls: ["highlight ok"] });
    // Enter drops the pending "a": "o" starts a new search.
    expect(press("Enter").calls).toEqual(["activate ok undefined"]);
    expect(press("o").calls).toEqual(["highlight list"]);

    // A row with nothing to do is highlighted, or opened in the tree where
    // the page can't be highlighted. A held-back action doesn't stop either.
    show({ ...props, activateDisabled: true });
    expect(press("Enter").calls).toEqual(["highlight list"]);
    show({ ...props, onHighlight: undefined });
    expect(press("Enter").calls).toEqual(["tree list"]);

    // An empty list leaves a type-ahead key alone, and claims Enter.
    show({ ...props, items: [] });
    expect(press("a")).toEqual({ claimed: false, calls: [] });
    expect(press("Enter")).toEqual({ claimed: true, calls: [] });
  });

  it("says what the search left nothing of", () => {
    show({ items: [], query: "nothing here" });
    expect(options()).toHaveLength(0);
    expect(container.textContent).toContain(
      'No headings found matching "nothing here"',
    );
  });

  it("gives a name its whole text as a tooltip, and shows it whole with Show full names", () => {
    const long = "A heading whose text runs on far past the width of a panel";
    show({ items: [item("h1", long, 1)] });
    expect(
      container.querySelector(".sn-filtered-name")?.getAttribute("title"),
    ).toBe(long);
    expect(listbox().classList.contains("sn-filtered-list--full-names")).toBe(
      false,
    );
    show({ items: [item("h1", long, 1)], showFullNames: true });
    expect(listbox().classList.contains("sn-filtered-list--full-names")).toBe(
      true,
    );
  });
});
