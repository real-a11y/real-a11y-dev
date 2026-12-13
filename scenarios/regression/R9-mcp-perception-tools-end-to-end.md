---
id: R9
suite: regression
scenario: "MCP perception tools work end to end — open_page, audit_page, inspect_page, get_semantic_tree, get_heading_outline, list_elements, close_browser"
area: MCP
type: Automated
priority: P0
status: Active
validFrom: "mcp ≥ 0.1.0-beta.1. Native list_elements locators from mcp ≥ 0.1.0-beta.2 / browser ≥ 0.1.0-beta.12. From the producer migration (#258): no `producer` param, `rootSelector` on `get_tab_order` + the tree checkpoints only; from mcp ≥ 0.1.0-beta.17 the native reads take a `rootSelector` of their own (step 8, and R57). 20 tools from mcp ≥ 0.1.0-beta.3 (`list_sessions` added with named sessions); 19 before that. `get_tab_order` has no end date. Step 6b is from mcp ≥ 0.1.0-beta.2 / audit ≥ 0.1.0-beta.12; earlier releases print a bare `(none)`, which is the old behaviour, not a fail. Step 4b is from mcp ≥ 0.1.0-beta.9; earlier releases print no line for the block of text, which is the old behaviour, not a fail. Step 4c (the states block) and step 4d (`states: false`) are from mcp ≥ 0.1.0-beta.14."
validUntil: ""
expected: "each returns non-empty, correctly-shaped text; audit reports the seeded violation; list_elements returns role + name + a CSS locator (native included — that was fixed, docs used to say native carried none), and an empty category explains itself (scanned count + the roles it looked for) rather than a bare (none)"
twin: D4
covers:
  - mcp.tools.open_page
  - mcp.tools.audit_page
  - mcp.tools.inspect_page
  - mcp.tools.get_semantic_tree
  - mcp.tools.get_heading_outline
  - mcp.tools.list_elements
  - mcp.tools.get_tab_order
  - mcp.tools.close_browser
notion: "https://app.notion.com/p/3aa1c354b0b58186b2e6c2f88781d7a0"
---

## Steps

Against a page seeding a known violation:

1. `open_page`
2. `audit_page`
   - **(2b)** on a page with a `<main>`, an `<h1>` and a `<dialog>`: `audit_page`,
     then `click_element` the button that calls `showModal()`, then
     `audit_page` and `inspect_page` again
3. `inspect_page`
4. `get_semantic_tree`
   - **(4b)** `get_semantic_tree`, then `get_semantic_tree { includeGeneric: true }`,
     on a page with a `<div>` of text beside a button
   - **(4c)** `get_semantic_tree` on a page with two checkboxes labelled
     "Subscribe", one checked, and a
     `<button aria-expanded="false" aria-haspopup="menu">Menu</button>`; then
     read `get_semantic_tree`'s description in `tools/list`
   - **(4d)** on the same page, `get_semantic_tree { states: false }`,
     `inspect_page { states: false }` and `get_tab_order { states: false }`
5. `get_heading_outline`
6. `list_elements { filter: "image" }`
   - **(6b)** `list_elements { filter: "image" }` on a page whose graphics are
     `<figure>`s rather than `<img>` — a category that legitimately matches nothing
7. `close_browser`, then call a perception tool again
8. `get_semantic_tree { rootSelector: "main" }` — and
   `get_semantic_tree { producer: "native" }`
9. `get_tab_order`, then `get_tab_order { rootSelector: "main" }`
10. `tools/list` — assert the tool _list_, not a remembered count

## Expected

- **2** — reports the seeded violation, grouped and counted, each with a CSS
  locator. `tools/list`'s `audit_page` description (mcp ≥ 0.1.0-beta.6) names
  form controls labeled only by title as a **best-practice** extra, not as
  unnamed; earlier descriptions said every finding is "what AT would announce
  as broken". From the first mcp release with the fix for #865, it also says a
  finding inside an `<iframe>` or a shadow root starts with the `<iframe>`'s or
  the host's locator, then ` >>> `; earlier descriptions say only "CSS
  locators", which is the old behaviour, not a fail
- **2b** — closed: `No accessibility issues found.` Open: still
  `No accessibility issues found.`, then one `Skipped: Not checked: Missing <h1> — …`
  and one `Skipped: Not checked: Missing <main> — …` line, each ending
  "Audit again with the dialog closed." `inspect_page` shows the same lines. From
  mcp ≥ 0.1.0-beta.17; on 0.1.0-beta.16 and earlier the open dialog gives
  `2 issue(s)` with `Missing <h1>` and `Missing <main>` warnings, which is the old
  behaviour reproduced, not a fail of this row
- **3** — findings + tree + outline from **one** extraction, so the sections cannot
  disagree
- **4** — a non-empty tree. There is one producer now: Chromium's own,
  whole-document, reaching UA-shadow media controls the old DOM walk missed
- **4b** — with `includeGeneric`, the block of text prints as
  `generic "<its text>"`, beside the button. Without it, generics are folded away
  as before. The text missing, or turning up as the name of the landmark around
  it, is a fail
- **4c** — `checkbox "Subscribe" {checked}`, `checkbox "Subscribe"
  {checked=false}` and `button "Menu" {expanded=false, haspopup=menu}`: the
  two boxes never read the same. The description says each node's states
  follow its name in a `{…}` block. On mcp 0.1.0-beta.13 or earlier no line
  carries a block and both boxes print `checkbox "Subscribe"`, which is the
  old behaviour, not a fail
