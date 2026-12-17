// Unit tests for the native producer's pure assembly (`buildNativeTree`) and
// its redaction gate (`allowlistAttributes`), run against REAL recorded
// `Accessibility.getFullAXTree` + `DOM.getDocument` payloads:
//   - __fixtures__/native-ax-payload.json (Chromium 141) — a `<video>` with
//     UA-shadow controls and email/password fields holding real values;
//   - __fixtures__/native-ax-values.json (Chromium 151) — one of each kind of
//     field ADR-0001 announces a value for, plus sensitive ones placed where
//     Chromium names a container from them (a table cell);
//   - __fixtures__/native-ax-editor{,-hosts}.json (Chromium 151) — rich-text
//     editors, for the strict `redactInput` mode;
//   - __fixtures__/native-ax-frames.json (Chromium 158) — a payment `<iframe>`
//     holding real card and password values and a nested frame, each frame's
//     `getFullAXTree({ frameId })` payload with the row it belongs under.
// No browser needed at test time; the recording IS the browser's output.

import { collectFindings } from "@real-a11y-dev/audit";
import { normalizeNativeAX } from "@real-a11y-dev/core";
import { serializeTree } from "@real-a11y-dev/serialize";
import type { CDPSession } from "playwright";
import { describe, expect, it } from "vitest";

import hostsPayload from "./__fixtures__/native-ax-editor-hosts.json";
import editorPayload from "./__fixtures__/native-ax-editor.json";
import framesPayload from "./__fixtures__/native-ax-frames.json";
import payload from "./__fixtures__/native-ax-payload.json";
import valuesPayload from "./__fixtures__/native-ax-values.json";
import { frameFromPinnedOrigin, readFrames } from "./native-frames.js";
import {
  allowlistAttributes,
  buildNativeTree,
  nativeAXView,
  type NativeDomInfo,
  type NativeFramePayload,
} from "./native-tree.js";

const EMAIL_SECRET = "secret-user@example.com";
const PASSWORD_SECRET = "hunter2-SECRET";

type RawNodes = Parameters<typeof buildNativeTree>[0];

/**
 * A recorded `enrich` block as the live DOM walk would have produced it: the
 * tag, the allowlisted attributes, and the `aria-valuetext` it reads aside.
 */
function enrichmentOf(
  enrich: Record<string, { tagName: string; attributes: string[] }>,
): Map<number, NativeDomInfo> {
  return new Map(
    Object.entries(enrich).map(([backendId, e]) => {
      const at = e.attributes.indexOf("aria-valuetext");
      return [
        Number(backendId),
        {
          tagName: e.tagName.toLowerCase(),
          attributes: allowlistAttributes(e.attributes),
          ...(at >= 0 && at % 2 === 0
            ? { ariaValueText: e.attributes[at + 1] }
            : {}),
        },
      ];
    }),
  );
}

/** A DOM record for a hand-built raw node. */
const domOf = (
  tagName: string,
  attributes: Record<string, string> = {},
): NativeDomInfo => ({ tagName, attributes });

const rawNodes = payload.nodes as RawNodes;
const enrichment = enrichmentOf(payload.enrich);

function build(options: { redactInput?: boolean } = {}) {
  return buildNativeTree(rawNodes, enrichment, payload.chrome, options);
}

const nodesOf = (tree: ReturnType<typeof buildNativeTree>) => [
  ...tree.nodes.values(),
];

describe("allowlistAttributes (R1 redaction gate)", () => {
  it("drops value and any non-allowlisted attribute", () => {
    const attrs = allowlistAttributes([
      "type",
      "email",
      "value",
      EMAIL_SECRET,
      "id",
      "field",
      "data-secret",
      "leak",
    ]);
    expect(attrs).toEqual({ type: "email", id: "field" });
    expect(
      allowlistAttributes([
        "aria-label",
        "Email",
        "aria-describedby",
        "hint",
        "value",
        EMAIL_SECRET,
      ]),
    ).toEqual({ "aria-label": "Email", "aria-describedby": "hint" });
    expect(Object.values(attrs)).not.toContain(EMAIL_SECRET);
  });
});

describe("buildNativeTree — provenance + shape", () => {
  it("stamps source.producer = native with the chrome version", () => {
    const tree = build();
    expect(tree.source).toEqual({ producer: "native", chrome: payload.chrome });
  });

  it("stamps the document the read came from, when it knows one", () => {
    const tree = buildNativeTree(rawNodes, new Map(), "1", {
      document: "LOADER-1",
    });
    expect(tree.source).toEqual({
      producer: "native",
      chrome: "1",
      document: "LOADER-1",
    });
  });

  it("produces a rooted, parent-linked SemanticNode tree", () => {
    const tree = build();
    expect(tree.rootId).toBeTruthy();
    const root = tree.nodes.get(tree.rootId);
    expect(root?.parentId).toBeNull();
    for (const [id, node] of tree.nodes) {
      if (id === tree.rootId) continue;
      // every non-root is reachable via a real parent
      expect(node.parentId).not.toBeNull();
      expect(tree.nodes.has(node.parentId as string)).toBe(true);
    }
  });

  it("carries a11y with computed states/properties, and dom only when DOM-backed", () => {
    const tree = build();
    const toggle = [...tree.nodes.values()].find(
      (n) => n.a11y.role === "button" && n.a11y.name === "Toggle",
    );
    expect(toggle).toBeDefined();
    expect(toggle!.a11y.states.pressed).toBe(true); // aria-pressed="true"
    expect(toggle!.dom?.tagName).toBe("button"); // DOM-backed → dom facet
  });

  it("is read-only: no interaction or ui facet on any node", () => {
    const tree = build();
    for (const node of tree.nodes.values()) {
      expect(node.interaction).toBeUndefined();
      expect(node.ui).toBeUndefined();
    }
  });
});

describe("buildNativeTree — the forcing function (UA-shadow media controls)", () => {
  it("exposes the <video>'s user-agent controls as child nodes", () => {
    const printed = serializeTree(build(), { includeGeneric: true });
    expect(printed).toMatch(/^\s*video /m);
    expect(printed).toContain('button "play"');
    expect(printed).toMatch(
      /slider "(video time scrubber|audio time scrubber)"/,
    );
  });
});

describe("buildNativeTree — field values on the recorded payload (ADR-0001)", () => {
  const field = (tree: ReturnType<typeof buildNativeTree>, name: RegExp) =>
    nodesOf(tree).find(
      (n) => n.a11y.role === "textbox" && name.test(n.a11y.name),
    );

  it("shows a text field's value as a11y.value — and only there", () => {
    const email = field(build(), /email/i);
    expect(email).toBeDefined();
    // Page content, the way a screen reader announces it.
    expect(email!.a11y.value).toBe(EMAIL_SECRET);
    // Never as the name, and never on the dom facet.
    expect(email!.a11y.name).toBe("Email");
    expect(email!.dom?.attributes.value).toBeUndefined();
  });

  it("withholds a password as [redacted] — never Chromium's bullets, which give away its length", () => {
    const tree = build();
    const password = field(tree, /password/i);
    expect(password!.a11y.value).toBe("[redacted]");
    const blob = JSON.stringify(nodesOf(tree));
    expect(blob).not.toContain("•");
    expect(blob).not.toContain(PASSWORD_SECRET);
  });

  it("prints values only when the serializer is asked to", () => {
    const tree = build();
    expect(serializeTree(tree)).not.toContain(EMAIL_SECRET);
    const withValues = serializeTree(tree, { values: true });
    expect(withValues).toContain(`textbox "Email" = "${EMAIL_SECRET}"`);
    expect(withValues).toContain('textbox "Password" = "[redacted]"');
  });

  it("reads a UA-shadow range control's aria-valuetext, from the DOM walk", () => {
    const scrubber = nodesOf(build()).find(
      (n) => n.a11y.role === "slider" && /time scrubber/.test(n.a11y.name),
    );
    expect(scrubber?.a11y.value).toBe("elapsed time: 0:00");
    // A value has one home; the bounds stay properties.
    expect(scrubber?.a11y.properties.valuetext).toBeUndefined();
    expect(scrubber?.a11y.properties.valuemax).toBe("100");
  });

  it("strict mode (redactInput) withholds every value, sensitive or not", () => {
    const tree = build({ redactInput: true });
    for (const node of nodesOf(tree)) expect(node.a11y.value).toBeUndefined();
    const blob = JSON.stringify(nodesOf(tree));
    expect(blob).not.toContain(EMAIL_SECRET);
    expect(blob).not.toContain(PASSWORD_SECRET);
    expect(blob).not.toContain("elapsed time");
    // The fields are still there: only what they hold is gone.
    expect(field(tree, /email/i)?.a11y.name).toBe("Email");
  });

  it("strict mode keeps every name here: playback and page state are not input", () => {
    // The <video>'s UA-shadow scrubber carries a value, but a timeline is not
    // something a user entered — counting it would withhold the video's name.
    const names = (tree: ReturnType<typeof buildNativeTree>) =>
      nodesOf(tree).map((n) => `${n.a11y.role} ${n.a11y.name}`);
    expect(names(build({ redactInput: true }))).toEqual(names(build()));
  });

  it("the recorded raw payload DID contain the secrets (guards the test)", () => {
    // If the fixture ever stops carrying real values, the tests above are
    // vacuous — pin that the classification is doing real work.
    expect(JSON.stringify(payload)).toContain(EMAIL_SECRET);
    expect(JSON.stringify(payload.nodes)).toContain("••••");
  });
});

describe("buildNativeTree — what a screen reader announces, per kind of field (Chromium 151)", () => {
  // __fixtures__/native-ax-values.json; the page is in its `html` key.
  const valuesRaw = valuesPayload.nodes as RawNodes;
  const valuesEnrichment = enrichmentOf(valuesPayload.enrich);
  const buildValues = (options: { redactInput?: boolean } = {}) =>
    buildNativeTree(valuesRaw, valuesEnrichment, valuesPayload.chrome, options);
  const valueOf = (role: string, name: string) =>
    nodesOf(buildValues()).find(
      (n) => n.a11y.role === role && n.a11y.name === name,
    )?.a11y.value;

  it("the recording carries the plaintext of every sensitive field (guards the tests)", () => {
    // Chromium masks a password, but not a card number on a text input, nor
    // the month and year inside a card-expiry input.
    const raw = JSON.stringify(valuesPayload.nodes);
    expect(raw).toContain("SENSITIVE-card");
    expect(raw).toContain("SENSITIVE-cell-card");
    expect(raw).toContain("2031-04");
    expect(raw).toContain("••••");
  });

  it.each([
    ["textbox", "Email", "VALUE-email@example.com"],
    // A <select> announces the selected option's text, not its value.
    ["combobox", "Country", "France"],
    ["slider", "Volume", "3"],
    // aria-valuetext beats the number; Chromium 151 doesn't report it.
    ["slider", "Rating", "four of five stars"],
    // 0.6 arrives as the float 0.6000000238418579.
    ["meter", "", "0.6"],
    // Whitespace collapses, as in every value.
    ["textbox", "Notes", "line one line two"],
    ["button", "Attachment", "report.pdf"],
    // A role-less contenteditable is a field: kept, and its text is its value.
    ["generic", "", "VALUE-plain-editor"],
    ["textbox", "Quantity", "3"],
  ])("%s %j = %j", (role, name, value) => {
    expect(valueOf(role, name)).toBe(value);
  });

  it.each([
    ["checkbox", "Agree"], // its state says it
    ["searchbox", "Search"], // empty is no value
  ])("%s %j has no value", (role, name) => {
    const node = nodesOf(buildValues()).find(
      (n) => n.a11y.role === role && n.a11y.name === name,
    );
    expect(node).toBeDefined();
    expect(node!.a11y.value).toBeUndefined();
  });

  it.each([
    ["textbox", "Password"],
    ["textbox", "Card number"], // autocomplete="cc-number"
    ["html-input-month", "Expiry"], // type="month" autocomplete="cc-exp"
    // …and the month and year INSIDE the expiry input: UA-shadow nodes whose
    // own <div> says nothing, classified by the field around them.
    ["spinbutton", "Month Month"],
    ["spinbutton", "Year Year"],
    ["textbox", "Card in table"],
    ["textbox", "PIN"],
  ])("sensitive %s %j reads [redacted]", (role, name) => {
    expect(valueOf(role, name)).toBe("[redacted]");
  });

  it("keeps a sensitive value out of a container Chromium named from its contents", () => {
    // Chromium names `<td><input autocomplete="cc-number"></td>` after the
    // card number, and a cell around a password after its bullets.
    const cells = nodesOf(buildValues()).filter((n) => n.a11y.role === "cell");
    expect(cells.map((c) => c.a11y.name)).toEqual([
      "Card", // a cell that merely sits beside one keeps its text
      "[redacted]",
      "[redacted]",
    ]);
    // A non-sensitive embedded value is page content, like any other.
    expect(
      nodesOf(buildValues()).find(
        (n) => n.a11y.role === "button" && n.a11y.name.startsWith("Buy"),
      )?.a11y.name,
    ).toBe("Buy 3 items");
  });

  it("no sensitive value, mask or part of one reaches any facet of any node", () => {
    for (const options of [{}, { redactInput: true }]) {
      const blob = JSON.stringify(nodesOf(buildValues(options)));
      expect(blob).not.toContain("SENSITIVE");
      expect(blob).not.toContain("2031");
      expect(blob).not.toContain("•");
    }
  });

  it("serializes the way a screen reader reads the form", () => {
    const printed = serializeTree(buildValues(), { values: true });
    expect(printed).toContain('textbox "Email" = "VALUE-email@example.com"');
    expect(printed).toContain('combobox "Country" = "France"');
    expect(printed).toContain('textbox "Password" = "[redacted]"');
    expect(printed).toContain('generic = "VALUE-plain-editor"');
  });

  it("strict mode (redactInput) prints the same form with no values at all", () => {
    const tree = buildValues({ redactInput: true });
    for (const node of nodesOf(tree)) expect(node.a11y.value).toBeUndefined();
    const printed = serializeTree(tree, { values: true });
    expect(printed).toContain('textbox "Email"\n');
    expect(printed).not.toContain(" = ");
    expect(printed).not.toContain("VALUE-");
  });
});

