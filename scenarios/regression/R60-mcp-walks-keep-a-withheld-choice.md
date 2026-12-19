---
id: R60
suite: regression
scenario: "MCP — `get_tab_order` and `start_timeline` refuse a `rootSelector` or `exclude` that singles out an option of a withheld field, and print neither its place nor a raw control character"
area: MCP
type: Automated
priority: P1
status: Active
validFrom: "mcp ≥ 0.1.0-beta.17. On 0.1.0-beta.16 and older the two tools take any root, so steps 2, 3, 5 and 9 answer with a tab order or a recording, step 7 prints the character raw, and step 8 gives the stop its `posinset`: the old behaviour, not a fail. The check is `core`'s, which is PRIVATE and bundled into the server, so assert against the built bin over stdio."
validUntil: ""
expected: "with the same page opened once with one option chosen and once with another, get_tab_order and start_timeline answer alike for every rootSelector, and get_tab_order for every exclude; a walk that holds part of a withheld choice and not all of it is a tool error naming the selector, before anything is listed or recorded; a recording whose root comes to hold part of one while it runs is dropped by stop_timeline, as a tool error; the popup's own element, anything around it and the rest of the page are walked as before; REAL_A11Y_REDACT_INPUT=1 extends that to every listbox; a stop whose name is withheld has no properties, its place in the list included; a control or bidi character in a name is escaped in get_tab_order as in the tree"
covers:
  - mcp.tools.get_tab_order.params.rootSelector
  - mcp.tools.get_tab_order.params.exclude
  - mcp.tools.start_timeline.params.rootSelector
  - mcp.tools.get_tab_order
  - mcp.tools.stop_timeline.params.events
  - mcp.tools.stop_timeline
notion: ""
---

## Steps

Serve this page as `/two`, and as `/three` with `tabindex="0"` on `#o3` and
`tabindex="-1"` on `#o2`. Start the built server
(`node packages/mcp/dist/index.js`) and drive it over stdio:

```html
<!doctype html>
<html lang="en">
  <title>Pay</title>
  <main>
    <h1>Pay</h1>
    <input autocomplete="cc-exp-month" role="combobox" aria-label="Month"
      aria-expanded="true" aria-controls="lb" />
    <ul id="lb" role="listbox" aria-label="Months">
      <li id="o1" role="option" aria-posinset="1" tabindex="-1">January</li>
      <li id="o2" role="option" aria-posinset="2" tabindex="0">February</li>
      <li id="o3" role="option" aria-posinset="3" tabindex="-1">March</li>
    </ul>
    <button onclick="document.querySelector('#lb [tabindex=\'0\']').focus()">
      Open months
    </button>
    <button aria-label="Pay&#27;[2J now">Pay</button>
  </main>
</html>
```

Serve an ordinary list on its own as `/sizes`. On `/two` it would be a second
open popup, and a tab order scoped beside one reads the whole page:

```html
<!doctype html>
<html lang="en">
  <title>Sizes</title>
  <ul role="listbox" aria-label="Sizes">
    <li id="s1" role="option" tabindex="0">Small</li>
    <li id="s2" role="option" tabindex="-1">Large</li>
  </ul>
</html>
```

Serve `/two` and `/three` once more as `/two-loose` and `/three-loose`, with
`role="listbox"` taken off the list and the input's `aria-controls` replaced by
`aria-activedescendant`: `o2` on the first, `o3` on the second.

Serve them a last time as `/two-late` and `/three-late`: a list linked only
once it opens. Take `aria-controls` off the input, put `hidden` on the list, and
give the "Open months" button this `onclick`:

```js
document.querySelector("input").setAttribute("aria-controls", "lb");
lb.hidden = false;
document.querySelector("#lb [tabindex='0']").focus();
```

Run steps 1 to 5 and 8 to 10 on the first page of each pair, then on the second,
and compare the answers.

