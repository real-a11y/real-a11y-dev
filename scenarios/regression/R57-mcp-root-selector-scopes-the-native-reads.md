---
id: R57
suite: regression
scenario: "MCP — `rootSelector` reads one element of Chromium's tree on the audit, the views and both checkpoints; the diffs read at their checkpoint's root"
area: MCP
type: Automated
priority: P1
status: Active
validFrom: "mcp ≥ 0.1.0-beta.17. On 0.1.0-beta.2 to 0.1.0-beta.16 the audit, the views and the findings checkpoints declare no `rootSelector` (the tree checkpoint from 0.1.0-beta.6), so a call passing it has it dropped and reads the whole page with no sign of it: the old behaviour, not a fail. The read and the cut are `browser`'s, which is PRIVATE and bundled into the server, so assert against the built bin over stdio. Steps 17 and 18 are from mcp ≥ 0.1.0-beta.17 too: on 0.1.0-beta.16 the reads take no selector, and get_tab_order and start_timeline take any, the old behaviour, not a fail. So is step 8's get_tab_order and start_timeline: on 0.1.0-beta.16 get_tab_order answers with Playwright's error and the page's stack frames, and start_timeline with a remedy of its own, the old behaviour, not a fail."
validUntil: ""
expected: "`rootSelector` on audit_page / inspect_page / get_semantic_tree / get_heading_outline / list_elements reads the element's own row and what it holds, each line the whole tree's line, under a `Scoped to rootSelector …` line; a whole-page read prints no such line and is unchanged; a selector that matches nothing, or is not CSS, is a tool error naming it and never the whole page; a root with nothing in the tree reads empty and says why; a scoped audit skips the missing-h1 and missing-main checks; checkpoint_findings records the root and diff_findings reads the page at it, refusing when it is gone; checkpoint_tree and diff_tree compare the same element, and an element a step removed is reported as gone, a navigation as a navigation; a selector on what a field holds or what was chosen in it (:checked, :placeholder-shown, [value], [aria-checked] and the like), escaped or nested, is a tool error naming the part, on every tool that takes a rootSelector and on an imported checkpoint's root, before the page is read, with or without REAL_A11Y_REDACT_INPUT"
twin: D4
covers:
  - mcp.tools.audit_page.params.rootSelector
  - mcp.tools.inspect_page.params.rootSelector
  - mcp.tools.get_semantic_tree.params.rootSelector
  - mcp.tools.get_heading_outline.params.rootSelector
  - mcp.tools.list_elements.params.rootSelector
  - mcp.tools.checkpoint_findings.params.rootSelector
  - mcp.tools.checkpoint_tree.params.rootSelector
  - mcp.tools.get_tab_order.params.rootSelector
  - mcp.tools.start_timeline.params.rootSelector
notion: ""
---

## Steps

Serve this page as `http://localhost:<port>/shop` and `open_page` it. Start the
built server (`node packages/mcp/dist/index.js`) and drive it over stdio:

```html
<!doctype html>
<html lang="en">
  <title>Shop</title>
  <header><a href="/home">Home</a><button></button></header>
  <main>
    <h1>Checkout</h1>
    <h3>Payment</h3>
    <form aria-label="Card">
      <label>Name <input value="Jane" /></label>
      <input type="password" aria-label="PIN" value="4921" />
      <button type="button">Pay</button>
    </form>
    <button onclick="document.getElementById('toast').hidden = false">Show toast</button>
    <button onclick="document.getElementById('promo').remove()">Dismiss promo</button>
  </main>
  <aside id="promo" aria-label="Promo"><p>Sale</p><img src="pixel.gif" /></aside>
  <div id="toast" hidden><p role="status">Saved</p></div>
</html>
```

1. `tools/list`: read the schema and description of `audit_page`,
   `inspect_page`, `get_semantic_tree`, `get_heading_outline`, `list_elements`,
   `checkpoint_findings`, `checkpoint_tree`, and of `diff_findings`,
   `diff_tree`, `get_tab_order` and `start_timeline`
2. `get_semantic_tree`, then `get_semantic_tree { rootSelector: "form" }`
3. The same pair on a server started with `REAL_A11Y_REDACT_INPUT=1`
4. `audit_page`, then `audit_page { rootSelector: "#promo" }`, then
   `audit_page { rootSelector: "main" }`
5. `list_elements { filter: "button", rootSelector: "main" }`,
   `get_heading_outline { rootSelector: "main" }` and
   `inspect_page { rootSelector: "form" }`
6. `get_semantic_tree { rootSelector: "body" }` and
   `audit_page { rootSelector: "html" }`
