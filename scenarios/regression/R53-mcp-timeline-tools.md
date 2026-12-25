---
id: R53
suite: regression
scenario: "MCP timeline — each act tool returns the timeline it caused; `start_timeline` / `stop_timeline` record across calls, kept across a navigation"
area: MCP
type: Automated
priority: P1
status: Active
validFrom: "mcp ≥ 0.1.0-beta.15"
validUntil: ""
expected: "click_element / focus_element / type_text keep their first line and append a delimited Timeline section, leaving out where focus started; a click_element timeline starts with the click the page received (mcp ≥ 0.1.0-beta.16), preceded from mcp 0.1.0-beta.18 by the click's own focus line when its target wasn't focused yet; a focus drop reads `focus     (none)`; stop_timeline lists a flow's clicks, focus moves and announcements in order, which diff_tree misses; type_text's typed text reads [REDACTED] in every timeline, a click or type line's target included; a navigation keeps the lines before it and ends with the navigation note, its URL redacted; events=true adds the events as JSON"
twin: D13
covers:
  - mcp.tools.start_timeline
  - mcp.tools.stop_timeline
  - mcp.tools.click_element
  - mcp.tools.focus_element
  - mcp.tools.type_text
notion: "https://app.notion.com/p/4241c354b0b58159affec8470408528f"
---

## Steps

```bash
pnpm build
pnpm --filter @real-a11y-dev/mcp test:e2e -- e2e/timeline
pnpm --filter @real-a11y-dev/mcp test -- src/timeline-tools
pnpm --filter @real-a11y-dev/mcp test -- src/selector-grammar
```

## Expected

Every case passes. `e2e/timeline.e2e.test.ts` drives the tools through an MCP client against a
real Chromium:

- `click_element` after `focus_element` on a button that removes its own row returns
  `click     button "Delete draft"`, `focus     (none)` then `announce  status "Deleting…"`,
  after `Clicked button "Delete draft".` (no `click` line before mcp 0.1.0-beta.16, which
  recorded no clicks, keys or typing). The button already has focus, so from mcp
  0.1.0-beta.18, where a click focuses its target first, the lines are the same
- `start_timeline` → `click_element` → `stop_timeline` returns the click, the drop, both
  statuses and `focus     button "New draft"` in order, while `diff_tree` holds neither the
  drop nor "Deleting…"
- `type_text` into a field a live region reads back returns `Checking [REDACTED]`
- a click that navigates ends a recording with the navigation note and `"end": "navigated"`,
  the `token` in its URL redacted, its `click` line kept before the note
- the unit test masks what `type_text` typed in the target a `click` or `type` line names
- from mcp ≥ 0.1.0-beta.17, `start_timeline { rootSelector: "input:checked" }` is a tool
  error naming `:checked`, and nothing is recorded: a recording inside an element named by
  its state would say what the state is (R57 step 17). Earlier releases record inside
  whatever matches

## Why this exists

The act tools' results grew a section, and two tools are new. The e2e is the only check that
the in-page recorder, the CDP binding and the tool wiring agree in a real browser, and the
unit tests pin the result text (first line unchanged, the mask, the notes) byte for byte.
