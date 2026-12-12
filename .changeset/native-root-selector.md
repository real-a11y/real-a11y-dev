---
"@real-a11y-dev/testing": minor
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

The Playwright adapter's `rootSelector` now works with the native tree. `attach(page, { tree: "native", rootSelector: "main" })` used to throw up front (`{ tree: "native" } does not support rootSelector scoping yet`). It now scopes every snapshot and assertion of the handle to that element and what it holds in Chromium's accessibility tree.

- **Every row inside the root is the whole-document tree's row.** The document is read and classified whole, then cut at the element, so roles, names and withheld values are the same as in an unscoped read. The first line is the element's own row. An element the tree keeps no row for, such as a bare `<div>`, prints what it holds from the left margin, as the DOM tree prints the same root.
- **What is inside follows Chromium's tree, not the markup.** The controls Chromium draws (a `<video controls>`'s buttons), each `<iframe>`'s document and a shadow host's content come with the root. What an element inside the root owns through `aria-owns` is in, and what one outside it owns is out.
- **The scope never widens.** The DOM tree widens a root to the page for an overlay mounted outside it. The native scope stays the element, so a toast or a framework's development overlay outside the root stays out of a snapshot. Behind an open modal dialog the scoped tree is empty, as Chromium's is; scope to the dialog to read it.
- **A hidden root is empty, a missing one rejects.** A root that is `display: none`, `aria-hidden` or `inert` gives an empty tree. A `role="presentation"` wrapper has no node of its own, and gives its content, read by where its markup is. So does inline markup Chromium keeps no node for (`<b>`, `<i>`): in the middle of a sentence it gives its own part of the text, the one line a scoped tree prints that the whole tree doesn't. A selector that matches nothing rejects on the first read with the DOM tree's message, `rootSelector "#nope" matched no element.`, and one that is not a selector with `rootSelector "!!bad" is not a valid CSS selector.` Neither falls back to the whole page. A read is made again when the page replaced the root element mid-read, and rejects after three reads of an element that never holds still, where an empty tree would have looked clean.
- **A selector reaches what `document.querySelector` reaches**: the first match in the page's own document, never inside a shadow root or an `<iframe>`. `"body"`, the default, and `"html"` are the whole document, read exactly as before, so existing native snapshots don't change.
- **A root inside something named from its text holds no rows.** Chromium folds a button's text into the button's name, and the button is outside a root such as `button > span`.
- `assertHeadingOrder()` and `assertLandmarkStructure()` on a scoped native handle report a missing `<h1>` or `<main>` when the scope holds none, as they do with the DOM tree. A scoped tree records its selector as `source.root`, and the audit no longer takes it for a whole page: with a modal open, a tree scoped to the dialog reports those two as findings, where a whole-page read skips them.

`cli` and `mcp` re-release the bundled engine with the new read path. Their reads stay whole-document and their output is unchanged by this release. `inspector`, `react` and `storybook-addon` re-release the bundled `core`, whose tree `source` type gains the optional `root`; nothing they show changes.
