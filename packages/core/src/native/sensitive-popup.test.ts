import { describe, expect, it } from "vitest";

import { withholdSensitiveFieldNames } from "./sensitive-names.js";
import {
  carriesChoiceState,
  dropChoiceStates,
  fieldRelationRoots,
  sensitiveChoiceHosts,
  sensitiveChoiceReach,
  sensitivePopupRoots,
} from "./sensitive-popup.js";
import { indexNativeAX, type RawAXNameNode } from "./value-regions.js";

/** A combobox at backend 10 relating to backend 20, a wrapper around a list. */
const nodes = (relation: string): RawAXNameNode[] => [
  {
    nodeId: "1",
    backendDOMNodeId: 10,
    role: { value: "combobox" },
    properties: [
      {
        name: relation,
        value: {
          type: "idrefList",
          relatedNodes: [{ backendDOMNodeId: 20 }],
        },
      },
    ],
  },
  { nodeId: "2", backendDOMNodeId: 20, childIds: ["3"] },
  { nodeId: "3", backendDOMNodeId: 30, childIds: ["4"] },
  { nodeId: "4", backendDOMNodeId: 40 },
  { nodeId: "5", backendDOMNodeId: 50 },
];

describe("what a field controls or owns", () => {
  it("follows aria-controls and aria-owns, as Chromium resolves them", () => {
    for (const relation of ["controls", "owns"]) {
      const raw = nodes(relation);
      const index = indexNativeAX(raw);
      expect(
        fieldRelationRoots(index, raw[0]!).map((n) => n.nodeId),
        relation,
      ).toEqual(["2"]);
      expect([...sensitiveChoiceReach(index, ["1"])].sort(), relation).toEqual([
        "2",
        "3",
        "4",
      ]);
    }
  });

  it("follows no other relation", () => {
    for (const relation of ["labelledby", "describedby", "flowto", "details"]) {
      const raw = nodes(relation);
      expect(
        [...sensitiveChoiceReach(indexNativeAX(raw), ["1"])],
        relation,
      ).toEqual([]);
    }
  });

  it("skips a target the tree doesn't hold, and visits a shared one once", () => {
    const raw = nodes("controls");
    raw[0]!.properties!.push({
      name: "owns",
      value: {
        type: "idrefList",
        relatedNodes: [{ backendDOMNodeId: 20 }, { backendDOMNodeId: 99 }],
      },
    });
    const index = indexNativeAX(raw);
    expect(fieldRelationRoots(index, raw[0]!).map((n) => n.nodeId)).toEqual([
      "2",
    ]);
    expect(sensitiveChoiceReach(index, ["1"]).size).toBe(3);
  });
});

describe("the nodes whose relations reach a sensitive field's popup", () => {
  it("are the field and each combobox around it", () => {
    // An ARIA 1.1 combobox: the wrapper carries the relation, the textbox
    // inside it is the sensitive field.
    const raw: RawAXNameNode[] = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "combobox" },
      },
      {
        nodeId: "3",
        parentId: "2",
        childIds: ["4"],
        role: { value: "generic" },
      },
      { nodeId: "4", parentId: "3", role: { value: "textbox" } },
    ];
    const byId = indexNativeAX(raw).byId;
    expect(sensitiveChoiceHosts(byId, ["4"]).map((n) => n.nodeId)).toEqual([
      "4",
      "2",
    ]);
    // A field outside any combobox is its own only host.
    expect(sensitiveChoiceHosts(byId, ["2"]).map((n) => n.nodeId)).toEqual([
      "2",
    ]);
  });
});