7. `get_semantic_tree { rootSelector: "#toast" }`
8. `get_semantic_tree { rootSelector: "#nope" }`, then
   `audit_page { rootSelector: "a[" }`, then `get_tab_order` and
   `start_timeline` with each of the two, then `get_heading_outline`
9. `checkpoint_tree { rootSelector: "#toast" }` → `click_element { role:
   "button", name: "Show toast" }` → `diff_tree`
10. Reopen the page. `checkpoint_tree { rootSelector: "#promo" }` →
    `click_element { role: "button", name: "Dismiss promo" }` → `diff_tree`,
    twice
11. Reopen the page. `checkpoint_tree { rootSelector: "form" }` → `open_page`
    another URL → `diff_tree`
12. Reopen the page. `checkpoint_findings { name: "promo", rootSelector:
    "#promo" }` → `diff_findings { name: "promo" }` →
    `export_checkpoint { name: "promo" }`
13. `import_checkpoint` that export as `theirs` → `diff_findings { name:
    "theirs" }`
14. `checkpoint_findings { name: "page" }` → `diff_checkpoints { base:
    "promo", head: "page" }`
15. `click_element` "Dismiss promo" → `diff_findings { name: "promo" }`
16. On a page long enough to pass 40,000 characters, `get_semantic_tree`, then
    `get_tab_order`
17. Reopen the page, on the default server and on a strict one:
    `get_semantic_tree { rootSelector: "input[type=password][value^='4']" }`,
    `audit_page { rootSelector: "form:has(input:placeholder-shown)" }`,
    `get_tab_order { rootSelector: "form:has(:checked)" }`,
    `start_timeline { rootSelector: ":is(main, :\\63 hecked)" }` (the JSON
    string for `:is(main, :\63 hecked)`),
    `get_semantic_tree { rootSelector: "main [tabindex='0']" }`, then
    `get_semantic_tree { rootSelector: "main form:has(> button)" }`
18. Edit step 12's export so its page's `"root"` is `"option:checked"`,
    `import_checkpoint` it as `edited`, then `diff_findings { name: "edited" }`

## Expected

- **1** — the seven read tools each declare `rootSelector`: a string, optional,
  with **no default**, and say "one element of it with `rootSelector`" in their
  description. `diff_findings` and `diff_tree` declare none. `get_tab_order`
  keeps its own (`default: "body"`) and says it is where the walk starts
- **2** — the whole read prints no `Scoped to` line. The scoped one opens with
  `Scoped to rootSelector "form": that element and what it holds, not the whole
  page.`, a blank line, then `form "Card"` at the left margin and its three
  controls. Every row of it is a row of the whole tree, in order. `link "Home"`
  and the headings are not in it
- **3** — default server: the scoped tree shows `= "Jane"` and the PIN as
  `[redacted]`, as the whole tree does. Strict server: neither value, scoped or
  whole. `4921` appears in no result of either
- **4** — whole page: the header's unlabeled button, the promo's `image-alt` and
  the skipped heading level; no `Skipped:` line. `#promo`: `image-alt` alone,
  then `Skipped: Not checked: Missing <h1> — the tree was read from one element,
  not the whole page, …` and the same for `<main>`. `main`: the skipped level,
  and no `Skipped:` line, since the root is the page's `<main>` and holds its
  `<h1>`
