---
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

Opening or closing a modal `<dialog>` is diffed again instead of being reported as a navigation.

**mcp:** `diff_tree` printed "The page navigated (or reloaded) … no diff available" when a `showModal()` dialog opened or closed between `checkpoint_tree` and the diff, with the same URL on both sides. While a modal is open the rest of the page is inert and leaves Chromium's tree, so the two trees shared no element, which the check took for a new document. It now compares the document's own identity, so the diff shows what a screen reader gained and lost: `+ dialog "Edit order"` and the page behind it removed when the dialog opens, and the reverse, `status "Order saved."` included, when it closes. The same holds for an `inert` wrapper set or cleared around the whole page. A real navigation or a reload is still reported as one.

**cli:** `interact` had the same fault: a step that opened or closed a modal dialog reported "A step navigated (or reloaded) the page" and set `navigated: true` under `--format json`. It now prints the diff and `navigated: false`.

**testing, inspector, react, storybook-addon:** a native tree's `source` can now carry `document`, the id of the document it was read from. These packages' own output doesn't change; they carry the shared tree type.
