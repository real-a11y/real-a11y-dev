---
id: R49
suite: regression
scenario: "Testing pkg — `recordTimeline` records focus moves and live-region announcements in the order the page made them"
area: Testing
type: Automated
priority: P1
status: Active
validFrom: "testing ≥ 0.1.0-beta.25. The live-region text it prints comes from `pageText` in `core`, which is PRIVATE and bundled, so assert against the published package only."
validUntil: ""
expected: "a delete that drops focus reads focus / announce / focus (none) / announce / focus, in order; a status set and cleared in one block prints nothing; the same text again prints nothing until the region empties; `{ announcements: false }` and `{ focus: false }` each print one half; all three kinds off throws; the main entry imports in plain Node; a Tab, a click and typing print press / click / type lines in order, by default from testing 0.1.0-beta.26 and only with `{ interactions: true }` before it, `{ interactions: false }` prints none, and nothing typed reaches a line; a status inserted holding its text prints `{inserted}`, one written into a region already there and an inserted `alert` don't; from testing 0.1.0-beta.27 a status shown from `hidden` holding its text prints `{revealed}`, one shown empty and written later doesn't; `stopAllTimelines()` stops two running recorders, returns 2 then 0, and each keeps what it heard before it"
covers:
  - packages.@real-a11y-dev/testing
notion: ""
---

## Steps

From the packed tarball in a scratch Vitest project (`environment: "jsdom"`,
`registerA11yMatchers(expect)` in a setup file), mount:

```html
<main>
  <p role="status" id="s"></p>
  <ul><li>Draft <button id="d">Delete draft</button></li></ul>
  <button id="n">New draft</button>
</main>
```

`tick` is `() => new Promise((r) => setTimeout(r, 0))`.

1. Focus `#d`, then `const timeline = recordTimeline(main)`. Set `#s` to
   `"Deleting…"`, `await tick()`. Remove `#d`'s `<li>` and set `#s` to `""`,
   `await tick()`. Set `#s` to `"Draft deleted."` and focus `#n`.
   `expect(timeline.stop()).toMatchInlineSnapshot()`
2. A fresh recorder: set `#s` to `"Saving…"` then `""` in one synchronous block,
   `await tick()`, stop
3. A fresh recorder: set `#s` to `"Saved."`, tick, set it to `"Saved."` again,
   tick, set it to `""`, tick, set it to `"Saved."`, tick, stop
4. Step 1 again with `{ announcements: false }`, then with `{ focus: false }`
5. `recordTimeline(main, { focus: false, announcements: false, interactions: false })`.
   Before testing 0.1.0-beta.26, `{ focus: false, announcements: false }`
6. In a plain Node script (no jsdom), `import { recordTimeline } from
   "@real-a11y-dev/testing"`, then `require` it under CJS
7. Add `<label>Password <input type="password" id="pw"></label>` to `main`
   and give `#n` a click listener that sets `#s` to `"Saved."`. Focus `#d`,
   then `const timeline = recordTimeline(main, { interactions: true })`.
   Dispatch a `keydown` for `Tab` on `#d` and focus `#n`, `await tick()`.
   `fireEvent.click(#n)`, `await tick()`. Focus `#pw`, and for each
   character of `"hunter2"` dispatch a `keydown` with it as the key, append
   it to the value and dispatch an `input` with it as `data`, with an
   `await tick()` after each. Stop. Then run step 7's actions again from a
   fresh mount, recording with no options, and again with
   `{ interactions: false }` (testing ≥ 0.1.0-beta.26)
8. A fresh mount of an empty `<main>`, `await tick()`, then
   `const timeline = recordTimeline(main)`. Insert
   `<p role="status" id="s2">Saved.</p>` into `main`, `await tick()`. Set
   `#s2` to `"Synced."`, `await tick()`. Insert
   `<p role="alert">Session expired.</p>`, `await tick()`. Insert
   `<div aria-live="polite">3 results</div>`, `await tick()`. Stop
9. (testing ≥ 0.1.0-beta.26) A fresh mount. Call `stopAllTimelines()` once
   to stop anything an earlier step left running. Start `const a =
   recordTimeline(main)` and `const b = recordTimeline(main, {
   announcements: false })`. Focus `#d`, `await tick()`. Call
   `stopAllTimelines()`, then call it again. Focus `#n`, set `#s` to
   `"Saved."`, `await tick()`. Then `a.stop()` and `b.stop()`
