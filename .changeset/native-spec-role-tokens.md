---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

The native tree prints the specs' role for every element Chromium gives a role token of its own. Chromium exposes a month, week or local date-time input as `DateTime`, a color input as `ColorWell`, a table it takes for layout as `LayoutTable` / `LayoutTableRow` / `LayoutTableCell`, and so on. None of these is a WAI-ARIA role or a computed role HTML-AAM defines. The native tree now prints the WAI-ARIA role where HTML-AAM gives one, and HTML-AAM's computed role where it says "No corresponding role":

| Element                                               | Before (native)                                            | After (native)                                                       |
| ----------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------- |
| `<input type="month">`, `week`, `datetime-local`      | `DateTime`                                                 | `html-input-month`, `html-input-week`, `html-input-datetime-local`   |
| `<input type="color">`                                | `ColorWell`                                                | `html-input-color`                                                   |
| a table Chromium takes for layout                     | `LayoutTable` / `LayoutTableRow` / `LayoutTableCell`       | `table` / `row` / `cell`                                             |
| `<legend>`                                            | `Legend`                                                   | `html-legend`                                                        |
| `<figcaption>`                                        | `Figcaption`                                               | `caption`                                                            |
| the first `<summary>` of a `<details>`                | `DisclosureTriangle`, `DisclosureTriangleGrouped`          | `html-summary`                                                       |
| `<iframe>`                                            | `Iframe`, `IframePresentational`                           | `html-iframe`                                                        |
| `<math>`                                              | `MathMLMath`                                               | `math`                                                               |
| `<abbr>`, `<ruby>`, `<canvas>`, `<object>`, `<embed>` | `Abbr`, `Ruby`, `Canvas`, `PluginObject`, `EmbeddedObject` | `html-abbr`, `html-ruby`, `html-canvas`, `html-object`, `html-embed` |
| a root `<svg>` Chromium calls `SvgRoot`               | `SvgRoot`                                                  | `graphics-document` (SVG-AAM)                                        |

What this changes for you:

- **Snapshots:** a committed native snapshot (`real-a11y tree`, the MCP tree tools, `attach(page, { tree: "native" })`) that holds one of these lines needs re-recording. Only the role on those lines changes: names, states such as `{expanded=false}`, values and the tree's shape stay as they were, and a frame's document still sits under its row, now `html-iframe`.
- **Targets and queries:** a role query or act target written with one of the old tokens now needs the new role: `cell "Total"`, not `LayoutTableCell "Total"`. A query for `cell`, `table` or `math` now finds these nodes in a native tree.
- **Audit:** a month, week, local date-time or color input now counts as an interactive control in a native tree, as it already did in the DOM tree, so `no-unlabeled-interactive` reports one with no accessible name. A month, week or local date-time input keeps the raw `DateTime` role, and is not checked, only when the read's DOM walk couldn't say its `type`: an element added after the walk, or a walk that failed.
- **Still raw:** Chromium's tokens for the elements inside `<math>` (`MathMLIdentifier`, `MathMLFraction`, …), for which no spec this project follows names a role.
- **`inspector`, `react`, `storybook-addon`:** they re-release the bundled engine. Their output is unchanged, since they build the DOM tree only.
