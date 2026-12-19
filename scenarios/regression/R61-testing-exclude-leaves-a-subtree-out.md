---
id: R61
suite: regression
scenario: "Testing pkg — `exclude` leaves a subtree out of every helper's read, in jsdom and through attach() with either tree, and the snapshot says what went"
area: Testing
type: Automated
priority: P1
status: Active
validFrom: "testing ≥ 0.1.0-beta.27. On 0.1.0-beta.26 and older no helper and no `attach()` takes an `exclude`, and one passed anyway is ignored: the old behaviour, not a fail. The read and the cut are `core`'s, `serialize`'s, `audit`'s and `browser`'s, which are PRIVATE and bundled into testing, so assert against the built package."
validUntil: ""
expected: "with `exclude`, the snapshots, the audit helpers, their matchers and every method of an attach() handle read the page without each match and all it holds, on the in-page tree and on Chromium's; each snapshot opens with an `Excluded: <selector>` line per selector, with no count; the page-level checks still run, so a page whose only <h1> was left out is missing one; a root inside the list, a tree read with another list and a string that is no selector are refused rather than read as empty; with an aria-modal dialog open, both trees skip or run the page checks alike"
twin: D5
covers:
  - packages.@real-a11y-dev/testing
notion: ""
---

## Steps

```bash
pnpm --filter @real-a11y-dev/testing test
pnpm --filter @real-a11y-dev/testing test:e2e playwright-exclude
```

Both run against this page (`src/exclude.test.ts`,
`src/playwright-exclude.test.ts`, `e2e/playwright-exclude.test.ts`):

```html
<div id="app">
  <header><a href="/">Home</a></header>
  <main>
    <h1>Orders</h1>
    <button type="button">New order</button>
  </main>
  <footer><a href="/privacy">Privacy</a></footer>
</div>
<aside id="dev-overlay" aria-label="Dev tools">
  <h2>Mock responses</h2>
  <button type="button">Switch variant</button>
</aside>
```

In jsdom, with `out = { exclude: ["#dev-overlay"] }`:

1. `outlineSnapshot(document.body, out)`, and
   `numberTabStops(tabSequenceSnapshot(document.body, out))`
2. `treeSnapshot(document.body, out)`, and `boxedTreeSnapshot(document.body, out).text`
3. With the overlay's heading an `<h4>` and its button unnamed:
   `assertHeadingOrder(document.body)`, then the same with `out`; then
   `expect(document.body).toHaveValidHeadingOrder(out)` and
   `.toHaveNoUnlabeledInteractive(out)`; and, with a `<div role="video">` in
   the overlay, `.toBeValidA11yTree()` and `.toBeValidA11yTree(out)`
4. `assertHeadingOrder(document.body, { exclude: ["h1"] })`
5. `expect(document.body).toHaveTabSequence([…the three stops], out)`, then with
   `{ exclude: [] }`
6. `treeSnapshot(overlay, out)` and
   `expect(overlay).not.toHaveNoUnlabeledInteractive(out)`, where `overlay` is
   the `<aside>`
7. `outlineSnapshot(extract(document.body), out)`: a tree read with no list
8. `outlineSnapshot(document.body, { exclude: ["#not-mounted"] })`, then
   `{ exclude: ["!!"] }`

In Chromium, once with `attach(page, { tree: "dom", ...out })` and once with
`attach(page, out)`:

9. `outlineSnapshot()`, `tabSequenceSnapshot()`, `treeSnapshot()` and
   `treeSnapshot({ mode: "dom" })`
10. The five `assert*` methods, on the page with the broken overlay
11. A handle with `exclude: ["h1", "#dev-overlay"]`: `assertHeadingOrder()`
12. A handle with `exclude: ["#dev-overlay", "!!"]`: any read. Then
    `attach(page, { exclude: "#dev-overlay" })`, a string
