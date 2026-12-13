---
"@real-a11y-dev/testing": minor
---

The Playwright adapter reads Chromium's own accessibility tree by default. `attach(page)` now does what `attach(page, { tree: "native" })` did: it reads the tree Chromium gives assistive technology, over CDP, and runs every snapshot and assertion over it in Node. It reaches what an in-page walk can't, such as a `<video controls>`'s own buttons and every `<iframe>`'s document, and it injects nothing into the page until a view that only the page holds is asked for.

- **`tabSequenceSnapshot()` works on a native handle.** It threw before. The order Tab visits things in exists only in the page (`tabindex` never reaches Chromium's tree), so the handle walks the page for it, as the CLI's `tabs` and the MCP's `get_tab_order` do. The output is the same as a `{ tree: "dom" }` handle's. The page bundle is injected the first time it is asked for, and again after a navigation.
- **`treeSnapshot({ mode: "dom" })` works on a native handle.** It was ignored before, and printed Chromium's tree. It now prints the page's DOM, walked in the page as the DOM handle walks it.
- Both start their walk at the handle's `rootSelector` and keep its `redactInput`. A selector that matches nothing, or is not one, rejects with the native reads' message: `rootSelector "#nope" matched no element.`, `rootSelector "!!bad" is not a valid CSS selector.`
- **Outside Chromium, and on a `Frame`, `attach()` rejects.** A native read needs a CDP session, which Playwright opens only in Chromium, on a page. In Firefox or WebKit, or given a `Frame`, `attach()` rejects with a message naming `{ tree: "dom" }`, instead of quietly reading the other tree there. On a page from a persistent context, which names no browser, the first read rejects instead. Explicit `{ tree: "native" }` refuses the same way, where it used to fail on its first read with Playwright's own error.
- **A `tree` value other than `"native"` or `"dom"` is refused** with a `TypeError`. It used to read the DOM tree.

**Breaking change.** Every snapshot committed with `attach(page)` and no `tree` option was printed from the DOM tree, and the native tree differs from it by design: across this project's parity pages, about 89% of the DOM tree's nodes have a match in it. Those snapshots fail until recorded again. Tests that run in Firefox or WebKit, or attach to a `Frame`, now reject at `attach()`.

- Record the snapshots again (`--update-snapshots`) and review the diff, or
- pass `{ tree: "dom" }` to keep the old tree: `attach(page, { tree: "dom" })` reads exactly what `attach(page)` read before. It is also the one for Firefox, WebKit and a `Frame`. To run one suite in every engine, pass `{ tree: browserName === "chromium" ? "native" : "dom" }` and keep each project's snapshots apart.