- **5** — three `button` rows (the header's unlabeled one is outside `main`),
  each with its whole-page locator (`body > main > form > button`); the outline
  is `h1 Checkout` and `h3 Payment`; `inspect_page` carries the scope line once,
  above its sections
- **6** — both are the whole page: no scope line, and byte for byte the result
  of the same call with no `rootSelector`
- **7** — `Scoped to rootSelector "#toast", which has nothing in the
  accessibility tree (the element is empty, hidden, inert, or behind an open
  modal dialog), so nothing was read.`, then `(empty tree)`. Not an error
- **8** — two tool errors (`isError`): `rootSelector "#nope" matched no element
  on the page. Pass a CSS selector that matches an element in the page's own
  document (not inside an <iframe> or a shadow root), or omit rootSelector for
  the whole page.` and `rootSelector "a[" is not a valid CSS selector. …`.
  Neither prints a tree or a finding. `get_tab_order` and `start_timeline`
  answer the two selectors with the same two errors, word for word: no
  `page.evaluate:` and no stack frames, and no recording is started. The
  outline after them works: the session is intact
- **9** — the checkpoint says nothing was read, and `Tree checkpoint captured —
  an empty tree.` (not `1 node(s)`). The diff opens with the
  `Scoped to rootSelector "#toast": …` line and holds `+ status "Saved"` and the
  root's own change. "Show toast", the focus the click moved and the page's
  headings are not in it
- **10** — not an error: `The element the checkpoint is scoped to (rootSelector
  "#promo") is no longer on the page, so everything the checkpoint holds was
  removed — there is no tree left to diff it with.` The second call answers the
  same, not "call checkpoint_tree first"
- **11** — the navigation answer (`The page navigated (or reloaded), …` with
  both addresses), not step 10's
- **12** — the save and the diff both open with the scope line; the diff is
  `0 new, 0 fixed, 0 changed, 1 unchanged`, with no `NOTE: scope changed` and
  no mention of the header's button. The export's page has `"root": "#promo"`,
  an `id` that differs from a whole-page checkpoint's, and two `skipped` entries
  with `"reason": "scoped"`
- **13** — the same `0 new` diff: the imported checkpoint is read at the root
  its artifact carries
- **14** — ``NOTE: scope changed — the base was captured at `#promo`, this side
  at `body`.``
- **15** — a tool error: `Checkpoint "promo" is scoped to one element, and
  diff_findings reads the current page at the same root: rootSelector "#promo"
  matched no element on the page. …`. Never `0 new`, and never a diff against
  the whole page
- **16** — the tree's truncation note says ``Pass a `rootSelector` to read one
  region of the page instead of all of it, or `exclude` to leave parts of it
  out.``; the tab order's says ``Pass a narrower `rootSelector` to scope the
  walk, or `exclude` to leave parts of the page out of it.`` Neither carries the
  other's
- **17** — five tool errors (`isError`), the same on both servers, each
  `rootSelector "…" uses <part>. A rootSelector says what an element is and
  where it is, never what state it is in: …`, the parts `[value]`,
  `:placeholder-shown`, `:checked`, `:checked` and `[tabindex]`: the escape is
  read as Chromium reads it. No tree, no finding, no tab stop and no recording, and
  `4921` in none of them. The sixth is the form's scoped tree, as in step 2.
  From step 1 on, every `rootSelector` description, `get_tab_order`'s and
  `start_timeline`'s too, ends with what a selector may name
- **18** — the import succeeds: an artifact is kept as written. The diff is a
  tool error, `Checkpoint "edited" is scoped to one element, and diff_findings
  reads the current page at the same root: rootSelector "option:checked" uses
  :checked. This server reads no page at a root like that. …`, and never a
  diff

## Why this exists

Until mcp 0.1.0-beta.16 these tools did not declare `rootSelector`, and the
SDK drops a parameter a tool does not declare. So an agent that asked for
`audit_page { rootSelector: "#checkout" }`, as agents carrying the older schema
or the CLI's vocabulary do, got the whole page's findings back with nothing to
say its selector had been ignored, and reported them as the checkout's.
`get_semantic_tree { rootSelector: "#nope" }` printed the whole page. The
failure being guarded is that one: a scope that is accepted and not applied.

Each step is a way a scoped read can lie. A selector that matches nothing must
not fall back to the page (8), and the in-page walks must say so as plainly as
the reads do: until mcp 0.1.0-beta.17, `get_tab_order` answered with
Playwright's error and the page's stack frames, and `start_timeline` told an
agent whose selector was not CSS at all to pass one that matches an element. An empty root must not read as a clean pass (7).
A scoped tree must withhold what the whole one does, since the cut is made
after the classification and a cut made before it would lose the label that
marks a field sensitive (3). A scoped audit must not report the page as missing
an `<h1>` it has outside the root (4). And a diff must compare the same two
things: a scoped checkpoint against the whole page reports every finding
outside the root as new, which is the class that gates CI (12, 13, 15).

Steps 9 to 11 are why a tree checkpoint takes the parameter at all. An
interaction diff of the whole page mixes the region under test with everything
else the click touched. Scoped, it is the region's. The price is a root that
can disappear, and "the element is gone" and "the page navigated" are
different answers that both arrive as a selector matching nothing.

Steps 17 and 18 guard the other direction: a selector that reads what the tree
withholds. A selector answers one question whatever the read prints, does it
match, and on this page `input[type=password][value^='4']` matches because the
PIN starts with 4, which no read of the tree may say. A model on a page that
mirrors a field's value into the attribute, as React does, can walk a password
out one character per call that way, and `:placeholder-shown` or `:checked`
tell it whether a field is filled or a box ticked. So the grammar is checked on
every tool, strict mode or not, and before anything reaches the page: the
refusal itself must carry nothing about the page. An escape is the obvious way
past a pattern match, hence the escaped `:checked` in step 17.

## Notes

`get_tab_order` and `start_timeline` have had a `rootSelector` since they
shipped. It is the same name for a different mechanism: an in-page walk that
starts at the element, with `body` as its default. Step 1 and step 16 pin that
the two are not merged.

The act tools resolve `role` + `name` on the whole page whatever the last read
was scoped to. That is deliberate, and R25 covers the act tools.