describe("buildNativeTree — value edge cases", () => {
  const withValue = (
    role: string,
    value: unknown,
    extra: Record<string, unknown> = {},
  ) =>
    [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        role: { value: role },
        name: { value: "Field" },
        value: { value },
        backendDOMNodeId: 70,
        ...extra,
      },
    ] as RawNodes;
  const valueOf = (
    raw: RawNodes,
    dom: NativeDomInfo | null = domOf("input", { type: "text" }),
  ) =>
    buildNativeTree(raw, dom ? new Map([[70, dom]]) : new Map()).nodes.get(
      "ax-dom-70",
    )?.a11y.value;

  it("caps a long value at 240 characters with …", () => {
    const long = "x".repeat(300);
    const value = valueOf(withValue("textbox", long));
    expect(value).toHaveLength(240);
    expect(value?.endsWith("…")).toBe(true);
  });

  it("withholds a value it cannot classify: a DOM-backed node the DOM walk never saw", () => {
    expect(valueOf(withValue("textbox", "hello"), null)).toBe("[redacted]");
  });

  it("withholds Chromium's password mask even when the markup is unknown", () => {
    expect(valueOf(withValue("textbox", "•••••"), domOf("div"))).toBe(
      "[redacted]",
    );
  });

  it("classifies by type and by every autocomplete token, not just the first", () => {
    expect(
      valueOf(withValue("textbox", "x"), domOf("input", { type: "PASSWORD" })),
    ).toBe("[redacted]");
    expect(
      valueOf(
        withValue("textbox", "x"),
        domOf("input", { autocomplete: "section-pay billing cc-csc" }),
      ),
    ).toBe("[redacted]");
    // `autocomplete="off"` means "don't autofill", not "secret".
    expect(
      valueOf(
        withValue("textbox", "x"),
        domOf("input", { autocomplete: "off" }),
      ),
    ).toBe("x");
  });

  it("prints a number the way the page wrote it, a zero included", () => {
    expect(valueOf(withValue("progressbar", 0.30000001192092896))).toBe("0.3");
    expect(valueOf(withValue("slider", 0))).toBe("0");
    expect(valueOf(withValue("spinbutton", 2031))).toBe("2031");
  });

  it("has no value for an empty field, or a checkbox", () => {
    expect(valueOf(withValue("textbox", "   "))).toBeUndefined();
    expect(valueOf(withValue("checkbox", "true"))).toBeUndefined();
  });

  it("withholds the value of a node that CONTAINS a sensitive field", () => {
    // An editor or an ARIA combobox around a credential field may build its
    // own value from it.
    const raw = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "combobox" },
        name: { value: "Card" },
        value: { value: "4111 1111" },
        backendDOMNodeId: 80,
      },
      {
        nodeId: "3",
        parentId: "2",
        role: { value: "textbox" },
        name: { value: "Card" },
        value: { value: "4111 1111" },
        backendDOMNodeId: 81,
      },
    ] as RawNodes;
    const tree = buildNativeTree(
      raw,
      new Map([
        [80, domOf("div", { role: "combobox" })],
        [81, domOf("input", { autocomplete: "cc-number" })],
      ]),
    );
    expect(tree.nodes.get("ax-dom-80")?.a11y.value).toBe("[redacted]");
    expect(tree.nodes.get("ax-dom-81")?.a11y.value).toBe("[redacted]");
    expect(JSON.stringify(nodesOf(tree))).not.toContain("4111");
  });

  it("keeps a container's name that came from its markup, not its contents", () => {
    const raw = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "group" },
        name: {
          value: "Payment",
          sources: [{ type: "relatedElement", value: { value: "Payment" } }],
        },
        backendDOMNodeId: 90,
      },
      {
        nodeId: "3",
        parentId: "2",
        role: { value: "textbox" },
        name: { value: "Card" },
        backendDOMNodeId: 91,
      },
    ] as RawNodes;
    const tree = buildNativeTree(
      raw,
      new Map([
        [90, domOf("fieldset")],
        [91, domOf("input", { autocomplete: "cc-number" })],
      ]),
    );
    expect(tree.nodes.get("ax-dom-90")?.a11y.name).toBe("Payment");
  });
});

// Chromium 141 for `<main><input disabled role="none" autocomplete="cc-number"
// value="4111…"><div>Loose block</div><button>Pay</button></main>`. With the
// role applied (the field is disabled, so not focusable), the field's own
// node is gone, and its inner text box reads like the `<div>` beside it: a
// bare generic holding the value. Only the DOM walk tells them apart.
describe("buildNativeTree — R1: a field's inner text box, with the field gone", () => {
  const CARD = "4111111111111111";
  const raw = [
    { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      childIds: ["7", "8", "9"],
      role: { value: "main" },
      backendDOMNodeId: 6,
    },
    {
      nodeId: "7",
      parentId: "2",
      childIds: ["70"],
      role: { value: "generic" },
      backendDOMNodeId: 7,
    },
    {
      nodeId: "70",
      parentId: "7",
      role: { value: "StaticText" },
      name: { value: CARD },
      backendDOMNodeId: 70,
    },
    {
      nodeId: "8",
      parentId: "2",
      childIds: ["80"],
      role: { value: "generic" },
      backendDOMNodeId: 8,
    },
    {
      nodeId: "80",
      parentId: "8",
      role: { value: "StaticText" },
      name: { value: "Loose block" },
      backendDOMNodeId: 80,
    },
    {
      nodeId: "9",
      parentId: "2",
      role: { value: "button" },
      name: { value: "Pay" },
      backendDOMNodeId: 9,
    },
  ] as Parameters<typeof buildNativeTree>[0];
  const dom = new Map<number, NativeDomInfo>([
    [6, domOf("main")],
    [5, domOf("input", { autocomplete: "cc-number" })],
    [7, { ...domOf("div"), fieldHost: 5 }],
    [70, { ...domOf("#text"), fieldHost: 5 }],
    [8, domOf("div")],
    [80, domOf("#text")],
    [9, domOf("button")],
  ]);

  it.each([false, true])(
    "keeps the value out of the tree, the page's own block in (strict: %s)",
    (redactInput) => {
      const tree = buildNativeTree(raw, dom, undefined, { redactInput });
      const printed = serializeTree(tree, { includeGeneric: true });
      expect(printed).not.toContain(CARD);
      expect(printed).toContain('generic "Loose block"');
      expect(nativeAXView(raw, dom, { redactInput }).tree).not.toContain(CARD);
    },
  );

  it("keeps the value out when the DOM walk never saw the box", () => {
    // The page put the field in between the AX read and the DOM walk: what
    // the walk didn't see may be a field's internals, so it fails closed.
    const unseen = new Map(dom);
    unseen.delete(7);
    unseen.delete(70);
    const printed = serializeTree(buildNativeTree(raw, unseen), {
      includeGeneric: true,
    });
    expect(printed).not.toContain(CARD);
    expect(printed).toContain('generic "Loose block"');
  });
});

describe("buildNativeTree — an image input's own image is not the page's", () => {
  // Chromium for `<main><h1>t</h1><input type="image" alt="Go" src="data:,">
  // <button><img src="data:,"></button></main>`: the input is a `button`
  // holding a UA image (DOM 30, `#alttext-image`) and its name's text.
  const raw = [
    { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      childIds: ["3", "5"],
      role: { value: "main" },
      backendDOMNodeId: 2,
    },
    {
      nodeId: "3",
      parentId: "2",
      childIds: ["30", "31"],
      role: { value: "button" },
      name: { value: "Go" },
      backendDOMNodeId: 3,
    },
    {
      nodeId: "30",
      parentId: "3",
      role: { value: "image" },
      backendDOMNodeId: 30,
    },
    {
      nodeId: "31",
      parentId: "3",
      role: { value: "StaticText" },
      name: { value: "Go" },
      backendDOMNodeId: 31,
    },
    {
      nodeId: "5",
      parentId: "2",
      childIds: ["50"],
      role: { value: "button" },
      name: { value: "Logo" },
      backendDOMNodeId: 5,
    },
    {
      nodeId: "50",
      parentId: "5",
      role: { value: "image" },
      backendDOMNodeId: 50,
    },
  ] as Parameters<typeof buildNativeTree>[0];
  const dom = new Map<number, NativeDomInfo>([
    [2, domOf("main")],
    [3, domOf("input", { type: "image", alt: "Go" })],
    [30, { ...domOf("img", { id: "alttext-image" }), fieldHost: 3 }],
    [31, domOf("#text")],
    [5, domOf("button")],
    [50, domOf("img")],
  ]);

  it.each([false, true])(
    "keeps the UA image out, the button named, and an authored image in (strict: %s)",
    (redactInput) => {
      const tree = buildNativeTree(raw, dom, undefined, { redactInput });
      const nodes = nodesOf(tree);
      expect(tree.source.producer).toBe("native");
      expect(nodes.filter((n) => n.a11y.role === "button")).toHaveLength(2);
      expect(
        nodes.find((n) => n.a11y.role === "button" && n.a11y.name === "Go"),
      ).toBeDefined();
      // Only the authored image is left, under the page's own button.
      const images = nodes.filter((n) => n.a11y.role === "img");
      expect(images).toHaveLength(1);
      expect(images[0].dom?.locator).not.toBe("#alttext-image");
      expect(
        collectFindings(tree, ["image-alt"]).map((f) => f.locator),
      ).not.toContain("#alttext-image");
    },
  );

  it("raises no image-alt for the image input", () => {
    const authored = new Map(dom);
    authored.set(50, { ...domOf("img"), fieldHost: undefined });
    const noOwn = raw.filter((n) => n.nodeId !== "5" && n.nodeId !== "50");
    const tree = buildNativeTree(noOwn, authored);
    expect(collectFindings(tree, ["image-alt"])).toEqual([]);
  });
});