describe("the choice containers in a sensitive field's popup", () => {
  /** A field at backend 10 controlling a wrapper (20) around `role` (30). */
  const popup = (role: string, selected: boolean): RawAXNameNode[] => [
    {
      nodeId: "1",
      backendDOMNodeId: 10,
      role: { value: "combobox" },
      properties: [
        {
          name: "controls",
          value: {
            type: "idrefList",
            relatedNodes: [{ backendDOMNodeId: 20 }],
          },
        },
      ],
    },
    {
      nodeId: "2",
      backendDOMNodeId: 20,
      role: { value: "generic" },
      childIds: ["3"],
    },
    {
      nodeId: "3",
      backendDOMNodeId: 30,
      role: { value: role },
      childIds: ["4"],
    },
    {
      nodeId: "4",
      backendDOMNodeId: 40,
      role: { value: "option" },
      properties: [{ name: "selected", value: { value: selected } }],
    },
  ];
  const rootsOf = (raw: RawAXNameNode[], fields = ["1"]) => [
    ...sensitivePopupRoots(indexNativeAX(raw), fields),
  ];

  it("are the containers a choice is made in, under what the field controls", () => {
    for (const role of [
      "listbox",
      "grid",
      "treegrid",
      "tree",
      "menu",
      "radiogroup",
    ]) {
      expect(rootsOf(popup(role, true)), role).toEqual(["3"]);
    }
    // A dialog holds anything.
    expect(rootsOf(popup("dialog", true))).toEqual([]);
  });

  it("hold a choice, or lend none", () => {
    expect(rootsOf(popup("listbox", false))).toEqual([]);
  });

  it("hold a choice marked by any choice state, a choice item's checked among them", () => {
    /** `popup("menu")` with its item in `role` carrying `state` = `value`. */
    const marked = (role: string, state: string, value: unknown) => {
      const raw = popup("menu", false);
      raw[3] = {
        ...raw[3]!,
        role: { value: role },
        properties: [{ name: state, value: { value } }],
      };
      return raw;
    };
    for (const [role, state, value] of [
      ["menuitemradio", "checked", "true"],
      ["menuitemcheckbox", "checked", "mixed"],
      ["option", "checked", "true"],
      ["radio", "checked", "true"],
      ["treeitem", "checked", "true"],
      ["button", "pressed", "true"],
      ["option", "pressed", "mixed"],
    ] as const) {
      expect(rootsOf(marked(role, state, value)), `${role} ${state}`).toEqual([
        "3",
      ]);
    }
    // An item the DOM marks chosen where the tree doesn't say: an option
    // marked current, its backend id in `chosen`.
    const unmarked = marked("option", "focusable", true);
    expect(rootsOf(unmarked)).toEqual([]);
    expect([
      ...sensitivePopupRoots(
        indexNativeAX(unmarked),
        ["1"],
        undefined,
        new Set([40]),
      ),
    ]).toEqual(["3"]);
    // A checkbox is its own control; an unchecked item marks nothing.
    for (const [role, state, value] of [
      ["checkbox", "checked", "true"],
      ["switch", "checked", "true"],
      ["menuitemradio", "checked", "false"],
      ["button", "pressed", "false"],
    ] as const) {
      expect(rootsOf(marked(role, state, value)), `${role} ${state}`).toEqual(
        [],
      );
    }
  });

  it("are only a sensitive field's", () => {
    expect(rootsOf(popup("listbox", true), [])).toEqual([]);
  });
});

