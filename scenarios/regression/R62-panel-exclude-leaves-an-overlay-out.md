---
id: R62
suite: regression
scenario: "Inspector + React panel — `exclude` leaves an overlay out of the live tree, without widening for it or reading again when it changes, and the panel says what went"
area: React/Inspector
type: Automated
priority: P1
status: Active
validFrom: "inspector ≥ 0.1.0-beta.27 · react ≥ 0.1.0-beta.27. On 0.1.0-beta.26 and older `createInspector` and `<SemanticNavigator>` take no `exclude`, and one passed anyway is ignored: the old behaviour, not a fail. The live tree and its observer are `core`'s and the panel is `semantic-navigator-ui`'s, both PRIVATE and bundled, so assert against the built packages."
validUntil: ""
expected: "with `exclude`, the panel's tree holds no match and nothing under one, in the DOM, A11Y and TAB views and in `getTree()`; an overlay in the list beside the root does not widen the tree to <body>; a change inside what is left out causes no read, while the page's own changes, the overlay mounting or leaving, and an element starting or ceasing to match are followed, and so is a name the page computes from inside it; no row previews its text; the panel lists each selector over the tree with its count; a modal dialog opening inside what is left out empties the tree; a string that is no selector and a value that is no list are refused by `createInspector()`"
twin: D7
covers:
  - packages.@real-a11y-dev/inspector
  - packages.@real-a11y-dev/react
notion: ""
---

## Steps

```bash
pnpm --filter @real-a11y-dev/core test exclude
pnpm --filter @real-a11y-dev/semantic-navigator-ui test ExcludedNote
pnpm --filter @real-a11y-dev/inspector test exclude
pnpm --filter @real-a11y-dev/react test react
```

They run against this page (`core/src/observation/exclude.test.ts`,
`ui/src/components/ExcludedNote.test.tsx`, `inspector/src/exclude.test.ts`,
and one case of `react/src/react.test.tsx`):

```html
<div id="app">
  <main>
    <h1>Orders</h1>
    <button id="refresh">Refresh</button>
  </main>
</div>
<aside id="dev-overlay">
  <div role="status" id="status">3 queries</div>
  <button>Toggle panel</button>
</aside>
```

With the panel's container a third child of `<body>`:

1. `createInspector({ root: app, container })`, mounted: no `exclude`
2. `createInspector({ root: app, container, exclude: ["#dev-overlay"] })`,
   mounted
3. `createInspector({ root: document.body, container, exclude: ["#dev-overlay", ".chat-widget"] })`,
   mounted. Then the same in `viewMode: "dom"` and `"tab"`, and `getTree()` on
   an inspector that was never mounted
4. On 3, set `#status`'s text to `4 queries` and append a button to the
   overlay, and wait past the observer's debounce. Then set `#refresh`'s text
   to `Reload`
5. With the overlay removed before the inspector is created: mount, then
   insert the overlay and change `#refresh`'s text
6. With `exclude: [".devtools"]`: add the class to the overlay, change
   `#status`, remove the class, change `#status` again
7. With a `<dialog>` in the overlay: open it as a modal
8. `createInspector({ root: app, container, exclude: ["##"] })`, then
   `exclude: "#dev-overlay"`, a string
9. `<SemanticNavigator root={rootRef} exclude={["#dev-overlay"]} />` beside an
   overlay portaled to `<body>`; re-render with a new array of the same
   selector; re-render with no `exclude`
10. With `aria-labelledby="status"` on `#refresh`, root `<body>`: mount, then
    set `#status`'s text to `4 queries`. Then the same with a
    `<span class="dev-only">(mock)</span>` inside the `<h1>` and
    `exclude: [".dev-only"]`, changing the span's text to `(live)`; and with a
    `<label for="filter">` in the overlay for an `<input id="filter">` in the
    app, changing the label's text
11. With the overlay inside a `<div id="wrap">` of its own, root `<body>`,
    `viewMode: "dom"`

## Expected

- **1** — the tree is `<body>`'s and holds `status "3 queries"`: the overlay's
  status region widened it. The panel has no `Excluded:` line
- **2** — the tree is the wrapper's: `Orders` and `Refresh`, and no
  `3 queries`, `Toggle panel`, `status` or `complementary`