- **4d** — no line carries a block: both boxes print `checkbox "Subscribe"`,
  and nothing else differs from 4c. `tools/list` shows `states` (default
  `true`) on all three tools. On mcp 0.1.0-beta.13 or earlier the parameter is
  ignored and blocks never print, which is the old behaviour, not a fail
- **6** — role + accessible name + **a CSS locator**. Native used to carry none,
  and the docs said so; both were fixed together
- **6b** — **not** a bare `(none)`. From mcp ≥ 0.1.0-beta.2 /
  audit ≥ 0.1.0-beta.12: `(none — filter "image" matched 0 of N nodes; it looks for
  role img)`. **N must be the real tree size** — `0 of 0` means nothing was
  extracted, a different failure with a different fix — and the **role list** is
  what explains the miss. An empty tree says so in its own words instead: _"the
  tree is empty, so nothing could match…"_
- **7** — a clear "no page open" error, not a crash or a stale result
- **8** — `producer` is **ignored, and changes nothing**: the tool schemas no
  longer declare `additionalProperties: false` (zod 4 stopped advertising it for
  the SDK's raw-shape inputs, mcp ≥ the zod 4 upgrade; earlier releases advertised
  it, though the server already dropped unknown keys), so the call succeeds, the
  output is the whole-page native tree, and `tools/list` shows no such
  parameter. `rootSelector: "main"` is **applied** from mcp ≥ 0.1.0-beta.17:
  the result opens with `Scoped to rootSelector "main": that element and what it
  holds, not the whole page.`, its first row is `main`, and nothing outside
  `<main>` is in it; `tools/list` shows the parameter, optional and with no
  default. On 0.1.0-beta.16 and earlier it is dropped like `producer` and the
  whole page comes back with no sign of it, which is the old behaviour
  reproduced, not a fail of this row. R57 is the row for the scoped reads
- **9** — tab order **numbered** at render, and `rootSelector` starts the walk at
  the element. This is the one in-page read, and its `rootSelector` keeps its
  `body` default. From mcp ≥ 0.1.0-beta.17 it keeps to the selector grammar the
  native reads do: a selector on state, such as `input:checked`, is a tool
  error before the walk (R57 step 17). Earlier releases walk from any selector
- **10** — 20 tools, `get_tab_order` and `list_sessions` among them,
  `compare_producers` absent. Assert names: a count alone passes while the wrong
  tool is missing

Every result must be non-empty and correctly shaped. An empty string that parses is
the failure mode to watch for — it looks like success to a schema check and like a
broken page to an agent. `list_elements` can no longer return one at all: an empty
category comes back as a line saying why, so the tool has no silent-success shape
left.

## Why this exists

These are the tools an agent reaches for first, so their failure mode is an agent
quietly reporting "no issues" on a page full of them.

The locator point in (6) is recent: native `list_elements` returned names with no
addresses, and three docs stated that as intended behaviour. When the producer was
fixed, the docs had to be corrected too — check both.

(6b) is the same class of defect one step further on. A bare `(none)` answered
three different questions identically — the page has none of these, nothing was
extracted, or the category doesn't cover the role you meant — and an agent that
can't tell them apart will report "no images" for a page that never loaded. The
count is what separates those two; the role list is what explains a genuine miss.

**Resolved, opposite to the prediction:** this row expected `get_tab_order` to be
deleted by the native migration and to disappear from `tools/list`. It is still
there, deliberately — native knows whether a node is focusable but cannot produce
the _sequence_, so this is the only tool that can answer the question at all. Its
absence would now be the regression.

What the migration actually removed is the **producer axis**: no `producer` param
anywhere, `rootSelector` only on `get_tab_order` and the tree checkpoints, and
`compare_producers` gone (20 → 19; named sessions later took it back to 20 by
adding `list_sessions`). Step 8 is the guard for that — and it checks
_schema rejection_ on purpose, because a parameter that is accepted and silently
ignored is worse than one that errors, and looks identical from the outside.

That last sentence is what mcp 0.1.0-beta.17 acts on for `rootSelector`. The
schemas stopped rejecting unknown keys, so a scope an agent asked for was
accepted and not applied. The native reads now take the parameter and cut
Chromium's tree at the element (R57), which is why step 8 asserts two different
things for its two parameters.

## Notes

Since mcp 0.1.0-beta.2 the tools take an optional `session` parameter and
`close_browser` takes `session`/`all`. This scenario deliberately omits them
everywhere: it asserts the single-default-session behavior, which named
sessions must leave unchanged. The named-session behavior itself is R31.

Producer migration (#258) — `get_tab_order` SURVIVES, on the DOM producer, and is
the one tool that still takes `rootSelector`. It was expected to be deleted; it
wasn't, because native knows per-node `focusable` but not the _sequence_. What did
go is the `producer` param (every read is native now) and `rootSelector` on every
other tool — neither was declared, so a call passing either had it ignored
(releases before the zod 4 upgrade also advertised `additionalProperties: false`).
From mcp 0.1.0-beta.17 the native reads declare a `rootSelector` again, as a cut
of Chromium's tree rather than an in-page walk; `producer` stays gone. `compare_producers` is gone too: 20 → 19 tools, and named sessions then added
`list_sessions` for 20 again. Steps
4/6/8 rewritten accordingly.
