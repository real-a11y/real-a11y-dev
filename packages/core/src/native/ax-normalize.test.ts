// Tests run against a RECORDED `Accessibility.getFullAXTree` payload
// (__fixtures__/ax-media-form.json, captured from Chromium 141 on a fixture
// page with media + form + list + presentational wrappers) — no browser in
// the loop, which is the point: the vocabulary is pure and testable offline.

import { describe, expect, it } from "vitest";

import authorNamedFixture from "./__fixtures__/ax-author-named-leaves.json";
import looseTextFixture from "./__fixtures__/ax-loose-text.json";
import fixture from "./__fixtures__/ax-media-form.json";
import mixedTextFixture from "./__fixtures__/ax-mixed-text.json";
import rangeWidgetsFixture from "./__fixtures__/ax-range-widgets.json";
import textOwningFixture from "./__fixtures__/ax-text-owning.json";
import valueCarryingFixture from "./__fixtures__/ax-value-carrying.json";
import {
  normalizeNativeAX,
  serializeNativeAX,
  type NativeAXNode,
  type RawNativeAXNode,
} from "./ax-normalize.js";
import {
  mapNativeAXRole,
  mapNativeDateTimeRole,
  NATIVE_AX_AUTHOR_NAMED_ROLES,
  NATIVE_AX_DROP_ROLES,
  NATIVE_AX_DROP_UNLESS_NAMED,
  NATIVE_AX_DROP_WHEN_BARE,
  NATIVE_AX_NAME_FROM_CONTENT_ROLES,
  NATIVE_AX_OWN_TEXT_ROLES,
  NATIVE_AX_TEXT_OWNING_ROLES,
  NATIVE_AX_VOCABULARY_VERSION,
  nativeAXStateValue,
} from "./ax-vocabulary.js";

const rawNodes = fixture.nodes as RawNativeAXNode[];

function byRole(nodes: NativeAXNode[], role: string): NativeAXNode[] {
  return nodes.filter((n) => n.role === role);
}

/** A hand-built raw AX node, carrying only the fields a case sets. */
function raw(
  nodeId: string,
  role: string,
  opts: {
    parentId?: string;
    childIds?: string[];
    name?: string;
    ignored?: boolean;
    properties?: RawNativeAXNode["properties"];
    value?: unknown;
  } = {},
): RawNativeAXNode {
  return {
    nodeId,
    role: { value: role },
    ...(opts.name !== undefined ? { name: { value: opts.name } } : {}),
    ...(opts.parentId !== undefined ? { parentId: opts.parentId } : {}),
    ...(opts.childIds !== undefined ? { childIds: opts.childIds } : {}),
    ...(opts.ignored ? { ignored: true } : {}),
    ...(opts.properties !== undefined ? { properties: opts.properties } : {}),
    ...("value" in opts ? { value: { value: opts.value } } : {}),
  };
}