describe("where a sensitive field's choice is made, beyond its relations", () => {
  const option = (nodeId: string, parentId: string, selected = true) => ({
    nodeId,
    parentId,
    backendDOMNodeId: Number(nodeId) * 10,
    role: { value: "option" },
    properties: [{ name: "selected", value: { value: selected } }],
  });

  it("is everything a combobox around the field holds, with no relation", () => {
    // The field is not the wrapper's direct child, so Chromium relates it to
    // nothing; the listbox sits beside it in the wrapper.
    const raw: RawAXNameNode[] = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3", "5"],
        role: { value: "combobox" },
      },
      {
        nodeId: "3",
        parentId: "2",
        childIds: ["4"],
        role: { value: "generic" },
      },
      { nodeId: "4", parentId: "3", role: { value: "textbox" } },
      {
        nodeId: "5",
        parentId: "2",
        childIds: ["6"],
        role: { value: "listbox" },
      },
      option("6", "5"),
    ];
    const index = indexNativeAX(raw);
    expect([...sensitiveChoiceReach(index, ["4"])].sort()).toEqual([
      "2",
      "3",
      "4",
      "5",
      "6",
    ]);
    expect([...sensitivePopupRoots(index, ["4"])]).toEqual(["5"]);
    // The same when a transport reads the wrapper itself as the field.
    expect([...sensitivePopupRoots(index, ["2"])]).toEqual(["5"]);
  });

  it("is the choice container the field's aria-activedescendant sits in", () => {
    const raw: RawAXNameNode[] = [
      { nodeId: "1", childIds: ["2", "11"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        role: { value: "combobox" },
        properties: [
          {
            name: "activedescendant",
            value: { type: "idref", relatedNodes: [{ backendDOMNodeId: 120 }] },
          },
        ],
      },
      {
        nodeId: "11",
        parentId: "1",
        childIds: ["12"],
        role: { value: "listbox" },
      },
      option("12", "11"),
    ];
    const index = indexNativeAX(raw);
    expect([...sensitiveChoiceReach(index, ["2"])].sort()).toEqual([
      "11",
      "12",
    ]);
    expect([...sensitivePopupRoots(index, ["2"])]).toEqual(["11"]);
  });

  it("is the field itself when it is a choice container, a multi-row <select>", () => {
    const raw: RawAXNameNode[] = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "listbox" },
      },
      option("3", "2"),
    ];
    const index = indexNativeAX(raw);
    expect([...sensitivePopupRoots(index, ["2"])]).toEqual(["2"]);
    // Nothing chosen lends nothing.
    raw[2] = option("3", "2", false);
    expect([...sensitivePopupRoots(indexNativeAX(raw), ["2"])]).toEqual([]);
  });

  /**
   * A sensitive combobox (backend 20) whose `aria-controls` names a
   * `role="presentation"` wrapper (backend 40) Chromium leaves out: the field
   * carries no relation, and the wrapper has no node. A button is labelled by
   * the listbox inside it.
   */
  const dropped = (): RawAXNameNode[] => [
    { nodeId: "1", childIds: ["2", "5", "9"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      backendDOMNodeId: 20,
      role: { value: "combobox" },
    },
    {
      nodeId: "5",
      parentId: "1",
      backendDOMNodeId: 50,
      childIds: ["6"],
      role: { value: "listbox" },
    },
    { ...option("6", "5"), name: { value: "Visa 1111" } },
    {
      nodeId: "9",
      parentId: "1",
      backendDOMNodeId: 90,
      role: { value: "button" },
      name: { value: "Visa 1111" },
      properties: [
        {
          name: "labelledby",
          value: {
            type: "idrefList",
            relatedNodes: [{ backendDOMNodeId: 50 }],
          },
        },
      ],
    },
  ];

  it("is what the DOM says a relation Chromium dropped leads to", () => {
    const index = indexNativeAX(dropped());
    expect([...sensitiveChoiceReach(index, ["2"])]).toEqual([]);
    // The DOM walk's answer: the wrapper's subtree, which has no node.
    const targets = new Set([40, 50, 60]);
    expect([...sensitiveChoiceReach(index, ["2"], targets)].sort()).toEqual([
      "5",
      "6",
    ]);
    expect([...sensitivePopupRoots(index, ["2"], targets)]).toEqual(["5"]);
  });

  it("withholds a name that reads the popup there", () => {
    const named = (choiceTargets?: Set<number>) =>
      withholdSensitiveFieldNames(dropped(), ["2"], [], { choiceTargets }).find(
        (n) => n.nodeId === "9",
      )?.name?.value;
    expect(named()).toBe("Visa 1111");
    expect(named(new Set([40, 50, 60]))).toBe("[redacted]");
  });

  it("is nothing for a page with no sensitive field", () => {
    const raw: RawAXNameNode[] = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "listbox" },
      },
      option("3", "2"),
    ];
    expect(sensitiveChoiceReach(indexNativeAX(raw), []).size).toBe(0);
  });
});

