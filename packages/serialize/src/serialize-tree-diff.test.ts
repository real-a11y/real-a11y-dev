import { diffTrees } from "@real-a11y-dev/core";
import { describe, it, expect, afterEach } from "vitest";

import {
  extract,
  serializeTreeDiff,
  type SemanticNode,
  type TreeDiff,
} from "./index.js";

/** A complete SemanticNode with test-relevant fields overridable. */
function mk(
  role: string,
  extra: {
    id?: string;
    name?: string;
    childIds?: string[];
    states?: Record<string, string | boolean>;
    properties?: Record<string, string>;
    textContent?: string | null;
    level?: string;
    value?: string;
  } = {},
): SemanticNode {
  return {
    id: extra.id ?? "sn-1",
    parentId: null,
    childIds: extra.childIds ?? [],
    depth: 0,
    dom: {
      tagName: "div",
      attributes: {},
      textContent: extra.textContent ?? null,
      descendantText: "",
      isHidden: false,
    },
    a11y: {
      role,
      name: extra.name ?? "",
      description: "",
      ...(extra.value !== undefined ? { value: extra.value } : {}),
      states: extra.states ?? {},
      properties: {
        ...(extra.level ? { level: extra.level } : {}),
        ...extra.properties,
      },
      isExposedToAT: true,
    },
    interaction: {
      isInteractive: false,
      actions: [],
      isFocusable: false,
      isEditable: false,
    },
    ui: {
      expanded: false,
      highlighted: false,
      matchesFilter: true,
      selected: false,
    },
  };
}

const empty: TreeDiff = { added: [], removed: [], changed: [] };

