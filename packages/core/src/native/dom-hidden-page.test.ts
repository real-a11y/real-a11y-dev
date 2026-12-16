import { describe, expect, it } from "vitest";

import type { DomChoiceNode } from "./dom-choice-targets.js";
import { domHidesPage } from "./dom-hidden-page.js";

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
  children: [
    { nodeType: 10, nodeName: "html" },
    el("html", {}, [el("head"), el("body", {}, children)]),
  ],
});

/** Whether a page of `children` hides a page, outside the elements `out`. */
const hides = (children: DomChoiceNode[], out: DomChoiceNode[] = []) =>
  domHidesPage(doc(...children), (id) =>
    out.some((node) => node.backendNodeId === id),
  );

const inert = (...children: DomChoiceNode[]) =>
  el("div", { inert: "" }, children);

describe("domHidesPage", () => {
  it("is an <h1> or a <main> under inert or aria-hidden", () => {
    for (const tag of ["h1", "main"]) {
      expect(hides([inert(el("div", {}, [el(tag)]))]), tag).toBe(true);
      expect(hides([el(tag, { "aria-hidden": "true" })]), tag).toBe(true);
      expect(hides([el("div", {}, [el(tag)])]), tag).toBe(false);
      expect(
        hides([el("div", { "aria-hidden": "false" }, [el(tag)])]),
        tag,
      ).toBe(false);
    }
  });

  it("is not an icon, a backdrop or a lesser heading", () => {
    expect(
      hides([
        el("svg", { "aria-hidden": "true" }, [el("path")]),
        el("div", { class: "backdrop", "aria-hidden": "true" }),
        inert(el("h2"), el("p"), el("div", { role: "heading" })),
      ]),
    ).toBe(false);
  });

  it("reads the role and the level as Chromium does", () => {
    // Each measured over CDP.
    const page: [string, Record<string, string>][] = [
      ["h2", { "aria-level": "1" }],
      ["h1", { "aria-level": "0" }],
      ["h1", { role: "bogus" }],
      ["h1", { role: "heading" }],
      ["div", { role: "heading", "aria-level": "1" }],
      ["div", { role: "bogus HEADING", "aria-level": "1" }],
      ["div", { role: "main" }],
      // Chromium skips an unnamed region and an orphaned list item.
      ["main", { role: "region" }],
      ["h1", { role: "listitem" }],
      ["main", { role: "region", "aria-labelledby": "nowhere" }],
      // What can take focus, or has a global ARIA attribute, empty or not,
      // keeps its role over a presentational one.
      ["h1", { role: "presentation", "aria-label": "Orders" }],
      ["h1", { role: "none", "aria-describedby": "" }],
      ["main", { role: "none", tabindex: "-1" }],
      ["h1", { role: "none", contenteditable: "" }],
    ];
    for (const [tag, attributes] of page) {
      const name = JSON.stringify([tag, attributes]);
      expect(hides([inert(el(tag, attributes))]), name).toBe(true);
    }
    const other: [string, Record<string, string>][] = [
      ["h1", { "aria-level": "2" }],
      ["h1", { role: "none" }],
      ["h1", { role: "paragraph" }],
      ["main", { role: "presentation" }],
      ["h1", { role: "none", "aria-disabled": "true" }],
      ["h1", { role: "none", contenteditable: "false" }],
      // A named region is one, and an unnamed one leaves `none` unvoided.
      ["h1", { role: "region none", "aria-label": "Orders" }],
      ["main", { role: "region", title: "" }],
      ["h1", { role: "form none", tabindex: "0" }],
      ["h2", { role: "tab", "aria-level": "1" }],
      ["p", { "aria-level": "1" }],
    ];
    for (const [tag, attributes] of other) {
      const name = JSON.stringify([tag, attributes]);
      expect(hides([inert(el(tag, attributes))]), name).toBe(false);
    }
  });

  it("follows a slot to what it shows", () => {
    const shell = (
      attributes: Record<string, string>,
      { slotted = true, open = "open" } = {},
    ) => {
      const slot = el("slot");
      const h1 = el(
        "h1",
        {},
        [],
        slotted ? { assignedSlot: { backendNodeId: slot.backendNodeId } } : {},
      );
      const shadow: DomChoiceNode = {
        backendNodeId: nextId++,
        nodeType: 11,
        shadowRootType: open,
        children: [el("div", attributes, [slot])],
      };
      return el("app-shell", {}, [h1], { shadowRoots: [shadow] });
    };
    expect(hides([shell({ inert: "" })])).toBe(true);
    expect(hides([shell({ "aria-hidden": "true" }, { open: "closed" })])).toBe(
      true,
    );
    expect(hides([shell({})])).toBe(false);
    expect(hides([inert(shell({}))])).toBe(true);
    // Chromium never renders this one, whatever hides its host.
    expect(hides([inert(shell({}, { slotted: false }))])).toBe(false);
  });

  it("takes a slot's fallback only while nothing is slotted over it", () => {
    const card = (light: DomChoiceNode[], distributedNodes: unknown[]) => {
      const slot = el("slot", {}, [el("h1")], { distributedNodes });
      for (const node of light) {
        node.assignedSlot = { backendNodeId: slot.backendNodeId };
      }
      return el("my-card", {}, light, {
        shadowRoots: [
          { nodeType: 11, shadowRootType: "open", children: [slot] },
        ],
      });
    };
    expect(hides([inert(card([], []))])).toBe(true);
    // Replaced by an element, or by text, which the walk has no element for.
    expect(hides([inert(card([el("span")], [{}]))])).toBe(false);
    expect(hides([inert(card([], [{}]))])).toBe(false);
    expect(hides([inert(card([el("h1")], [{}]))])).toBe(true);
  });

  it("leaves out what is in an element to skip, and in a frame", () => {
    const out = inert(el("h1"));
    expect(hides([out])).toBe(true);
    expect(hides([out], [out])).toBe(false);
    // A dialog that shows a slotted heading, hidden or not, is no page.
    const slot = el("slot");
    const dialog = el("div", { role: "dialog" }, [slot]);
    const title = el("h1", { "aria-hidden": "true" }, [], {
      assignedSlot: { backendNodeId: slot.backendNodeId },
    });
    const host = el("my-dialog", {}, [title], {
      shadowRoots: [
        { nodeType: 11, shadowRootType: "open", children: [dialog] },
      ],
    });
    expect(hides([host])).toBe(true);
    expect(hides([host], [dialog])).toBe(false);

    const frame = el("iframe", { "aria-hidden": "true" }, [], {
      contentDocument: doc(inert(el("h1"))),
    });
    expect(hides([frame])).toBe(false);
  });
});
