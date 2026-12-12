// @vitest-environment node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { FRAME_THEMES } from "./SemanticNavigator.js";

const css = readFileSync(
  fileURLToPath(new URL("../../ui/src/styles/themes.css", import.meta.url)),
  "utf8",
);

/** The `--sn-*` declarations of the rule at `selector`, from `from` on. */
function tokens(selector: string, from = 0): Record<string, string> {
  const start = css.indexOf(`${selector} {`, from);
  expect(start).toBeGreaterThan(-1);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    Array.from(block.matchAll(/(--sn-[\w-]+):\s*([^;]+);/g), (m) => [
      m[1]!,
      m[2]!.trim(),
    ]),
  );
}

it("keeps the floating frame's colours in step with the tree's tokens", () => {
  // The frame can't read the tree's --sn-* variables (they live in its
  // shadow root), so it holds copies. A token retuned in themes.css without
  // the frame would leave a seam between the frame and the tree. The dark
  // frame stands beside both dark rules: `.sn-theme-dark`, and
  // `.sn-theme-auto` under a dark prefers-color-scheme.
  const media = css.indexOf("@media (prefers-color-scheme: dark)");
  expect(media).toBeGreaterThan(-1);
  for (const [scheme, t] of [
    ["light", tokens(".sn-theme-auto")],
    ["dark", tokens(".sn-theme-dark")],
    ["dark", tokens(".sn-theme-auto", media)],
  ] as const) {
    const frame = FRAME_THEMES[scheme];
    expect(frame.background).toBe(t["--sn-bg"]);
    expect(frame.titleBar).toBe(t["--sn-bg-toolbar"]);
    expect(frame.titleBarEdge).toBe(t["--sn-border"]);
    expect(frame.title).toBe(t["--sn-text"]);
    expect(frame.glyph).toBe(t["--sn-text-muted"]);
  }
  // The dark edge is --sn-border; the light one keeps the frame's own
  // translucent edge, which reads on a light page.
  expect(FRAME_THEMES.dark.border).toBe(
    tokens(".sn-theme-dark")["--sn-border"],
  );
});