- **3** — over the tree, in a list named `Left out of this tree`:
  `Excluded: #dev-overlay (1 element)` then
  `Excluded: .chat-widget (0 elements)`. No row of the overlay in any view,
  and no stop of it in TAB. `getTree().source.exclude` is
  `[{ selector: "#dev-overlay", elements: 1 }, …]`
- **4** — the overlay's two changes cause **no** read: `LiveTreeExtractor`'s
  `refresh` is not called again, and the observer's callback does not fire.
  The page's own change is one read, and the panel shows `Reload`. Without the
  list, the same change of `#status` is a read
- **5** — the line reads `(0 elements)` at first, then `(1 element)`, and the
  tree never holds `Toggle panel`
- **6** — the class added is reported and the overlay goes from the tree; the
  change inside it is then quiet; the class removed is reported and the
  overlay is back; the next change inside it is heard
- **7** — the observer asks for a whole read (`{ full: true }`). In a browser
  the tree is then empty, with the `Excluded:` lines over it, and comes back
  when the dialog closes
- **8** — throws `Invalid exclude: "##".`, then a `TypeError`,
  `createInspector: exclude must be an array of CSS selectors.` Both from
  `createInspector()`, before anything mounts
- **9** — the tree holds `Go` and no `3 queries`, under
  `Excluded: #dev-overlay (1 element)`. The second render keeps the same
  `role="tree"` element: no new panel. The third is a new panel, whose tree
  has widened to hold `3 queries` and has no `Excluded:` line
- **10** — the button reads `3 queries`, then `4 queries`: the change inside
  the overlay is reported, as a splice and not a whole read, and the tree
  equals a whole read with the list. The heading reads `Orders (mock)`, then
  `Orders (live)`; the text box `Filter`, then the label's new text. No row of
  the overlay, the badge or the label shows
- **11** — no row shows `3 queries` or `Toggle panel`. The wrapper is a leaf
  once the overlay is cut, and its `dom.descendantText` is empty; `<body>`'s
  is `OrdersRefresh`. Without the list the wrapper's is
  `3 queries Toggle panel`

## Why this exists

A dev overlay beside the app did two things to the panel, and the first hid
the second. Its status region or menu widened the tree from the app's wrapper
to all of `<body>`, so the panel showed the overlay's rows among the page's.
And every redraw of the overlay was a change to that tree, so an overlay
ticking twice a second had the panel re-reading the page twice a second.

Three ways the option could work in a unit test and fail on a page:

- **A splice that reads it back.** The live tree re-reads only the region a
  change touched, and that partial read takes no `exclude`. A class toggled on
  `<body>` re-reads all of `<body>`, overlay included. Step 4's control and
  step 6 are that: the tree after any run of changes has to equal a whole read
  with the list.
- **A quiet observer that goes stale.** Dropping every record inside what is
  left out also drops the one that matters: the class that makes an element
  start to match is a change to that element, and a modal dialog opening
  inside the overlay takes the page out of the tree though no row of it is
  shown. Steps 6 and 7 hold the observer to reporting exactly those.
- **A count nobody updates.** `(0 elements)` is a statement about the page,
  and it stays on screen. Step 5 is the overlay that mounts after the panel.

And two ways what is left out still reaches the tree, both found reviewing the
first version of this:

- **A name computed from it.** Names keep what is on the page, left out or
  not. An observer that drops every change inside the overlay leaves a button
  named from there showing its old name until something else re-reads it. So
  the observer asks the tree which left-out elements it reads from
  (`LiveTreeExtractor.readFrom`, the splice's own reach) and drops changes
  only inside the others. Step 10.
- **A preview of it.** A wrapper whose only content is left out becomes a
  leaf, and a leaf's row previews the text beneath it: the overlay's text, on
  a row of its own, in a tree that says it left the overlay out. Step 11.

## Notes

The check that no read happens counts calls of `LiveTreeExtractor.prototype
.refresh`, not rendered rows: Preact keeps a row's element when its key is the
same, so a panel that re-read the page and found nothing new looks exactly
like one that never read.

Changes that are still reported while something is left out: a popover's
`toggle` event inside it, since an invoker outside can name that popover (the
tree then reads again only an invoker whose state moved), and anything that
moves a selector's count, since the count is on screen.