describe("the states a sensitive popup's choice is withheld from", () => {
  it("are the choice states: selected anywhere, a choice item's checked, pressed", () => {
    const states = {
      selected: true,
      checked: true,
      pressed: "mixed",
      expanded: true,
      disabled: true,
    };
    for (const role of [
      "option",
      "treeitem",
      "menuitemradio",
      "menuitemcheckbox",
      "radio",
    ]) {
      const kept: Record<string, unknown> = { ...states };
      expect(carriesChoiceState(kept, role), role).toBe(true);
      dropChoiceStates(kept, role);
      expect(kept, role).toEqual({ expanded: true, disabled: true });
    }
  });

  it("keep a checkbox's or switch's own checked", () => {
    for (const role of ["checkbox", "switch"]) {
      const kept: Record<string, unknown> = { checked: true, pressed: true };
      dropChoiceStates(kept, role);
      expect(kept, role).toEqual({ checked: true });
      expect(carriesChoiceState({ checked: true }, role), role).toBe(false);
    }
  });
});

describe("the popup an active descendant reaches", () => {
  it("is every choice container above it, not only the nearest", () => {
    // A field whose active descendant is a radio in a group nested in a
    // grid: the grid, and its chosen row outside the group, are the popup.
    const raw: RawAXNameNode[] = [
      { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "combobox" },
        properties: [
          {
            name: "activedescendant",
            value: { type: "idref", relatedNodes: [{ backendDOMNodeId: 60 }] },
          },
        ],
      },
      {
        nodeId: "3",
        parentId: "1",
        backendDOMNodeId: 30,
        role: { value: "grid" },
        childIds: ["4", "5"],
      },
      {
        nodeId: "4",
        parentId: "3",
        backendDOMNodeId: 40,
        role: { value: "row" },
        properties: [{ name: "selected", value: { value: true } }],
      },
      {
        nodeId: "5",
        parentId: "3",
        backendDOMNodeId: 50,
        role: { value: "radiogroup" },
        childIds: ["6"],
      },
      {
        nodeId: "6",
        parentId: "5",
        backendDOMNodeId: 60,
        role: { value: "radio" },
      },
    ];
    expect([...sensitiveChoiceReach(indexNativeAX(raw), ["2"])].sort()).toEqual(
      ["3", "4", "5", "6"],
    );
  });

  it("stops at a container around the field itself, a data grid it sits in", () => {
    // A grid holding a chosen row and, in another row, the field and the
    // list box its active descendant sits in.
    const raw: RawAXNameNode[] = [
      { nodeId: "1", childIds: ["3"], role: { value: "RootWebArea" } },
      {
        nodeId: "3",
        parentId: "1",
        backendDOMNodeId: 30,
        role: { value: "grid" },
        childIds: ["4", "5"],
      },
      {
        nodeId: "4",
        parentId: "3",
        backendDOMNodeId: 40,
        role: { value: "row" },
        properties: [{ name: "selected", value: { value: true } }],
      },
      {
        nodeId: "5",
        parentId: "3",
        backendDOMNodeId: 50,
        role: { value: "row" },
        childIds: ["2", "7"],
      },
      {
        nodeId: "2",
        parentId: "5",
        backendDOMNodeId: 20,
        role: { value: "combobox" },
        properties: [
          {
            name: "activedescendant",
            value: { type: "idref", relatedNodes: [{ backendDOMNodeId: 80 }] },
          },
        ],
      },
      {
        nodeId: "7",
        parentId: "5",
        backendDOMNodeId: 70,
        role: { value: "listbox" },
        childIds: ["8"],
      },
      {
        nodeId: "8",
        parentId: "7",
        backendDOMNodeId: 80,
        role: { value: "option" },
      },
    ];
    expect([...sensitiveChoiceReach(indexNativeAX(raw), ["2"])].sort()).toEqual(
      ["7", "8"],
    );
  });

  it("takes a list box around the field when it is the only container", () => {
    // A field inside its own list box: that list box is its popup.
    const raw: RawAXNameNode[] = [
      { nodeId: "1", childIds: ["3"], role: { value: "RootWebArea" } },
      {
        nodeId: "3",
        parentId: "1",
        backendDOMNodeId: 30,
        role: { value: "listbox" },
        childIds: ["4", "2", "5"],
      },
      {
        nodeId: "4",
        parentId: "3",
        backendDOMNodeId: 40,
        role: { value: "option" },
        properties: [{ name: "selected", value: { value: true } }],
      },
      {
        nodeId: "2",
        parentId: "3",
        backendDOMNodeId: 20,
        role: { value: "combobox" },
        properties: [
          {
            name: "activedescendant",
            value: { type: "idref", relatedNodes: [{ backendDOMNodeId: 50 }] },
          },
        ],
      },
      {
        nodeId: "5",
        parentId: "3",
        backendDOMNodeId: 50,
        role: { value: "option" },
      },
    ];
    expect(sensitiveChoiceReach(indexNativeAX(raw), ["2"]).has("4")).toBe(true);
  });
});