// Chromium 141, with no node of the field's own: a disabled field with
// `role="none"` loses it in a cell, a `<p>` or a `<div>`, and keeps an ignored
// one in a `<label>`. Chromium still names what holds the field from the inner
// box's text, and a month input's parts still announce the month and year.
// What stands in for the field there is classified by the field's markup.
describe("buildNativeTree — R1: what stands in for a field with no node of its own", () => {
  const contents = (value: string) => ({
    value,
    sources: [{ type: "contents", value: { value } }],
  });
  const by = (type: string, value: string, attribute?: string) => ({
    value,
    sources: [{ type, ...(attribute ? { attribute } : {}), value: { value } }],
  });
  const labelledby = (backendDOMNodeId: number) => [
    { name: "labelledby", value: { relatedNodes: [{ backendDOMNodeId }] } },
  ];
  type Raw = Parameters<typeof buildNativeTree>[0][number];
  const node = (
    id: string,
    role: string,
    parentId: string | undefined,
    extra: Partial<Raw> = {},
  ): Raw => ({
    nodeId: id,
    role: { value: role },
    backendDOMNodeId: Number(id),
    ...(parentId ? { parentId } : {}),
    ...extra,
  });
  const raw = (): Raw[] => [
    node("1", "RootWebArea", undefined, { childIds: ["22"] }),
    node("22", "main", "1", {
      childIds: ["27", "30", "40", "42", "46", "76", "78"],
    }),
    // <td><input disabled role="none" autocomplete="cc-number" value="4111…"></td>
    node("27", "LayoutTableCell", "22", {
      name: contents("4111111111111111"),
      childIds: ["28"],
    }),
    node("28", "generic", "27", { childIds: ["80"] }),
    node("80", "StaticText", "28", { name: contents("4111111111111111") }),
    // The same, empty, with a placeholder Chromium names the cell after.
    node("30", "LayoutTableCell", "22", {
      name: contents("Card number"),
      childIds: ["31", "32"],
    }),
    node("31", "none", "30", { ignored: true }),
    node("32", "generic", "30"),
    // A field that isn't sensitive: <input disabled role="none" value="plain-value">
    node("40", "LayoutTableCell", "22", {
      name: contents("plain-value"),
      childIds: ["41"],
    }),
    node("41", "generic", "40", { childIds: ["83"] }),
    node("83", "StaticText", "41", { name: contents("plain-value") }),
    // <label><input type="checkbox"> Use <input disabled role="none" value="label-secret"></label>
    node("42", "LabelText", "22", { childIds: ["7", "84", "8"] }),
    node("7", "checkbox", "42", {
      name: by("relatedElement", " Use label-secret"),
      properties: labelledby(42),
    }),
    node("84", "StaticText", "42", { name: contents(" Use ") }),
    node("8", "none", "42", { ignored: true, childIds: ["43"] }),
    node("43", "generic", "8", { childIds: ["85"] }),
    node("85", "StaticText", "43", { name: contents("label-secret") }),
    // <p><input type="month" disabled role="none" autocomplete="cc-exp" value="2030-04"></p>
    node("46", "paragraph", "22", { childIds: ["47"] }),
    node("47", "none", "46", { ignored: true, childIds: ["48"] }),
    node("48", "generic", "47", { childIds: ["50", "52"] }),
    node("50", "spinbutton", "48", {
      name: by("attribute", "Month", "aria-label"),
      value: { value: 4 },
    }),
    node("52", "spinbutton", "48", {
      name: by("attribute", "Year", "aria-label"),
      value: { value: 2030 },
    }),
    // <div id="lbl"><input disabled role="none" autocomplete="cc-number" value="4444…"></div>
    // <div role="region" aria-labelledby="lbl">Region</div>
    node("76", "generic", "22", { childIds: ["77"] }),
    node("77", "generic", "76", { childIds: ["95"] }),
    node("95", "StaticText", "77", { name: contents("4444444444444444") }),
    node("78", "region", "22", {
      name: by("relatedElement", "4444444444444444", "aria-labelledby"),
      properties: labelledby(76),
      childIds: ["96"],
    }),
    node("96", "StaticText", "78", { name: contents("Region") }),
  ];
  const inside = (fieldHost: number, tagName = "div") => ({
    ...domOf(tagName),
    fieldHost,
  });
  const dom = (): Map<number, NativeDomInfo> =>
    new Map<number, NativeDomInfo>([
      [22, domOf("main")],
      [27, domOf("td")],
      [2, domOf("input", { autocomplete: "cc-number" })],
      [28, inside(2)],
      [80, inside(2, "#text")],
      [30, domOf("td")],
      [
        3,
        domOf("input", {
          autocomplete: "cc-number",
          placeholder: "Card number",
        }),
      ],
      [31, inside(3)],
      [32, inside(3)],
      [40, domOf("td")],
      [6, domOf("input", { role: "none" })],
      [41, inside(6)],
      [83, inside(6, "#text")],
      [42, domOf("label")],
      [7, domOf("input", { type: "checkbox" })],
      [84, domOf("#text")],
      [8, domOf("input", { role: "none" })],
      [43, inside(8)],
      [85, inside(8, "#text")],
      [46, domOf("p")],
      [11, domOf("input", { type: "month", autocomplete: "cc-exp" })],
      [47, inside(11)],
      [48, inside(11)],
      [50, inside(11, "span")],
      [52, inside(11, "span")],
      [76, domOf("div", { id: "lbl" })],
      [14, domOf("input", { autocomplete: "cc-number" })],
      [77, inside(14)],
      [95, inside(14, "#text")],
      [78, domOf("div", { role: "region" })],
      [96, domOf("#text")],
    ]);
  const print = (
    enrichment: Map<number, NativeDomInfo>,
    redactInput: boolean,
  ): string =>
    serializeTree(
      buildNativeTree(raw(), enrichment, undefined, { redactInput }),
      {
        markFocus: false,
        values: true,
      },
    );

  it("withholds a sensitive field's value from every name and part around it", () => {
    const tree = print(dom(), false);
    for (const held of ["4111", "4444", "April", "2030", '= "4"']) {
      expect(tree, held).not.toContain(held);
    }
    expect(tree).toContain('cell "[redacted]"');
    expect(tree).toContain('region "[redacted]"');
    expect(tree).toContain('spinbutton "Month" = "[redacted]"');
    expect(tree).toContain('spinbutton "Year" = "[redacted]"');
    // An empty field gives nothing away, and a value that isn't sensitive
    // still names what holds it.
    expect(tree).toContain('cell "Card number"');
    expect(tree).toContain('cell "plain-value"');
    expect(tree).toContain('checkbox "Use label-secret"');
    // So does nativeAXView, which shares the redactions.
    expect(nativeAXView(raw(), dom()).tree).not.toContain("4111");
  });

  it("withholds every such field's value in strict mode", () => {
    const tree = print(dom(), true);
    for (const held of ["4111", "4444", "plain-value", "label-secret"]) {
      expect(tree, held).not.toContain(held);
    }
    expect(tree).toContain('checkbox "[redacted]"');
    expect(tree).toContain('cell "Card number"');
    expect(
      nativeAXView(raw(), dom(), { redactInput: true }).tree,
    ).not.toContain("plain-value");
  });

  it("withholds what references such a field, its node gone", () => {
    // `<input id="cc" disabled role="none" autocomplete="cc-number"
    // value="4111…">` (DOM 13) labels a region and describes a button, and
    // `<input id="pv" disabled role="none" value="plain-value">` (DOM 16)
    // labels another region. Each reference points at an input with no node,
    // its inner box standing in for it.
    const nodes = [
      node("1", "RootWebArea", undefined, { childIds: ["22"] }),
      node("22", "main", "1", { childIds: ["14", "20", "21", "17", "23"] }),
      node("14", "generic", "22", { childIds: ["38"] }),
      node("38", "StaticText", "14", { name: contents("4111111111111111") }),
      node("20", "region", "22", {
        name: by("relatedElement", "4111111111111111", "aria-labelledby"),
        properties: labelledby(13),
      }),
      node("21", "button", "22", {
        name: contents("Pay"),
        description: { value: "4111111111111111" },
        properties: [
          {
            name: "describedby",
            value: { relatedNodes: [{ backendDOMNodeId: 13 }] },
          },
        ],
      }),
      node("17", "generic", "22", { childIds: ["39"] }),
      node("39", "StaticText", "17", { name: contents("plain-value") }),
      node("23", "region", "22", {
        name: by("relatedElement", "plain-value", "aria-labelledby"),
        properties: labelledby(16),
      }),
    ];
    const enrichment = new Map<number, NativeDomInfo>([
      [22, domOf("main")],
      [13, domOf("input", { autocomplete: "cc-number" })],
      [14, inside(13)],
      [38, inside(13, "#text")],
      [20, domOf("div", { role: "region" })],
      [21, domOf("button")],
      [16, domOf("input")],
      [17, inside(16)],
      [39, inside(16, "#text")],
      [23, domOf("div", { role: "region" })],
    ]);
    const tree = buildNativeTree(nodes, enrichment);
    const text = serializeTree(tree, { markFocus: false });
    expect(text).not.toContain("4111");
    expect(text).toContain('region "[redacted]"');
    expect(tree.nodes.get("ax-dom-21")?.a11y.description).toBe("");
    // A field that isn't sensitive still names what references it, except in
    // strict mode.
    expect(text).toContain('region "plain-value"');
    const strict = buildNativeTree(nodes, enrichment, undefined, {
      redactInput: true,
    });
    expect(serializeTree(strict, { markFocus: false })).not.toContain(
      "plain-value",
    );
  });

  it("names a link after its `::after`, which the walk sees", () => {
    // `a::after { content: " ↗"; display: inline-block }`: a box of its own
    // in the tree, keyed to the pseudo-element, which has no element.
    const link = [
      node("1", "RootWebArea", undefined, { childIds: ["10"] }),
      node("10", "link", "1", {
        name: contents("Docs ↗"),
        childIds: ["18", "19"],
      }),
      node("18", "StaticText", "10", { name: contents("Docs") }),
      node("19", "generic", "10", { childIds: ["20"] }),
      {
        nodeId: "20",
        parentId: "19",
        role: { value: "StaticText" },
        name: contents("↗"),
      } as Raw,
    ];
    const enrichment = new Map<number, NativeDomInfo>([
      [10, domOf("a", { href: "#docs" })],
      [18, domOf("#text")],
      [19, { tagName: "::after", attributes: {}, pseudo: true }],
    ]);
    const tree = buildNativeTree(link, enrichment);
    expect(serializeTree(tree, { markFocus: false })).toBe('link "Docs ↗"');
    // The pseudo-element is no element: no `dom` facet for it.
    expect(tree.nodes.get("ax-dom-19")?.dom).toBeUndefined();
  });

  it("withholds through a field whose box holds Chromium's password mask", () => {
    // `-webkit-text-security: disc` masks a field that isn't a password by
    // its markup: the bullets give its length away.
    const masked = [
      node("1", "RootWebArea", undefined, { childIds: ["27"] }),
      node("27", "LayoutTableCell", "1", {
        name: contents("••••••"),
        childIds: ["28"],
      }),
      node("28", "generic", "27", { childIds: ["80"] }),
      node("80", "StaticText", "28", { name: contents("••••••") }),
    ];
    const enrichment = new Map<number, NativeDomInfo>([
      [27, domOf("td")],
      [2, domOf("input")],
      [28, inside(2)],
      [80, inside(2, "#text")],
    ]);
    expect(
      serializeTree(buildNativeTree(masked, enrichment), { markFocus: false }),
    ).toBe('cell "[redacted]"');
  });

  it("keeps a button's own label in strict mode", () => {
    // `<td><input type="submit" disabled role="none" value="Pay now"></td>`:
    // its internals hold the page's label, not what a user entered.
    const button = [
      node("1", "RootWebArea", undefined, { childIds: ["27"] }),
      node("27", "LayoutTableCell", "1", {
        name: contents("Pay now"),
        childIds: ["28"],
      }),
      node("28", "generic", "27", { childIds: ["80"] }),
      node("80", "StaticText", "28", { name: contents("Pay now") }),
    ];
    const enrichment = new Map<number, NativeDomInfo>([
      [27, domOf("td")],
      [2, domOf("input", { type: "submit" })],
      [28, inside(2)],
      [80, inside(2, "#text")],
    ]);
    const tree = buildNativeTree(button, enrichment, undefined, {
      redactInput: true,
    });
    expect(serializeTree(tree, { markFocus: false })).toBe('cell "Pay now"');
  });

  it("leaves a media player's own controls out of strict mode, as ever", () => {
    // A player's controls are playback, not input: a part of one that held
    // text would otherwise withhold the player's name.
    const player = [
      node("1", "RootWebArea", undefined, { childIds: ["4"] }),
      node("4", "Video", "1", { name: contents("Tour"), childIds: ["57"] }),
      node("57", "none", "4", { ignored: true, childIds: ["58"] }),
      node("58", "generic", "57", { childIds: ["59"] }),
      node("59", "StaticText", "58", { name: contents("0:42") }),
    ];
    const enrichment = new Map<number, NativeDomInfo>([
      [4, domOf("video")],
      [57, domOf("input", { type: "range" })],
      [58, inside(57)],
      [59, inside(57, "#text")],
    ]);
    const tree = serializeTree(
      buildNativeTree(player, enrichment, undefined, { redactInput: true }),
      { markFocus: false },
    );
    expect(tree).toBe('video "Tour"');
  });

  it("withholds through a box the DOM walk never saw", () => {
    // The page replaced the field between the AX read and the DOM walk: what
    // the walk didn't see may be a field's inner box, so it fails closed.
    const unseen = dom();
    unseen.delete(28);
    unseen.delete(80);
    const tree = print(unseen, false);
    expect(tree).not.toContain("4111");
    expect(tree).toContain('cell "[redacted]"');
    expect(tree).toContain('cell "plain-value"');
  });
});

