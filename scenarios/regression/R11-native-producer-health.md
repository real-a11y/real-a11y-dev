---
id: R11
suite: regression
scenario: "Native producer health — the tree a native audit reports is complete, addressed, and focus-aware"
area: MCP
type: Automated
priority: P1
status: Active
validFrom: "browser ≥ 0.1.0-beta.12 · cli ≥ 0.1.0-beta.2 (locators + focusedId). The native producer itself: browser ≥ 0.1.0-beta.11. Steps 6 / 6b as written (field values shown, sensitive ones redacted, --redact-input): cli ≥ 0.1.0-beta.7. Step 6c (a field with no node of its own): cli ≥ 0.1.0-beta.9. Step 6b's `tabs` check: cli ≥ 0.1.0-beta.13. Step 6d (a field in its own aria-labelledby): cli ≥ 0.1.0-beta.13. Steps 9 / 9b (iframe content, a frame in another process included): cli ≥ 0.1.0-beta.14. Step 6e (a sensitive combobox's popup) ships in cli 0.1.0-beta.14: against cli 0.1.0-beta.13 or earlier no line prints a states block, so no option shows `{selected}` either way, and the combobox reads `"Expiry month 03"`, which is the old behaviour, not a fail. Step 6f (a sensitive combobox's menu) ships in the same release: against 0.1.0-beta.13 no line prints a states block, so no item shows `{checked}` either way, which is the old behaviour, not a fail. The shadow-root locator in step 2 as written (`<host> >>> …`): the first cli release with #865's fix; earlier releases print the bare path inside the root (`button:nth-of-type(2)`), which is the old behaviour, not a fail. Step 7 as written (a scoped audit): cli ≥ 0.1.0-beta.17; 0.1.0-beta.3 to 0.1.0-beta.16 refuse `--root` there (`nothing for --root to scope`), which is the old behaviour, not a fail"
validUntil: ""
expected: "native tree returns a document tree reaching UA-shadow media controls the in-page walk misses; every native FINDING carries a CSS locator identical to the DOM producer's for the same element (a shadow-root element is located from its host, then ` >>> `, then its path inside the root, never as a bare path that reads as the document's); the tree sets focusedId so [focused] renders; a field shows what it holds the way a screen reader announces it, while a sensitive field (password, one-time code, payment) only ever reads [redacted]; --redact-input withholds every value and all rich-text editor content; no option in the popup a sensitive combobox controls says it is selected, no menu item there says it is checked, and no name built around that popup carries the choice."
covers:
  - packages.@real-a11y-dev/browser
  - cli.commands.tree.flags.--redact-input
  - cli.commands.tabs.flags.--redact-input
notion: "https://app.notion.com/p/3aa1c354b0b581379ac1caea2338fb81"
---

## Steps

Use a page with a `<video controls>` (UA-shadow media controls), an image with no
`alt`, an unlabeled `<button id="go">`, an image nested under
`<section id="panel">`, a pair of sibling images, an element inside an open shadow
root, a text field, and a rich-text editor — `<div id="composer" contenteditable
role="textbox" aria-label="Message">` holding a `<p id="draft">` with a link in it,
an `<h3>`, and a `contenteditable="false"` mention chip `<a aria-label="Mention
Alice">` — a `<button aria-labelledby="draft">Send</button>`, and a
`<input type="password" aria-label="Password">`.

**There is no `--producer` flag.** #258 removed the axis — every browser-driving read
is native now — so these are plain invocations. An earlier version of this row spelled
`--producer native` on most steps, which today is a bare parser error.

1. `real-a11y tree <url>` — and compare against the shadow-DOM reality of the page
2. `real-a11y audit <url> --format json` — inspect every finding's `locator`
3. Locator **agreement across producers** — no longer reachable from the CLI, since
   there is only one producer to ask. Step 8 is where this is still checked