describe("native AX vocabulary", () => {
  it("is versioned", () => {
    expect(NATIVE_AX_VOCABULARY_VERSION).toBeGreaterThanOrEqual(1);
  });

  it("maps Chromium-internal media roles to engine roles", () => {
    expect(mapNativeAXRole("Video")).toBe("video");
    expect(mapNativeAXRole("Audio")).toBe("audio");
    expect(mapNativeAXRole("image")).toBe("img");
    expect(mapNativeAXRole("button")).toBe("button");
  });

  it("maps a description list, date and time input to HTML-AAM's roles", () => {
    // HTML-AAM 3.5.36 (`dl` → list), 3.5.61 and 3.5.78 (the computed roles
    // `html-input-date` / `html-input-time`): what the DOM producer prints.
    expect(mapNativeAXRole("DescriptionList")).toBe("list");
    expect(mapNativeAXRole("Date")).toBe("html-input-date");
    expect(mapNativeAXRole("InputTime")).toBe("html-input-time");
  });

  it("maps every other Blink element token to the role HTML-AAM names", () => {
    // The WAI-ARIA role where HTML-AAM gives one (`table`, `row`, `cell`,
    // `caption`; `math` is WAI-ARIA's own), its computed role where it says
    // "No corresponding role" (§3.5.1), and SVG-AAM's for a root `<svg>`.
    const expected: Record<string, string> = {
      Abbr: "html-abbr",
      Canvas: "html-canvas",
      ColorWell: "html-input-color",
      DisclosureTriangle: "html-summary",
      DisclosureTriangleGrouped: "html-summary",
      EmbeddedObject: "html-embed",
      Figcaption: "caption",
      Iframe: "html-iframe",
      IframePresentational: "html-iframe",
      LayoutTable: "table",
      LayoutTableCell: "cell",
      LayoutTableRow: "row",
      Legend: "html-legend",
      MathMLMath: "math",
      PluginObject: "html-object",
      Ruby: "html-ruby",
      SvgRoot: "graphics-document",
    };
    for (const [token, role] of Object.entries(expected)) {
      expect([token, mapNativeAXRole(token)]).toEqual([token, role]);
    }
  });

  it("maps DateTime by the input's type, and leaves it raw when none is known", () => {
    // One Blink token for three input types (HTML-AAM 3.5.62, 3.5.67, 3.5.80).
    expect(mapNativeDateTimeRole("month")).toBe("html-input-month");
    expect(mapNativeDateTimeRole("WEEK")).toBe("html-input-week");
    expect(mapNativeDateTimeRole("datetime-local")).toBe(
      "html-input-datetime-local",
    );
    expect(mapNativeDateTimeRole(undefined)).toBe("DateTime");
    expect(mapNativeDateTimeRole("text")).toBe("DateTime");
    expect(mapNativeDateTimeRole("constructor")).toBe("DateTime");
    // Without the type, the plain map leaves the token alone.
    expect(mapNativeAXRole("DateTime")).toBe("DateTime");
    expect(mapNativeAXRole("constructor")).toBe("constructor");
  });

  it("reads a DateTime's type through the caller's lookup", () => {
    const nodes = normalizeNativeAX(
      [
        raw("1", "main", { childIds: ["2", "3", "4"] }),
        {
          ...raw("2", "DateTime", { parentId: "1", name: "Month" }),
          backendDOMNodeId: 12,
        },
        {
          ...raw("3", "DateTime", { parentId: "1", name: "Meeting" }),
          backendDOMNodeId: 13,
        },
        {
          ...raw("4", "DateTime", { parentId: "1", name: "Unknown" }),
          backendDOMNodeId: 14,
        },
      ],
      { inputTypeOf: (id) => ({ 12: "month", 13: "datetime-local" })[id] },
    );
    expect(serializeNativeAX(nodes)).toBe(
      [
        "main",
        '  html-input-month "Month"',
        '  html-input-datetime-local "Meeting"',
        '  DateTime "Unknown"',
      ].join("\n"),
    );
  });

  it("keeps a root svg's own text, as its name, when it maps to graphics-document", () => {
    // `<svg><text>Revenue</text></svg>`: Chromium leaves the SvgRoot unnamed
    // with its text on a child. Only the role changes; the text stays.
    const nodes = normalizeNativeAX([
      raw("1", "SvgRoot", { childIds: ["2"], name: "" }),
      raw("2", "StaticText", { parentId: "1", name: "Revenue" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('graphics-document "Revenue"');
  });

  it("keeps the raw token for the rules: a layout cell still names from content, a legend still owns its text", () => {
    const nodes = normalizeNativeAX([
      raw("1", "LayoutTable", { childIds: ["2"] }),
      raw("2", "LayoutTableRow", { parentId: "1", childIds: ["3"] }),
      raw("3", "LayoutTableCell", {
        parentId: "2",
        childIds: ["4"],
        name: "A",
      }),
      raw("4", "generic", { parentId: "3", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "A" }),
      raw("6", "group", { childIds: ["7", "9"], name: "Shipping" }),
      raw("7", "Legend", { parentId: "6", childIds: ["8"] }),
      raw("8", "StaticText", { parentId: "7", name: "Shipping" }),
      raw("9", "textbox", { parentId: "6", name: "Street" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "table",
        "  row",
        '    cell "A"',
        'group "Shipping"',
        '  html-legend "Shipping"',
        '  textbox "Street"',
      ].join("\n"),
    );
  });

  it("does not keep an unnamed form as a landmark (HTML-AAM 3.5.45)", () => {
    const nodes = normalizeNativeAX([
      raw("1", "RootWebArea", { childIds: ["2", "5"] }),
      raw("2", "form", { parentId: "1", childIds: ["3"], name: "" }),
      raw("3", "button", { parentId: "2", name: "Save" }),
      raw("5", "form", { parentId: "1", childIds: ["6"], name: "Order" }),
      raw("6", "button", { parentId: "5", name: "Send" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['button "Save"', 'form "Order"', '  button "Send"'].join("\n"),
    );
  });

  it("keeps an unnamed form that can take focus, as a generic", () => {
    // `<form tabindex="-1">`, which a page focuses after a failed submit: the
    // DOM producer keeps it as an interactive generic, not a landmark.
    const focusable = [{ name: "focusable", value: { value: true } }];
    const nodes = normalizeNativeAX([
      raw("1", "form", { childIds: ["2"], name: "", properties: focusable }),
      raw("2", "button", { parentId: "1", name: "Save" }),
    ]);
    expect(nodes.map((n) => [n.role, n.name, n.depth])).toEqual([
      ["generic", "", 0],
      ["button", "Save", 1],
    ]);
  });

  it("drops text runs, wrappers, and Blink internals", () => {
    for (const role of [
      "StaticText",
      "InlineTextBox",
      "ListMarker",
      "MenuListPopup",
      "RootWebArea",
    ]) {
      expect(NATIVE_AX_DROP_ROLES.has(role)).toBe(true);
    }
  });

  it("treats generic as drop-unless-named, not an unconditional drop", () => {
    expect(NATIVE_AX_DROP_ROLES.has("generic")).toBe(false);
    expect(NATIVE_AX_DROP_UNLESS_NAMED.has("generic")).toBe(true);
  });
});

describe("nativeAXStateValue", () => {
  it("reads a boolean-typed number as a boolean — Chromium sends busy as 1", () => {
    expect(nativeAXStateValue({ type: "boolean", value: 1 })).toBe(true);
    expect(nativeAXStateValue({ type: "boolean", value: 0 })).toBe(false);
    expect(nativeAXStateValue({ type: "booleanOrUndefined", value: 1 })).toBe(
      true,
    );
  });

  it("keeps a JSON boolean, and reads the tristates' true/false strings", () => {
    expect(
      nativeAXStateValue({ type: "booleanOrUndefined", value: true }),
    ).toBe(true);
    expect(nativeAXStateValue({ type: "boolean", value: false })).toBe(false);
    expect(nativeAXStateValue({ type: "tristate", value: "true" })).toBe(true);
    expect(nativeAXStateValue({ type: "tristate", value: "false" })).toBe(
      false,
    );
  });

  it("leaves mixed, tokens, and a number of any other type as strings", () => {
    expect(nativeAXStateValue({ type: "tristate", value: "mixed" })).toBe(
      "mixed",
    );
    expect(nativeAXStateValue({ type: "token", value: "grammar" })).toBe(
      "grammar",
    );
    expect(nativeAXStateValue({ type: "integer", value: 1 })).toBe("1");
    expect(nativeAXStateValue({ value: 1 })).toBe("1");
  });
});

describe("normalizeNativeAX (recorded Chromium 141 tree)", () => {
  const nodes = normalizeNativeAX(rawNodes);

  it("produces the engine-shaped tree, document-ordered", () => {
    expect(serializeNativeAX(nodes)).toBe(
      [
        "main",
        '  heading "Native AX fixture"',
        "  list",
        '    listitem "Alpha"',
        '    listitem "Beta"',
        '  textbox "Email"',
        '  button "Save"',
        // Control order below is Chromium's own childIds order — note it is
        // NOT the flat-list order the payload interleaves them in.
        '  video "Unable to play media."',
        '    group "buffering"',
        '    button "play"',
        '    button "mute"',
        '    button "enter full screen"',
        '    button "show more media controls"',
        '    slider "video time scrubber"',
        '  link "Deep link"',
      ].join("\n"),
    );
  });

  it("orders siblings by the parent's childIds, not flat-list position", () => {
    // In the recorded flat list the link node appears BEFORE the listitem
    // nodes — flat-position grouping (what the early spike normalizers did)
    // would serialize the link ahead of the list's children. Guard the
    // document order instead.
    const main = nodes[0];
    expect(main.role).toBe("main");
    const childRoles = main.childIds.map(
      (id) => nodes.find((n) => n.id === id)?.role,
    );
    expect(childRoles).toEqual([
      "heading",
      "list",
      "textbox",
      "button",
      "video",
      "link",
    ]);
  });

  it("keeps UA-shadow media controls under a video leaf-turned-parent", () => {
    const [video] = byRole(nodes, "video");
    const childLabels = video.childIds
      .map((id) => nodes.find((n) => n.id === id))
      .map((n) => `${n?.role} "${n?.name}"`);
    expect(childLabels).toContain('button "play"');
    expect(childLabels).toContain('slider "video time scrubber"');
    // Re-parented through [ignored]/none/generic wrapper layers.
    expect(video.depth).toBe(1);
    for (const id of video.childIds) {
      expect(nodes.find((n) => n.id === id)?.depth).toBe(2);
    }
  });

  it("promotes names from dropped StaticText children", () => {
    const items = byRole(nodes, "listitem");
    expect(items.map((n) => n.name)).toEqual(["Alpha", "Beta"]);
  });

  it("never overrides an authored name with child value text", () => {
    // The email textbox's StaticText descendant holds the field VALUE
    // ("user@example.com"); the name must stay the label.
    const [textbox] = byRole(nodes, "textbox");
    expect(textbox.name).toBe("Email");
    expect(serializeNativeAX(nodes)).not.toContain("user@example.com");
  });

  it("drops the RootWebArea so the landmark becomes the root at depth 0", () => {
    expect(nodes[0]).toMatchObject({ role: "main", depth: 0 });
    expect(byRole(nodes, "RootWebArea")).toHaveLength(0);
  });

  it("exposes backendDOMNodeId for dispatch/enrichment targeting", () => {
    const save = nodes.find((n) => n.role === "button" && n.name === "Save");
    expect(save?.backendDOMNodeId).toEqual(expect.any(Number));
    expect(save?.id).toBe(`ax-dom-${save?.backendDOMNodeId}`);
  });
});

describe("name promotion depth and guard", () => {
  it("promotes through nested dropped wrappers (LabelText → StaticText)", () => {
    // Chromium's common label shape: the LabelText carries NO name itself;
    // its text lives on a StaticText child — sometimes under a generic too.
    const nodes = normalizeNativeAX([
      raw("1", "checkbox", { childIds: ["2"] }),
      raw("2", "LabelText", { parentId: "1", childIds: ["3"] }),
      raw("3", "generic", { parentId: "2", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "Accept terms" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('checkbox "Accept terms"');
  });

  it("never promotes onto a node with kept descendants (leaf guard)", () => {
    // A container whose dropped subtree contains label text must NOT steal
    // it — only normalized leaves promote. (In the recorded fixture: main's
    // dropped LabelText holds "Email"; main must stay unnamed.)
    const container = normalizeNativeAX([
      raw("1", "main", { childIds: ["2", "5"] }),
      raw("2", "LabelText", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Email" }),
      raw("5", "button", { parentId: "1", name: "Save" }),
    ]);
    expect(serializeNativeAX(container)).toBe(
      ["main", '  button "Save"'].join("\n"),
    );

    const fixture = normalizeNativeAX(rawNodes);
    expect(fixture[0]).toMatchObject({ role: "main", name: "" });
  });

  it("does not promote list markers (not a name-source role)", () => {
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2", "3"] }),
      raw("2", "ListMarker", { parentId: "1", name: "• " }),
      raw("3", "StaticText", { parentId: "1", name: "Alpha" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('listitem "Alpha"');
  });
});

describe("a node's own text (direct StaticText children)", () => {
  it("keeps a paragraph's plain text around its kept inline children, in order", () => {
    // `<p>See <a>#386</a> and <code>x</code> here.</p>` — the paragraph is not
    // a leaf, so leaf-only promotion never ran and all three runs were lost.
    // Each run is a `text` row where Chromium has its `StaticText`: folded
    // into a name they read "See and here.", which said where nothing sits.
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "5", "6", "8"] }),
      raw("2", "StaticText", { parentId: "1", name: "See " }),
      raw("3", "link", { parentId: "1", name: "#386", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "#386" }),
      raw("5", "StaticText", { parentId: "1", name: " and " }),
      raw("6", "code", { parentId: "1", childIds: ["7"] }),
      raw("7", "StaticText", { parentId: "6", name: "x" }),
      raw("8", "StaticText", { parentId: "1", name: " here." }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "paragraph",
        '  text "See"',
        '  link "#386"',
        '  text "and"',
        '  code "x"',
        '  text "here."',
      ].join("\n"),
    );
  });

  it("concatenates every run of a leaf, not just the first", () => {
    // Chromium gives `<b>` no node of its own, so `<p>Pure <b>bold</b> text.</p>`
    // is a leaf with three StaticText children — first-match promotion
    // truncated it to "Pure".
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "4"] }),
      raw("2", "StaticText", { parentId: "1", name: "Pure " }),
      raw("3", "StaticText", { parentId: "1", name: "bold" }),
      raw("4", "StaticText", { parentId: "1", name: " text." }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('paragraph "Pure bold text."');
  });

  it("reads a LineBreak as a space", () => {
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "4"] }),
      raw("2", "StaticText", { parentId: "1", name: "Line one" }),
      raw("3", "LineBreak", { parentId: "1", name: "\n" }),
      raw("4", "StaticText", { parentId: "1", name: "Line two" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('paragraph "Line one Line two"');
  });

  it("never lets a container take text from a dropped wrapper", () => {
    // Only DIRECT StaticText counts once a node has kept descendants: a
    // `main` must not be named after a loose `<div>` or a `<label>` inside it.
    // The `<div>` is a node of its own instead (see "a block of text beside
    // other content"); the label's text names its field, so it stays out.
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2", "4", "6"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Loose block" }),
      raw("4", "LabelText", { parentId: "1", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "Email" }),
      raw("6", "button", { parentId: "1", name: "Save" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ["main", '  generic "Loose block"', '  button "Save"'].join("\n"),
    );
  });

  // Chromium 151 leaves each of these unnamed even with a sentence of its own
  // beside a kept child: they are named by the author only, and that empty
  // name is what `dialog-labeled`, `image-alt` and `no-unlabeled-interactive`
  // report. `<div role="dialog">Delete this project? <button>Cancel</button>`
  // must not read as a labelled dialog.
  it.each([
    "dialog",
    "alertdialog",
    "image",
    "navigation",
    "tree",
    "combobox",
    "textbox",
  ])("never names a %s from its own text", (role) => {
    const nodes = normalizeNativeAX([
      raw("1", role, { childIds: ["2", "3"] }),
      raw("2", "StaticText", { parentId: "1", name: "Delete this project? " }),
      raw("3", "button", { parentId: "1", name: "Cancel" }),
    ]);
    expect(nodes[0].name).toBe("");
  });

  it.each([...NATIVE_AX_OWN_TEXT_ROLES])(
    "keeps a %s's own text as a row beside a kept child",
    (role) => {
      const nodes = normalizeNativeAX([
        raw("1", role, { childIds: ["2", "3"] }),
        raw("2", "StaticText", { parentId: "1", name: "Own text " }),
        raw("3", "link", { parentId: "1", name: "kept" }),
      ]);
      expect(nodes.map((n) => [n.role, n.name, n.depth])).toEqual([
        [mapNativeAXRole(role), "", 0],
        ["text", "Own text", 1],
        ["link", "kept", 1],
      ]);
      expect(nodes[0].childIds).toEqual([nodes[1].id, nodes[2].id]);
    },
  );

  it.each([...NATIVE_AX_OWN_TEXT_ROLES])(
    "still names a %s from its own text when it holds nothing else",
    (role) => {
      const nodes = normalizeNativeAX([
        raw("1", role, { childIds: ["2"] }),
        raw("2", "StaticText", { parentId: "1", name: "Own text " }),
      ]);
      expect(nodes.map((n) => [n.role, n.name])).toEqual([
        [mapNativeAXRole(role), "Own text"],
      ]);
    },
  );

  it("joins the runs either side of a child that leaves nothing in the tree", () => {
    // An ignored span between two runs and a link after them: one row, as the
    // DOM producer reads it, not one either side of a node nobody sees.
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "5", "6", "7"] }),
      raw("2", "StaticText", { parentId: "1", name: "Visible " }),
      raw("3", "none", { parentId: "1", ignored: true, childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "screen-reader" }),
      raw("5", "StaticText", { parentId: "1", name: "text " }),
      raw("6", "link", { parentId: "1", name: "here" }),
      raw("7", "StaticText", { parentId: "1", name: "." }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "paragraph",
        '  text "Visible text"',
        '  link "here"',
        '  text "."',
      ].join("\n"),
    );
  });

  it("reads a LineBreak inside a run as a space, and drops a run of only spaces", () => {
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "4", "5", "6", "7"] }),
      raw("2", "StaticText", { parentId: "1", name: "Line one" }),
      raw("3", "LineBreak", { parentId: "1", name: "\n" }),
      raw("4", "StaticText", { parentId: "1", name: "Line two " }),
      raw("5", "link", { parentId: "1", name: "a" }),
      raw("6", "StaticText", { parentId: "1", name: " " }),
      raw("7", "link", { parentId: "1", name: "b" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "paragraph",
        '  text "Line one Line two"',
        '  link "a"',
        '  link "b"',
      ].join("\n"),
    );
  });

  it("gives a row the id of the run's first StaticText, and no children", () => {
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "4"] }),
      {
        ...raw("2", "StaticText", { parentId: "1", name: "See " }),
        backendDOMNodeId: 42,
      },
      raw("3", "StaticText", { parentId: "1", name: "this " }),
      raw("4", "link", { parentId: "1", name: "x" }),
    ]);
    expect(nodes[1]).toMatchObject({
      id: "ax-dom-42",
      role: "text",
      name: "See this",
      backendDOMNodeId: 42,
      childIds: [],
    });
  });

  it("gives a row and a kept node with no DOM node a null one, and an id from the AX node", () => {
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3"] }),
      raw("2", "StaticText", { parentId: "1", name: "See " }),
      raw("3", "link", { parentId: "1", name: "x" }),
    ]);
    expect(nodes).toEqual([
      {
        id: "ax-1",
        role: "paragraph",
        name: "",
        depth: 0,
        backendDOMNodeId: null,
        childIds: ["ax-2", "ax-3"],
      },
      {
        id: "ax-2",
        role: "text",
        name: "See",
        depth: 1,
        backendDOMNodeId: null,
        childIds: [],
      },
      {
        id: "ax-3",
        role: "link",
        name: "x",
        depth: 1,
        backendDOMNodeId: null,
        childIds: [],
      },
    ]);
  });

  it("still names a paragraph whose only kept children are generics", () => {
    // `<p>Kept <span title="t">title</span> out</p>`: Chromium names the span
    // from its `title`, so it is kept, but no view prints a `generic` unless
    // asked. Rows either side of it would read as a sentence with a hole.
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "5"] }),
      raw("2", "StaticText", { parentId: "1", name: "Kept " }),
      raw("3", "generic", { parentId: "1", name: "t", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "title" }),
      raw("5", "StaticText", { parentId: "1", name: " out" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['paragraph "Kept out"', '  generic "t"'].join("\n"),
    );
  });

  it("reads around a link inside a kept generic", () => {
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "5"] }),
      raw("2", "StaticText", { parentId: "1", name: "See " }),
      raw("3", "generic", { parentId: "1", name: "t", childIds: ["4"] }),
      raw("4", "link", { parentId: "3", name: "docs" }),
      raw("5", "StaticText", { parentId: "1", name: " now" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "paragraph",
        '  text "See"',
        '  generic "t"',
        '    link "docs"',
        '  text "now"',
      ].join("\n"),
    );
  });

  it("leaves a paragraph its author named as it is", () => {
    // Chromium reports the `aria-label` as the name: the text is not it.
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { name: "Label", childIds: ["2", "3"] }),
      raw("2", "StaticText", { parentId: "1", name: "Own text " }),
      raw("3", "link", { parentId: "1", name: "kept" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['paragraph "Label"', '  link "kept"'].join("\n"),
    );
  });

  it("does not enter an ignored wrapper, even on a leaf with direct text", () => {
    // A clipped screen-reader-only span: Chromium ignores the span but not its
    // text. Its neighbours' whitespace has already collapsed around it, so
    // entering it would glue words ("screen-readertext").
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "5"] }),
      raw("2", "StaticText", { parentId: "1", name: "Visible " }),
      raw("3", "none", { parentId: "1", ignored: true, childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "screen-reader" }),
      raw("5", "StaticText", { parentId: "1", name: "text." }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('paragraph "Visible text."');
  });

  it("skips an ignored StaticText", () => {
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { childIds: ["2", "3", "4"] }),
      raw("2", "StaticText", { parentId: "1", name: "Shown " }),
      raw("3", "StaticText", { parentId: "1", name: "hidden ", ignored: true }),
      raw("4", "StaticText", { parentId: "1", name: "text" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('paragraph "Shown text"');
  });

  it("never names a kept sectionheader after its byline", () => {
    // Name-from-author only, like the DOM producer: a focusable `<header>`
    // survives, but "By Ada" is not its name — with or without kept children.
    const focusable = [{ name: "focusable", value: { value: true } }];
    const withHeading = normalizeNativeAX([
      raw("1", "sectionheader", {
        childIds: ["2", "3"],
        properties: focusable,
      }),
      raw("2", "StaticText", { parentId: "1", name: "By Ada" }),
      raw("3", "heading", { parentId: "1", name: "Post" }),
    ]);
    expect(serializeNativeAX(withHeading)).toBe(
      ["sectionheader", '  heading "Post"'].join("\n"),
    );

    const leaf = normalizeNativeAX([
      raw("1", "sectionfooter", { childIds: ["2"], properties: focusable }),
      raw("2", "StaticText", { parentId: "1", name: "By Ada" }),
    ]);
    expect(serializeNativeAX(leaf)).toBe("sectionfooter");
  });

  it("still prefers the node's own name over any child text", () => {
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", { name: "Authored", childIds: ["2"] }),
      raw("2", "StaticText", { parentId: "1", name: "Content" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('paragraph "Authored"');
  });
});

// A LEAF of an author-named role gets the same rule as one with kept children:
// its text is not its name. Chromium 151 leaves every one of these unnamed with
// a lone StaticText child (`<span role="img">🎉</span>` is `image ""`), and
// that empty name is what `image-alt`, `dialog-labeled` and
// `no-unlabeled-interactive` report. Raw Blink role strings.
const AUTHOR_NAMED_LEAF_ROLES = [
  "image",
  "dialog",
  "alertdialog",
  "banner",
  "complementary",
  "contentinfo",
  "form",
  "main",
  "navigation",
  "region",
  "search",
  "sectionheader",
  "sectionfooter",
  "combobox",
  "listbox",
  "searchbox",
  "slider",
  "spinbutton",
  "textbox",
  "meter",
  "progressbar",
  "scrollbar",
  "separator",
  "article",
  "feed",
  "group",
  "note",
  "tabpanel",
  "doc-toc",
  "graphics-document",
  "graphics-symbol",
];

describe("author-named leaves", () => {
  it("is the vocabulary's author-named table, apart from the prose roles", () => {
    expect(NATIVE_AX_AUTHOR_NAMED_ROLES).toEqual(
      new Set(AUTHOR_NAMED_LEAF_ROLES),
    );
    for (const role of NATIVE_AX_AUTHOR_NAMED_ROLES) {
      expect(NATIVE_AX_OWN_TEXT_ROLES.has(role)).toBe(false);
    }
  });

  it("covers every drop-when-bare role, so a kept one never takes its byline", () => {
    // The post-pass guard for a kept sectionheader/sectionfooter IS this
    // table now; a role added to one list and not the other would regress it.
    for (const role of NATIVE_AX_DROP_WHEN_BARE) {
      expect(NATIVE_AX_AUTHOR_NAMED_ROLES.has(role)).toBe(true);
    }
  });

  // Not `form`: an unnamed one is no landmark (HTML-AAM 3.5.45) but a
  // `generic`, which reads its text as the DOM producer's does.
  it.each(AUTHOR_NAMED_LEAF_ROLES.filter((role) => role !== "form"))(
    "never names a leaf %s from its own text",
    (role) => {
      // Focusable, so a sectionheader/sectionfooter is kept rather than dropped
      // as bare.
      const focusable = [{ name: "focusable", value: { value: true } }];
      const nodes = normalizeNativeAX([
        raw("1", role, { childIds: ["2"], properties: focusable }),
        raw("2", "StaticText", { parentId: "1", name: "🎉" }),
      ]);
      expect(nodes).toHaveLength(1);
      expect(nodes[0].name).toBe("");
    },
  );

  it("never names one from text deeper in its dropped subtree", () => {
    // `<svg role="img"><text>Chart</text></svg>`: Chromium hangs the SVG
    // text under a generic, and names the image nothing.
    const svg = normalizeNativeAX([
      raw("1", "image", { childIds: ["2"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Chart" }),
    ]);
    expect(serializeNativeAX(svg)).toBe("img");

    // `<div role="listbox"><label>Choose a plan</label></div>`: a label
    // INSIDE a listbox does not label it.
    const listbox = normalizeNativeAX([
      raw("1", "listbox", { childIds: ["2"] }),
      raw("2", "LabelText", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Choose a plan" }),
    ]);
    expect(serializeNativeAX(listbox)).toBe("listbox");
  });

  it("never names a field after its typed value", () => {
    // `<input type="search" value="typed query">`: the value sits on a
    // StaticText under Chromium's inner-editor generic.
    const nodes = normalizeNativeAX([
      raw("1", "searchbox", { childIds: ["2"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "typed query" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe("searchbox");
  });

  it("keeps the name Chromium gave one", () => {
    const nodes = normalizeNativeAX([
      raw("1", "image", { name: "Party", childIds: ["2"] }),
      raw("2", "StaticText", { parentId: "1", name: "🎉" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('img "Party"');
  });

  it.each(["alert", "status", "listitem", "code", "comment", "doc-noteref"])(
    "still names a leaf %s from its text",
    (role) => {
      const nodes = normalizeNativeAX([
        raw("1", role, { childIds: ["2"] }),
        raw("2", "StaticText", { parentId: "1", name: "Saved" }),
      ]);
      expect(nodes[0].name).toBe("Saved");
    },
  );
});

// Recorded from Chromium 151 on this page (a real `getFullAXTree` payload,
// trimmed to the fields the normalizer reads):
//
//   <main>
//   <p>Follow-up to <a href="#a">#386</a>/<a href="#b">#390</a>. Selecting a
//     row in <code>NativeTreeView.tsx</code>'s <code>selectedId</code>
//     <strong>and</strong> moves focus.</p>
//   <p>Pure <b>bold</b> text.</p>
//   <p>Line one<br>Line two</p>
//   <ul><li>Alpha <a href="#c">link</a> tail</li></ul>
//   <p>Visible <span style="position:absolute;width:1px;height:1px;
//     overflow:hidden;clip:rect(0 0 0 0)">screen-reader</span> text
//     <a href="#d">here</a>.</p>
//   <label>Email <input></label>
//   <div>Loose block</div>
//   <article><header tabindex="0">By Ada<h2>Post</h2></header></article>
//   <nav>Menu: <a href="#e">Home</a></nav>
//   <div role="dialog">Delete this project? <button>Cancel</button></div>
//   </main>
describe("normalizeNativeAX (recorded mixed inline text)", () => {
  const nodes = normalizeNativeAX(mixedTextFixture.nodes as RawNativeAXNode[]);

  it("keeps every paragraph's own text where it reads, and no author-named role takes one", () => {
    expect(serializeNativeAX(nodes)).toBe(
      [
        "main",
        // Text beside kept children: a row per run, in Chromium's order.
        "  paragraph",
        '    text "Follow-up to"',
        '    link "#386"',
        '    text "/"',
        '    link "#390"',
        '    text ". Selecting a row in"',
        '    code "NativeTreeView.tsx"',
        '    text "\'s"',
        '    code "selectedId"',
        '    strong "and"',
        '    text "moves focus."',
        // Text alone, a `<b>` and a `<br>` included, is still the name.
        '  paragraph "Pure bold text."',
        '  paragraph "Line one Line two"',
        "  list",
        "    listitem",
        '      text "Alpha"',
        '      link "link"',
        '      text "tail"',
        // The clipped span's text sits under an ignored wrapper — not the
        // paragraph's own text, exactly as the DOM producer reads it — and
        // the run goes on through it.
        "  paragraph",
        '    text "Visible text"',
        '    link "here"',
        '    text "."',
        '  textbox "Email"',
        // A block of text beside other content is a node of its own.
        '  generic "Loose block"',
        "  article",
        "    sectionheader",
        '      heading "Post"',
        // Author-named: their loose text is not a name, so a landmark and a
        // dialog stay unnamed — the dialog is still a `dialog-labeled` finding.
        "  navigation",
        '    link "Home"',
        "  dialog",
        '    button "Cancel"',
      ].join("\n"),
    );
  });
});

// Recorded from Chromium 151 on this page, trimmed the same way:
//
//   <header>Acme</header>
//   <nav>Menu</nav>
//   <main>
//   <span role="img">🎉</span>
//   <svg role="img" width="80" height="20"><text x="0" y="15">Chart</text></svg>
//   <div role="dialog">Unsaved changes</div>
//   <div role="alertdialog">Discard them?</div>
//   <form>Sign up below</form>
//   <div role="listbox"><label>Choose a plan</label></div>
//   <input type="search" value="typed query">
//   <ul><li>Alpha</li></ul>
//   <code>npm test</code>
//   <div role="alert">Saved</div>
//   <div role="checkbox" aria-checked="false" tabindex="0"><label>Accept</label></div>
//   <span role="img" aria-label="Party">🎉</span>
//   </main>
//   <aside>Tip of the day</aside>
//   <footer>© 2026 Acme</footer>
describe("normalizeNativeAX (recorded author-named leaves)", () => {
  const nodes = normalizeNativeAX(
    authorNamedFixture.nodes as RawNativeAXNode[],
  );

  it("leaves every author-named leaf as unnamed as Chromium does", () => {
    expect(serializeNativeAX(nodes)).toBe(
      [
        "banner",
        "navigation",
        "main",
        // `image-alt` reports both images, `dialog-labeled` both dialogs, and
        // `no-unlabeled-interactive` the listbox and the searchbox.
        "  img",
        "  img",
        "  dialog",
        "  alertdialog",
        // An unnamed form is no landmark (HTML-AAM 3.5.45): a block of text.
        '  generic "Sign up below"',
        "  listbox",
        "  searchbox",
        // Everything else still reads its text, as before.
        "  list",
        '    listitem "Alpha"',
        '  code "npm test"',
        '  alert "Saved"',
        '  checkbox "Accept"',
        '  img "Party"',
        "complementary",
        "contentinfo",
      ].join("\n"),
    );
  });
});

// Recorded from Chromium 151 on this page, with each editor's text typed in
// through the keyboard (a real `getFullAXTree` payload, trimmed to the fields
// the normalizer reads — which now include `value`):
//
//   <main>
//   <div role="application" contenteditable>typed secret app</div>
//   <div role="document" contenteditable>typed secret doc</div>
//   <p contenteditable>typed secret para</p>
//   <div role="log" contenteditable>typed secret log</div>
//   <div role="application" contenteditable aria-label="Editor">
//     typed secret labelled</div>
//   <div role="progressbar" aria-valuenow="30">thirty</div>
//   <meter value="0.6">60 percent</meter>
//   <div role="scrollbar" aria-controls="app">five</div>
//   <p>Plain paragraph</p>
//   <div role="log">Saved at 10:00</div>
//   </main>
//
// Chromium reports each editor's text twice: as the node's AX `value` and on a
// StaticText child. The range widgets carry a numeric value, and the
// progressbar and scrollbar keep their fallback text on a StaticText child
// too. (The meter's fallback is never exposed at all.) Chromium names none of
// them from that text.
describe("normalizeNativeAX (recorded value-carrying nodes)", () => {
  const nodes = normalizeNativeAX(
    valueCarryingFixture.nodes as RawNativeAXNode[],
  );

  it("never names a node from the text that is its value", () => {
    expect(serializeNativeAX(nodes)).toBe(
      [
        "main",
        "  application",
        "  document",
        "  paragraph",
        "  log",
        // An authored name is Chromium's own, and stays.
        '  application "Editor"',
        "  progressbar",
        "  meter",
        "  scrollbar",
        // The same roles with no value still read their text.
        '  paragraph "Plain paragraph"',
        '  log "Saved at 10:00"',
      ].join("\n"),
    );
  });

  it("keeps what was typed out of every name", () => {
    for (const node of nodes) expect(node.name).not.toContain("typed");
  });
});

// Recorded from Chromium 151 on this page (trimmed like the fixture above):
//
//   <main>
//   <div role="progressbar">Loading files</div>
//   <div role="progressbar"><span>Loading deep</span></div>
//   <div role="progressbar" aria-valuenow="30">thirty</div>
//   <progress>Loading native</progress>
//   <div role="meter">meter text</div>
//   <meter>no value</meter>
//   <div role="separator">Or</div>
//   <div role="separator" tabindex="0">Resize</div>
//   <hr>
//   <div role="separator" aria-label="Section break">labelled</div>
//   <div role="progressbar" aria-label="Upload">labelled</div>
//   <div role="status">Saved</div>
//   </main>
//
// Chromium reports a value for every meter and for the focusable separator,
// but none for an indeterminate progress bar or a static separator. Those two
// are what the author-named table alone keeps unnamed.
describe("normalizeNativeAX (recorded range widgets)", () => {
  const nodes = normalizeNativeAX(
    rangeWidgetsFixture.nodes as RawNativeAXNode[],
  );

  it("never names a range widget from its fallback text, value or not", () => {
    expect(serializeNativeAX(nodes)).toBe(
      [
        "main",
        // No value: named "Loading files" / "Loading deep" before the table
        // listed progressbar.
        "  progressbar",
        "  progressbar",
        "  progressbar",
        "  progressbar",
        "  meter",
        "  meter",
        // No value: named "Or" before the table listed separator.
        "  separator",
        "  separator",
        "  separator",
        // An authored name is Chromium's own, and stays.
        '  separator "Section break"',
        '  progressbar "Upload"',
        // A live region is not a range widget: it keeps its text.
        '  status "Saved"',
      ].join("\n"),
    );
  });
});

// Recorded from Chromium 141 on this page (trimmed like the fixtures above;
// the images are a 1×1 GIF):
//
//   <main>
//   <ul>
//   <li><a href="#ws"><h2><img alt="" src="…"><span>Window Splitter</span></h2></a>
//     <div>A window splitter is a moveable separator.</div></li>
//   <li><div>Alpha</div></li>
//   </ul>
//   <div>Loose block</div><button>Save</button>
//   <div>See the <a href="#docs">docs</a> for more.</div>
//   <div role="dialog"><div>Delete this project?</div><button>Cancel</button></div>
//   <article><header><div>By Ada</div></header><h2>Post</h2></article>
//   <a href="#card"><div>Card title</div><div>Card desc</div><img alt="pic" src="…"></a>
//   <button><div>Save</div><div>draft</div><img alt="i" src="…"></button>
//   <label>Email <div>hint</div><input></label>
//   <input type="date" aria-label="Due" value="2026-10-18">
//   <div role="textbox" tabindex="0"><div>typed box</div><img alt="tb" src="…"></div>
//   <div contenteditable="true"><div>typed line</div><a href="#lnk">lnk</a></div>
//   <div role="progressbar"><div>Loading</div><img alt="p" src="…"></div>
//   <table><tr><td><div>Line 1</div><button>Edit</button></td></tr></table>
//   </main>
//   <div>Outside every landmark</div>
//
// Each `<div>` of text is an unnamed `generic` with its text on a StaticText
// child, except in the date input, where Chromium hangs the `/` between the
// spinbuttons on a generic of its own.
describe("normalizeNativeAX (recorded loose text)", () => {
  const nodes = normalizeNativeAX(looseTextFixture.nodes as RawNativeAXNode[]);

  it("keeps each block of text beside other content, and none whose text is owned", () => {
    expect(serializeNativeAX(nodes)).toBe(
      [
        "main",
        "  list",
        "    listitem",
        '      link "Window Splitter"',
        '        heading "Window Splitter"',
        // Printed nowhere before.
        '      generic "A window splitter is a moveable separator."',
        // Its only content: the item is named after it, as before.
        '    listitem "Alpha"',
        '  generic "Loose block"',
        '  button "Save"',
        '  generic "See the for more."',
        '    link "docs"',
        // Still unnamed: `dialog-labeled` reports it.
        "  dialog",
        '    generic "Delete this project?"',
        '    button "Cancel"',
        "  article",
        '    generic "By Ada"',
        '    heading "Post"',
        // Named from their content: their blocks are in their names.
        '  link "Card title Card desc pic"',
        '    img "pic"',
        '  button "Save draft i"',
        '    img "i"',
        // The label's text names the field.
        '  textbox "Email hint"',
        // No `/` between the date's parts.
        '  html-input-date "Due"',
        '    spinbutton "Month Month"',
        '    spinbutton "Day Day"',
        '    spinbutton "Year Year"',
        '    button "Show date picker"',
        // What the fields and the editor hold, and the progress bar's fallback.
        "  textbox",
        '    img "tb"',
        "  generic",
        '    link "lnk"',
        "  progressbar",
        '    img "p"',
        "  table",
        "    row",
        '      cell "Line 1 Edit"',
        '        button "Edit"',
        'generic "Outside every landmark"',
      ].join("\n"),
    );
  });

  it("keeps what was typed out of the tree", () => {
    for (const node of nodes) expect(node.name).not.toContain("typed");
  });
});

// Recorded from Chromium 141 on a page holding `<div>… text</div><img alt="k">`
// in every role of the two text-owning tables but the media elements and the
// colour input, which hold no text of the page's: each widget with a value
// and, where Chromium gives one none, without (an indeterminate progress bar,
// a static separator, an empty date or time input, whose `/`, `:` and "Week"
// are still shown), and a summary in a `<details name>` accordion as well as
// one outside it. A `role="group"`, a row in a `role="table"` (which Chromium
// names nothing) and a `role="caption"` hold the same block, and keep it.
describe("normalizeNativeAX (recorded text-owning roles)", () => {
  const rawNodes = textOwningFixture.nodes as RawNativeAXNode[];
  const nodes = normalizeNativeAX(rawNodes);

  it("keeps no block of text inside any of them", () => {
    expect(
      nodes.filter((n) => n.role === "generic" && n.name).map((n) => n.name),
    ).toEqual(["Control text", "Tablerow text", "Caption text"]);
  });

  it("puts a block of text in every one of them", () => {
    // So a role taken off the table keeps a block here, and the case above
    // fails.
    const byId = new Map(rawNodes.map((n) => [n.nodeId, n]));
    const isBlock = (node: RawNativeAXNode) =>
      node.role?.value === "generic" &&
      (node.childIds ?? []).some((id) => {
        const child = byId.get(id);
        return (
          child?.role?.value === "StaticText" &&
          (child.name?.value ?? "").trim() !== ""
        );
      });
    const holdsBlock = (node: RawNativeAXNode): boolean =>
      (node.childIds ?? []).some((id) => {
        const child = byId.get(id);
        return child !== undefined && (isBlock(child) || holdsBlock(child));
      });
    const holding = new Set(
      rawNodes.filter(holdsBlock).map((n) => n.role?.value),
    );
    for (const role of [
      ...NATIVE_AX_NAME_FROM_CONTENT_ROLES,
      ...NATIVE_AX_TEXT_OWNING_ROLES,
    ]) {
      if (["Audio", "Video", "ColorWell"].includes(role)) continue;
      expect(holding.has(role), role).toBe(true);
    }
  });
});

describe("value-carrying nodes", () => {
  it.each([
    ["typed text", "typed secret"],
    ["a number", 30],
    ["a zero", 0],
  ])("never names a leaf that carries %s from its text", (_, value) => {
    const nodes = normalizeNativeAX([
      raw("1", "application", { childIds: ["2"], value }),
      raw("2", "StaticText", { parentId: "1", name: "typed secret" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe("application");
  });

  it("never takes its direct text beside kept children either", () => {
    // `<p contenteditable>typed <a href="#">link</a> more</p>`: a paragraph
    // reads its own text around a link — unless that text is its value.
    const nodes = normalizeNativeAX([
      raw("1", "paragraph", {
        childIds: ["2", "3", "5"],
        value: "typed link more",
      }),
      raw("2", "StaticText", { parentId: "1", name: "typed " }),
      raw("3", "link", { parentId: "1", name: "link", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "link" }),
      raw("5", "StaticText", { parentId: "1", name: " more" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('paragraph\n  link "link"');
  });

  it("never takes text from deeper in its dropped subtree", () => {
    // `<div role="progressbar" aria-valuenow="30"><span>thirty</span></div>`:
    // the fallback text sits under the span's dropped generic.
    const nodes = normalizeNativeAX([
      raw("1", "progressbar", { childIds: ["2"], value: 30 }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "thirty" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe("progressbar");
  });

  it.each([
    ["listitem", "typed secret li"],
    ["note", "typed secret note"],
  ])(
    "keeps a role-less editor as its own unnamed generic inside the %s, never the %s's name",
    (role, typed) => {
      // Chromium 151's shape for `<li><div contenteditable>…</div></li>` and
      // `<div role="note"><div contenteditable>…</div></div>` after typing: the
      // role-less editor is a generic carrying the value, and its StaticText
      // must not be promoted onto the ancestor. It is a field (ADR-0001), so it
      // survives as a node of its own — where a producer can hang its value —
      // and its text names neither it nor the item around it.
      const nodes = normalizeNativeAX([
        raw("1", role, { childIds: ["2"] }),
        raw("2", "generic", { parentId: "1", childIds: ["3"], value: typed }),
        raw("3", "StaticText", { parentId: "2", name: typed }),
      ]);
      expect(serializeNativeAX(nodes)).toBe(`${role}\n  generic`);
    },
  );

  it("keeps an EMPTY role-less editor too — typing into it must not add a node", () => {
    // Kept for being an editing root, not for holding text right now: an
    // editor that appeared when typed into and vanished when cleared would
    // diff as `+ generic` / `- generic`, values on or off.
    const editable = [{ name: "editable", value: { value: "richtext" } }];
    const shape = (value: string) =>
      normalizeNativeAX([
        raw("1", "listitem", { childIds: ["2"] }),
        raw("2", "generic", {
          parentId: "1",
          childIds: ["3"],
          value,
          properties: editable,
        }),
        // An editable span INSIDE the editor is not a root: flattened.
        raw("3", "generic", {
          parentId: "2",
          properties: editable,
        }),
      ]);
    expect(serializeNativeAX(shape(""))).toBe("listitem\n  generic");
    expect(serializeNativeAX(shape("typed"))).toBe("listitem\n  generic");
  });

  it("still drops a bare generic with no value and no name", () => {
    // The value is what keeps it: the same wrapper holding nothing typed is
    // noise, flattened as before.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"], value: "" }),
      raw("3", "button", { parentId: "2", name: "Go" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('listitem\n  button "Go"');
  });

  it("still promotes past a dropped wrapper with no value", () => {
    // The same shape without an editor: `<li><div>Alpha</div></li>`.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Alpha" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('listitem "Alpha"');
  });

  it.each([
    ["empty", ""],
    ["null", null],
  ])("still names one whose value is %s", (_, value) => {
    // Nothing to withhold, so the node reads its text as before.
    const nodes = normalizeNativeAX([
      raw("1", "application", { childIds: ["2"], value }),
      raw("2", "StaticText", { parentId: "1", name: "Hello" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('application "Hello"');
  });
});

describe("named container preservation (generic)", () => {
  // Chromium exposes YouTube's player wrapper as `generic "YouTube Video
  // Player"` with the media controls beneath it. The named container must
  // survive so the grouping (and native↔DOM parity) is preserved.
  it("keeps a named generic as a labelled group with its children nested", () => {
    const nodes = normalizeNativeAX([
      raw("1", "complementary", { childIds: ["2"] }),
      raw("2", "generic", {
        parentId: "1",
        name: "YouTube Video Player",
        childIds: ["3", "4"],
      }),
      raw("3", "button", { parentId: "2", name: "Pause" }),
      raw("4", "slider", { parentId: "2", name: "Seek slider" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "complementary",
        '  generic "YouTube Video Player"',
        '    button "Pause"',
        '    slider "Seek slider"',
      ].join("\n"),
    );
  });

  // A bare generic is still noise: dropped, its children flattened up to the
  // nearest kept ancestor at the same depth (unchanged behavior).
  it("still drops a bare generic and flattens its children", () => {
    const nodes = normalizeNativeAX([
      raw("1", "complementary", { childIds: ["2"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3", "4"] }),
      raw("3", "button", { parentId: "2", name: "Pause" }),
      raw("4", "slider", { parentId: "2", name: "Seek slider" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ["complementary", '  button "Pause"', '  slider "Seek slider"'].join(
        "\n",
      ),
    );
  });
});

// The two text-owning tables, spelled out (raw Blink role strings) so a role
// taken off one fails a case below: a table itself can't say what it has lost.
const NAME_FROM_CONTENT_ROLES = [
  "button",
  "cell",
  "checkbox",
  "columnheader",
  "DisclosureTriangle",
  "DisclosureTriangleGrouped",
  "doc-backlink",
  "doc-biblioref",
  "doc-glossref",
  "doc-noteref",
  "gridcell",
  "heading",
  "LayoutTableCell",
  "LayoutTableRow",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "row",
  "rowheader",
  "switch",
  "tab",
  "term",
  "tooltip",
  "treeitem",
];
const TEXT_OWNING_ROLES = [
  "LabelText",
  "Legend",
  "ColorWell",
  "combobox",
  "Date",
  "DateTime",
  "InputTime",
  "listbox",
  "searchbox",
  "slider",
  "spinbutton",
  "textbox",
  "meter",
  "progressbar",
  "scrollbar",
  "separator",
  "image",
  "Audio",
  "Video",
];

// Chromium names no `generic`, so a `<div>` of prose is an unnamed generic with
// its text on StaticText children, and both were dropped. As its kept
// ancestor's only content, promotion still carried the text; beside a kept
// sibling it vanished.
describe("a block of text beside other content", () => {
  it("keeps it, named from its own text, beside a kept sibling", () => {
    // An APG pattern card: `<li><a><h2>Window Splitter</h2></a><div>A window
    // splitter is…</div></li>`. The description printed nowhere.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2", "5"] }),
      raw("2", "link", {
        parentId: "1",
        name: "Window Splitter",
        childIds: ["3"],
      }),
      raw("3", "heading", {
        parentId: "2",
        name: "Window Splitter",
        childIds: ["4"],
      }),
      raw("4", "StaticText", { parentId: "3", name: "Window Splitter" }),
      raw("5", "generic", { parentId: "1", childIds: ["6"] }),
      raw("6", "StaticText", {
        parentId: "5",
        name: "A window splitter is a moveable separator.",
      }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "listitem",
        '  link "Window Splitter"',
        '    heading "Window Splitter"',
        '  generic "A window splitter is a moveable separator."',
      ].join("\n"),
    );
  });

  it("keeps it beside a kept node anywhere under the same kept ancestor", () => {
    // The link sits inside a wrapper with no text of its own.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2", "4"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "link", { parentId: "2", name: "Window Splitter" }),
      raw("4", "generic", { parentId: "1", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "A moveable separator." }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "listitem",
        '  link "Window Splitter"',
        '  generic "A moveable separator."',
      ].join("\n"),
    );
  });

  it("still names a leaf after its only content instead", () => {
    // The leaf guard: a leaf whose one block names it keeps that block
    // dropped, as before.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Alpha" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('listitem "Alpha"');
  });

  it("keeps a leaf's name, and every block it isn't named after", () => {
    // `<li><div>Alice</div><div>Engineer</div></li>`: named after the first,
    // the item lost the second. It still reads its name, as a leaf, and the
    // second block is kept.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2", "4"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Alice" }),
      raw("4", "generic", { parentId: "1", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "Engineer" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['listitem "Alice"', '  generic "Engineer"'].join("\n"),
    );
  });

  it("keeps the block of a leaf that promotion can't name", () => {
    // `<li><header><div>Card title</div></header></li>`: promotion never
    // takes a byline in a bare header, so the item took no name from it and
    // the text was lost.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2"] }),
      raw("2", "sectionheader", { parentId: "1", childIds: ["3"] }),
      raw("3", "generic", { parentId: "2", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "Card title" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ["listitem", '  generic "Card title"'].join("\n"),
    );
  });

  it("counts no block a label in the leaf owns", () => {
    // `<li><div>Alpha</div><label><div>hint</div></label></li>`: the label's
    // block is the label's, so the item's one block still names it.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2", "4"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Alpha" }),
      raw("4", "LabelText", { parentId: "1", childIds: ["5"] }),
      raw("5", "generic", { parentId: "4", childIds: ["6"] }),
      raw("6", "StaticText", { parentId: "5", name: "hint" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('listitem "Alpha"');
  });

  it("keeps the block of a leaf named after something else", () => {
    // `<li><label>Hint</label><div>Body</div></li>`: the item was named
    // after the label that labels nothing, and "Body" was lost.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2", "4"] }),
      raw("2", "LabelText", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Hint" }),
      raw("4", "generic", { parentId: "1", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "Body" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['listitem "Hint"', '  generic "Body"'].join("\n"),
    );
  });

  it.each(["main", "dialog", "navigation"])(
    "keeps it as the only content of a %s, which takes no name from it",
    (role) => {
      // `<main><div>Only text</div></main>`: named by its author only, the
      // landmark never took the text, so it printed nowhere.
      const nodes = normalizeNativeAX([
        raw("1", role, { childIds: ["2"] }),
        raw("2", "generic", { parentId: "1", childIds: ["3"] }),
        raw("3", "StaticText", { parentId: "2", name: "Only text" }),
      ]);
      expect(serializeNativeAX(nodes)).toBe(
        [role, '  generic "Only text"'].join("\n"),
      );
    },
  );

  it("keeps it as the only content of a node named already", () => {
    // `<li aria-label="Card"><div>Alpha</div></li>`
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { name: "Card", childIds: ["2"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Alpha" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['listitem "Card"', '  generic "Alpha"'].join("\n"),
    );
  });

  it("keeps it beside a prose role's own text", () => {
    // `<li>Note: <div>Details here</div></li>`: a list item keeps its own
    // text beside kept children, so it keeps its name.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2", "3"] }),
      raw("2", "StaticText", { parentId: "1", name: "Note:" }),
      raw("3", "generic", { parentId: "1", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "Details here" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['listitem "Note:"', '  generic "Details here"'].join("\n"),
    );
  });

  it("keeps a leaf named after its own text, and its blocks with it", () => {
    // `<div role="alert">Error: <div>Card declined</div></div>`: an alert
    // takes its own text as a name as a leaf, and holding only a block it
    // still is one.
    const nodes = normalizeNativeAX([
      raw("1", "alert", { childIds: ["2", "3"] }),
      raw("2", "StaticText", { parentId: "1", name: "Error:" }),
      raw("3", "generic", { parentId: "1", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "Card declined" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['alert "Error:"', '  generic "Card declined"'].join("\n"),
    );
  });

  it.each([
    ["listitem", "Title", "Description"],
    ["alert", "Error:", "Card declined"],
    ["status", "Saved", "2 min ago"],
  ])(
    "keeps a %s named after text in an ignored wrapper",
    (role, name, block) => {
      // `<li style="display:flex"><span>Title</span><div>Description</div></li>`:
      // the flex item's `<span>` is ignored, and promotion still reads it.
      const nodes = normalizeNativeAX([
        raw("1", role, { childIds: ["2", "4"] }),
        raw("2", "none", { parentId: "1", ignored: true, childIds: ["3"] }),
        raw("3", "StaticText", { parentId: "2", name }),
        raw("4", "generic", { parentId: "1", childIds: ["5"] }),
        raw("5", "StaticText", { parentId: "4", name: block }),
      ]);
      expect(serializeNativeAX(nodes)).toBe(
        [`${role} "${name}"`, `  generic "${block}"`].join("\n"),
      );
    },
  );

  it("keeps a block before a leaf's own text, which names it", () => {
    // `<li><div>Alpha</div> tail</li>`: the item's own text names it, even
    // after the block that promotion would read first.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2", "4"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Alpha" }),
      raw("4", "StaticText", { parentId: "1", name: " tail" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['listitem "tail"', '  generic "Alpha"'].join("\n"),
    );
  });

  it("names no node after a block that holds a kept node", () => {
    // `<li><div>See <a>docs</a></div></li>`: the item holds a link, so it is
    // no leaf, and takes no name from the block's text.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3", "4"] }),
      raw("3", "StaticText", { parentId: "2", name: "See " }),
      raw("4", "link", { parentId: "2", name: "docs" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ["listitem", '  generic "See"', '    link "docs"'].join("\n"),
    );
  });

  it("keeps a leaf named after a mixed wrapper's text, and the block inside it", () => {
    // `<li><div>Alice <div>Engineer</div></div></li>`: Chromium ignores a
    // `<div>` mixing text with a block.
    const nodes = normalizeNativeAX([
      raw("1", "listitem", { childIds: ["2"] }),
      raw("2", "none", { parentId: "1", ignored: true, childIds: ["3", "4"] }),
      raw("3", "StaticText", { parentId: "2", name: "Alice " }),
      raw("4", "generic", { parentId: "2", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "Engineer" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['listitem "Alice"', '  generic "Engineer"'].join("\n"),
    );
  });

  it("keeps one with no kept ancestor at all", () => {
    // Text outside every landmark, under the dropped RootWebArea and body.
    const nodes = normalizeNativeAX([
      raw("1", "RootWebArea", { childIds: ["2"] }),
      raw("2", "none", { parentId: "1", ignored: true, childIds: ["3", "5"] }),
      raw("3", "generic", { parentId: "2", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "Outside every landmark" }),
      raw("5", "main", { parentId: "2" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['generic "Outside every landmark"', "main"].join("\n"),
    );
  });

  it("nests a kept child beneath it, and reads only its own text", () => {
    // `<div>See the <a>docs</a> for more.</div>` beside a button.
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2", "7"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3", "4", "6"] }),
      raw("3", "StaticText", { parentId: "2", name: "See the " }),
      raw("4", "link", { parentId: "2", name: "docs", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "docs" }),
      raw("6", "StaticText", { parentId: "2", name: " for more." }),
      raw("7", "button", { parentId: "1", name: "Save" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "main",
        '  generic "See the for more."',
        '    link "docs"',
        '  button "Save"',
      ].join("\n"),
    );
  });

  it("keeps a block inside a block", () => {
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2", "6"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3", "4"] }),
      raw("3", "StaticText", { parentId: "2", name: "Intro" }),
      raw("4", "generic", { parentId: "2", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "Nested text" }),
      raw("6", "button", { parentId: "1", name: "Save" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        "main",
        '  generic "Intro"',
        '    generic "Nested text"',
        '  button "Save"',
      ].join("\n"),
    );
  });

  it("never names the author-named node it sits in", () => {
    // `dialog-labeled` still reports this dialog: its message is content.
    const nodes = normalizeNativeAX([
      raw("1", "dialog", { childIds: ["2", "4"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Delete this project?" }),
      raw("4", "button", { parentId: "1", name: "Cancel" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ["dialog", '  generic "Delete this project?"', '  button "Cancel"'].join(
        "\n",
      ),
    );
  });

  it("keeps a byline in a dropped header as its own node, and never as the article's name", () => {
    // `<article><header><div>By Ada</div></header><h2>Post</h2></article>`:
    // the bare header is dropped, and the promotion barrier that keeps its
    // text from naming the article still holds.
    const nodes = normalizeNativeAX([
      raw("1", "article", { childIds: ["2", "5"] }),
      raw("2", "sectionheader", { parentId: "1", childIds: ["3"] }),
      raw("3", "generic", { parentId: "2", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "By Ada" }),
      raw("5", "heading", { parentId: "1", name: "Post" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ["article", '  generic "By Ada"', '  heading "Post"'].join("\n"),
    );
  });

  it.each(TEXT_OWNING_ROLES)(
    "never keeps one inside a %s, which owns its text, named or not",
    (role) => {
      // Kept beside a sibling anywhere else.
      const nodes = normalizeNativeAX([
        raw("1", "main", { childIds: ["2"] }),
        raw("2", role, { parentId: "1", childIds: ["3", "5"] }),
        raw("3", "generic", { parentId: "2", childIds: ["4"] }),
        raw("4", "StaticText", { parentId: "3", name: "Inner text" }),
        raw("5", "button", { parentId: "2", name: "Kept" }),
      ]);
      expect(nodes.map((n) => n.name)).not.toContain("Inner text");
      expect(nodes.map((n) => n.role)).not.toContain("generic");
    },
  );

  it.each(NAME_FROM_CONTENT_ROLES)(
    "never keeps one inside a %s named from its content",
    (role) => {
      const nodes = normalizeNativeAX([
        raw("1", "main", { childIds: ["2"] }),
        raw("2", role, {
          parentId: "1",
          name: "Inner text Kept",
          childIds: ["3", "5"],
        }),
        raw("3", "generic", { parentId: "2", childIds: ["4"] }),
        raw("4", "StaticText", { parentId: "3", name: "Inner text" }),
        raw("5", "button", { parentId: "2", name: "Kept" }),
      ]);
      expect(nodes.map((n) => n.role)).not.toContain("generic");
    },
  );

  it("keeps one in a table row, which Chromium names nothing", () => {
    // `<div role="table"><div role="row"><div>Row note</div><div
    // role="cell">c</div></div></div>`: only a grid's rows are named from
    // their content, so a block outside the cells is said nowhere else.
    const nodes = normalizeNativeAX([
      raw("1", "table", { name: "T", childIds: ["2"] }),
      raw("2", "row", { parentId: "1", childIds: ["3", "5"] }),
      raw("3", "generic", { parentId: "2", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "Row note" }),
      raw("5", "cell", { parentId: "2", name: "c" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['table "T"', "  row", '    generic "Row note"', '    cell "c"'].join(
        "\n",
      ),
    );
  });

  it("never keeps one deeper inside a node that owns its text", () => {
    // `<a><ul><li><div>Inner text</div><img alt="i"></li></ul></a>`: the
    // link's name already holds it.
    const nodes = normalizeNativeAX([
      raw("1", "link", { name: "Inner text i", childIds: ["2"] }),
      raw("2", "list", { parentId: "1", childIds: ["3"] }),
      raw("3", "listitem", { parentId: "2", childIds: ["4", "6"] }),
      raw("4", "generic", { parentId: "3", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "Inner text" }),
      raw("6", "image", { parentId: "3", name: "i" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      ['link "Inner text i"', "  list", "    listitem", '      img "i"'].join(
        "\n",
      ),
    );
  });

  it.each([
    [
      "inside an editor",
      { properties: [{ name: "editable", value: { value: "richtext" } }] },
    ],
    ["inside a node with a value", { value: "typed secret" }],
  ])("never keeps one %s, whatever its role", (_, extra) => {
    // `<article contenteditable><div>typed secret</div><a>link</a></article>`:
    // a block in an editor is what was typed.
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2"] }),
      raw("2", "article", { parentId: "1", childIds: ["3", "5"], ...extra }),
      raw("3", "generic", { parentId: "2", childIds: ["4"] }),
      raw("4", "StaticText", { parentId: "3", name: "typed secret" }),
      raw("5", "link", { parentId: "2", name: "link" }),
    ]);
    expect(serializeNativeAX(nodes)).not.toContain("typed");
  });

  it("never keeps an editable block, even outside an editor's root", () => {
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2", "4"] }),
      raw("2", "generic", {
        parentId: "1",
        childIds: ["3"],
        properties: [{ name: "editable", value: { value: "plaintext" } }],
      }),
      raw("3", "StaticText", { parentId: "2", name: "typed secret" }),
      raw("4", "button", { parentId: "1", name: "Save" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('main\n  button "Save"');
  });

  it("reads none of the text in an ignored wrapper as a block", () => {
    // Chromium ignores a `<div>` mixing text with blocks, and a flex item's
    // `<span>`: their text is still dropped beside a kept sibling.
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2", "4"] }),
      raw("2", "none", { parentId: "1", ignored: true, childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Flex label" }),
      raw("4", "link", { parentId: "1", name: "flex link" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('main\n  link "flex link"');
  });

  it("needs text: a line break, whitespace or an ignored run is not enough", () => {
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2", "4", "6", "8"] }),
      raw("2", "generic", { parentId: "1", childIds: ["3"] }),
      raw("3", "LineBreak", { parentId: "2", name: "\n" }),
      raw("4", "generic", { parentId: "1", childIds: ["5"] }),
      raw("5", "StaticText", { parentId: "4", name: "  " }),
      raw("6", "generic", { parentId: "1", childIds: ["7"] }),
      raw("7", "StaticText", { parentId: "6", name: "hidden", ignored: true }),
      raw("8", "button", { parentId: "1", name: "Save" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('main\n  button "Save"');
  });

  it("is no ignored generic", () => {
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2", "4"] }),
      raw("2", "generic", { parentId: "1", ignored: true, childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "Ignored block" }),
      raw("4", "button", { parentId: "1", name: "Save" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe('main\n  button "Save"');
  });
});

describe("text-owning roles", () => {
  // The author-named roles a sentence of prose sits in: its text is content.
  const CONTENT_CONTAINERS = [
    "dialog",
    "alertdialog",
    "banner",
    "complementary",
    "contentinfo",
    "form",
    "main",
    "navigation",
    "region",
    "search",
    "sectionheader",
    "sectionfooter",
    "article",
    "feed",
    "group",
    "note",
    "tabpanel",
    "doc-toc",
    "graphics-document",
    "graphics-symbol",
  ];

  it("are the vocabulary's two tables", () => {
    expect(NATIVE_AX_NAME_FROM_CONTENT_ROLES).toEqual(
      new Set(NAME_FROM_CONTENT_ROLES),
    );
    expect(NATIVE_AX_TEXT_OWNING_ROLES).toEqual(new Set(TEXT_OWNING_ROLES));
  });

  it("cover every author-named role but the content containers", () => {
    // A field, a range widget or an image added to the author-named table
    // must not start keeping the text inside it as blocks.
    for (const role of NATIVE_AX_AUTHOR_NAMED_ROLES) {
      expect(NATIVE_AX_TEXT_OWNING_ROLES.has(role)).toBe(
        !CONTENT_CONTAINERS.includes(role),
      );
    }
  });
});

// HTML-AAM: <header>/<footer> inside main or sectioning content map to
// sectionheader/sectionfooter, which user agents MAY leave unexposed when
// bare. Chromium exposes them; we drop the bare ones so native agrees with
// the DOM producer's a11y view, and keep any that carry information.
describe("sectionheader / sectionfooter (drop when bare)", () => {
  const tree = (
    role: string,
    extra: { name?: string; properties?: RawNativeAXNode["properties"] },
  ) =>
    serializeNativeAX(
      normalizeNativeAX([
        raw("1", "main", { childIds: ["2"] }),
        raw("2", role, { parentId: "1", childIds: ["3"], ...extra }),
        raw("3", "heading", { parentId: "2", name: "Title" }),
      ]),
    );

  it("lists both roles in the vocabulary", () => {
    expect(NATIVE_AX_DROP_WHEN_BARE.has("sectionheader")).toBe(true);
    expect(NATIVE_AX_DROP_WHEN_BARE.has("sectionfooter")).toBe(true);
  });

  it.each(["sectionheader", "sectionfooter"])(
    "drops a bare %s and flattens its children",
    (role) => {
      expect(tree(role, {})).toBe(["main", '  heading "Title"'].join("\n"));
    },
  );

  it("drops one whose focusable property is false", () => {
    expect(
      tree("sectionheader", {
        properties: [{ name: "focusable", value: { value: false } }],
      }),
    ).toBe(["main", '  heading "Title"'].join("\n"));
  });

  it("keeps a named one", () => {
    expect(tree("sectionheader", { name: "Post meta" })).toBe(
      ["main", '  sectionheader "Post meta"', '    heading "Title"'].join("\n"),
    );
  });

  it("keeps a focusable one", () => {
    expect(
      tree("sectionfooter", {
        properties: [{ name: "focusable", value: { value: true } }],
      }),
    ).toBe(["main", "  sectionfooter", '    heading "Title"'].join("\n"));
  });

  it("does not let a dropped byline name the ancestor it flattened into", () => {
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2"] }),
      raw("2", "sectionheader", { parentId: "1", childIds: ["3"] }),
      raw("3", "StaticText", { parentId: "2", name: "By Ada" }),
    ]);
    expect(serializeNativeAX(nodes)).toBe("main");
  });

  it("keeps a busy one", () => {
    expect(
      tree("sectionheader", {
        properties: [{ name: "busy", value: { value: true } }],
      }),
    ).toBe(["main", "  sectionheader", '    heading "Title"'].join("\n"));
  });

  it("keeps one carrying an exposing ARIA property", () => {
    expect(
      tree("sectionheader", {
        properties: [{ name: "describedby", value: { value: [] } }],
      }),
    ).toBe(["main", "  sectionheader", '    heading "Title"'].join("\n"));
  });
});

describe("a drop-down <select>'s popup (MenuListPopup)", () => {
  const opt = (id: string, parentId: string, name: string) =>
    raw(id, "option", { parentId, name });

  it("flattens the popup, so the options sit under the combobox in order", () => {
    const nodes = normalizeNativeAX([
      raw("1", "main", { childIds: ["2"] }),
      raw("2", "combobox", { parentId: "1", childIds: ["3"], name: "Sel" }),
      raw("3", "MenuListPopup", { parentId: "2", childIds: ["4", "5"] }),
      opt("4", "3", "A"),
      opt("5", "3", "B"),
    ]);
    expect(nodes.map((n) => n.role)).not.toContain("MenuListPopup");
    expect(serializeNativeAX(nodes)).toBe(
      ["main", '  combobox "Sel"', '    option "A"', '    option "B"'].join(
        "\n",
      ),
    );
    const combobox = nodes.find((n) => n.role === "combobox")!;
    expect(
      combobox.childIds.map((id) => nodes.find((n) => n.id === id)!.name),
    ).toEqual(["A", "B"]);
  });

  it("keeps an optgroup as a group between the combobox and its options", () => {
    const nodes = normalizeNativeAX([
      raw("1", "combobox", { childIds: ["2"], name: "Pet" }),
      raw("2", "MenuListPopup", { parentId: "1", childIds: ["3", "4"] }),
      opt("3", "2", "None"),
      raw("4", "group", { parentId: "2", childIds: ["5"], name: "Mammals" }),
      opt("5", "4", "Cat"),
    ]);
    expect(serializeNativeAX(nodes)).toBe(
      [
        'combobox "Pet"',
        '  option "None"',
        '  group "Mammals"',
        '    option "Cat"',
      ].join("\n"),
    );
  });
});

describe("U+00A0 in names", () => {
  // Chromium keeps U+00A0 in a name and AccName trims ASCII whitespace only.
  it("keeps a non-breaking space inside and at the ends of a name", () => {
    const nodes = normalizeNativeAX([
      raw("1", "button", { name: "button\u00a0label" }),
    ]);
    expect(nodes[0]!.name).toBe("button\u00a0label");
    const edges = normalizeNativeAX([
      raw("1", "button", { name: "\u00a0label\u00a0" }),
    ]);
    expect(edges[0]!.name).toBe("\u00a0label\u00a0");
  });

  it("still trims and collapses ASCII whitespace", () => {
    const nodes = normalizeNativeAX([
      raw("1", "button", { name: " label" }),
      raw("2", "button", { name: "a \t\n b " }),
    ]);
    expect(nodes.map((n) => n.name)).toEqual(["label", "a b"]);
  });
});
