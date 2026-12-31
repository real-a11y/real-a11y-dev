import { getOutline, linearize } from "@real-a11y-dev/core";
import { serializeOutline, serializeTree } from "@real-a11y-dev/serialize";
import { describe, expect, it } from "vitest";

import type { NativeNode } from "./native-actions.js";
import { nativeToExtractionResult } from "./native-export.js";

/** Root > main > [heading "Welcome" (level 1), button "Submit"] — enough to
 *  exercise role/name, an AX property (heading level), a state (checked),
 *  and the parent-index derivation from childIds. */
function buildTree(): Map<string, NativeNode> {
  const nodes: NativeNode[] = [
    {
      id: "root",
      role: "RootWebArea",
      name: "Test page",
      depth: 0,
      childIds: ["main"],
    },
    {
      id: "main",
      role: "main",
      name: "",
      depth: 1,
      childIds: ["heading", "button"],
    },
    {
      id: "heading",
      role: "heading",
      name: "Welcome",
      depth: 2,
      properties: { level: "1" },
    },
    {
      id: "button",
      role: "button",
      name: "Submit",
      depth: 2,
      states: { checked: true },
      description: "Submits the form",
    },
  ];
  return new Map(nodes.map((n) => [n.id, n]));
}

describe("nativeToExtractionResult", () => {
  it("keeps a field's placeholder out of the copied report, and the other keys in", () => {
    const nodes = buildTree();
    nodes.set("field", {
      id: "field",
      role: "textbox",
      name: "Search",
      depth: 2,
      properties: { placeholder: "Find a thing", keyshortcuts: "/" },
      states: { current: "page" },
    });
    nodes.get("main")!.childIds = ["heading", "button", "field"];
    const tree = nativeToExtractionResult(nodes, "root");
    const field = tree.nodes.get("field")!;
    expect(field.a11y.properties).toEqual({ keyshortcuts: "/" });
    expect(field.a11y.states).toEqual({ current: "page" });
    expect(JSON.stringify([...tree.nodes.values()])).not.toContain(
      "Find a thing",
    );
  });

  it("stamps the native producer", () => {
    const tree = nativeToExtractionResult(buildTree(), "root");
    expect(tree.source).toEqual({ producer: "native" });
    expect(tree.rootId).toBe("root");
  });

  it("derives parentId from childIds, root included", () => {
    const tree = nativeToExtractionResult(buildTree(), "root");
    expect(tree.nodes.get("root")?.parentId).toBeNull();
    expect(tree.nodes.get("main")?.parentId).toBe("root");
    expect(tree.nodes.get("heading")?.parentId).toBe("main");
    expect(tree.nodes.get("button")?.parentId).toBe("main");
  });

  it("prints what a report shows, and never a field's value", () => {
    const nodes = buildTree();
    nodes.get("main")!.childIds = ["heading", "button", "password"];
    nodes.set("password", {
      id: "password",
      role: "textbox",
      name: "Password",
      depth: 2,
      value: "[redacted]",
      redacted: true,
      rawValue: "hunter2",
      placeholder: "Your password",
    } as NativeNode);
    const printed = serializeTree(nativeToExtractionResult(nodes, "root"), {
      includeGeneric: true,
    });
    expect(printed).toContain('heading "Welcome" (level 1)');
    expect(printed).toContain('button "Submit"');
    expect(printed).toContain('textbox "Password"');
    for (const leak of ["hunter2", "[redacted]", "Your password"]) {
      expect(printed).not.toContain(leak);
    }
  });

  it("carries role/name/description/states/properties into a11y, with safe defaults", () => {
    const tree = nativeToExtractionResult(buildTree(), "root");
    const heading = tree.nodes.get("heading")!;
    expect(heading.a11y.role).toBe("heading");
    expect(heading.a11y.name).toBe("Welcome");
    expect(heading.a11y.properties).toEqual({ level: "1" });
    expect(heading.a11y.description).toBe(""); // no description on this node
    expect(heading.a11y.states).toEqual({}); // no states on this node

    const button = tree.nodes.get("button")!;
    expect(button.a11y.states).toEqual({ checked: true });
    expect(button.a11y.description).toBe("Submits the form");
  });

  it("leaves dom/interaction/ui absent, matching a native SemanticNode elsewhere in the codebase", () => {
    const tree = nativeToExtractionResult(buildTree(), "root");
    const node = tree.nodes.get("button")!;
    expect(node.dom).toBeUndefined();
    expect(node.interaction).toBeUndefined();
    expect(node.ui).toBeUndefined();
  });

  it("round-trips through @real-a11y-dev/core's own tree walk (linearize)", () => {
    const tree = nativeToExtractionResult(buildTree(), "root");
    const printed = linearize(tree);
    expect(printed.map((n) => n.id)).toEqual([
      "root",
      "main",
      "heading",
      "button",
    ]);
  });

  it("is consumable by @real-a11y-dev/serialize's serializeTree/serializeOutline", () => {
    const tree = nativeToExtractionResult(buildTree(), "root");
    expect(serializeTree(tree)).toBe(
      [
        'RootWebArea "Test page"',
        "  main",
        '    heading "Welcome" (level 1)',
        '    button "Submit" {checked, description="Submits the form"}',
      ].join("\n"),
    );
    expect(serializeOutline(tree)).toBe("h1 Welcome");
    expect(getOutline(tree)).toEqual([
      { id: "heading", level: 1, name: "Welcome" },
    ]);
  });

  it("handles an empty tree without throwing", () => {
    const tree = nativeToExtractionResult(new Map(), "root");
    expect(tree.nodes.size).toBe(0);
    expect(serializeTree(tree)).toBe("");
  });

  it("promotes a node with states.focused into the tree-level focusedId, mirroring @real-a11y-dev/browser's native adapter", () => {
    const nodes = buildTree();
    nodes.set("button", { ...nodes.get("button")!, states: { focused: true } });
    const tree = nativeToExtractionResult(nodes, "root");
    expect(tree.focusedId).toBe("button");
    expect(serializeTree(tree)).toContain(
      'button "Submit" {description="Submits the form"} [focused]',
    );
  });

  it("omits focusedId when no node reports focused", () => {
    const tree = nativeToExtractionResult(buildTree(), "root");
    expect(tree.focusedId).toBeUndefined();
  });
});