describe("an option a sensitive field names by itself", () => {
  // `<input autocomplete="cc-exp-month" aria-controls="o3">` over a listbox of
  // two options; `<button aria-labelledby="o3">` and one described by it.
  // Chromium lends the option's text to both (see the browser package's
  // controlled-option-name e2e test).
  const page = (relation = "controls"): RawAXNameNode[] => [
    {
      nodeId: "1",
      childIds: ["2", "3", "6", "7"],
      role: { value: "RootWebArea" },
    },
    {
      nodeId: "2",
      parentId: "1",
      backendDOMNodeId: 20,
      role: { value: "combobox" },
      name: { value: "Month" },
      properties: [
        {
          name: relation,
          value: {
            type: "idrefList",
            relatedNodes: [{ backendDOMNodeId: 50 }],
          },
        },
      ],
    },
    {
      nodeId: "3",
      parentId: "1",
      childIds: ["4", "5"],
      role: { value: "listbox" },
      name: { value: "Months" },
    },
    {
      nodeId: "4",
      parentId: "3",
      backendDOMNodeId: 40,
      role: { value: "option" },
      name: { value: "01" },
    },
    {
      nodeId: "5",
      parentId: "3",
      backendDOMNodeId: 50,
      role: { value: "option" },
      name: { value: "03" },
    },
    {
      nodeId: "6",
      parentId: "1",
      role: { value: "button" },
      name: { value: "03" },
      properties: [
        {
          name: "labelledby",
          value: {
            type: "idrefList",
            relatedNodes: [{ backendDOMNodeId: 50 }],
          },
        },
      ],
    },
    {
      nodeId: "7",
      parentId: "1",
      role: { value: "button" },
      name: { value: "Pay" },
      description: { value: "03" },
      properties: [
        {
          name: "describedby",
          value: {
            type: "idrefList",
            relatedNodes: [{ backendDOMNodeId: 50 }],
          },
        },
      ],
    },
  ];
  const read = (raw: RawAXNameNode[], fieldIds: string[]) =>
    Object.fromEntries(
      withholdSensitiveFieldNames(raw, fieldIds).map((n) => [
        n.nodeId,
        [n.name?.value, n.description?.value],
      ]),
    );

  it("is withheld from a name or description read from it", () => {
    for (const relation of ["controls", "owns"]) {
      const out = read(page(relation), ["2"]);
      expect(out["6"], relation).toEqual(["[redacted]", undefined]);
      expect(out["7"], relation).toEqual(["Pay", undefined]);
      // The options keep their own names: the tree carries no relation.
      expect(out["4"], relation).toEqual(["01", undefined]);
      expect(out["5"], relation).toEqual(["03", undefined]);
    }
  });

  it("is withheld when the field's active descendant is the option, outside any list", () => {
    // `aria-activedescendant` on a bare option: no choice container around
    // it, so the option itself is what the field points at.
    const raw = page("activedescendant").map((n) =>
      n.nodeId === "3" ? { ...n, role: { value: "group" } } : n,
    );
    const out = read(raw, ["2"]);
    expect(out["6"]).toEqual(["[redacted]", undefined]);
    expect(out["7"]).toEqual(["Pay", undefined]);
  });

  it("is withheld when the markup alone says the field names it", () => {
    // Chromium reported no relation (a hidden option, or one id of several);
    // the document walk did (`domChoiceReads`'s items, by backend id).
    const raw = page("flowto");
    const out = Object.fromEntries(
      withholdSensitiveFieldNames(raw, ["2"], [], {
        choiceItems: new Set([50]),
      }).map((n) => [n.nodeId, [n.name?.value, n.description?.value]]),
    );
    expect(out["6"]).toEqual(["[redacted]", undefined]);
    expect(out["7"]).toEqual(["Pay", undefined]);
    expect(out["5"]).toEqual(["03", undefined]);
  });

  it("is read as is when no sensitive field names it", () => {
    const out = read(page(), []);
    expect(out["6"]).toEqual(["03", undefined]);
    expect(out["7"]).toEqual(["Pay", "03"]);
  });
});