1. `get_tab_order`
2. `get_tab_order` with `rootSelector` `"#o2"`, then `"#o3"`, then `"#o1 ~ li"`
3. `get_tab_order { exclude: ["#nope", "#o2"] }`
4. `get_tab_order { rootSelector: "#lb" }`, then
   `get_tab_order { exclude: ["#lb"] }`
5. `start_timeline { rootSelector: "#o2" }`, then `stop_timeline`
6. On `/sizes`: `get_tab_order { rootSelector: "#s2" }`, on the default server
   and on one started with `REAL_A11Y_REDACT_INPUT=1`
7. On `/two`: `get_semantic_tree`, beside step 1's answer
8. `start_timeline` → `click_element { role: "button", name: "Open months" }` →
   `stop_timeline { events: true }`
9. On the `-loose` pair: `get_tab_order { rootSelector: "#o2" }`, then
   `get_tab_order { exclude: ["#o3"] }`
10. On the `-late` pair: `start_timeline { rootSelector: "#o2" }` →
    `click_element { role: "button", name: "Open months" }` → `stop_timeline`,
    then the same three calls with `rootSelector: "#lb[hidden] #o2"`

## Expected

- **1 to 5 and 8 to 10** — every answer on the second page is the answer on the
  first, byte for byte (but for the page's URL in what `start_timeline` says)
- **1** — the combobox, then `option "[redacted]"`, then the two buttons
- **2** — three tool errors (`isError`), each `rootSelector "<selector>" is part
  of a choice every read withholds: where the tab stop or the focus is would say
  what was chosen. Pass an element that holds the whole field, its popup
  included, or omit rootSelector for the whole page.`
- **3** — a tool error: `exclude "#o2" leaves out part of a choice every read
  withholds: which tab stop is left would say what was chosen. Leave out the
  whole field, its popup included, or none of it.` It names `#o2`, not `#nope`
- **4** — `01. option "[redacted]"`; then the list is gone and the rest is
  numbered without a gap, under `Excluded: #lb (1 element)`
- **5** — step 2's error, and no recording: `stop_timeline` says none is running
- **6** — default server: `(nothing focusable)`, since an ordinary list's choice
  is not withheld. Strict server: step 2's error
- **7** — both name the button `Pay\u{1B}[2J now`, and neither result has a raw
  `U+001B` in it
- **8** — the focus event's `stop` has `"name": "[redacted]"` and
  `"properties": {}`: no `posinset`
- **9** — step 2's error, then step 3's
- **10** — the recording starts, since nothing links the list to the field yet.
  `stop_timeline` is a tool error and returns no line: `The recording is
  dropped: while it ran, rootSelector "#o2" came to hold part of a choice every
  read withholds, and where focus went would say what was chosen. Record an
  element that holds the whole field, its popup included, or omit rootSelector
  for the whole page.` The second recording answers the same, with its own
  selector in the message

## Why this exists

A read that withholds a choice is only as good as the calls around it. The tab
order prints `option "[redacted]"` for a card's expiry month, but until mcp
0.1.0-beta.17 an agent could ask for the tab order of one option at a time: the
one with a stop in it is the month, since a list's one tab stop is its chosen
option. Nothing in that selector is about state, so the
[selector grammar](R57-mcp-root-selector-scopes-the-native-reads.md) can't
refuse it, and leaving one option out with `exclude` asks the same question.

Comparing two pages is the point of the steps. An error that came back only for
the chosen option would answer the question it refuses, which is what step 9
asks: where only the active option links a field to its list, a check that
started from that option would refuse it and no other. Step 8 is the same stop
with no selector at all: the third of twelve months is March.

Step 10 is the question asked later. Many comboboxes name their list only
while it is open, so a recording that began inside one option of a closed list
passed the check, and then saw focus arrive, or not, when the list opened. The
root is asked about again after each act tool and when the recording stops.
The element is asked, not the selector a second time: `#lb[hidden] #o2` names
that option only while the list is closed, so asking the selector again found
nothing to refuse and the recording was read.

Step 7 is the same walk's other difference from the tree: its text came back as
the page wrote it, so an accessible name could carry a terminal escape to
whatever printed the result.