describe("buildNativeTree — R1: unlabeled field value must not leak via the name", () => {
  // The fixture's inputs are all labeled, so an UNLABELED control (where
  // Chromium emits the typed value as a StaticText descendant) is not
  // exercised there. This builds that exact shape explicitly.
  const TYPED_SECRET = "typed-SECRET-value";
  const raw = [
    { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      childIds: ["3", "6"],
      role: { value: "main" },
    },
    // Unlabeled textbox: no own name, has a value, value surfaced as a
    // StaticText descendant — the leak vector.
    {
      nodeId: "3",
      parentId: "2",
      childIds: ["4"],
      role: { value: "textbox" },
      name: { value: "" },
      value: { value: TYPED_SECRET },
      backendDOMNodeId: 100,
    },
    { nodeId: "4", parentId: "3", childIds: ["5"], role: { value: "generic" } },
    {
      nodeId: "5",
      parentId: "4",
      role: { value: "StaticText" },
      name: { value: TYPED_SECRET },
    },
    // Labeled textbox: own name present → promotion never fires, name kept.
    {
      nodeId: "6",
      parentId: "2",
      role: { value: "textbox" },
      name: { value: "Email" },
      value: { value: "someone@example.com" },
      backendDOMNodeId: 200,
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("core never promotes the value: a textbox is named by its author only", () => {
    // The producer takes names from core as-is, so this is the gate. The next
    // describe covers a role core does name from its text.
    const textbox = normalizeNativeAX(raw).find((n) => n.id === "ax-dom-100");
    expect(textbox?.role).toBe("textbox");
    expect(textbox?.name).toBe("");
  });

  it("keeps the value out of an unlabeled control's name", () => {
    const tree = buildNativeTree(raw);
    const unlabeled = tree.nodes.get("ax-dom-100");
    expect(unlabeled?.a11y.role).toBe("textbox");
    expect(unlabeled?.a11y.name).toBe(""); // not promoted
    expect(serializeTree(tree, { includeGeneric: true })).not.toContain(
      TYPED_SECRET,
    );
  });

  it("puts the value in a11y.value instead — once the DOM walk has classified the field", () => {
    const enriched = buildNativeTree(
      raw,
      new Map([
        [100, domOf("input", { type: "text" })],
        [200, domOf("input", { type: "email" })],
      ]),
    );
    expect(enriched.nodes.get("ax-dom-100")?.a11y).toMatchObject({
      name: "",
      value: TYPED_SECRET,
    });
    expect(serializeTree(enriched, { values: true })).toContain(
      `textbox = "${TYPED_SECRET}"`,
    );
    // With no DOM record there is nothing to classify it by: withheld.
    expect(buildNativeTree(raw).nodes.get("ax-dom-100")?.a11y.value).toBe(
      "[redacted]",
    );
  });

  it("keeps an authored (labeled) control's name", () => {
    const labeled = buildNativeTree(raw).nodes.get("ax-dom-200");
    expect(labeled?.a11y.name).toBe("Email");
  });

  it("applies the same redaction to nativeAXView (nativeAX())", () => {
    const { tree, pairs } = nativeAXView(raw);
    expect(tree).toBe('main\n  textbox\n  textbox "Email"');
    expect(pairs).toEqual(["main", "textbox", 'textbox "Email"']);
    expect(JSON.stringify(pairs)).not.toContain(TYPED_SECRET);
  });
});

describe("buildNativeTree — R1: a value never becomes a name, for a role core otherwise names from its text", () => {
  // Chromium 151's shape for `<div role="application" contenteditable>typed
  // secret</div>`: the typed text is the node's AX value AND its StaticText
  // child. `application` is not one of the author-named fields core refuses to
  // name from text — the AX value is what keeps the text out of its name.
  const TYPED_SECRET = "typed-SECRET-value";
  const raw = [
    { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      childIds: ["3"],
      role: { value: "application" },
      name: { value: "" },
      value: { value: TYPED_SECRET },
      backendDOMNodeId: 400,
    },
    {
      nodeId: "3",
      parentId: "2",
      role: { value: "StaticText" },
      name: { value: TYPED_SECRET },
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("sanity: without the value, core would name it from that same text (the vector)", () => {
    // Proves the vector is real, so the test below can never pass vacuously:
    // it is the value, not the role or the shape, that keeps the text out.
    const withoutValue = raw.map(({ value: _value, ...node }) => node);
    const promoted = normalizeNativeAX(withoutValue).find(
      (n) => n.id === "ax-dom-400",
    );
    expect(promoted?.name).toBe(TYPED_SECRET);
  });

  it("keeps it out of buildNativeTree and nativeAXView", () => {
    const tree = buildNativeTree(raw);
    expect(tree.nodes.get("ax-dom-400")?.a11y.name).toBe("");
    expect(serializeTree(tree, { includeGeneric: true })).not.toContain(
      TYPED_SECRET,
    );
    expect(nativeAXView(raw).tree).toBe("application");
  });
});

describe("buildNativeTree — a scrollbar is never named from its text, value or not", () => {
  // Chromium always reports a scrollbar value, which keeps its fallback text
  // out on its own. This pins the payload without one: the producer's former
  // strip covered `scrollbar` by role, and core's table now does.
  const raw = [
    { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      childIds: ["3"],
      role: { value: "scrollbar" },
      backendDOMNodeId: 600,
    },
    {
      nodeId: "3",
      parentId: "2",
      role: { value: "StaticText" },
      name: { value: "50%" },
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("prints a bare scrollbar in buildNativeTree and nativeAXView", () => {
    expect(buildNativeTree(raw).nodes.get("ax-dom-600")?.a11y.name).toBe("");
    expect(nativeAXView(raw).tree).toBe("scrollbar");
  });
});

describe("buildNativeTree — a role-less editor's value never names the item around it", () => {
  // Chromium 151's shape for `<li><div contenteditable>typed</div></li>`: the
  // editor is a generic carrying the typed text as its value, and its
  // StaticText sits under it. It is a field, so it is kept, with the text as
  // its value — never as its name or the listitem's.
  const TYPED_SECRET = "typed-SECRET-li";
  const raw = [
    { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
    { nodeId: "2", parentId: "1", childIds: ["3"], role: { value: "list" } },
    {
      nodeId: "3",
      parentId: "2",
      childIds: ["4"],
      role: { value: "listitem" },
      backendDOMNodeId: 500,
    },
    {
      nodeId: "4",
      parentId: "3",
      childIds: ["5"],
      role: { value: "generic" },
      value: { value: TYPED_SECRET },
    },
    {
      nodeId: "5",
      parentId: "4",
      role: { value: "StaticText" },
      name: { value: TYPED_SECRET },
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("keeps it out of every name in buildNativeTree and nativeAXView", () => {
    const tree = buildNativeTree(raw);
    expect(tree.nodes.get("ax-dom-500")?.a11y.name).toBe("");
    expect(serializeTree(tree, { includeGeneric: true })).not.toContain(
      "SECRET",
    );
    expect(nativeAXView(raw).tree).toBe("list\n  listitem\n    generic");
  });

  it("shows it as the editor's own value, and withholds it in strict mode", () => {
    const editor = (options: { redactInput?: boolean }) =>
      nodesOf(buildNativeTree(raw, new Map(), undefined, options)).find(
        (n) => n.a11y.role === "generic",
      );
    expect(editor({})?.a11y).toMatchObject({ name: "", value: TYPED_SECRET });
    expect(editor({ redactInput: true })?.a11y.value).toBeUndefined();
  });
});

describe("buildNativeTree — R1: typed text beside a kept child must not leak via the name", () => {
  // Chromium 151's shape for `<div role="textbox" contenteditable>typed
  // <a href="#">link</a> more</div>`: the typed text is on the textbox's own
  // StaticText children, around a kept link. Core names a paragraph from that
  // same shape, so it must never do it for a textbox — whether or not
  // Chromium also reports the text as the textbox's value.
  const raw = [
    { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
    { nodeId: "2", parentId: "1", childIds: ["3"], role: { value: "main" } },
    {
      nodeId: "3",
      parentId: "2",
      childIds: ["4", "5", "7"],
      role: { value: "textbox" },
      name: { value: "" },
      backendDOMNodeId: 300,
    },
    {
      nodeId: "4",
      parentId: "3",
      role: { value: "StaticText" },
      name: { value: "typed-SECRET " },
    },
    {
      nodeId: "5",
      parentId: "3",
      childIds: ["6"],
      role: { value: "link" },
      name: { value: "link" },
    },
    {
      nodeId: "6",
      parentId: "5",
      role: { value: "StaticText" },
      name: { value: "link" },
    },
    {
      nodeId: "7",
      parentId: "3",
      role: { value: "StaticText" },
      name: { value: " more" },
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("core leaves the textbox unnamed (the typed text never reaches a name)", () => {
    const textbox = normalizeNativeAX(raw).find((n) => n.id === "ax-dom-300");
    expect(textbox?.role).toBe("textbox");
    expect(textbox?.name).toBe("");
  });

  it("keeps it out of buildNativeTree and nativeAXView", () => {
    const tree = buildNativeTree(raw);
    expect(tree.nodes.get("ax-dom-300")?.a11y.name).toBe("");
    expect(serializeTree(tree, { includeGeneric: true })).not.toContain(
      "SECRET",
    );
    const { tree: view } = nativeAXView(raw);
    expect(view).toBe('main\n  textbox\n    link "link"');
  });
});

describe("nativeAXView — the shared vocabulary, not a private copy", () => {
  const node = (
    nodeId: string,
    role: string,
    opts: { parentId?: string; childIds?: string[]; name?: string } = {},
  ) => ({
    nodeId,
    parentId: opts.parentId,
    childIds: opts.childIds ?? [],
    role: { value: role },
    ...(opts.name !== undefined ? { name: { value: opts.name } } : {}),
  });

  it("keeps a named generic and flattens a bare one", () => {
    const { tree } = nativeAXView([
      node("1", "RootWebArea", { childIds: ["2", "4"] }),
      node("2", "generic", {
        parentId: "1",
        childIds: ["3"],
        name: "YouTube Video Player",
      }),
      node("3", "button", { parentId: "2", name: "Play" }),
      node("4", "generic", { parentId: "1", childIds: ["5"] }),
      node("5", "button", { parentId: "4", name: "Mute" }),
    ]);
    expect(tree).toBe(
      'generic "YouTube Video Player"\n  button "Play"\nbutton "Mute"',
    );
  });

  it("maps Blink's Video/Audio/image roles to the engine's", () => {
    const { pairs } = nativeAXView([
      node("1", "RootWebArea", { childIds: ["2", "3", "4"] }),
      node("2", "Video", { parentId: "1" }),
      node("3", "Audio", { parentId: "1" }),
      node("4", "image", { parentId: "1", name: "Logo" }),
    ]);
    expect(pairs).toEqual(["video", "audio", 'img "Logo"']);
  });

  it("promotes a leaf's name from a dropped StaticText child", () => {
    const { pairs } = nativeAXView([
      node("1", "RootWebArea", { childIds: ["2"] }),
      node("2", "listitem", { parentId: "1", childIds: ["3"] }),
      node("3", "StaticText", { parentId: "2", name: "Alpha" }),
    ]);
    expect(pairs).toEqual(['listitem "Alpha"']);
  });

  it("agrees with buildNativeTree on the recorded payload, and leaks no secret", () => {
    const { tree, pairs } = nativeAXView(rawNodes, enrichment);
    // `pairs` is exactly the tree's lines with indentation stripped.
    expect(pairs).toEqual(tree.split("\n").map((l) => l.trim()));
    // Same survivors and names as the ExtractionResult producer (minus the
    // document root buildNativeTree synthesizes when there are several roots).
    const built = [...build().nodes.values()]
      .filter((n) => n.id !== "ax-root")
      .map((n) =>
        n.a11y.name ? `${n.a11y.role} "${n.a11y.name}"` : n.a11y.role,
      );
    expect([...pairs].sort()).toEqual([...built].sort());
    expect(tree).not.toContain(EMAIL_SECRET);
    expect(tree).not.toContain(PASSWORD_SECRET);
  });
});

describe("buildNativeTree — multiple top-level roots (normal single-frame page)", () => {
  // Core drops the RootWebArea, so a page whose body has several structural
  // children (header/main/footer) yields multiple parent-less roots. Without a
  // synthesized root, serializeTree would traverse only the first and silently
  // truncate the rest.
  const raw = [
    { nodeId: "1", childIds: ["2", "3", "4"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      role: { value: "banner" },
      name: { value: "Site header" },
      backendDOMNodeId: 10,
    },
    {
      nodeId: "3",
      parentId: "1",
      role: { value: "main" },
      name: { value: "Content" },
      backendDOMNodeId: 11,
    },
    {
      nodeId: "4",
      parentId: "1",
      role: { value: "contentinfo" },
      name: { value: "Site footer" },
      backendDOMNodeId: 12,
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("synthesizes one root that adopts every top-level section", () => {
    const tree = buildNativeTree(raw);
    const root = tree.nodes.get(tree.rootId);
    expect(root?.a11y.role).toBe("document");
    expect(root?.parentId).toBeNull();
    // all three landmarks are children of the synthesized root
    for (const id of ["ax-dom-10", "ax-dom-11", "ax-dom-12"]) {
      expect(tree.nodes.get(id)?.parentId).toBe(tree.rootId);
    }
    // and none are silently dropped from serialized output
    const printed = serializeTree(tree, { includeGeneric: true });
    expect(printed).toContain('banner "Site header"');
    expect(printed).toContain('main "Content"');
    expect(printed).toContain('contentinfo "Site footer"');
  });

  it("recomputes depth from the synthesized root", () => {
    const tree = buildNativeTree(raw);
    expect(tree.nodes.get(tree.rootId)?.depth).toBe(0);
    expect(tree.nodes.get("ax-dom-11")?.depth).toBe(1);
  });
});

describe("buildNativeTree — a range widget's value lives in a11y.value, never in properties", () => {
  const QTY_TEXT = "42 SECRET-QUANTITY";
  const raw = [
    { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      role: { value: "spinbutton" },
      name: { value: "Quantity" },
      backendDOMNodeId: 20,
      properties: [
        { name: "valuenow", value: { value: 42 } },
        { name: "valuetext", value: { value: QTY_TEXT } },
        { name: "valuemin", value: { value: 0 } },
      ],
    },
  ] as Parameters<typeof buildNativeTree>[0];
  const spinOf = (options: { redactInput?: boolean } = {}) =>
    buildNativeTree(
      raw,
      new Map([[20, domOf("input", { type: "number" })]]),
      undefined,
      options,
    ).nodes.get("ax-dom-20");

  it("announces valuetext over valuenow, and keeps authored bounds as properties", () => {
    const spin = spinOf();
    expect(spin?.a11y.role).toBe("spinbutton");
    expect(spin?.a11y.name).toBe("Quantity");
    expect(spin?.a11y.value).toBe(QTY_TEXT);
    // One home for a value: the sensitivity policy and strict mode both
    // govern `a11y.value`, and a copy here would route around them.
    expect(spin?.a11y.properties.valuenow).toBeUndefined();
    expect(spin?.a11y.properties.valuetext).toBeUndefined();
    expect(spin?.a11y.properties.valuemin).toBe("0"); // authored bound kept
  });

  it("withholds it in strict mode (redactInput)", () => {
    const spin = spinOf({ redactInput: true });
    expect(spin?.a11y.value).toBeUndefined();
    expect(JSON.stringify(spin)).not.toContain(QTY_TEXT);
  });
});

describe("buildNativeTree — states read like the DOM producer's, whatever Chromium's wire type", () => {
  // Chromium 151 (and 153) sends `aria-busy="true"` as a NUMBER under a
  // boolean type — `{"type":"boolean","value":1}` — verbatim from
  // `getFullAXTree` on `<div role="group" aria-label="g" aria-busy="true">`.
  // Every other boolean state arrives as a JSON boolean, and the tristates as
  // "true"/"false"/"mixed" strings; the DOM producer writes `busy: true`.
  const raw = [
    { nodeId: "1", childIds: ["2", "3", "4"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      backendDOMNodeId: 20,
      role: { value: "group" },
      name: { value: "g" },
      properties: [{ name: "busy", value: { type: "boolean", value: 1 } }],
    },
    {
      nodeId: "3",
      parentId: "1",
      backendDOMNodeId: 30,
      role: { value: "button" },
      name: { value: "Bold" },
      properties: [
        { name: "pressed", value: { type: "tristate", value: "mixed" } },
        { name: "disabled", value: { type: "boolean", value: false } },
        { name: "focusable", value: { type: "booleanOrUndefined", value: 1 } },
      ],
    },
    {
      nodeId: "4",
      parentId: "1",
      backendDOMNodeId: 40,
      role: { value: "textbox" },
      name: { value: "Notes" },
      properties: [
        { name: "invalid", value: { type: "token", value: "grammar" } },
        { name: "editable", value: { type: "token", value: "plaintext" } },
        { name: "busy", value: { type: "boolean", value: 0 } },
      ],
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("reads busy sent as the number 1 as true", () => {
    const group = buildNativeTree(raw).nodes.get("ax-dom-20");
    expect(group?.a11y.states.busy).toBe(true);
  });

  it("decodes any boolean-typed number, and 0 as false", () => {
    const tree = buildNativeTree(raw);
    expect(tree.nodes.get("ax-dom-30")?.a11y.states.focusable).toBe(true);
    expect(tree.nodes.get("ax-dom-40")?.a11y.states.busy).toBe(false);
  });

  it("leaves booleans, tristate strings and tokens as they were", () => {
    const tree = buildNativeTree(raw);
    expect(tree.nodes.get("ax-dom-30")?.a11y.states).toMatchObject({
      pressed: "mixed",
      disabled: false,
    });
    expect(tree.nodes.get("ax-dom-40")?.a11y.states).toMatchObject({
      invalid: "grammar",
      editable: "plaintext",
    });
  });
});

describe("buildNativeTree — a list item's nesting depth is not an authored level", () => {
  // Chromium computes `level` for every `<li>` from its nesting depth. No
  // author set it and the DOM producer prints none, so the native tree drops
  // it on a listitem. A heading, a treeitem and a treegrid row keep theirs.
  const level = (n: number) => [{ name: "level", value: { value: n } }];
  const raw = [
    {
      nodeId: "1",
      childIds: ["2", "3", "4", "5"],
      role: { value: "RootWebArea" },
    },
    {
      nodeId: "2",
      parentId: "1",
      backendDOMNodeId: 20,
      role: { value: "listitem" },
      name: { value: "Inner" },
      properties: level(2),
    },
    {
      nodeId: "3",
      parentId: "1",
      backendDOMNodeId: 30,
      role: { value: "heading" },
      name: { value: "Title" },
      properties: level(3),
    },
    {
      nodeId: "4",
      parentId: "1",
      backendDOMNodeId: 40,
      role: { value: "treeitem" },
      name: { value: "Node" },
      properties: level(2),
    },
    {
      nodeId: "5",
      parentId: "1",
      backendDOMNodeId: 50,
      role: { value: "row" },
      name: { value: "Row" },
      properties: level(1),
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("carries no level on a listitem, and keeps it on heading, treeitem and row", () => {
    const tree = buildNativeTree(raw);
    expect(tree.nodes.get("ax-dom-20")?.a11y.properties.level).toBeUndefined();
    expect(tree.nodes.get("ax-dom-30")?.a11y.properties.level).toBe("3");
    expect(tree.nodes.get("ax-dom-40")?.a11y.properties.level).toBe("2");
    expect(tree.nodes.get("ax-dom-50")?.a11y.properties.level).toBe("1");
    expect(tree.source.producer).toBe("native");
  });

  it("prints a listitem with no (level N)", () => {
    const printed = serializeTree(buildNativeTree(raw), { markFocus: false });
    expect(printed).toContain('listitem "Inner"');
    expect(printed).not.toContain('listitem "Inner" (level');
    expect(printed).toContain('heading "Title" (level 3)');
  });
});

describe("buildNativeTree — property keys", () => {
  const raw = [
    { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      backendDOMNodeId: 20,
      role: { value: "button" },
      name: { value: "Menu" },
      properties: [
        { name: "hasPopup", value: { type: "token", value: "menu" } },
      ],
    },
    {
      nodeId: "3",
      parentId: "1",
      backendDOMNodeId: 30,
      role: { value: "button" },
      name: { value: "Blank" },
      properties: [
        { name: "roledescription", value: { type: "string", value: "  " } },
      ],
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("writes Chromium's hasPopup as haspopup, never as hasPopup", () => {
    const props = buildNativeTree(raw).nodes.get("ax-dom-20")?.a11y.properties;
    expect(props).toEqual({ haspopup: "menu" });
  });

  it("drops a whitespace-only roledescription", () => {
    const props = buildNativeTree(raw).nodes.get("ax-dom-30")?.a11y.properties;
    expect(props).toEqual({});
  });

  it("prints the popup in the states block as before", () => {
    const printed = serializeTree(buildNativeTree(raw), { markFocus: false });
    expect(printed).toContain('button "Menu" {haspopup=menu}');
  });
});

describe("buildNativeTree — live regions and multiselectable", () => {
  const raw = [
    { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      backendDOMNodeId: 20,
      role: { value: "status" },
      properties: [
        { name: "live", value: { type: "token", value: "polite" } },
        { name: "atomic", value: { type: "boolean", value: true } },
        {
          name: "relevant",
          value: { type: "tokenList", value: "additions text" },
        },
      ],
    },
    {
      nodeId: "3",
      parentId: "1",
      backendDOMNodeId: 30,
      role: { value: "listbox" },
      name: { value: "l" },
      properties: [
        { name: "multiselectable", value: { type: "boolean", value: true } },
      ],
    },
  ] as Parameters<typeof buildNativeTree>[0];

  it("carries live, atomic and relevant as string properties", () => {
    const props = buildNativeTree(raw).nodes.get("ax-dom-20")?.a11y.properties;
    expect(props).toEqual({
      live: "polite",
      atomic: "true",
      relevant: "additions text",
    });
  });

  it("carries multiselectable", () => {
    const props = buildNativeTree(raw).nodes.get("ax-dom-30")?.a11y.properties;
    expect(props).toEqual({ multiselectable: "true" });
  });
});

describe("buildNativeTree — focusedId", () => {
  // Chromium reports focus as a per-node `focused` AX property. Every
  // focus-aware consumer instead reads the tree-level `focusedId`:
  // `serializeTree`'s `[focused]` marker and `serializeTreeDiff`'s focus-move
  // line both look the node up by it. Without the promotion a native tree knows
  // where focus is and can't say so, and a `focus` action diffs to a bare
  // `a11y.states.focused` flip instead of a focus move.
  const focusedRaw = (focusedBackendId: number | null) =>
    [
      {
        nodeId: "1",
        childIds: ["10", "11"],
        backendDOMNodeId: 1,
        role: { value: "RootWebArea" },
        name: { value: "focus fixture" },
        properties: [
          // The document is marked focused whenever nothing in the page is —
          // and this node is dropped by the normalizer, so it must never
          // become the answer.
          { name: "focused", value: { value: focusedBackendId === null } },
        ],
      },
      {
        nodeId: "10",
        parentId: "1",
        childIds: [],
        backendDOMNodeId: 10,
        role: { value: "button" },
        name: { value: "Save" },
        properties:
          focusedBackendId === 10
            ? [{ name: "focused", value: { value: true } }]
            : [],
      },
      {
        nodeId: "11",
        parentId: "1",
        childIds: [],
        backendDOMNodeId: 11,
        role: { value: "textbox" },
        name: { value: "Email" },
        properties:
          focusedBackendId === 11
            ? [{ name: "focused", value: { value: true } }]
            : [],
      },
    ] as Parameters<typeof buildNativeTree>[0];

  it("points at the focused node", () => {
    const tree = buildNativeTree(focusedRaw(11));
    expect(tree.focusedId).toBe("ax-dom-11");
    expect(tree.nodes.get(tree.focusedId!)?.a11y.name).toBe("Email");
    expect(serializeTree(tree)).toContain("[focused]");
  });

  it("moves with focus", () => {
    expect(buildNativeTree(focusedRaw(10)).focusedId).toBe("ax-dom-10");
  });

  it("is unset when only the document is focused — nothing in the page is", () => {
    // The document node doesn't survive normalization, so pointing at it would
    // leave `focusedId` naming a node the tree doesn't contain.
    const tree = buildNativeTree(focusedRaw(null));
    expect(tree.focusedId).toBeUndefined();
    expect(serializeTree(tree)).not.toContain("[focused]");
  });

  it("never names a node outside the tree", () => {
    // The recorded payload marks only its RootWebArea focused, which is the
    // real-world shape of "nothing is focused".
    for (const tree of [build(), buildNativeTree(focusedRaw(11))]) {
      if (tree.focusedId !== undefined) {
        expect(tree.nodes.has(tree.focusedId)).toBe(true);
      }
    }
    expect(build().focusedId).toBeUndefined();
  });
});

describe("buildNativeTree — an editor's content is page content by default (ADR-0001)", () => {
  // The same recording the strict-mode tests below use.
  const EDITOR_SECRET = "EDITOR-SECRET";
  const tree = buildNativeTree(
    editorPayload.nodes as RawNodes,
    enrichmentOf(editorPayload.enrich),
    editorPayload.chrome,
  );
  const named = (role: string, name: string) =>
    nodesOf(tree).filter((n) => n.a11y.role === role && n.a11y.name === name);

  it("shows the typed text the way a screen reader reads it: in the names inside, and as the host's value", () => {
    expect(named("heading", `${EDITOR_SECRET}-heading`)).toHaveLength(1);
    expect(named("link", `${EDITOR_SECRET}-link`)).toHaveLength(1);
    const host = named("textbox", "Message")[0];
    expect(host.a11y.value).toContain(`${EDITOR_SECRET}-para`);
    // A role-less editor is its own field, holding its own text.
    expect(
      nodesOf(tree).find((n) => n.a11y.value === `${EDITOR_SECRET}-plain`)?.a11y
        .role,
    ).toBe("generic");
    // A <textarea> is a field like any other.
    expect(named("textbox", "Notes")[0].a11y.value).toBe(
      `${EDITOR_SECRET}-textarea`,
    );
  });

  it("keeps the dom facet as it is outside strict mode — a link keeps its href", () => {
    const link = named("link", `${EDITOR_SECRET}-link`)[0];
    expect(link.dom?.attributes.href).toContain("token=");
  });

  it("never names the host after its own value", () => {
    expect(named("textbox", "Message")).toHaveLength(1);
  });
});

describe("buildNativeTree — strict mode (redactInput): what a user typed into an editor never reaches the tree", () => {
  // A REAL recorded payload (Chromium 151, __fixtures__/native-ax-editor.json;
  // the page is in its `html` key): a contenteditable `role="textbox"`
  // message box holding paragraphs, a link, a heading, a list, a table, a
  // figure and two `contenteditable="false"` islands, plus a role-less
  // contenteditable and a <textarea>. Chromium reports the whole editor text
  // as the host's AX `value` — which strict mode never copies — and then again
  // as the names of the nodes inside it, which is the path these tests pin
  // shut.
  const EDITOR_SECRET = "EDITOR-SECRET";
  const STRICT = { redactInput: true };
  const editorRaw = editorPayload.nodes as Parameters<
    typeof buildNativeTree
  >[0];
  const editorEnrichment = enrichmentOf(editorPayload.enrich);
  const buildEditor = () =>
    buildNativeTree(editorRaw, editorEnrichment, editorPayload.chrome, STRICT);
  const find = (
    tree: ReturnType<typeof buildNativeTree>,
    role: string,
    name?: string,
  ) =>
    [...tree.nodes.values()].filter(
      (n) =>
        n.a11y.role === role && (name === undefined || n.a11y.name === name),
    );

  it("the recorded payload DID carry the typed text, as names and as the host's value (guards the tests)", () => {
    const raw = JSON.stringify(editorPayload.nodes);
    expect(raw).toContain(`"name":{"value":"${EDITOR_SECRET}-heading"`);
    const host = editorPayload.nodes.find(
      (n) => n.role?.value === "textbox" && n.name?.value === "Message",
    );
    expect(String(host?.value?.value)).toContain(`${EDITOR_SECRET}-para`);
    // And the enrichment carried the typed link's URL.
    expect(JSON.stringify(editorPayload.enrich)).toContain(
      `token=${EDITOR_SECRET}-href`,
    );
  });

  it("surfaces no typed text anywhere in the model", () => {
    const tree = buildEditor();
    expect(serializeTree(tree, { includeGeneric: true })).not.toContain(
      EDITOR_SECRET,
    );
    expect(JSON.stringify([...tree.nodes.values()])).not.toContain(
      EDITOR_SECRET,
    );
  });

  it("applies the same redaction to nativeAXView (nativeAX())", () => {
    const { tree, pairs } = nativeAXView(editorRaw, editorEnrichment, STRICT);
    expect(tree).not.toContain(EDITOR_SECRET);
    expect(JSON.stringify(pairs)).not.toContain(EDITOR_SECRET);
  });

  it("keeps the editor's structure: every role inside it is still there", () => {
    const printed = serializeTree(buildEditor(), { includeGeneric: true });
    // The host keeps its authored label, and what is inside it keeps its
    // shape — only the typed words are withheld.
    expect(printed).toContain('textbox "Message"');
    expect(printed).toMatch(/^ {4}paragraph$/m);
    expect(printed).toContain('heading "[redacted]" (level 2)');
    expect(printed).toMatch(/^ {4}list$/m);
    expect(printed).toMatch(/^ {6}listitem\b/m);
    expect(printed).toContain('cell "[redacted]"');
    expect(printed).toMatch(/^ {4}figure$/m);
  });

  it("names a node Chromium named from typed content with a placeholder, not nothing", () => {
    // Blank would be a lie the audit acts on: an empty-named link or cell
    // reads as UNLABELED, and `no-unlabeled-interactive` is an error — every
    // page with a link in its composer would fail CI. The placeholder says
    // "this has a name, withheld", which is true.
    const tree = buildEditor();
    expect(find(tree, "link", "[redacted]")).toHaveLength(2); // typed + island
    expect(find(tree, "heading", "[redacted]")).toHaveLength(1);
    expect(find(tree, "cell", "[redacted]")).toHaveLength(1);
  });

  it("keeps names that come from the page's own markup inside the editor", () => {
    const tree = buildEditor();
    // aria-label on a mention chip, alt on an inserted image: authored
    // attributes, not the editor's text.
    expect(find(tree, "link", "Mention Alice")).toHaveLength(1);
    expect(find(tree, "img", "Diagram")).toHaveLength(1);
  });

  it("never promotes typed text into a paragraph, a list item, or the container a role-less editor sits in", () => {
    const tree = buildEditor();
    for (const role of ["paragraph", "listitem", "Figcaption"]) {
      for (const node of find(tree, role)) {
        if (node.a11y.name === "Press Enter to send") continue; // outside
        expect(node.a11y.name).toBe("");
      }
    }
    // A role-less contenteditable is a bare `generic`, dropped — so its
    // `<article>` became a leaf and used to promote the typed text into its
    // OWN name. The article is not editable; the text it took was.
    expect(find(tree, "article")).toHaveLength(1);
    expect(find(tree, "article")[0].a11y.name).toBe("");
  });

  it("drops the URL a user typed or pasted into a link or image inside the editor", () => {
    // No sink prints `href`/`src` today, but R1 is by construction: an
    // auto-linked `?token=` URL is the likeliest secret in a message box, and
    // it must not be on the model for a future sink to find.
    const tree = buildEditor();
    const insideLinks = [
      ...find(tree, "link", "[redacted]"),
      ...find(tree, "link", "Mention Alice"),
    ];
    expect(insideLinks).toHaveLength(3);
    for (const link of insideLinks) {
      expect(link.dom?.tagName).toBe("a"); // still DOM-backed…
      expect(link.dom?.attributes.href).toBeUndefined(); // …minus the URL
    }
    const image = find(tree, "img", "Diagram")[0];
    expect(image.dom?.attributes.src).toBeUndefined();
    expect(image.dom?.attributes.alt).toBe("Diagram"); // markup kept
  });

  it("fails closed when Chromium's name trace is missing or disagrees with the name", () => {
    // A markup name is only kept when the trace PROVES it: a payload without
    // `sources` (older Chromium, a trimmed recording), or one whose winning
    // source isn't the text the node ended up named, reads as withheld.
    const host = {
      nodeId: "2",
      parentId: "1",
      childIds: ["3", "4", "5"],
      role: { value: "textbox" },
      name: { value: "Message" },
      properties: [{ name: "editable", value: { value: "richtext" } }],
      backendDOMNodeId: 20,
    };
    const link = (
      nodeId: string,
      name: { value: string; sources?: unknown[] },
    ) => ({
      nodeId,
      parentId: "2",
      role: { value: "link" },
      name,
      backendDOMNodeId: 30 + Number(nodeId),
    });
    const raw = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      host,
      link("3", { value: "untraced" }),
      link("4", {
        value: "typed text",
        sources: [
          { type: "attribute", attribute: "aria-label", value: { value: "x" } },
        ],
      }),
      link("5", {
        value: "Mention Alice",
        sources: [
          {
            type: "attribute",
            attribute: "aria-label",
            value: { value: "Mention Alice" },
          },
        ],
      }),
    ] as Parameters<typeof buildNativeTree>[0];
    const tree = buildNativeTree(raw, new Map(), undefined, STRICT);
    expect(tree.nodes.get("ax-dom-33")?.a11y.name).toBe("[redacted]");
    expect(tree.nodes.get("ax-dom-34")?.a11y.name).toBe("[redacted]");
    expect(tree.nodes.get("ax-dom-35")?.a11y.name).toBe("Mention Alice");
    expect(tree.nodes.get("ax-dom-20")?.a11y.name).toBe("Message"); // the host
  });

  it("withholds typed text from a node that CONTAINS an editor and is named from its contents", () => {
    // A second recording (Chromium 151, native-ax-editor-hosts.json): an
    // inline-editable <span> inside an <h3> and inside a <button>. Neither
    // the heading nor the button is in an editable region, but Chromium names
    // both from their contents — which include the typed text.
    const hostsRaw = hostsPayload.nodes as Parameters<
      typeof buildNativeTree
    >[0];
    expect(JSON.stringify(hostsRaw)).toContain(
      '"value":"Title: HOST-SECRET-inline"',
    ); // the vector is real
    const tree = buildNativeTree(hostsRaw, new Map(), undefined, STRICT);
    expect(JSON.stringify([...tree.nodes.values()])).not.toContain(
      "HOST-SECRET",
    );
    expect(nativeAXView(hostsRaw, new Map(), STRICT).tree).not.toContain(
      "HOST-SECRET",
    );

    // Named, just not shown — so audit doesn't call the button unlabeled.
    expect(find(tree, "heading", "[redacted]")).toHaveLength(1);
    expect(find(tree, "button", "[redacted]")).toHaveLength(1);
    // An editable root itself: Chromium leaves an <h2 contenteditable>
    // unnamed, and promotion finds only blanked text.
    expect(find(tree, "heading", "")).toHaveLength(1);
    // Labels that come from outside the field are the page's, and stay.
    expect(find(tree, "heading", "Page")).toHaveLength(1);
    for (const label of ["Composer", "Email", "Notes"]) {
      expect(find(tree, "textbox", label)).toHaveLength(1);
    }
  });

  it("leaves everything outside the editor untouched", () => {
    const tree = buildEditor();
    expect(find(tree, "heading", "Compose")).toHaveLength(1);
    expect(find(tree, "paragraph", "Press Enter to send")).toHaveLength(1);
    const help = find(tree, "link", "Help");
    expect(help).toHaveLength(1);
    expect(help[0].dom?.attributes.href).toBe("/help");
    // The host's description is page-authored help text outside the editor.
    expect(find(tree, "textbox", "Message")[0].a11y.description).toBe(
      "Press Enter to send",
    );
    // A <textarea>'s label is its authored name; only its value is withheld.
    expect(find(tree, "textbox", "Notes")).toHaveLength(1);
  });
});

describe("buildNativeTree — sensitive values in states, references and races", () => {
  const select = () =>
    [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "combobox" },
        name: { value: "Expiry month" },
        value: { value: "04" },
        backendDOMNodeId: 20,
      },
      {
        nodeId: "3",
        parentId: "2",
        childIds: ["4", "5"],
        role: { value: "MenuListPopup" },
        backendDOMNodeId: 21,
      },
      ...["01", "04"].map((label, i) => ({
        nodeId: String(4 + i),
        parentId: "3",
        role: { value: "option" },
        name: { value: label },
        properties: [{ name: "selected", value: { value: label === "04" } }],
        backendDOMNodeId: 22 + i,
      })),
    ] as RawNodes;
  const enrichSelect = (autocomplete?: string) =>
    new Map<number, NativeDomInfo>([
      [20, domOf("select", autocomplete ? { autocomplete } : {})],
      [21, domOf("div")],
      [22, domOf("option")],
      [23, domOf("option")],
    ]);
  const selectedOf = (
    autocomplete: string | undefined,
    options: { redactInput?: boolean } = {},
  ) =>
    nodesOf(
      buildNativeTree(select(), enrichSelect(autocomplete), undefined, options),
    )
      .filter((n) => n.a11y.role === "option")
      .map((n) => n.a11y.states.selected);

  it("keeps which option is selected on an ordinary select", () => {
    expect(selectedOf(undefined)).toEqual([false, true]);
  });

  it("drops it inside a sensitive select, whose value it would give away", () => {
    expect(selectedOf("cc-exp-month")).toEqual([undefined, undefined]);
  });

  it("drops it inside any choice field in strict mode", () => {
    expect(selectedOf(undefined, { redactInput: true })).toEqual([
      undefined,
      undefined,
    ]);
  });

  // `<select size="3" autocomplete="cc-exp-year">`: Chromium reports a list
  // box with no AX value, so nothing could lend a name from it, yet which
  // option is selected is its value all the same.
  const listbox = () =>
    [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["4", "5"],
        role: { value: "listbox" },
        name: { value: "Expiry year" },
        backendDOMNodeId: 20,
      },
      ...["2027", "2031"].map((label, i) => ({
        nodeId: String(4 + i),
        parentId: "2",
        role: { value: "option" },
        name: { value: label },
        properties: [{ name: "selected", value: { value: label === "2031" } }],
        backendDOMNodeId: 22 + i,
      })),
    ] as RawNodes;
  const listboxSelectedOf = (autocomplete?: string) =>
    nodesOf(
      buildNativeTree(
        listbox(),
        new Map<number, NativeDomInfo>([
          [
            20,
            domOf("select", {
              size: "3",
              ...(autocomplete ? { autocomplete } : {}),
            }),
          ],
          [22, domOf("option")],
          [23, domOf("option")],
        ]),
      ),
    )
      .filter((n) => n.a11y.role === "option")
      .map((n) => n.a11y.states.selected);

  // Chromium leaves the AX `selected` state off a disabled option, while its
  // markup `selected` attribute stays: a disabled `<select>`, or one inside
  // `<fieldset disabled>`. The attribute alone must still be withheld.
  const disabledAttrsOf = (
    autocomplete: string | undefined,
    options: { redactInput?: boolean } = {},
  ) => {
    const raw = select().map((n) =>
      n.role?.value === "option"
        ? { ...n, properties: [{ name: "disabled", value: { value: true } }] }
        : n,
    ) as RawNodes;
    const enrich = enrichSelect(autocomplete);
    enrich.set(23, domOf("option", { selected: "" }));
    return nodesOf(buildNativeTree(raw, enrich, undefined, options))
      .filter((n) => n.a11y.role === "option")
      .map((n) => n.dom?.attributes.selected);
  };

  it("drops a disabled option's markup `selected`, which carries no AX state", () => {
    expect(disabledAttrsOf("cc-exp-month")).toEqual([undefined, undefined]);
    expect(disabledAttrsOf(undefined, { redactInput: true })).toEqual([
      undefined,
      undefined,
    ]);
    // An ordinary select in default mode keeps it.
    expect(disabledAttrsOf(undefined)).toEqual([undefined, ""]);
  });

  // An ARIA combobox's popup listbox is not the field's descendant. Chromium
  // reaches it by the `controls` relation (aria-controls), and by `owns`,
  // which it leaves unreparented under an `<input>`: the listbox stays a
  // sibling, so no ancestor walk from the option meets the field.
  const popup = (relation: "controls" | "owns") =>
    [
      { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        role: { value: "combobox" },
        name: { value: "Expiry month" },
        value: { value: "03" },
        backendDOMNodeId: 30,
        properties: [
          {
            name: relation,
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 31 }],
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
        backendDOMNodeId: 31,
      },
      ...["01", "03"].map((label, i) => ({
        nodeId: String(4 + i),
        parentId: "3",
        role: { value: "option" },
        name: { value: label },
        properties: [{ name: "selected", value: { value: label === "03" } }],
        backendDOMNodeId: 32 + i,
      })),
    ] as RawNodes;
  const popupSelectedOf = (
    relation: "controls" | "owns",
    autocomplete?: string,
  ) =>
    nodesOf(
      buildNativeTree(
        popup(relation),
        new Map<number, NativeDomInfo>([
          [
            30,
            domOf("input", {
              role: "combobox",
              ...(autocomplete ? { autocomplete } : {}),
            }),
          ],
          [31, domOf("ul", { role: "listbox" })],
          [32, domOf("li", { role: "option" })],
          [33, domOf("li", { role: "option" })],
        ]),
      ),
    )
      .filter((n) => n.a11y.role === "option")
      .map((n) => n.a11y.states.selected);

  it("drops it in the popup a sensitive combobox controls or owns", () => {
    for (const relation of ["controls", "owns"] as const) {
      expect(popupSelectedOf(relation, "cc-exp-month"), relation).toEqual([
        undefined,
        undefined,
      ]);
      // An ordinary combobox's popup still says which option is selected.
      expect(popupSelectedOf(relation), relation).toEqual([false, true]);
    }
  });

  it("drops a menu's checked, a pressed day and a radio's markup in a sensitive popup, not a checkbox's", () => {
    // A combobox (30) controlling a menu (31): radio items, a pressed button,
    // an `<input type=radio checked>` and a checkbox.
    const raw = [
      { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        role: { value: "combobox" },
        name: { value: "Expiry" },
        backendDOMNodeId: 30,
        properties: [
          {
            name: "controls",
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 31 }],
            },
          },
        ],
      },
      {
        nodeId: "3",
        parentId: "1",
        childIds: ["4", "5", "6", "7", "8"],
        role: { value: "menu" },
        name: { value: "Dates" },
        backendDOMNodeId: 31,
      },
      ...(
        [
          ["4", "menuitemradio", "checked", "false", 32],
          ["5", "menuitemradio", "checked", "true", 33],
          ["6", "button", "pressed", "true", 34],
          ["7", "radio", "checked", "true", 35],
          ["8", "checkbox", "checked", "true", 36],
        ] as const
      ).map(([nodeId, role, state, value, backendDOMNodeId]) => ({
        nodeId,
        parentId: "3",
        role: { value: role },
        name: { value: nodeId },
        properties: [{ name: state, value: { type: "tristate", value } }],
        backendDOMNodeId,
      })),
    ] as RawNodes;
    const read = (autocomplete?: string) =>
      nodesOf(
        buildNativeTree(
          raw,
          new Map<number, NativeDomInfo>([
            [
              30,
              domOf("input", {
                role: "combobox",
                ...(autocomplete ? { autocomplete } : {}),
              }),
            ],
            [31, domOf("div", { role: "menu" })],
            [32, domOf("div", { role: "menuitemradio" })],
            [33, domOf("div", { role: "menuitemradio" })],
            [34, domOf("button", {})],
            [35, domOf("input", { type: "radio", checked: "" })],
            [36, domOf("input", { type: "checkbox", checked: "" })],
          ]),
        ),
      )
        .filter((n) => ["4", "5", "6", "7", "8"].includes(n.a11y.name))
        .map((n) => [n.a11y.name, n.a11y.states, n.dom?.attributes.checked]);
    expect(read("cc-exp")).toEqual([
      ["4", {}, undefined],
      ["5", {}, undefined],
      ["6", {}, undefined],
      ["7", {}, undefined],
      ["8", { checked: true }, ""],
    ]);
    // An ordinary combobox's menu still says which item is chosen.
    expect(read()).toEqual([
      ["4", { checked: false }, undefined],
      ["5", { checked: true }, undefined],
      ["6", { pressed: true }, undefined],
      ["7", { checked: true }, ""],
      ["8", { checked: true }, ""],
    ]);
  });

  it("in strict mode drops an option's choice in any choice field, but keeps a toggle's own", () => {
    // An ordinary ARIA 1.1 combobox holding a pressed toggle and a checked
    // option: strict mode withholds what an option says it is chosen, as
    // the DOM producer does, and leaves the toggle a control of its own.
    const raw = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3", "4"],
        role: { value: "combobox" },
        name: { value: "Color" },
        backendDOMNodeId: 30,
      },
      {
        nodeId: "3",
        parentId: "2",
        role: { value: "button" },
        name: { value: "Show all" },
        properties: [
          { name: "pressed", value: { type: "tristate", value: "true" } },
        ],
        backendDOMNodeId: 31,
      },
      {
        nodeId: "4",
        parentId: "2",
        role: { value: "option" },
        name: { value: "Red" },
        properties: [
          { name: "checked", value: { type: "tristate", value: "true" } },
        ],
        backendDOMNodeId: 32,
      },
    ] as RawNodes;
    const read = (redactInput: boolean) =>
      nodesOf(
        buildNativeTree(
          raw,
          new Map<number, NativeDomInfo>([
            [30, domOf("div", { role: "combobox" })],
            [31, domOf("button", {})],
            [32, domOf("div", { role: "option" })],
          ]),
          undefined,
          { redactInput },
        ),
      )
        .filter((n) => ["Show all", "Red"].includes(n.a11y.name))
        .map((n) => [n.a11y.name, n.a11y.states]);
    expect(read(true)).toEqual([
      ["Show all", { pressed: true }],
      ["Red", {}],
    ]);
    expect(read(false)).toEqual([
      ["Show all", { pressed: true }],
      ["Red", { checked: true }],
    ]);
  });

  it("drops it in the popup an ARIA 1.1 combobox around a sensitive field controls", () => {
    // The wrapper carries the relation; the textbox inside it is the field.
    const raw = [
      { nodeId: "1", childIds: ["2", "6"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "combobox" },
        backendDOMNodeId: 40,
        properties: [
          {
            name: "controls",
            value: {
              type: "idrefList",
              relatedNodes: [{ backendDOMNodeId: 41 }],
            },
          },
        ],
      },
      {
        nodeId: "3",
        parentId: "2",
        role: { value: "textbox" },
        name: { value: "Expiry month" },
        value: { value: "03" },
        backendDOMNodeId: 42,
      },
      {
        nodeId: "6",
        parentId: "1",
        childIds: ["7"],
        role: { value: "listbox" },
        name: { value: "Months" },
        backendDOMNodeId: 41,
      },
      {
        nodeId: "7",
        parentId: "6",
        role: { value: "option" },
        name: { value: "03" },
        properties: [{ name: "selected", value: { value: true } }],
        backendDOMNodeId: 43,
      },
    ] as RawNodes;
    const selected = (autocomplete?: string) =>
      nodesOf(
        buildNativeTree(
          raw,
          new Map<number, NativeDomInfo>([
            [40, domOf("div", { role: "combobox" })],
            [41, domOf("ul", { role: "listbox" })],
            [42, domOf("input", autocomplete ? { autocomplete } : {})],
            [43, domOf("li", { role: "option" })],
          ]),
        ),
      )
        .filter((n) => n.a11y.role === "option")
        .map((n) => n.a11y.states.selected);
    expect(selected("cc-exp-month")).toEqual([undefined]);
    expect(selected()).toEqual([true]);
  });

  it("withholds the popup's choice from a name or description read from it", () => {
    // `aria-labelledby="lab lb"` / `aria-describedby="hint lb"`: Chromium reads
    // the listbox as an embedded control, so both carry the option chosen
    // there. The field's own value stays its own concern.
    const read = (autocomplete?: string, chosen = true) => {
      const raw = popup("controls");
      const field = raw[1]!;
      field.name = { value: chosen ? "Expiry month 03" : "Expiry month" };
      field.description = { value: chosen ? "Pick 03" : "Pick" };
      field.properties!.push(
        ...(["labelledby", "describedby"] as const).map((name, i) => ({
          name,
          value: {
            type: "idrefList",
            relatedNodes: [
              { backendDOMNodeId: 28 + i },
              { backendDOMNodeId: 31 },
            ],
          },
        })),
      );
      if (!chosen)
        raw[4]!.properties = [{ name: "selected", value: { value: false } }];
      const node = nodesOf(
        buildNativeTree(
          raw,
          new Map<number, NativeDomInfo>([
            [28, domOf("span")],
            [29, domOf("span")],
            [
              30,
              domOf("input", {
                role: "combobox",
                ...(autocomplete ? { autocomplete } : {}),
              }),
            ],
            [31, domOf("ul", { role: "listbox" })],
            [32, domOf("li", { role: "option" })],
            [33, domOf("li", { role: "option" })],
          ]),
        ),
      ).find((n) => n.a11y.role === "combobox")!;
      return [node.a11y.name, node.a11y.description];
    };
    expect(read("cc-exp-month")).toEqual(["[redacted]", ""]);
    // Nothing chosen lends nothing, and an ordinary field's popup is the page's.
    expect(read("cc-exp-month", false)).toEqual(["Expiry month", "Pick"]);
    expect(read()).toEqual(["Expiry month 03", "Pick 03"]);
  });

  it("keeps a popup option's name from its own parts, and withholds one read from outside", () => {
    // Each option is labelled by a span inside it (React Aria's pattern), and
    // a button outside is labelled by the chosen option.
    const raw = popup("controls");
    for (const [i, option] of raw.slice(3, 5).entries()) {
      option.childIds = [String(40 + i)];
      option.properties!.push({
        name: "labelledby",
        value: {
          type: "idrefList",
          relatedNodes: [{ backendDOMNodeId: 40 + i }],
        },
      });
      raw.push({
        nodeId: String(40 + i),
        parentId: option.nodeId,
        role: { value: "StaticText" },
        name: { value: String(option.name!.value) },
        backendDOMNodeId: 40 + i,
      });
    }
    raw[0]!.childIds!.push("50");
    raw.push({
      nodeId: "50",
      parentId: "1",
      role: { value: "button" },
      name: { value: "03" },
      backendDOMNodeId: 50,
      properties: [
        {
          name: "labelledby",
          value: {
            type: "idrefList",
            relatedNodes: [{ backendDOMNodeId: 33 }],
          },
        },
      ],
    });
    const tree = buildNativeTree(
      raw,
      new Map<number, NativeDomInfo>([
        [
          30,
          domOf("input", { role: "combobox", autocomplete: "cc-exp-month" }),
        ],
        [31, domOf("ul", { role: "listbox" })],
        [32, domOf("li", { role: "option" })],
        [33, domOf("li", { role: "option" })],
        [40, domOf("span")],
        [41, domOf("span")],
        [50, domOf("button")],
      ]),
    );
    const names = (role: string) =>
      nodesOf(tree)
        .filter((n) => n.a11y.role === role)
        .map((n) => n.a11y.name);
    expect(names("option")).toEqual(["01", "03"]);
    expect(names("button")).toEqual(["[redacted]"]);
  });

  it("drops it inside a sensitive list box, which holds no AX value", () => {
    expect(listboxSelectedOf("cc-exp-year")).toEqual([undefined, undefined]);
    expect(listboxSelectedOf()).toEqual([false, true]);
  });

  it("drops the option's markup `selected` attribute too, not just its state", () => {
    // `<option selected>` reaches the dom facet through the attribute
    // allowlist; clearing only the AX state would still say which it is.
    const enrich = enrichSelect("cc-exp-month");
    enrich.set(23, domOf("option", { selected: "" }));
    const options = nodesOf(buildNativeTree(select(), enrich)).filter(
      (n) => n.a11y.role === "option",
    );
    expect(options.map((n) => n.dom?.attributes.selected)).toEqual([
      undefined,
      undefined,
    ]);
    // …and an ordinary select keeps it.
    const plain = enrichSelect();
    plain.set(23, domOf("option", { selected: "" }));
    expect(
      nodesOf(buildNativeTree(select(), plain))
        .filter((n) => n.a11y.role === "option")
        .map((n) => n.dom?.attributes.selected),
    ).toEqual([undefined, ""]);
  });

  it("leaves a cell around an EMPTY sensitive field named — it holds nothing to give away", () => {
    const raw = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "cell" },
        name: {
          value: "Card number",
          sources: [{ type: "contents", value: { value: "Card number" } }],
        },
        backendDOMNodeId: 60,
      },
      {
        nodeId: "3",
        parentId: "2",
        role: { value: "textbox" },
        name: { value: "Card number" },
        value: { value: "" },
        backendDOMNodeId: 61,
      },
    ] as RawNodes;
    const tree = buildNativeTree(
      raw,
      new Map([
        [60, domOf("td")],
        [61, domOf("input", { autocomplete: "cc-number" })],
      ]),
    );
    expect(tree.nodes.get("ax-dom-60")?.a11y.name).toBe("Card number");
    expect(tree.nodes.get("ax-dom-61")?.a11y.value).toBeUndefined();
  });

  const referencing = (property: "labelledby" | "describedby") =>
    [
      { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        role: { value: "textbox" },
        name: { value: "Card" },
        value: { value: "4111 1111 1111 1111" },
        backendDOMNodeId: 30,
      },
      {
        nodeId: "3",
        parentId: "1",
        role: { value: "button" },
        name: {
          value: property === "labelledby" ? "4111 1111 1111 1111" : "Pay now",
          sources: [
            property === "labelledby"
              ? {
                  type: "relatedElement",
                  value: { value: "4111 1111 1111 1111" },
                }
              : { type: "contents", value: { value: "Pay now" } },
          ],
        },
        ...(property === "describedby"
          ? { description: { value: "4111 1111 1111 1111" } }
          : {}),
        properties: [
          {
            name: property,
            value: { relatedNodes: [{ backendDOMNodeId: 30 }] },
          },
        ],
        backendDOMNodeId: 31,
      },
    ] as RawNodes;
  const referencingTree = (property: "labelledby" | "describedby") =>
    buildNativeTree(
      referencing(property),
      new Map([
        [30, domOf("input", { autocomplete: "cc-number" })],
        [31, domOf("button")],
      ]),
    );

  it("withholds a name taken from a sensitive field by aria-labelledby", () => {
    const tree = referencingTree("labelledby");
    expect(tree.nodes.get("ax-dom-31")?.a11y.name).toBe("[redacted]");
    expect(JSON.stringify(nodesOf(tree))).not.toContain("4111");
  });

  it("withholds a name taken from a sensitive field Chromium ignores", () => {
    // <input aria-hidden="true" autocomplete="cc-number" value="3782…">
    // labelling a region: Chromium sends no value for the ignored input, so
    // nothing says it holds one, but the region is named after the card.
    const raw = [
      { nodeId: "1", childIds: ["2", "3"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        ignored: true,
        role: { value: "none" },
        backendDOMNodeId: 40,
      },
      {
        nodeId: "3",
        parentId: "1",
        role: { value: "region" },
        name: {
          value: "378282246310005",
          sources: [
            { type: "relatedElement", value: { value: "378282246310005" } },
          ],
        },
        properties: [
          {
            name: "labelledby",
            value: { relatedNodes: [{ backendDOMNodeId: 40 }] },
          },
        ],
        backendDOMNodeId: 41,
      },
    ] as RawNodes;
    const tree = buildNativeTree(
      raw,
      new Map([
        [40, domOf("input", { autocomplete: "cc-number" })],
        [41, domOf("div")],
      ]),
    );
    expect(tree.nodes.get("ax-dom-41")?.a11y.name).toBe("[redacted]");
    expect(JSON.stringify(nodesOf(tree))).not.toContain("3782");
  });

  it("drops a description taken from one by aria-describedby", () => {
    const tree = referencingTree("describedby");
    expect(tree.nodes.get("ax-dom-31")?.a11y).toMatchObject({
      name: "Pay now",
      description: "",
    });
    expect(JSON.stringify(nodesOf(tree))).not.toContain("4111");
  });

  it("fails closed for a field the DOM walk never saw: the cell around it is withheld too", () => {
    // The page re-rendered between the AX read and the DOM read: the input
    // has no DOM record to say it is a card field. Its value is withheld, and
    // so is the cell Chromium named after it.
    const raw = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "cell" },
        name: {
          value: "4111 1111",
          sources: [{ type: "contents", value: { value: "4111 1111" } }],
        },
        backendDOMNodeId: 40,
      },
      {
        nodeId: "3",
        parentId: "2",
        role: { value: "textbox" },
        name: { value: "" },
        value: { value: "4111 1111" },
        backendDOMNodeId: 41,
      },
    ] as RawNodes;
    const tree = buildNativeTree(raw, new Map([[40, domOf("td")]]));
    expect(tree.nodes.get("ax-dom-40")?.a11y.name).toBe("[redacted]");
    expect(tree.nodes.get("ax-dom-41")?.a11y.value).toBe("[redacted]");
  });
});

describe("buildNativeTree — strict mode around native text fields", () => {
  const STRICT = { redactInput: true };
  const cellAround = (value: string, sources?: unknown[]) =>
    [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3"],
        role: { value: "cell" },
        name: { value: value || "Quantity", ...(sources ? { sources } : {}) },
        backendDOMNodeId: 50,
      },
      {
        nodeId: "3",
        parentId: "2",
        role: { value: "textbox" },
        name: { value: "Quantity" },
        value: { value },
        properties: [{ name: "editable", value: { value: "plaintext" } }],
        backendDOMNodeId: 51,
      },
    ] as RawNodes;
  const cellName = (value: string, sources?: unknown[]) =>
    buildNativeTree(
      cellAround(value, sources),
      new Map([
        [50, domOf("td")],
        [51, domOf("input")],
      ]),
      undefined,
      STRICT,
    ).nodes.get("ax-dom-50")?.a11y.name;

  it("leaves a cell around an EMPTY input named — nothing typed is in it", () => {
    expect(
      cellName("", [{ type: "contents", value: { value: "Quantity" } }]),
    ).toBe("Quantity");
  });

  it("withholds a cell around a FILLED one that Chromium named from its contents", () => {
    expect(cellName("3", [{ type: "contents", value: { value: "3" } }])).toBe(
      "[redacted]",
    );
  });

  it("leaves a cell around an EMPTY rich-text editor named, and withholds it once text is typed", () => {
    const cellAroundEditor = (typed: string) =>
      [
        { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
        {
          nodeId: "2",
          parentId: "1",
          childIds: ["3"],
          role: { value: "cell" },
          name: {
            value: typed || "Notes",
            sources: [{ type: "contents", value: { value: typed || "Notes" } }],
          },
          backendDOMNodeId: 70,
        },
        {
          nodeId: "3",
          parentId: "2",
          childIds: typed ? ["4"] : [],
          role: { value: "generic" },
          properties: [{ name: "editable", value: { value: "richtext" } }],
          backendDOMNodeId: 71,
        },
        ...(typed
          ? [
              {
                nodeId: "4",
                parentId: "3",
                role: { value: "StaticText" },
                name: { value: typed },
              },
            ]
          : []),
      ] as RawNodes;
    const cell = (typed: string) =>
      buildNativeTree(
        cellAroundEditor(typed),
        new Map([
          [70, domOf("td")],
          [71, domOf("div", {})],
        ]),
        undefined,
        STRICT,
      ).nodes.get("ax-dom-70")?.a11y.name;
    expect(cell("")).toBe("Notes");
    expect(cell("my draft")).toBe("[redacted]");
    // A typed space is a U+00A0, which a name keeps: something was typed.
    expect(cell("\u00a0\u00a0")).toBe("[redacted]");
  });

  it("fails closed on an ancestor whose name has no trace, but keeps the field's own label", () => {
    const tree = buildNativeTree(
      cellAround("3"),
      new Map([
        [50, domOf("td")],
        [51, domOf("input")],
      ]),
      undefined,
      STRICT,
    );
    expect(tree.nodes.get("ax-dom-50")?.a11y.name).toBe("[redacted]");
    expect(tree.nodes.get("ax-dom-51")?.a11y.name).toBe("Quantity");
  });
});

describe("buildNativeTree — names taken by reference (<label>, aria-labelledby)", () => {
  // Chromium reports a `labelledby` property, with the referenced nodes, for a
  // <label> as well as aria-labelledby.
  const labelledBy = (backendId: number) => [
    {
      name: "labelledby",
      value: { relatedNodes: [{ backendDOMNodeId: backendId }] },
    },
  ];
  const traced = (text: string) => ({
    value: text,
    sources: [{ type: "relatedElement", value: { value: text } }],
  });

  it("keeps a field's name from its own wrapping <label> — the label's only field is itself", () => {
    // <label>Password <input type=password></label>
    const raw = [
      { nodeId: "1", childIds: ["2"], role: { value: "RootWebArea" } },
      {
        nodeId: "2",
        parentId: "1",
        childIds: ["3", "4"],
        role: { value: "LabelText" },
        backendDOMNodeId: 60,
      },
      {
        nodeId: "3",
        parentId: "2",
        role: { value: "StaticText" },
        name: { value: "Password" },
      },
      {
        nodeId: "4",
        parentId: "2",
        role: { value: "textbox" },
        name: traced("Password"),
        value: { value: "••••" },
        properties: labelledBy(60),
        backendDOMNodeId: 61,
      },
    ] as RawNodes;
    const tree = buildNativeTree(
      raw,
      new Map([
        [60, domOf("label")],
        [61, domOf("input", { type: "password" })],
      ]),
    );
    expect(tree.nodes.get("ax-dom-61")?.a11y).toMatchObject({
      name: "Password",
      value: "[redacted]",
    });
  });

  // <label><input type=checkbox> Remind me <input value="47"> minutes</label>,
  // and a region labelled by the editable heading inside it.
  const referencing = [
    { nodeId: "1", childIds: ["2", "6"], role: { value: "RootWebArea" } },
    {
      nodeId: "2",
      parentId: "1",
      childIds: ["3", "4"],
      role: { value: "LabelText" },
      backendDOMNodeId: 70,
    },
    {
      nodeId: "3",
      parentId: "2",
      role: { value: "checkbox" },
      name: traced("Remind me 47 minutes"),
      properties: labelledBy(70),
      backendDOMNodeId: 71,
    },
    {
      nodeId: "4",
      parentId: "2",
      role: { value: "textbox" },
      name: { value: "Minutes" },
      value: { value: "47" },
      properties: [{ name: "editable", value: { value: "plaintext" } }],
      backendDOMNodeId: 72,
    },
    {
      nodeId: "6",
      parentId: "1",
      childIds: ["7"],
      role: { value: "region" },
      name: traced("Q3 plan"),
      properties: labelledBy(81),
      backendDOMNodeId: 80,
    },
    {
      nodeId: "7",
      parentId: "6",
      role: { value: "heading" },
      name: { value: "" },
      value: { value: "Q3 plan" },
      properties: [{ name: "editable", value: { value: "richtext" } }],
      backendDOMNodeId: 81,
    },
  ] as RawNodes;
  const referencingTree = (options: { redactInput?: boolean }) =>
    buildNativeTree(
      referencing,
      new Map([
        [70, domOf("label")],
        [71, domOf("input", { type: "checkbox" })],
        [72, domOf("input")],
        [80, domOf("section")],
        [81, domOf("h1")],
      ]),
      undefined,
      options,
    );

  it("by default, a name built from ordinary field or editor text is page content", () => {
    const tree = referencingTree({});
    expect(tree.nodes.get("ax-dom-71")?.a11y.name).toBe("Remind me 47 minutes");
    expect(tree.nodes.get("ax-dom-80")?.a11y.name).toBe("Q3 plan");
  });

  it("strict mode withholds a name taken from another field or an editor", () => {
    const tree = referencingTree({ redactInput: true });
    expect(tree.nodes.get("ax-dom-71")?.a11y.name).toBe("[redacted]");
    expect(tree.nodes.get("ax-dom-80")?.a11y.name).toBe("[redacted]");
    // The field that holds the value keeps its own label.
    expect(tree.nodes.get("ax-dom-72")?.a11y.name).toBe("Minutes");
    expect(JSON.stringify(nodesOf(tree))).not.toMatch(/47|Q3 plan/);
  });
});

describe("buildNativeTree — same-process frames under their html-iframe rows", () => {
  const CARD = "4111 1111 1111 1111";
  const FRAME_PASSWORD = "hunter2-FRAME-SECRET";
  const top = framesPayload.nodes as RawNodes;
  const frames: NativeFramePayload[] = framesPayload.frames.map((f) => ({
    ownerId: f.ownerId,
    rawNodes: f.nodes as RawNodes,
  }));
  // One DOM walk reaches every same-process frame's elements, so one map.
  const dom = enrichmentOf(framesPayload.enrich);
  const framed = (options: { redactInput?: boolean } = {}) =>
    buildNativeTree(top, dom, framesPayload.chrome, { ...options, frames });
  const [payment, help] = frames;

  it("the recording carries the frame's plaintext card number and password (guards the tests)", () => {
    const raw = JSON.stringify(payment.rawNodes);
    expect(raw).toContain(CARD);
    expect(raw).toContain(FRAME_PASSWORD.replace(/./g, "•"));
    expect(JSON.stringify(framesPayload.enrich)).toContain(FRAME_PASSWORD);
  });

  it("puts each frame's document under its html-iframe row, and a nested frame under its own", () => {
    expect(serializeTree(framed(), { values: true })).toBe(
      [
        "document",
        "  banner",
        '    heading "Checkout" (level 1)',
        "  main",
        '    html-iframe "Payment"',
        "      main",
        '        heading "Pay" (level 1)',
        '        textbox "Card number" = "[redacted]"',
        '        textbox "Password" = "[redacted]"',
        '        textbox "Name on card" = "Ada Lovelace"',
        "        button",
        '        html-iframe "Help"',
        '          button "Inner help"',
        '    paragraph "After the frame"',
      ].join("\n"),
    );
  });

  it("keeps one root, parent links and depths: a frame's nodes sit one level below its row", () => {
    const tree = framed();
    const roots = nodesOf(tree).filter((n) => n.parentId === null);
    expect(roots.map((n) => n.id)).toEqual([tree.rootId]);
    expect(tree.source.producer).toBe("native");

    const row = tree.nodes.get(payment.ownerId)!;
    expect(row.a11y.role).toBe("html-iframe");
    const [frameMain] = row.childIds.map((id) => tree.nodes.get(id)!);
    expect(frameMain.a11y.role).toBe("main");
    expect(frameMain.parentId).toBe(row.id);
    expect(frameMain.depth).toBe(row.depth + 1);

    const inner = tree.nodes.get(help.ownerId)!;
    const [innerButton] = inner.childIds.map((id) => tree.nodes.get(id)!);
    expect(innerButton.a11y.name).toBe("Inner help");
    expect(innerButton.depth).toBe(inner.depth + 1);
    for (const node of nodesOf(tree)) {
      if (node.parentId === null) continue;
      expect(node.depth).toBe(tree.nodes.get(node.parentId)!.depth + 1);
    }
  });

  it("without the frames' payloads, the rows stay empty (what a top-frame-only read gave)", () => {
    const tree = buildNativeTree(top, dom, framesPayload.chrome);
    expect(tree.nodes.get(payment.ownerId)!.childIds).toEqual([]);
    expect(serializeTree(tree)).not.toContain("Card number");
  });

  it("classifies a frame's fields like the page's: no card number or password reaches any facet", () => {
    for (const options of [{}, { redactInput: true }]) {
      const printed = JSON.stringify(nodesOf(framed(options)));
      expect(printed).not.toContain(CARD);
      expect(printed).not.toContain("4111");
      expect(printed).not.toContain(FRAME_PASSWORD);
      expect(printed).not.toContain("•");
    }
  });

  it("strict mode (redactInput) withholds every value inside a frame", () => {
    const tree = framed({ redactInput: true });
    expect(nodesOf(tree).filter((n) => n.a11y.value !== undefined)).toEqual([]);
    expect(JSON.stringify(nodesOf(tree))).not.toContain("Ada Lovelace");
  });

  it("nativeAXView grafts the same frames, so the two views agree", () => {
    const view = nativeAXView(top, dom, { frames });
    const tree = framed();
    expect(view.pairs).toEqual(
      [...tree.nodes.values()]
        .filter((n) => n.id !== tree.rootId)
        .map((n) =>
          n.a11y.name ? `${n.a11y.role} "${n.a11y.name}"` : n.a11y.role,
        ),
    );
    expect(view.tree).toContain(
      '      html-iframe "Help"\n        button "Inner help"',
    );
    expect(view.tree).not.toContain(CARD);
  });

  it("drops a frame whose row the tree does not keep, with the frames inside it", () => {
    const orphaned = [{ ...payment, ownerId: "ax-dom-999999" }, help];
    const tree = buildNativeTree(top, dom, framesPayload.chrome, {
      frames: orphaned,
    });
    expect(serializeTree(tree)).toBe(
      serializeTree(buildNativeTree(top, dom, framesPayload.chrome)),
    );
  });

  // A frame inside an editor (a `srcdoc` the user wrote into a
  // contenteditable) is that editor's content as a whole: Chromium marks
  // nothing in the frame's own document editable.
  it("strict mode treats a frame inside an editor as the editor's content", () => {
    const editableMain = top.map((raw) =>
      raw.backendDOMNodeId === 10
        ? {
            ...raw,
            properties: [
              ...(raw.properties ?? []),
              { name: "editable", value: { type: "token", value: "richtext" } },
            ],
          }
        : raw,
    ) as RawNodes;
    const build = (redactInput: boolean) =>
      buildNativeTree(editableMain, dom, framesPayload.chrome, {
        redactInput,
        frames,
      });

    expect(serializeTree(build(false))).toContain('heading "Pay"');
    const strict = build(true);
    const printed = JSON.stringify(nodesOf(strict));
    for (const text of ["Pay", "Card number", "Name on card", "Inner help"]) {
      expect(printed).not.toContain(`"${text}"`);
    }
    // Still the frame's structure, with nothing the user wrote in it.
    expect(serializeTree(strict)).toContain('html-iframe "Payment"');
    expect(serializeTree(strict)).toContain('heading "[redacted]" (level 1)');
    expect(
      nativeAXView(editableMain, dom, { redactInput: true, frames }).tree,
    ).not.toContain("Inner help");
  });

  // The same recording, replayed as if the payment frame ran in another
  // renderer process: its nodes' ids carry the frame, and it brings its own
  // DOM walk. Backend ids restart in every process, so the page's walk is
  // seeded with a decoy at every id the frame uses: a frame node classified
  // or described from the page's walk would show it.
  it("reads an out-of-process frame by its own DOM walk, its ids suffixed", () => {
    const suffix = "@F00D.BEEF";
    const frameIds = new Set(
      frames.flatMap((f) =>
        f.rawNodes.map((n) => n.backendDOMNodeId).filter((id) => id != null),
      ),
    );
    const pageDom = new Map([...dom].filter(([id]) => !frameIds.has(id)));
    for (const id of frameIds) {
      pageDom.set(id!, domOf("decoy", { autocomplete: "off" }));
    }
    const remote: NativeFramePayload[] = [
      { ...payment, enrichment: dom, suffix },
      { ...help, ownerId: `${help.ownerId}${suffix}`, enrichment: dom, suffix },
    ];
    const build = (redactInput: boolean) =>
      buildNativeTree(top, pageDom, framesPayload.chrome, {
        redactInput,
        frames: remote,
      });

    const tree = build(false);
    expect(serializeTree(tree, { values: true })).toBe(
      serializeTree(framed(), { values: true }),
    );
    const row = tree.nodes.get(payment.ownerId)!;
    for (const id of row.childIds) expect(id.endsWith(suffix)).toBe(true);
    const inFrame = nodesOf(tree).filter((n) => n.id.endsWith(suffix));
    expect(inFrame.length).toBeGreaterThan(5);
    expect(JSON.stringify(nodesOf(tree))).not.toContain("decoy");
    const card = inFrame.find((n) => n.a11y.name === "Card number")!;
    expect(card.dom?.attributes.autocomplete).toBe("cc-number");
    expect(card.a11y.value).toBe("[redacted]");
    expect(JSON.stringify(nodesOf(tree))).not.toContain("4111");

    const strict = build(true);
    expect(nodesOf(strict).filter((n) => n.a11y.value !== undefined)).toEqual(
      [],
    );
    expect(nativeAXView(top, pageDom, { frames: remote }).pairs).toEqual(
      nativeAXView(top, dom, { frames }).pairs,
    );
  });

  it("audits a frame's controls, but not its document as a second page", () => {
    const findings = collectFindings(framed());
    expect(findings.map((f) => f.rule)).toEqual(["no-unlabeled-interactive"]);
    expect(findings[0]).toMatchObject({ role: "button", tagName: "button" });
  });
});

describe("readFrames — which frames a read follows", () => {
  interface FakeFrame {
    id: string;
    /** The backend id of its `<iframe>`; the parent's payload has the row. */
    owner: number;
    /** Absent: the read rejects, as for a frame removed mid-read. */
    rows?: Array<{ backend: number; ignored?: boolean }>;
    children?: FakeFrame[];
    url?: string;
  }

  /** A raw payload: a root, and one `Iframe` row per entry of `rows`. */
  const payloadOf = (
    rows: Array<{ backend: number; ignored?: boolean }>,
  ): RawNodes =>
    [
      {
        nodeId: "r",
        role: { value: "RootWebArea" },
        childIds: rows.map((r) => `n${r.backend}`),
      },
      ...rows.map((r) => ({
        nodeId: `n${r.backend}`,
        parentId: "r",
        backendDOMNodeId: r.backend,
        ignored: r.ignored ?? false,
        role: { value: "Iframe" },
      })),
    ] as RawNodes;

  /** A CDP session over a frame tree: what `readFrames` asks, answered. */
  function fakeClient(children: FakeFrame[]) {
    const all = new Map<string, FakeFrame>();
    const index = (frames: FakeFrame[]) => {
      for (const f of frames) {
        all.set(f.id, f);
        index(f.children ?? []);
      }
    };
    index(children);
    const toTree = (f: FakeFrame): object => ({
      frame: { id: f.id, ...(f.url ? { url: f.url } : {}) },
      childFrames: (f.children ?? []).map(toTree),
    });
    const reads: string[] = [];
    const client = {
      async send(method: string, params?: { frameId?: string }) {
        if (method === "Page.getFrameTree") {
          return {
            frameTree: {
              frame: { id: "top" },
              childFrames: children.map(toTree),
            },
          };
        }
        const frame = all.get(params?.frameId ?? "");
        if (!frame) throw new Error("No frame for given id found");
        if (method === "DOM.getFrameOwner") {
          return { backendNodeId: frame.owner };
        }
        if (method === "Accessibility.getFullAXTree") {
          reads.push(frame.id);
          if (!frame.rows)
            throw new Error("Frame with the given id was not found");
          return { nodes: payloadOf(frame.rows) };
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    return { client: client as unknown as CDPSession, reads };
  }

  it("reads each frame whose row the tree keeps, an owner before the frames inside it", async () => {
    const { client, reads } = fakeClient([
      {
        id: "a",
        owner: 1,
        rows: [{ backend: 10 }],
        children: [{ id: "a1", owner: 10, rows: [] }],
      },
      { id: "hidden", owner: 2, rows: [] },
      { id: "aria-hidden", owner: 3, rows: [] },
      { id: "b", owner: 4, rows: [] },
    ]);
    const top = payloadOf([
      { backend: 1 },
      { backend: 3, ignored: true },
      { backend: 4 },
    ]);
    const frames = await readFrames(client, top);
    expect(frames.map((f) => f.ownerId)).toEqual([
      "ax-dom-1",
      "ax-dom-10",
      "ax-dom-4",
    ]);
    // No row (display:none) or an ignored one (aria-hidden): never read.
    expect(reads).toEqual(["a", "a1", "b"]);
  });

  it("leaves out a frame that fails to read, and reads the rest", async () => {
    const { client } = fakeClient([
      {
        id: "gone",
        owner: 1,
        children: [{ id: "inner", owner: 10, rows: [] }],
      },
      { id: "ok", owner: 2, rows: [] },
    ]);
    const frames = await readFrames(
      client,
      payloadOf([{ backend: 1 }, { backend: 2 }]),
    );
    expect(frames.map((f) => f.ownerId)).toEqual(["ax-dom-2"]);
  });

  it("follows nested frames five deep, and no deeper", async () => {
    const chain = (level: number): FakeFrame => ({
      id: `f${level}`,
      owner: level,
      rows: [{ backend: level + 1 }],
      ...(level < 7 ? { children: [chain(level + 1)] } : {}),
    });
    const { client, reads } = fakeClient([chain(1)]);
    await readFrames(client, payloadOf([{ backend: 1 }]));
    expect(reads).toEqual(["f1", "f2", "f3", "f4", "f5"]);
  });

  it("reads at most twenty frames", async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      id: `f${i}`,
      owner: i + 1,
      rows: [],
    }));
    const { client, reads } = fakeClient(many);
    await readFrames(
      client,
      payloadOf(many.map((f) => ({ backend: f.owner }))),
    );
    expect(reads).toHaveLength(20);
  });

  it("on a pinned session, reads only frames from a pinned origin, and their parents' markup", async () => {
    const { client, reads } = fakeClient([
      { id: "same", owner: 1, url: "https://app.example/a", rows: [] },
      {
        id: "other",
        owner: 2,
        url: "https://accounts.example/b",
        rows: [{ backend: 20 }],
        children: [
          // From a pinned origin, but inside a frame that is not read.
          { id: "inner", owner: 20, url: "https://app.example/c", rows: [] },
        ],
      },
      { id: "srcdoc", owner: 3, url: "about:srcdoc", rows: [] },
      { id: "js", owner: 4, url: "javascript:void(0)", rows: [] },
    ]);
    const top = payloadOf([1, 2, 3, 4].map((backend) => ({ backend })));
    const frames = await readFrames(client, top, {
      frameOrigins: ["https://app.example"],
    });
    expect(frames.map((f) => f.ownerId)).toEqual(["ax-dom-1", "ax-dom-3"]);
    expect(reads).toEqual(["same", "srcdoc"]);

    // Unpinned, every frame whose row the tree keeps is read.
    const open = fakeClient([
      { id: "other", owner: 2, url: "https://accounts.example/b", rows: [] },
    ]);
    await readFrames(open.client, top);
    expect(open.reads).toEqual(["other"]);
  });

  it("decides a frame's origin from the URL its document came from", () => {
    const pinned = new Set(["https://app.example"]);
    expect(frameFromPinnedOrigin("https://app.example/x?y", pinned)).toBe(true);
    expect(frameFromPinnedOrigin("https://app.example:8443/", pinned)).toBe(
      false,
    );
    expect(frameFromPinnedOrigin("http://app.example/", pinned)).toBe(false);
    expect(frameFromPinnedOrigin("blob:https://app.example/1-2", pinned)).toBe(
      true,
    );
    expect(frameFromPinnedOrigin("about:srcdoc", pinned)).toBe(true);
    expect(frameFromPinnedOrigin("about:blank", pinned)).toBe(true);
    expect(frameFromPinnedOrigin("data:text/html,<p>x", pinned)).toBe(true);
    expect(frameFromPinnedOrigin("file:///etc/hosts", pinned)).toBe(false);
    expect(frameFromPinnedOrigin("not a url", pinned)).toBe(false);
    expect(frameFromPinnedOrigin(undefined, pinned)).toBe(false);

    // The origin the document runs as, where Chromium reports it: a frame
    // from another origin that navigated itself to about:blank keeps it.
    expect(
      frameFromPinnedOrigin(
        { url: "about:blank", securityOrigin: "https://accounts.example" },
        pinned,
      ),
    ).toBe(false);
    expect(
      frameFromPinnedOrigin(
        { url: "about:blank", securityOrigin: "https://app.example" },
        pinned,
      ),
    ).toBe(true);
    // A sandboxed srcdoc frame runs as an opaque origin: its URL decides.
    for (const securityOrigin of ["null", "://", ""]) {
      expect(
        frameFromPinnedOrigin({ url: "about:srcdoc", securityOrigin }, pinned),
      ).toBe(true);
    }
    expect(
      frameFromPinnedOrigin(
        { url: "https://app.example/x", securityOrigin: "null" },
        pinned,
      ),
    ).toBe(true);
  });

  it("reads no frame when the frame tree can't be had", async () => {
    const client = {
      send: async () => {
        throw new Error("Page domain not available");
      },
    } as unknown as CDPSession;
    expect(await readFrames(client, payloadOf([{ backend: 1 }]))).toEqual([]);
  });
});

describe("an unlabeled file input", () => {
  /** Chromium's trace for a name: one winning step. */
  const sources = (step: Record<string, string>, text: string) => [
    { ...step, value: { type: "computedString", value: text } },
  ];
  const fileInput = (
    id: string,
    name: string,
    step: Record<string, string>,
    extra: Record<string, unknown> = {},
  ) => ({
    nodeId: id,
    backendDOMNodeId: Number(id),
    role: { type: "role", value: "button" },
    name: { type: "computedString", value: name, sources: sources(step, name) },
    ...extra,
  });
  const nodes = [
    {
      nodeId: "1",
      backendDOMNodeId: 1,
      role: { type: "role", value: "RootWebArea" },
      name: { type: "computedString", value: "" },
      childIds: ["2", "3"],
    },
    fileInput("2", "Choose File", { type: "contents", attribute: "value" }),
    fileInput(
      "3",
      "Upload CV",
      { type: "attribute", attribute: "aria-label" },
      { value: { type: "string", value: "report.pdf" } },
    ),
  ] as RawNodes;
  const dom = new Map<number, NativeDomInfo>([
    [2, domOf("input", { type: "file", id: "bare" })],
    [3, domOf("input", { type: "file", id: "labelled" })],
  ]);

  for (const redactInput of [false, true]) {
    it(`reads as button "" with redactInput ${redactInput}, and a labelled one is unchanged`, () => {
      const tree = buildNativeTree(nodes, dom, "157", { redactInput });
      const byId = new Map(
        nodesOf(tree).map((n) => [n.dom?.attributes["id"], n.a11y]),
      );
      expect(byId.get("bare")).toMatchObject({ role: "button", name: "" });
      expect(byId.get("labelled")).toMatchObject({
        role: "button",
        name: "Upload CV",
      });
      // The chosen file's name is still withheld in strict mode only.
      expect(byId.get("labelled")?.value).toBe(
        redactInput ? undefined : "report.pdf",
      );
      expect(
        collectFindings(tree, ["no-unlabeled-interactive"]).map((f) => [
          f.role,
          f.tagName,
        ]),
      ).toEqual([["button", "input"]]);
    });
  }
});