describe("a withheld name folded into the name around it", () => {
  // A sensitive combobox controls a listbox (backend 30) whose chosen option
  // holds a mark labelled by a hidden "chosen" span; Chromium names the
  // option from its content, "03 chosen".
  const contents = [{ type: "contents", value: { value: "03 chosen" } }];
  const page = (): RawAXNameNode[] => [
    { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      backendDOMNodeId: 20,
      role: { value: "combobox" },
      name: { value: "Month" },
      properties: [
        {
          name: "controls",
          value: {
            type: "idrefList",
            relatedNodes: [{ backendDOMNodeId: 30 }],
          },
        },
      ],
    },
    {
      nodeId: "3",
      parentId: "1",
      backendDOMNodeId: 30,
      childIds: ["4", "5"],
      role: { value: "listbox" },
      name: {
        value: "Months",
        sources: [
          {
            type: "attribute",
            attribute: "aria-label",
            value: { value: "Months" },
          },
        ],
      },
    },
    {
      nodeId: "4",
      parentId: "3",
      backendDOMNodeId: 40,
      role: { value: "option" },
      name: { value: "01" },
      properties: [{ name: "selected", value: { value: false } }],
    },
    {
      nodeId: "5",
      parentId: "3",
      backendDOMNodeId: 50,
      childIds: ["6", "7"],
      role: { value: "option" },
      name: { value: "03 chosen", sources: contents },
      properties: [{ name: "selected", value: { value: true } }],
    },
    {
      nodeId: "6",
      parentId: "5",
      backendDOMNodeId: 60,
      role: { value: "StaticText" },
      name: { value: "03" },
    },
    {
      nodeId: "7",
      parentId: "5",
      backendDOMNodeId: 70,
      role: { value: "image" },
      name: { value: "chosen" },
      properties: [
        {
          name: "labelledby",
          value: {
            type: "idrefList",
            relatedNodes: [{ backendDOMNodeId: 80 }],
          },
        },
      ],
    },
  ];
  const names = (raw: RawAXNameNode[], fieldIds: string[]) =>
    Object.fromEntries(
      withholdSensitiveFieldNames(raw, fieldIds).map((n) => [
        n.nodeId,
        n.name?.value,
      ]),
    );

  it("withholds the option's name the mark's name was folded into", () => {
    const out = names(page(), ["2"]);
    expect(out["7"]).toBe("[redacted]");
    expect(out["5"]).toBe("[redacted]");
    // Not past a name from something else, nor an option with nothing withheld.
    expect(out["3"]).toBe("Months");
    expect(out["4"]).toBe("01");
  });

  it("folds only where the outer name holds the withheld text, through unnamed nodes", () => {
    // The option sits in an unnamed group inside the listbox; the page,
    // named by its title, holds no "chosen".
    const raw = page().map((n) => {
      if (n.nodeId === "1") {
        const title = [
          {
            type: "relatedElement",
            nativeSource: "title",
            value: { value: "Pay" },
          },
        ];
        return { ...n, name: { value: "Pay", sources: title } };
      }
      if (n.nodeId === "3") return { ...n, childIds: ["4", "9"] };
      if (n.nodeId === "5") return { ...n, parentId: "9" };
      return n;
    });
    raw.push({
      nodeId: "9",
      parentId: "3",
      childIds: ["5"],
      role: { value: "group" },
    });
    const out = names(raw, ["2"]);
    expect(out["5"]).toBe("[redacted]");
    expect(out["3"]).toBe("Months");
    expect(out["1"]).toBe("Pay");
  });

  it("folds into an option named by an aria-labelledby that reaches the mark", () => {
    const raw = page().map((n) =>
      n.nodeId === "5"
        ? {
            ...n,
            name: {
              value: "03 chosen",
              sources: [
                {
                  type: "relatedElement",
                  attribute: "aria-labelledby",
                  value: { value: "03 chosen" },
                },
              ],
            },
            properties: [
              ...(n.properties ?? []),
              {
                name: "labelledby",
                value: {
                  type: "idrefList",
                  relatedNodes: [
                    { backendDOMNodeId: 60 },
                    { backendDOMNodeId: 70 },
                  ],
                },
              },
            ],
          }
        : n,
    );
    expect(names(raw, ["2"])["5"]).toBe("[redacted]");
  });

  it("folds a field's value withheld from a reference into the link around it", () => {
    // `<a><span role="img" aria-labelledby="cc"></span></a>` beside a card
    // input: the image reads the field's value, and the link its image.
    const raw: RawAXNameNode[] = [
      { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "textbox" },
        name: { value: "Card" },
        value: { value: "4111111111111111" },
      },
      {
        nodeId: "3",
        parentId: "1",
        backendDOMNodeId: 30,
        childIds: ["4"],
        role: { value: "link" },
        name: { value: "4111111111111111" },
      },
      {
        nodeId: "4",
        parentId: "3",
        backendDOMNodeId: 40,
        role: { value: "image" },
        name: { value: "4111111111111111" },
        properties: [
          {
            name: "labelledby",
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 20 }],
            },
          },
        ],
      },
    ];
    const out = names(raw, ["2"]);
    expect(out["4"]).toBe("[redacted]");
    expect(out["3"]).toBe("[redacted]");
  });

  it("folds a field's value withheld inside a label into the control it labels", () => {
    // `<label for="x">Pay <span role="img" aria-labelledby="card"></span></label>
    // <input id="x">`: Chromium reports the label as the input's labelledby.
    const labelled = (backendDOMNodeId: number) => [
      {
        name: "labelledby",
        value: { type: "nodeList", relatedNodes: [{ backendDOMNodeId }] },
      },
    ];
    const raw: RawAXNameNode[] = [
      {
        nodeId: "1",
        childIds: ["2", "3", "5"],
        role: { value: "RootWebArea" },
      },
      {
        nodeId: "2",
        parentId: "1",
        backendDOMNodeId: 20,
        role: { value: "textbox" },
        name: { value: "Card" },
        value: { value: "4111111111111111" },
      },
      {
        nodeId: "3",
        parentId: "1",
        backendDOMNodeId: 30,
        childIds: ["4"],
        role: { value: "LabelText" },
      },
      {
        nodeId: "4",
        parentId: "3",
        backendDOMNodeId: 40,
        role: { value: "image" },
        name: { value: "4111111111111111" },
        properties: labelled(20),
      },
      {
        nodeId: "5",
        parentId: "1",
        backendDOMNodeId: 50,
        role: { value: "textbox" },
        name: {
          value: "Pay 4111111111111111",
          sources: [
            {
              type: "relatedElement",
              nativeSource: "label",
              value: { value: "Pay 4111111111111111" },
            },
          ],
        },
        properties: labelled(30),
      },
    ];
    const out = names(raw, ["2"]);
    expect(out["4"]).toBe("[redacted]");
    expect(out["5"]).toBe("[redacted]");
  });

  it("leaves every name as Chromium gives it with no sensitive field", () => {
    const out = names(page(), []);
    expect(out["5"]).toBe("03 chosen");
    expect(out["7"]).toBe("chosen");
  });
});