10. (testing ≥ 0.1.0-beta.27) A fresh mount of `<main><p role="status"
    id="h" hidden></p><p role="status" id="v" hidden></p></main>`,
    `await tick()`, then `const timeline = recordTimeline(main)`. Set `#h`
    to `"Saved."` and `#h.hidden = false` in one block, `await tick()`. Set
    `#v.hidden = false`, `await tick()`, then `#v` to `"Synced."`,
    `await tick()`. Stop

## Expected

- **1** — exactly, in this order:
  ```
  focus     button "Delete draft"
  announce  status "Deleting…"
  focus     (none)
  announce  status "Draft deleted."
  focus     button "New draft"
  ```
  `focus     (none)` is the drop to `<body>` when the focused button was removed,
  which jsdom fires no event for
- **2** — `(nothing recorded)`: text set and cleared in one synchronous run
  never rendered, so it is never announced. (Separated by an `await`, even of a
  resolved promise, the two writes are read apart and the first prints; the
  docs say so.)
- **3** — two `announce  status "Saved."` lines, not three
- **4** — the three `focus` lines alone, then the two `announce` lines alone
- **5** — throws a `TypeError` saying it records nothing
- **6** — both import without touching a DOM global; `recordTimeline` is a function
- **7** — exactly, in this order, and `hunter2` (or any one of its
  characters as a key) nowhere in it:
  ```
  focus     button "Delete draft"
  press     Tab
  focus     button "New draft"
  click     button "New draft"
  announce  status "Saved."
  focus     textbox "Password"
  type      textbox "Password"
  ```
  One `type` line for seven keystrokes, and no `press` line for any of them.
  Run again with no options, the same seven lines (testing ≥ 0.1.0-beta.26:
  interactions are on by default). With `{ interactions: false }`, and with no
  options before testing 0.1.0-beta.26, only:
  ```
  focus     button "Delete draft"
  focus     button "New draft"
  announce  status "Saved."
  focus     textbox "Password"
  ```
- **8** — exactly:
  ```
  announce  status "Saved." {inserted}
  announce  status "Synced."
  announce  alert "Session expired."
  announce  generic "3 results" {live=polite, inserted}
  ```
  The flag marks only the region's arrival: the second message is a change
  to a region already there. An `alert`, announced on arrival, prints no
  flag. A release before the flag prints the same four lines with no
  `{inserted}` anywhere
- **9** — after the clearing call, the next `stopAllTimelines()` returns
  `2`, and the one after it `0`. Both
  `a.stop()` and `b.stop()` print only `focus     button "Delete draft"`:
  nothing after the call is recorded, and what came before it is kept. A
  release before `stopAllTimelines` has no such export
- **10** — exactly:
  ```
  announce  status "Saved." {revealed}
  announce  status "Synced."
  ```
  The first region was out of the accessibility tree and came into view
  holding its message; the second was shown empty and written into a step
  later, an ordinary change. Before testing 0.1.0-beta.27, the first line
  prints with no `{revealed}`

## Why this exists

A diff sees the page at two moments, so a focus drop or a status that comes and
goes between them passes every other snapshot. This is the one helper that sees
the sequence, and the sequence is the whole claim it makes: an order that comes
out wrong is a wrong answer, not a cosmetic one.

Step 7 exists because a `type` line sits one property read away from the
text it must never print (ADR-0001), and it does so on by default, in every
timeline anyone records. It also pins `{ interactions: false }`, the way back
to what a timeline committed before the default changed reads.

Step 8 exists because most screen readers don't announce a region that
enters the page already holding its text: without the flag, a committed
timeline shows a message nobody may hear, the false positive the timeline
exists to catch.

Step 10 exists for the same reason, from the other side: a status hidden
while empty (`.message:empty { display: none }`, a `hidden` the script
removes) enters the tree already holding its message just as an inserted
one does, and printed as an ordinary announcement until the `{revealed}`
flag.

Step 9 exists because a test that throws before its own `stop()` leaves a
recorder listening to the document, reading the tree on every later focus
move, and `stopAllTimelines()` in an `afterEach` is the documented way out.
It has to reach every recorder, including one the package's other build
started, and must not throw away what a stopped recorder already heard.

Step 6 exists because the first build of this feature read a DOM prototype at
module scope, which made the whole main entry throw on import in plain Node,
for every caller, not only the ones that record a timeline. The surface
extractor caught it; nothing in the jsdom suites could.
