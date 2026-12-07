// @vitest-environment node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";

import { buildInlineStyles } from "./inline.js";

const read = (file: string) =>
  readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");

/** esbuild's own printing of `css`: the same rules, laid out one way. */
const rules = (css: string) => transformSync(css, { loader: "css" }).code;

/** The tree's stylesheets as written: themes.css, tree.css less its
 *  `@import` of it, then tree-changes.css. */
function treeSource(): string {
  const tree = read("./tree.css");
  expect(tree).toContain('@import "./themes.css";');
  return (
    read("./themes.css") +
    tree.replace('@import "./themes.css";', "") +
    read("./tree-changes.css")
  );
}

describe("buildInlineStyles", () => {
  const inlined = buildInlineStyles();

  it("carries no comments", () => {
    expect(inlined).not.toContain("/*");
  });

  it("carries no @import", () => {
    // tree.css imports themes.css. Inlined into a <style>, the import would
    // resolve against the host page's URL rather than this package.
    expect(inlined).not.toContain("@import");
  });

  it("is themes.css, tree.css, then tree-changes.css, less only whitespace and comments", () => {
    expect(rules(inlined)).toBe(rules(treeSource()));
  });

  it("leaves the timeline's rows out unless asked for them", () => {
    expect(inlined).not.toContain(".sn-timeline");
  });

  it("adds timeline.css after them when asked for it", () => {
    const withTimeline = buildInlineStyles({ timeline: true });
    expect(withTimeline).not.toContain("/*");
    expect(rules(withTimeline)).toBe(
      rules(treeSource() + read("./timeline.css")),
    );
  });
});