4. `real-a11y list image <url>` — locators present on every entry
5. Focus a control, then `real-a11y tree <url>`
6. Type a sentinel into the text field and a second one into the password field,
   then `real-a11y tree <url>` and `real-a11y tree <url> --redact-input`
   - **6b** — write a third sentinel into the editor's paragraph, link text and
     heading (and one into the link's `href`), then `real-a11y tree <url>`; then
     `real-a11y tree <url> --redact-input`, the same with `-f json`,
     `real-a11y audit <url> -f json --redact-input`, and
     `real-a11y tabs <url> --redact-input`
   - **6c** — add `<table><tr><td><input disabled role="none"
     autocomplete="cc-number" value="<card sentinel>"></td></tr></table>`,
     `<p><input id="exp" type="month" disabled role="none"
     autocomplete="cc-exp" value="2030-04"></p>` and
     `<div role="region" aria-labelledby="exp">Expiry</div>`, then
     `real-a11y tree <url>` and `real-a11y tree <url> --redact-input`
   - **6d** — add `<span id="card-l">Card</span><input id="card"
     aria-labelledby="card-l card" autocomplete="cc-number"
     value="<card sentinel>">` and `<label id="exp-l">Expiry <input
     type="month" aria-labelledby="exp-l" autocomplete="cc-exp"
     value="2030-04"></label>`, then `real-a11y tree <url>` and
     `real-a11y tree <url> --redact-input`
   - **6e** — add `<label>Expiry month <input role="combobox"
     aria-expanded="true" aria-controls="lb" autocomplete="cc-exp-month">
     <ul role="listbox" id="lb"><li role="option" aria-selected="false">01</li>
     <li role="option" aria-selected="true">03</li></ul></label>`, and the same
     with `Color`, `id="lb2"` and no `autocomplete`, then `real-a11y tree <url>`
   - **6f** — add `<input role="combobox" aria-label="Expiry"
     aria-haspopup="menu" aria-expanded="true" aria-controls="m"
     autocomplete="cc-exp"><div role="menu" id="m" aria-label="Dates"><div
     role="menuitemradio" aria-checked="false">01/30</div><div
     role="menuitemradio" aria-checked="true">03/31</div></div>`, and the same
     with `aria-label="Color"`, `id="m2"` and no `autocomplete`, then
     `real-a11y tree <url>`
7. `real-a11y audit <url> --root main`
8. `pnpm --filter @real-a11y-dev/browser test:e2e`
9. Add `<iframe title="Payment" srcdoc="<main><h1>Pay</h1><label>Card <input
   autocomplete='cc-number' value='<card sentinel>'></label><button></button></main>">`
   inside the page's `<main>`, then `real-a11y tree <url>`,
   `real-a11y audit <url> -f json` and `real-a11y tree <url> --redact-input`
   - **9b** — serve the payment frame from a second site instead (the page on
     `127.0.0.1`, the frame from `localhost`) and make its button
     `<button onclick="this.textContent='Paid'">Pay now</button>`, then, with `real-a11y install`'s Chrome, `real-a11y tree <url>`
     and `real-a11y click <url> --role button --name "Pay now"`

## Expected

- **1** — the tree reaches the video's play / scrubber / mute controls, which live in
  UA shadow DOM and the old in-page walk could not see. Roles read in Chromium's
  vocabulary, which differs from the ARIA spelling in places — expected, not a bug
- **2** — **every** finding carries a `locator`. None is `(none)`
- **2, cont.** — the locators are the queryable, DOM-shaped ones:
  `#go`, `body > main > img`, `#panel > div > img`, `…img:nth-of-type(1)` / `(2)`
- **shadow root** — located from its host: the host's locator, then ` >>> `, then
  the path inside the root (`#host >>> button:nth-of-type(2)` for a host with
  `id="host"`). Never the bare `button:nth-of-type(2)`, which reads as a path from
  the document and can match another element, and never
  `#document-fragment > button`. No locator contains `#document`
- **3** — nothing to run. Kept as a step so the loss is visible rather than quietly
  dropped: cross-producer locator agreement was this row's original headline
  assertion, and step 8's parity harness is now its only home
- **5** — `[focused]` marks the focused node. The tree sets `focusedId`; without it
  a focus action reports a bare `a11y.states.focused` flip instead of a focus move
- **6** — the text field prints its sentinel as its **value**, never its name:
  `textbox "<label>" = "<sentinel>"`. The password field prints
  `textbox "Password" = "[redacted]"` — the password sentinel, and any `•` bullets
  (which would give away its length), appear **nowhere**. With `--redact-input`
  neither field prints a value (no ` = ` at all). Before cli 0.1.0-beta.7 the tree
  withheld every value, so both fields printed bare
- **6b** — by default the editor's content is page content: the paragraph, link
  and heading read their sentinel text, and `textbox "Message" = "…"` holds it. With
  `--redact-input` (all three commands) the editor sentinel appears **nowhere**,
  while the structure survives: `textbox "Message"` keeps its label; inside it a
  bare `paragraph`, `link "[redacted]"`, `heading "[redacted]" (level 3)`, and
  `link "Mention Alice"` (a markup name, kept). `audit` does **not** report the
  withheld link as `no-unlabeled-interactive` — it is named, just not shown. cli
  0.1.0-beta.6 printed the editor text as those nodes' names and had no strict
  mode. The `Send` button, named by the editor's paragraph, prints
  `button "[redacted]"` in `tree` and in `tabs` alike — `tabs` is the in-page
  walk, so this is where a strict mode that reached only Chromium's tree would
  show. Without `--redact-input`, `tabs` prints it with the paragraph's sentinel
  text. cli 0.1.0-beta.12 printed that in `tabs --redact-input` too, which is the
  old behaviour, not a fail. (Labelled by the composer itself, the button would
  read the composer's text in `tabs`, as Chromium does: a referenced text field
  lends its value before its `aria-label`. That name is `"[redacted]"` with
  `--redact-input` too. cli 0.1.0-beta.12 read `Message`, the composer's
  `aria-label`, which is the old behaviour.)
- **6c** — a disabled field with `role="none"` has no node of its own in
  Chromium's tree, and still nothing around it is named after what it holds: the
  cell prints `cell "[redacted]"` and the card sentinel appears
  **nowhere**; the month input's parts print `spinbutton "Month" = "[redacted]"`
  and `spinbutton "Year" = "[redacted]"`, and bare with `--redact-input`; the
  region it labels prints `region "[redacted]"` in both. cli 0.1.0-beta.8
  printed the cell as `LayoutTableCell "<card sentinel>"`, the parts as
  `= "April"` and `= "2030"`, and the region as `region "April 2030"`, which is
  the old behaviour, not a fail. Against cli 0.1.0-beta.15 or earlier the cell
  prints as `LayoutTableCell`, Chromium's token for a cell of a table it takes
  for layout: the same check, under the old role
- **6d** — a field in its own `aria-labelledby` is named after its own value by
  Chromium (`"Card <card sentinel>"`), and so is a month input named through an
  `aria-labelledby` around it (`"Expiry April 2030 …"`). Both print
  `"[redacted]"` as their name, in both modes, and the card sentinel, the
  month's name and `2030` appear **nowhere**. cli 0.1.0-beta.12 printed
  `textbox "Card <card sentinel>"` and the month's parts in its name, which is
  the old behaviour, not a fail
- **6e** — the sensitive combobox's popup prints `option "01"` and
  `option "03"` with no `{selected}` on either, and the combobox reads
  `combobox "[redacted]" {expanded, haspopup=listbox}`: Chromium names it
  `"Expiry month 03"`, reading the listbox's chosen option in through the
  label. The ordinary one prints `option "03" {selected}` and
  `combobox "Color 03"`. `"Expiry month 03"` appears **nowhere**
- **6f** — the sensitive combobox's menu prints `menuitemradio "01/30"` and
  `menuitemradio "03/31"` with no block on either. The ordinary one prints
  `menuitemradio "01/30" {checked=false}` and `menuitemradio "03/31" {checked}`
- **4** — locators on every entry. Native `list_elements` used to carry none, and
  three docs stated that as intended; both were fixed together
- **7** — a scoped audit: the report starts with `Root: main` and holds only
  the findings inside `<main>`, each with the locator the whole-page audit
  gives it. The read is the same whole-document read, cut at the element
  (R56 walks the rest)
- **8** — the parity harness passes its overlap **floor** (0.80) and logs the
  watermark — 88.7% at time of writing. It is a floor, not equality: the two
  producers are never byte-identical
- **9** — the frame's document sits under its row, one level deeper:
  `html-iframe "Payment"` > `main` > `heading "Pay" (level 1)`,
  `textbox "Card" = "[redacted]"` and a bare `button`. The card sentinel appears
  **nowhere**, and with `--redact-input` the textbox prints no value. `audit`
  reports `no-unlabeled-interactive` for the frame's button, located as
  `<the iframe's locator> >>> body > main > button`, and **no** second `<h1>` or
  second `<main>`: a frame is a document of its own. cli 0.1.0-beta.13 printed
  `Iframe "Payment"` with nothing under it and found nothing inside, which is the
  old behaviour, not a fail. Against cli 0.1.0-beta.15 or earlier the row prints
  as `Iframe "Payment"`, Chromium's own token: the same check, under the old
  role. (A `srcdoc` frame runs in the page's process in every Chrome.)
- **9b** — under site isolation the cross-site frame runs in a process of its
  own, and reads the same: its card field `[redacted]`, and `button "Pay now"`
  under its row. `click` exits `0` and prints exactly one change,
  `~ button "Paid": a11y.name "Pay now" → "Paid"`. Backend ids restart in every
  process, so a click sent over the page's session would land on some other
  element and print something else, or nothing. cli
  0.1.0-beta.13 printed that frame's row with nothing under it, and `click` found
  no such button, which is the old behaviour, not a fail.

## Why this exists

Replaces the old _"producer parity — get_native_tree + compare_producers"_ row, which
named a tool that never existed and one the native-only migration deleted.

This row has now been wrong about the producer surface **twice**, in the same
direction: it referred to `get_native_tree`, which was never real, and then to
`--producer native`, which stopped being real at #258 while the row went on
prescribing it. Both are flag- and tool-level rot inside prose, which the coverage
gate cannot see — it works at command and tool granularity. Worth knowing about the
limit of the mechanical checks: they prove a scenario names a real _capability_, not
that every invocation inside it still parses.

Both behaviours checked here are recent repairs, and both failed silently rather
than loudly:

- **Locators.** Native findings previously carried **none at all** — `audit` is
  documented as rule · severity · locator, and native delivered two of three. Real
  defects with no address.
- **`focusedId`.** The native tree knew where focus was (per-node `focused`) and had
  no way to say so, because every consumer reads the tree-level pointer.

Steps 6 and 6b guard the field-value policy (ADR-0001), which has a privacy
cost either way it fails. A field's value is what a screen reader announces, so
the tree shows it — but a password must read `[redacted]` and never Chromium's
masking bullets, whose count is the password's length. And what sits in a
rich-text editor is its value too: Chromium reports it as the host's AX `value`
*and* names the nodes inside the editor from it, so `--redact-input` has to close
both paths or the strict mode leaks through names. A test with a plain `<input>`
can never see the second path: it needs content-named nodes under an editable
host. Step 6c is the policy for a field Chromium keeps no node for: the policy
keyed on the field's node, so a cell named from the card field inside it went
unredacted until what stands in for the field was classified as the field.
Step 6d is the field's own name: the rule assumed a field is never named after
its own value. Chromium does name it so when the field is in its own
`aria-labelledby`, and reads a date input's parts through an `aria-labelledby`
around it; a `<label>`, an `aria-label`, or an `aria-labelledby` around a text
field leaves the value out.

Step 6e is a sensitive field's popup. An ARIA combobox's listbox is not its
descendant, so a rule keyed on the field and what sits inside it never reached
it: the field read `[redacted]` while its popup's `option "03" {selected}`, once
tree text printed a states block, said what it held, and a label around both
named the field after it. The relation is Chromium's own (`controls`, or
`owns`, which it leaves unreparented under an `<input>`), so the check needs
Chromium, not a stub. Step 6f is the same popup marked another way: a menu
says its choice with `checked`, and so can an option, a radio or a pressed
day button, all of which the states block prints too.

Step 9 guards frames. The native read once asked Chromium for the top frame's
document only, so every `Iframe` row came back empty: an embedded payment form
was never printed or audited, and nothing said it had been skipped, while a
screen reader reads it inside the frame. A frame's fields need the same value
policy as the page's, and its own `<h1>` / `<main>` must not count against the
page's.

Parity itself is now a standing automated gate, so this row checks the things that
gate can't see.

## Notes

Replaces the old "producer parity — get_native_tree + compare_producers" row, which
named a tool that never existed (`get_native_tree`) and one the native-only migration
deleted (`compare_producers`). Parity itself is now covered automatically by
`packages/browser/e2e/native-parity.e2e.test.ts`, which asserts an overlap FLOOR
(0.80) and logs the watermark — 88.7% at time of writing. Locators and `focusedId`
are recent fixes: before them a native audit reported real defects with no address,
and `focus` diffed to a bare state flip.