13. A handle with `rootSelector: "#dev-overlay button"` and `out`: any read
14. A page whose `<div id="app" inert>` holds the `<main>` and the `<h1>`, with
    a `role="dialog" aria-modal="true"` beside it and an overlay beside both. On
    a handle that leaves the dialog and the overlay out: `assertHeadingOrder()`
    and `assertLandmarkStructure()`. Then the same two on a page whose app is
    not hidden, from a handle that leaves the app out. Then on the first page
    with no overlay, from a handle that leaves the `inert` app out

## Expected

- **1** — `Excluded: #dev-overlay`, a blank line, `h1 Orders`. Under the same
  header, `01. link "Home"`, `02. button "New order"`, `03. link "Privacy"`:
  what `real-a11y outline` and `real-a11y tabs` print for this page with
  `--exclude "#dev-overlay"`, less the CLI's `(1 element)`
- **2** — the header, then the tree with no `Dev tools`, `Mock responses` or
  `Switch variant`. The boxed text is the same string
- **3** — throws without the list and passes with it, in both forms.
  `toBeValidA11yTree` fails on the overlay's role without the list and passes
  with it
- **4** — throws `Missing <h1>`, with no `Not checked:` line: the read is the
  page's, less what was left out
- **5** — passes with the list; with the empty one it fails on a fourth stop
- **6** — both throw a `TypeError` ending `the root element is inside what
  exclude leaves out, so there is nothing to read.` The negated matcher throws
  too, where a plain failure would have passed it
- **7** — throws `serializeOutline: { exclude } needs a tree read with the
  same list.`
- **8** — the first prints `Excluded: #not-mounted` over the whole outline, the
  overlay's heading included, with no error. The second throws
  `Invalid exclude: "!!".`
- **9** — the same on both trees, but for the `document` row Chromium's tree
  has: each opens with `Excluded: #dev-overlay` and a blank line, and none
  holds a row of the overlay
- **10** — all five resolve. On a handle with no list, four of them reject
- **11** — rejects with `Missing <h1>` on both trees
- **12** — each read rejects with `exclude "!!" is not a valid CSS selector.`
  `attach()` itself rejects with a `TypeError` for a list that is no array
- **13** — rejects with `rootSelector "#dev-overlay button" names an element
  inside what exclude leaves out.` on both trees
- **14** — on both trees, the first page says `Not checked: Missing <h1>` and
  `Not checked: Missing <main>`: the page is there, hidden behind a dialog the
  read left out. The second says `Missing <h1>` and `Missing <main>` as
  findings: the page was never hidden, and all of it is what went. So does
  the third: what the dialog hid is what went, so nothing of the page is
  behind it

## Why this exists

Before `exclude`, a test left an overlay out by reading from an element that
held everything else: a `container`, or a `rootSelector`. That skips the two
page checks, so a page with no `<h1>` passed, and it needs one element that
holds all of the page but the overlay.

Three ways the option could fail without a test noticing:

- **A helper that ignores it.** The option is spread over more than twenty
  entry points and two producers. One that drops it returns the whole page and a
  passing type check. Steps 1 to 5 and 9 to 11 name each family.
- **An empty read that passes.** A root inside the list has nothing in it, and
  every assertion passes on nothing, as does every `.not` matcher on a plain
  failure. So 6, 7, 12 and 13 are refusals, not results.
- **The two trees disagreeing about a dialog.** With an `aria-modal` dialog
  open, what is left after a cut can read as a page hidden behind a dialog or
  as a page that lacks an `<h1>`, and the tree has to say which. Chromium's
  tree got that rule first. The in-page rule at first looked for the hidden
  `<h1>` among the tree's own nodes, and an `inert` app leaves none there: the
  jsdom test reported `Missing <h1>` where the Playwright test said
  `Not checked`. Step 14 is that page.

## Notes

The header has no count on purpose. `Excluded: #dev-overlay (1 element)` in a
committed snapshot would fail the run where the overlay isn't mounted, such as
a production build in CI against a snapshot recorded on a dev server, which is
the case the option is for. The CLI's own `diff` compares two captures' lists
without their counts for the same reason.
