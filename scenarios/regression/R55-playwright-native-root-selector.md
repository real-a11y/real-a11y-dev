---
id: R55
suite: regression
scenario: "Testing pkg — `rootSelector` with `{ tree: 'native' }` scopes the Playwright handle to one element's subtree in Chromium's tree, and never widens"
area: Testing
type: Automated
priority: P1
status: Active
validFrom: "testing ≥ 0.1.0-beta.27. On 0.1.0-beta.26 or earlier every step but 7 throws up front (`does not support rootSelector scoping yet`), which is the old behaviour, not a fail, and step 10 prints the DOM tree, the default then. The read and the cut are `browser`'s, which is PRIVATE and bundled into `/playwright`, so assert against the published package only."
validUntil: ""
expected: "a native handle with a rootSelector prints the element's own row and what it holds, Chromium's own controls and frames included; a bare <div> root prints what it holds from the left margin, as the DOM tree does; an overlay appended to <body> stays out; behind an open modal the scope is empty; a hidden root is empty while a role=presentation wrapper gives its content; a sensitive value stays [redacted]; body is the whole document; a selector that matches nothing, or is not one, rejects and never reads the whole page"
covers:
  - packages.@real-a11y-dev/testing
notion: ""
---

## Steps

From the packed tarball in a scratch `@playwright/test` project (Chromium),
load this page with `page.setContent`:

```html
<header><button>Menu</button></header>
<main>
  <h1>Orders</h1>
  <div id="app">
    <button>New order</button>
    <video controls></video>
    <iframe title="Help" srcdoc="<button>Inside frame</button>"></iframe>
  </div>
  <div id="bare" role="presentation"><button>Export</button></div>
  <div id="gone" style="display: none"><button>Never shown</button></div>
  <label>Password <input id="pw" type="password" value="hunter2"></label>
  <button id="open" onclick="dlg.showModal()">Edit</button>
</main>
<footer><button>Support</button></footer>
<dialog id="dlg" aria-label="Edit order"><button>Save</button></dialog>
```

1. `const sn = await attach(page, { tree: "native", rootSelector: "main" })`,
   then `await sn.treeSnapshot()`
2. `treeSnapshot()` from `attach(page, { tree: "native", rootSelector: "#app" })`,
   and from `attach(page, { tree: "dom", rootSelector: "#app" })`, the DOM tree
3. Append `<div role="status"><button>Open dev tools</button></div>` to
   `<body>`, then step 1's `treeSnapshot()` again, and one from
   `attach(page, { tree: "native" })`
4. `treeSnapshot()` with `rootSelector: "#bare"`, and with `rootSelector: "#gone"`
5. `treeSnapshot({ values: true })` with `rootSelector: "main"`
6. `assertNoUnlabeledInteractive()` on step 1's handle after adding an empty
   `<button>` to the `<header>`, and on `attach(page, { tree: "native" })`
7. `treeSnapshot()` with `rootSelector: "body"`, and with no `rootSelector`
8. `treeSnapshot()` with `rootSelector: "#nope"`, with `rootSelector: "!!bad"`,
   and with `rootSelector: "iframe button"`
9. Click "Edit", then `treeSnapshot()` with `rootSelector: "main"` and with
   `rootSelector: "#dlg"`
10. Reload, then `treeSnapshot()` from `attach(page, { rootSelector: "main" })`,
    with no `tree` option

## Expected

- **1** — the first line is `main`, with `heading "Orders" (level 1)` and
  `button "New order"` under it, the video's own controls (a
  `video time scrubber` row among them) and
  `html-iframe "Help"` > `button "Inside frame"`. No `Menu`, no `Support`,
  no `banner`, no `contentinfo`, and no `document` row
- **2** — the native snapshot starts at the left margin with
  `button "New order"`: a bare `<div>` has no line of its own. The DOM
  snapshot starts the same way, and differs below it only where the two
  producers always do (the video's controls and the frame's content are
  native-only)
- **3** — the scoped snapshot is step 1's, byte for byte. The whole-document
  one holds `button "Open dev tools"`
- **4** — `#bare` prints `button "Export"`: the wrapper has no node in
  Chromium's tree, and its content does. `#gone` prints the empty string
- **5** — `textbox "Password" = "[redacted]"`, and `hunter2` nowhere
- **6** — the scoped handle resolves; the whole-document one rejects, naming
  the unlabeled button
- **7** — the two snapshots are equal, and equal to the one 0.1.0-beta.26
  prints for the same page
- **8** — the first rejects with
  `@real-a11y-dev/testing/playwright: rootSelector "#nope" matched no element.`,
  the second with
  `@real-a11y-dev/testing/playwright: rootSelector "!!bad" is not a valid CSS selector.`,
  and the third as the first does: a selector never reaches into a frame
- **9** — the `main` snapshot is the empty string: Chromium takes the page
  behind a modal out of its tree, and the scope does not move to the
  dialog. The `#dlg` one prints `dialog "Edit order"` with `button "Save"`
- **10** — step 1's snapshot, byte for byte: the native tree is `attach()`'s
  default

## Why this exists

A scoped read fails quietly in both directions. Too wide, and a snapshot of
`<main>` starts churning on a toast or a development overlay mounted on
`<body>`, which is the report that asked for this (3). Too narrow or wrongly
empty, and every assertion passes over a region nobody read: a selector that
matches nothing must reject (8), never read the whole page and never return a
clean empty tree.

The cut is made on the finished whole-document tree, because which rows a
native tree keeps, how each is named and what is withheld all depend on what
is around a node. A tree built from the element's own nodes alone could show
a value the whole-document tree withholds, so (5) is the check that the two
agree. (2) and (4) pin the two shapes with no row to cut at: a `<div>` the
tree flattens, and a wrapper Chromium's tree has no node for at all.

(9) is deliberate, and the one place this differs from the DOM tree, which
roots its read at an open modal. With the native tree the scope is what the
caller named and nothing else.

## Notes

`packages/browser/e2e/native-root.e2e.test.ts` pins the same answers
in-repo against real Chromium, with `aria-owns`, a shadow host, `inert`,
`visibility: hidden` and a page that shadows `document.querySelector`.
The CLI's read commands take the same root as `--root` (R56). The MCP server
still reads the whole document: no tool takes a root for a native read.