describe("serializeTreeDiff", () => {
  it("renders added, removed, and changed sections in order", () => {
    const before = mk("combobox", {
      id: "sn-c",
      name: "Country",
      states: { expanded: false },
    });
    const after = mk("combobox", {
      id: "sn-c",
      name: "Country",
      states: { expanded: true },
    });
    const diff: TreeDiff = {
      added: [mk("option", { id: "sn-1", name: "Spain" })],
      removed: [mk("listitem", { id: "sn-2", name: "Old entry" })],
      changed: [
        { id: "sn-c", before, after, changes: ["a11y.states.expanded"] },
      ],
    };
    expect(serializeTreeDiff(diff)).toBe(
      [
        '+ option "Spain"',
        '- listitem "Old entry"',
        '~ combobox "Country": a11y.states.expanded false → true',
      ].join("\n"),
    );
  });

  it("renders a childIds change as counts, never ids", () => {
    const before = mk("main", {
      id: "sn-m",
      name: "Results",
      childIds: ["sn-1", "sn-2", "sn-3"],
    });
    const after = mk("main", {
      id: "sn-m",
      name: "Results",
      childIds: ["sn-1", "sn-2", "sn-3", "sn-4", "sn-5"],
    });
    const out = serializeTreeDiff({
      ...empty,
      changed: [{ id: "sn-m", before, after, changes: ["childIds"] }],
    });
    expect(out).toBe('~ main "Results": childIds 3 children → 5 children');
    expect(out).not.toContain("sn-");
  });

  it("renders a pure child reorder as `reordered (N children)`, not an identical N → N", () => {
    // core flags childIds on an order change even when the count is unchanged.
    const before = mk("list", {
      id: "sn-l",
      name: "Tabs",
      childIds: ["sn-1", "sn-2", "sn-3"],
    });
    const after = mk("list", {
      id: "sn-l",
      name: "Tabs",
      childIds: ["sn-3", "sn-2", "sn-1"],
    });
    const out = serializeTreeDiff({
      ...empty,
      changed: [{ id: "sn-l", before, after, changes: ["childIds"] }],
    });
    expect(out).toBe('~ list "Tabs": childIds reordered (3 children)');
    expect(out).not.toContain("→"); // no misleading identical-sides arrow
    expect(out).not.toContain("sn-");
  });

  it("annotates (reordered) when membership AND order both changed", () => {
    const before = mk("list", {
      id: "sn-l",
      childIds: ["sn-1", "sn-2", "sn-3"],
    });
    // drop sn-3, and swap the surviving two
    const after = mk("list", { id: "sn-l", childIds: ["sn-2", "sn-1"] });
    expect(
      serializeTreeDiff({
        ...empty,
        changed: [{ id: "sn-l", before, after, changes: ["childIds"] }],
      }),
    ).toBe("~ list: childIds 3 children → 2 children (reordered)");
  });

  it("does not annotate (reordered) when survivors keep their order", () => {
    const before = mk("list", { id: "sn-l", childIds: ["sn-1", "sn-2"] });
    // prepend a new child — survivors sn-1, sn-2 stay in order
    const after = mk("list", {
      id: "sn-l",
      childIds: ["sn-9", "sn-1", "sn-2"],
    });
    expect(
      serializeTreeDiff({
        ...empty,
        changed: [{ id: "sn-l", before, after, changes: ["childIds"] }],
      }),
    ).toBe("~ list: childIds 2 children → 3 children");
  });

  it("singularizes a one-child count", () => {
    const before = mk("list", { id: "sn-l", childIds: [] });
    const after = mk("list", { id: "sn-l", childIds: ["sn-1"] });
    expect(
      serializeTreeDiff({
        ...empty,
        changed: [{ id: "sn-l", before, after, changes: ["childIds"] }],
      }),
    ).toBe("~ list: childIds 0 children → 1 child");
  });

  it("renders a field present on only one side as (unset)", () => {
    const before = mk("checkbox", { id: "sn-x", name: "Agree", states: {} });
    const after = mk("checkbox", {
      id: "sn-x",
      name: "Agree",
      states: { checked: true },
    });
    expect(
      serializeTreeDiff({
        ...empty,
        changed: [
          { id: "sn-x", before, after, changes: ["a11y.states.checked"] },
        ],
      }),
    ).toBe('~ checkbox "Agree": a11y.states.checked (unset) → true');
  });

  describe("values (ADR-0001)", () => {
    const search = {
      id: "sn-s",
      before: mk("textbox", { id: "sn-s", name: "Search" }),
      after: mk("textbox", { id: "sn-s", name: "Search", value: "hello" }),
      changes: ["a11y.value"],
    };
    const typed = { ...empty, changed: [search] };

    it("leaves a value change out by default — output as before values existed", () => {
      expect(serializeTreeDiff(typed)).toBe("(no changes)");
    });

    it("reports a value change with values on, without repeating it on the label", () => {
      expect(serializeTreeDiff(typed, { values: true })).toBe(
        '~ textbox "Search": a11y.value (unset) → "hello"',
      );
    });

    it("keeps a node's other changes when only its value line is hidden", () => {
      const both = {
        ...empty,
        changed: [
          {
            ...search,
            after: mk("textbox", {
              id: "sn-s",
              name: "Search",
              value: "hello",
              states: { invalid: true },
            }),
            changes: ["a11y.value", "a11y.states.invalid"],
          },
        ],
      };
      expect(serializeTreeDiff(both)).toBe(
        '~ textbox "Search": a11y.states.invalid (unset) → true',
      );
    });

    it("labels an added node with its value, redacted like a name", () => {
      const added = {
        ...empty,
        added: [mk("textbox", { name: "Code", value: "token-123" })],
      };
      expect(serializeTreeDiff(added)).toBe('+ textbox "Code"');
      expect(serializeTreeDiff(added, { values: true })).toBe(
        '+ textbox "Code" = "token-123"',
      );
      expect(
        serializeTreeDiff(added, { values: true, redact: [/token-\d+/] }),
      ).toBe('+ textbox "Code" = "[REDACTED]"');
    });
  });

  it("emits one line per changed field, labeling with the after-state", () => {
    const before = mk("heading", { id: "sn-h", name: "Intro", level: "2" });
    const after = mk("heading", {
      id: "sn-h",
      name: "Introduction",
      level: "3",
    });
    expect(
      serializeTreeDiff({
        ...empty,
        changed: [
          {
            id: "sn-h",
            before,
            after,
            changes: ["a11y.name", "a11y.properties.level"],
          },
        ],
      }),
    ).toBe(
      [
        '~ heading "Introduction" (level 3): a11y.name "Intro" → "Introduction"',
        '~ heading "Introduction" (level 3): a11y.properties.level "2" → "3"',
      ].join("\n"),
    );
  });

  it("renders (no changes) for an empty diff", () => {
    expect(serializeTreeDiff(empty)).toBe("(no changes)");
  });

  describe("focus transition", () => {
    const btn = mk("button", { id: "sn-b", name: "Open" });
    const dialog = mk("dialog", { id: "sn-d", name: "Settings" });

    it("renders when the focused node changed", () => {
      expect(
        serializeTreeDiff(empty, { focusBefore: btn, focusAfter: dialog }),
      ).toBe('focus: button "Open" → dialog "Settings"');
    });

    it("shows (none) for a focus-lost transition — the bug is visible", () => {
      expect(
        serializeTreeDiff(empty, { focusBefore: btn, focusAfter: null }),
      ).toBe('focus: button "Open" → (none)');
    });

    it("shows (none) on the before side when focus appeared", () => {
      expect(
        serializeTreeDiff(empty, { focusBefore: null, focusAfter: dialog }),
      ).toBe('focus: (none) → dialog "Settings"');
    });

    it("omits the line when focus did not move (same node)", () => {
      expect(
        serializeTreeDiff(empty, { focusBefore: btn, focusAfter: btn }),
      ).toBe("(no changes)");
    });

    it("requires BOTH sides — a one-sided call is not a false focus-lost/gained", () => {
      // undefined = "not supplied", distinct from null = "nothing focused".
      expect(serializeTreeDiff(empty, { focusBefore: btn })).toBe(
        "(no changes)",
      );
      expect(serializeTreeDiff(empty, { focusAfter: dialog })).toBe(
        "(no changes)",
      );
      // …but an explicit null on one side IS a real transition.
      expect(
        serializeTreeDiff(empty, { focusBefore: btn, focusAfter: null }),
      ).toBe('focus: button "Open" → (none)');
    });

    it("appends after the change sections", () => {
      const out = serializeTreeDiff(
        { ...empty, added: [mk("option", { id: "sn-o", name: "Spain" })] },
        { focusBefore: btn, focusAfter: dialog },
      );
      expect(out).toBe(
        '+ option "Spain"\nfocus: button "Open" → dialog "Settings"',
      );
    });
  });

  it("redacts names and string change values", () => {
    const before = mk("textbox", {
      id: "sn-t",
      name: "Email",
      textContent: "old@x.com",
    });
    const after = mk("textbox", {
      id: "sn-t",
      name: "Email",
      textContent: "new@x.com",
    });
    const out = serializeTreeDiff(
      {
        added: [mk("status", { id: "sn-s", name: "Saved 2 minutes ago" })],
        removed: [],
        changed: [{ id: "sn-t", before, after, changes: ["dom.textContent"] }],
      },
      { redact: [/\S+@\S+/, /\d+ minutes ago/] },
    );
    expect(out).toContain("[REDACTED]");
    expect(out).not.toContain("@x.com");
    expect(out).not.toContain("2 minutes ago");
  });

  it("redacts EVERY occurrence in a name and change value, not just the first", () => {
    // Regression: non-global `.replace` left the second match in place, both in
    // the node label (redacted name) and in the rendered `before → after` value.
    const out = serializeTreeDiff(
      {
        added: [],
        removed: [],
        changed: [
          {
            id: "sn-s",
            before: mk("status", {
              id: "sn-s",
              name: "Total $28.50 plus $2.00",
            }),
            after: mk("status", {
              id: "sn-s",
              name: "Total $30.00 plus $3.00",
            }),
            changes: ["a11y.name"],
          },
        ],
      },
      { redact: [/\$[\d.]+/] },
    );
    // Positive form: both occurrences masked, nothing over-blanked.
    expect(out).toContain("Total [REDACTED] plus [REDACTED]");
    for (const leaked of ["$28.50", "$2.00", "$30.00", "$3.00"]) {
      expect(out).not.toContain(leaked);
    }
  });

  it("never emits a node id (sn-) across any section", () => {
    const before = mk("list", { id: "sn-99", name: "Nav", childIds: ["sn-1"] });
    const after = mk("list", {
      id: "sn-99",
      name: "Nav",
      childIds: ["sn-1", "sn-2"],
    });
    const out = serializeTreeDiff({
      added: [mk("link", { id: "sn-2", name: "Home" })],
      removed: [mk("link", { id: "sn-3", name: "Gone" })],
      changed: [{ id: "sn-99", before, after, changes: ["childIds"] }],
    });
    expect(out).not.toMatch(/sn-/);
  });
});

