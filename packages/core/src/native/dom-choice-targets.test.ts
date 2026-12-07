import { describe, expect, it } from "vitest";

import {
  domChoiceReads,
  domChoiceTargets,
  type DomChoiceNode,
} from "./dom-choice-targets.js";

let nextId = 1;

/** An element as `DOM.getDocument` describes it, with a fresh backend id. */
const el = (
  tag: string,
  attributes: Record<string, string> = {},
  children: DomChoiceNode[] = [],
  extra: Partial<DomChoiceNode> = {},
): DomChoiceNode => ({
  backendNodeId: nextId++,
  nodeType: 1,
  nodeName: tag.toUpperCase(),
  localName: tag,
  attributes: Object.entries(attributes).flat(),
  children,
  ...extra,
});

const doc = (...children: DomChoiceNode[]): DomChoiceNode => ({
  backendNodeId: nextId++,
  nodeType: 9,
  nodeName: "#document",
  children: [el("html", {}, [el("body", {}, children)])],
});

/** A listbox inside a `role="presentation"` wrapper with id `id`. */
const wrappedListbox = (id: string) => {
  const option = el("li", { role: "option", "aria-selected": "true" });
  const listbox = el("ul", { role: "listbox" }, [option]);
  const wrapper = el("div", { id, role: "presentation" }, [listbox]);
  return { wrapper, listbox, option };
};