describe("serializeTreeDiff — end to end with real extraction", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("diffs a real interaction: a listbox gains an option and a control expands", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <div role="region" aria-label="Picker">
        <button aria-expanded="false">Country</button>
        <ul role="listbox"><li role="option">Spain</li></ul>
      </div>`;
    document.body.appendChild(root);

    const before = extract(root);
    root.querySelector("button")!.setAttribute("aria-expanded", "true");
    root
      .querySelector("ul")!
      .insertAdjacentHTML("beforeend", '<li role="option">France</li>');
    const after = extract(root);

    const out = serializeTreeDiff(diffTrees(before, after));
    expect(out).toContain('+ option "France"');
    expect(out).toMatch(/~ button "Country": a11y\.states\.expanded/);
    // The pinned invariant: a committed diff never carries a node id.
    expect(out).not.toContain("sn-");
  });

  it("catches a pure child reorder (the regression a count-only diff would miss)", () => {
    const root = document.createElement("div");
    root.innerHTML = `<ul role="list"><li>A</li><li>B</li><li>C</li></ul>`;
    document.body.appendChild(root);

    const ul = root.querySelector("ul")!;
    const before = extract(root);
    // Reverse by re-appending the SAME <li> nodes (same WeakMap ids → a pure
    // reorder, not add/remove).
    [...ul.children].reverse().forEach((li) => ul.appendChild(li));
    const after = extract(root);

    const out = serializeTreeDiff(diffTrees(before, after));
    // The reorder is visible (not a silent `3 children → 3 children` no-op),
    // so a committed snapshot would flag this regression.
    expect(out).toMatch(/childIds reordered \(3 children\)/);
    expect(out).not.toContain("sn-");
  });
});

describe("serializeTreeDiff childIds: false", () => {
  /** A container's change from one child list to another. */
  function container(id: string, name: string, from: string[], to: string[]) {
    return {
      id,
      before: mk("list", { id, name, childIds: from }),
      after: mk("list", { id, name, childIds: to }),
      changes: ["childIds"],
    };
  }

  it("prints the childIds line by default", () => {
    const diff: TreeDiff = {
      added: [mk("listitem", { id: "sn-2", name: "Ship" })],
      removed: [],
      changed: [container("sn-l", "Todo", ["sn-1"], ["sn-1", "sn-2"])],
    };
    expect(serializeTreeDiff(diff)).toBe(
      '+ listitem "Ship"\n~ list "Todo": childIds 1 child → 2 children',
    );
    expect(serializeTreeDiff(diff, { childIds: true })).toBe(
      serializeTreeDiff(diff),
    );
  });

  it("leaves out the line for an add, a remove and a swap", () => {
    const add: TreeDiff = {
      added: [mk("listitem", { id: "sn-2", name: "Ship" })],
      removed: [],
      changed: [container("sn-l", "Todo", ["sn-1"], ["sn-1", "sn-2"])],
    };
    const remove: TreeDiff = {
      added: [],
      removed: [mk("listitem", { id: "sn-1", name: "Old" })],
      changed: [container("sn-l", "Todo", ["sn-1", "sn-2"], ["sn-2"])],
    };
    const swap: TreeDiff = {
      added: [mk("status", { id: "sn-9", name: "Cancelled." })],
      removed: [mk("button", { id: "sn-1", name: "Cancel" })],
      changed: [
        container("sn-r", "Status", ["sn-1", "sn-2"], ["sn-9", "sn-2"]),
      ],
    };
    expect(serializeTreeDiff(add, { childIds: false })).toBe(
      '+ listitem "Ship"',
    );
    expect(serializeTreeDiff(remove, { childIds: false })).toBe(
      '- listitem "Old"',
    );
    expect(serializeTreeDiff(swap, { childIds: false })).toBe(
      '+ status "Cancelled."\n- button "Cancel"',
    );
  });

  it("keeps the line when no +/- line explains it", () => {
    // A child moved between two lists: it is neither added nor removed.
    const move: TreeDiff = {
      added: [],
      removed: [],
      changed: [
        container("sn-a", "Todo", ["sn-1"], []),
        container("sn-b", "Done", [], ["sn-1"]),
      ],
    };
    expect(serializeTreeDiff(move, { childIds: false })).toBe(
      '~ list "Todo": childIds 1 child → 0 children\n' +
        '~ list "Done": childIds 0 children → 1 child',
    );
  });

  it("keeps the line for a reorder, alone or alongside an add", () => {
    const reorder: TreeDiff = {
      added: [],
      removed: [],
      changed: [container("sn-l", "L", ["sn-1", "sn-2"], ["sn-2", "sn-1"])],
    };
    const addAndReorder: TreeDiff = {
      added: [mk("listitem", { id: "sn-3", name: "New" })],
      removed: [],
      changed: [
        container("sn-l", "L", ["sn-1", "sn-2"], ["sn-2", "sn-1", "sn-3"]),
      ],
    };
    expect(serializeTreeDiff(reorder, { childIds: false })).toBe(
      '~ list "L": childIds reordered (2 children)',
    );
    expect(serializeTreeDiff(addAndReorder, { childIds: false })).toBe(
      '+ listitem "New"\n~ list "L": childIds 2 children → 3 children (reordered)',
    );
  });

  it("keeps the node's other changes", () => {
    const diff: TreeDiff = {
      added: [mk("listitem", { id: "sn-2", name: "Ship" })],
      removed: [],
      changed: [
        {
          id: "sn-l",
          before: mk("list", { id: "sn-l", name: "Todo", childIds: ["sn-1"] }),
          after: mk("list", {
            id: "sn-l",
            name: "Tasks",
            childIds: ["sn-1", "sn-2"],
          }),
          changes: ["a11y.name", "childIds"],
        },
      ],
    };
    expect(serializeTreeDiff(diff, { childIds: false })).toBe(
      '+ listitem "Ship"\n~ list "Tasks": a11y.name "Todo" → "Tasks"',
    );
  });
});

describe("serializeTreeDiff: a text change that is also a name change", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  /** A node whose name and direct text both change. */
  function retexted(
    role: string,
    from: { name: string; text: string | null },
    to: { name: string; text: string | null },
  ) {
    return {
      id: "sn-n",
      before: mk(role, { id: "sn-n", name: from.name, textContent: from.text }),
      after: mk(role, { id: "sn-n", name: to.name, textContent: to.text }),
      changes: ["a11y.name", "dom.textContent"],
    };
  }

  it("prints one a11y.name line when the text is the name on both sides", () => {
    const diff: TreeDiff = {
      ...empty,
      changed: [
        retexted(
          "status",
          { name: "", text: "" },
          { name: "Saved", text: "Saved" },
        ),
      ],
    };
    expect(serializeTreeDiff(diff)).toBe(
      '~ status "Saved": a11y.name "" → "Saved"',
    );
  });

  it("keeps both lines when the text differs from the name on either side", () => {
    // A label that stays put on one side and not the other.
    const diff: TreeDiff = {
      ...empty,
      changed: [
        retexted(
          "button",
          { name: "Save", text: "Old" },
          { name: "New", text: "New" },
        ),
      ],
    };
    expect(serializeTreeDiff(diff)).toBe(
      [
        '~ button "New": a11y.name "Save" → "New"',
        '~ button "New": dom.textContent "Old" → "New"',
      ].join("\n"),
    );
  });

  it("keeps the text line when the name did not change", () => {
    const before = mk("button", {
      id: "sn-b",
      name: "Save",
      textContent: "Old",
    });
    const after = mk("button", {
      id: "sn-b",
      name: "Save",
      textContent: "New",
    });
    const diff: TreeDiff = {
      ...empty,
      changed: [{ id: "sn-b", before, after, changes: ["dom.textContent"] }],
    };
    expect(serializeTreeDiff(diff)).toBe(
      '~ button "Save": dom.textContent "Old" → "New"',
    );
  });

  it("keeps the text line of a diff whose a11y.name change was filtered out", () => {
    // A caller that drops `a11y.name` from `changes` gets no name line, so the
    // text line is the only one left to say what changed.
    const change = retexted(
      "paragraph",
      { name: "Pending", text: "Pending" },
      { name: "Cancelled", text: "Cancelled" },
    );
    const diff: TreeDiff = {
      ...empty,
      changed: [{ ...change, changes: ["dom.textContent"] }],
    };
    expect(serializeTreeDiff(diff)).toBe(
      '~ paragraph "Cancelled": dom.textContent "Pending" → "Cancelled"',
    );
  });

  it("keeps the text line where the node has no text on one side", () => {
    // `null` text is not an empty name: the two lines say different things.
    const diff: TreeDiff = {
      ...empty,
      changed: [
        retexted(
          "paragraph",
          { name: "", text: null },
          { name: "Done", text: "Done" },
        ),
      ],
    };
    expect(serializeTreeDiff(diff)).toBe(
      [
        '~ paragraph "Done": a11y.name "" → "Done"',
        '~ paragraph "Done": dom.textContent null → "Done"',
      ].join("\n"),
    );
  });

  it("redacts the line it keeps", () => {
    const diff: TreeDiff = {
      ...empty,
      changed: [
        retexted(
          "status",
          { name: "", text: "" },
          { name: "Saved at 10:42", text: "Saved at 10:42" },
        ),
      ],
    };
    expect(serializeTreeDiff(diff, { redact: [/\d{2}:\d{2}/] })).toBe(
      '~ status "Saved at [REDACTED]": a11y.name "" → "Saved at [REDACTED]"',
    );
  });

  it("prints each text change once in a real extraction, and keeps the ones that differ", () => {
    const root = document.createElement("main");
    root.innerHTML = `
      <p role="status"></p>
      <p>Pending</p>
      <button aria-label="Save">Old</button>
      <span id="lbl">Delete</span><button aria-labelledby="lbl">Old</button>
      <h2>Step <em>one</em></h2>`;
    document.body.appendChild(root);

    const before = extract(root);
    root.querySelector("[role=status]")!.textContent = "That hour is closed.";
    root.querySelectorAll("p")[1]!.textContent = "Cancelled";
    root.querySelector("[aria-label]")!.textContent = "New";
    root.querySelector("[aria-labelledby]")!.textContent = "New";
    root.querySelector("h2")!.firstChild!.textContent = "Part ";
    const after = extract(root);

    expect(serializeTreeDiff(diffTrees(before, after))).toBe(
      [
        '~ status "That hour is closed.": a11y.name "" → "That hour is closed."',
        '~ paragraph "Cancelled": a11y.name "Pending" → "Cancelled"',
        '~ button "Save": dom.textContent "Old" → "New"',
        '~ button "Delete": dom.textContent "Old" → "New"',
        '~ heading "Part one" (level 2): a11y.name "Step one" → "Part one"',
        '~ heading "Part one" (level 2): dom.textContent "Step" → "Part"',
      ].join("\n"),
    );
  });

  it("leaves diffTrees' own change list alone", () => {
    const root = document.createElement("div");
    root.innerHTML = `<p role="status"></p>`;
    document.body.appendChild(root);

    const before = extract(root);
    root.querySelector("p")!.textContent = "Saved";
    const [change] = diffTrees(before, extract(root)).changed;

    expect(change!.changes).toEqual(["a11y.name", "dom.textContent"]);
  });
});

describe("serializeTreeDiff: a11y.relations", () => {
  /** A combobox whose active descendant is `target`, over two options. */
  const page = (target: string | undefined) => {
    const spain = mk("option", { id: "o-es", name: "Spain" });
    const france = mk("option", { id: "o-fr", name: "France" });
    const combo = mk("combobox", { id: "c", name: "Country" });
    if (target) combo.a11y.relations = { activedescendant: [target] };
    return new Map([
      ["c", combo],
      ["o-es", spain],
      ["o-fr", france],
    ]);
  };

  it("names the target by role and name when activedescendant moves", () => {
    const diff = diffTrees(page("o-es"), page("o-fr"));
    expect(serializeTreeDiff(diff)).toBe(
      '~ combobox "Country": a11y.relations.activedescendant option "Spain" → option "France"',
    );
  });

  it("prints (none) for a key that appears, and never an id", () => {
    const diff = diffTrees(page(undefined), page("o-es"));
    const text = serializeTreeDiff(diff);
    expect(text).toBe(
      '~ combobox "Country": a11y.relations.activedescendant (none) → option "Spain"',
    );
    expect(text).not.toContain("o-es");
  });

  it("reports no change when the lists are equal", () => {
    expect(serializeTreeDiff(diffTrees(page("o-es"), page("o-es")))).toBe(
      "(no changes)",
    );
  });

  it("labels each side from its own tree when a target was renamed in the same step", () => {
    const before = page("o-es");
    const after = page("o-fr");
    after.set("o-es", mk("option", { id: "o-es", name: "España" }));
    expect(serializeTreeDiff(diffTrees(before, after))).toBe(
      [
        '~ combobox "Country": a11y.relations.activedescendant option "Spain" → option "France"',
        '~ option "España": a11y.name "Spain" → "España"',
      ].join("\n"),
    );
  });
});