describe("where the DOM says a sensitive field's choice is made", () => {
  it("is what a sensitive field names in aria-controls or aria-owns, whole", () => {
    for (const relation of ["aria-controls", "aria-owns"]) {
      const { wrapper, listbox, option } = wrappedListbox("p");
      const field = el("input", {
        autocomplete: "cc-number",
        [relation]: "other p",
      });
      expect(
        [...domChoiceTargets(doc(field, wrapper))].sort(),
        relation,
      ).toEqual([wrapper, listbox, option].map((n) => n.backendNodeId).sort());
    }
  });

  it("is nothing for an ordinary field, or a relation another attribute makes", () => {
    const { wrapper } = wrappedListbox("p");
    expect(
      domChoiceTargets(doc(el("input", { "aria-controls": "p" }), wrapper))
        .size,
    ).toBe(0);
    expect(
      domChoiceTargets(
        doc(
          el("input", { autocomplete: "cc-number", "aria-describedby": "p" }),
          wrapper,
        ),
      ).size,
    ).toBe(0);
  });

  it("is what a combobox around one names, its role read as the tree reads it", () => {
    for (const role of ["combobox", "x-combo combobox", "COMBOBOX"]) {
      const { wrapper, option } = wrappedListbox("p");
      const combobox = el("div", { role, "aria-controls": "p" }, [
        el("div", {}, [el("input", { type: "password" })]),
      ]);
      expect(
        domChoiceTargets(doc(combobox, wrapper)).has(option.backendNodeId!),
        role,
      ).toBe(true);
    }
    // A group around one is not a combobox. (A combobox token anywhere in
    // the list counts: the tree can skip the tokens before it.)
    for (const role of ["group"]) {
      const { wrapper } = wrappedListbox("p");
      const around = el("div", { role, "aria-controls": "p" }, [
        el("input", { type: "password" }),
      ]);
      expect(domChoiceTargets(doc(around, wrapper)).size, role).toBe(0);
    }
  });

  it("counts a field slotted into a combobox in a shadow tree", () => {
    const { wrapper, option } = wrappedListbox("p");
    const slot = el("slot");
    const field = el("input", { autocomplete: "cc-exp-month" }, [], {
      assignedSlot: { backendNodeId: slot.backendNodeId! },
    });
    const shadow: DomChoiceNode = {
      backendNodeId: nextId++,
      nodeType: 11,
      nodeName: "#document-fragment",
      children: [
        el("div", { role: "combobox", "aria-controls": "p" }, [slot]),
        wrapper,
      ],
    };
    const host = el("x-field", {}, [field], { shadowRoots: [shadow] });
    expect(domChoiceTargets(doc(host)).has(option.backendNodeId!)).toBe(true);
  });

  it("resolves each id in the field's own tree scope", () => {
    const outside = wrappedListbox("p");
    const inside = wrappedListbox("p");
    const shadow: DomChoiceNode = {
      backendNodeId: nextId++,
      nodeType: 11,
      nodeName: "#document-fragment",
      children: [
        el("input", { autocomplete: "cc-number", "aria-controls": "p" }),
        inside.wrapper,
      ],
    };
    const targets = domChoiceTargets(
      doc(outside.wrapper, el("div", {}, [], { shadowRoots: [shadow] })),
    );
    expect(targets.has(inside.option.backendNodeId!)).toBe(true);
    expect(targets.has(outside.option.backendNodeId!)).toBe(false);
  });

  it("is every element that carries a repeated id", () => {
    // A responsive page renders the form twice, a hidden copy first: Chromium
    // relates the field to the first, but the visible popup is the second.
    const first = wrappedListbox("p");
    const later = wrappedListbox("p");
    const targets = domChoiceTargets(
      doc(
        first.wrapper,
        el("input", { autocomplete: "cc-number", "aria-controls": "p" }),
        later.wrapper,
      ),
    );
    expect(targets.has(first.option.backendNodeId!)).toBe(true);
    expect(targets.has(later.option.backendNodeId!)).toBe(true);
  });

  it("is the choice container around every element that carries the active id", () => {
    // Two copies of a form, the hidden one first; Chromium resolves the
    // field's aria-activedescendant to the first.
    const copy = () => {
      const option = el("li", {
        id: "o3",
        role: "option",
        "aria-selected": "true",
      });
      const listbox = el("ul", { role: "listbox" }, [option]);
      const field = el("input", {
        role: "combobox",
        autocomplete: "cc-exp-month",
        "aria-activedescendant": "o3",
      });
      return { field, listbox, option, form: el("div", {}, [field, listbox]) };
    };
    const hidden = copy();
    const shown = copy();
    const targets = domChoiceTargets(doc(hidden.form, shown.form));
    for (const { listbox, option } of [hidden, shown]) {
      expect(targets.has(listbox.backendNodeId!)).toBe(true);
      expect(targets.has(option.backendNodeId!)).toBe(true);
    }
  });

  it("takes a choice role behind another token as the container", () => {
    // `region listbox`: the tree skips the unnamed region and reads a listbox.
    const other = el("li", { role: "option", "aria-selected": "true" });
    const option = el("li", { id: "o3", role: "option" });
    const listbox = el("ul", { role: "region listbox" }, [other, option]);
    const field = el("input", {
      role: "combobox",
      autocomplete: "cc-exp-month",
      "aria-activedescendant": "o3",
    });
    const targets = domChoiceTargets(doc(field, listbox));
    expect(targets.has(other.backendNodeId!)).toBe(true);
  });

  it("counts no field an author shadow host leaves unslotted", () => {
    // Not rendered, so in no combobox; a user-agent root (a <details>'s)
    // slots its children without saying so, and they still count.
    for (const [type, counts] of [
      ["open", false],
      ["user-agent", true],
    ] as const) {
      const { wrapper, option } = wrappedListbox("p");
      const shadow: DomChoiceNode = {
        backendNodeId: nextId++,
        nodeType: 11,
        nodeName: "#document-fragment",
        shadowRootType: type,
        children: [],
      };
      const combobox = el(
        "div",
        { role: "combobox", "aria-controls": "p" },
        [el("input", { autocomplete: "cc-number" })],
        { shadowRoots: [shadow] },
      );
      expect(
        domChoiceTargets(doc(combobox, wrapper)).has(option.backendNodeId!),
        type,
      ).toBe(counts);
    }
  });

  it("keeps a frame's fields to its own document", () => {
    const { wrapper, option } = wrappedListbox("p");
    const frame = el("iframe", {}, [], {
      contentDocument: doc(
        el("input", { autocomplete: "cc-number", "aria-controls": "p" }),
      ),
    });
    expect(
      domChoiceTargets(doc(frame, wrapper)).has(option.backendNodeId!),
    ).toBe(false);
  });

  it("marks what the markup marks chosen where Chromium's tree doesn't say", () => {
    // Chromium reports no `current`, and no `pressed` on an option.
    const current = el("li", { role: "option", "aria-current": "date" });
    const pressed = el("li", { role: "option", "aria-pressed": "mixed" });
    const plain = el("li", {
      role: "option",
      "aria-current": "false",
      "aria-pressed": "false",
    });
    const field = el("input", { autocomplete: "cc-exp", "aria-controls": "p" });
    const list = el("ul", { id: "p", role: "listbox" }, [
      current,
      pressed,
      plain,
    ]);
    expect([...domChoiceReads(doc(field, list)).chosen].sort()).toEqual(
      [current, pressed].map((n) => n.backendNodeId).sort(),
    );
    // A page with no sensitive field has no choice to withhold.
    const ordinary = el("input", { "aria-controls": "p" });
    expect(domChoiceReads(doc(ordinary, list)).chosen.size).toBe(0);
  });

  it("lists every choice item a sensitive field names by itself, with what it holds", () => {
    const part = el("span");
    const named = el("li", { id: "o3", role: "option" }, [part]);
    const copy = el("li", { id: "o3", role: "option" });
    const other = el("li", { role: "option" });
    const list = el("ul", { role: "listbox" }, [other, named]);
    const hidden = el("ul", { role: "listbox", hidden: "" }, [copy]);
    const field = el("input", {
      autocomplete: "cc-exp-month",
      "aria-controls": "o3",
    });
    // Every copy of the id, hidden or not, and what sits inside one.
    expect([...domChoiceReads(doc(field, hidden, list)).items].sort()).toEqual(
      [copy, named, part].map((n) => n.backendNodeId).sort(),
    );
    // A list the field names is a popup, not an item.
    const listField = el("input", {
      autocomplete: "cc-exp-month",
      "aria-controls": "l",
    });
    const named2 = el("ul", { id: "l", role: "listbox" }, [
      el("li", { role: "option" }),
    ]);
    expect(domChoiceReads(doc(listField, named2)).items.size).toBe(0);
    // An active descendant outside any choice container is one.
    const bare = el("div", { id: "a", role: "option" });
    const active = el("input", {
      autocomplete: "cc-exp-month",
      "aria-activedescendant": "a",
    });
    expect([...domChoiceReads(doc(active, bare)).items]).toEqual([
      bare.backendNodeId,
    ]);
    // An ordinary field names nothing to withhold.
    const ordinary = el("input", { "aria-controls": "o3" });
    expect(domChoiceReads(doc(ordinary, list)).items.size).toBe(0);
  });

  it("is the outermost choice container around the active element", () => {
    // A radio group nested in a grid: the grid's chosen row sits outside it.
    const radio = el("div", { id: "r1", role: "radio" });
    const group = el("div", { role: "radiogroup" }, [radio]);
    const row = el("div", { role: "row", "aria-selected": "true" });
    const grid = el("div", { role: "grid" }, [row, group]);
    const field = el("input", {
      autocomplete: "cc-exp",
      "aria-activedescendant": "r1",
    });
    const targets = domChoiceTargets(doc(field, grid));
    for (const node of [grid, row, group, radio]) {
      expect(targets.has(node.backendNodeId!)).toBe(true);
    }
  });

  it("stops at a container around the field itself, unless it is the only one", () => {
    // A data grid around the field keeps its own rows; the editor's list
    // box is the popup.
    const option = el("li", { id: "o3", role: "option" });
    const listbox = el("ul", { role: "listbox" }, [option]);
    const field = el("input", {
      autocomplete: "cc-exp",
      "aria-activedescendant": "o3",
    });
    const row = el("div", { role: "row", "aria-selected": "true" });
    const grid = el("div", { role: "grid" }, [
      row,
      el("div", { role: "row" }, [field, listbox]),
    ]);
    const targets = domChoiceTargets(doc(grid));
    expect(targets.has(option.backendNodeId!)).toBe(true);
    expect(targets.has(listbox.backendNodeId!)).toBe(true);
    expect(targets.has(row.backendNodeId!)).toBe(false);
    // A field inside its own list box: that list box is its popup.
    const own = el("li", { id: "o4", role: "option" });
    const chosen = el("li", { role: "option", "aria-selected": "true" });
    const inside = el("input", {
      autocomplete: "cc-exp",
      "aria-activedescendant": "o4",
    });
    const list = el("ul", { role: "listbox" }, [chosen, inside, own]);
    expect(domChoiceTargets(doc(list)).has(chosen.backendNodeId!)).toBe(true);
  });
});
