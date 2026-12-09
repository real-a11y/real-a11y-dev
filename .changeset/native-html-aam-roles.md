---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

The native tree prints HTML-AAM's roles for a description list, a date input and a time input, and no longer keeps an unnamed `<form>` as a landmark. Chromium exposes a `<dl>` as `DescriptionList`, an `<input type="date">` as `Date`, an `<input type="time">` as `InputTime`, and a `<form>` with no accessible name as `form`. HTML-AAM maps the first three to `list`, `html-input-date` and `html-input-time`, which the DOM tree already printed, and says an unnamed form is not exposed as a landmark (§3.5.45), which the DOM tree already followed:

```
before (native)                 after (native, and the DOM tree)
DescriptionList                 list
form                            html-input-date "Day"
  Date "Day"                    html-input-time "Start"
  InputTime "Start"             button "Save"
  button "Save"
```

What this changes for you:

- **Snapshots:** a committed native snapshot (`real-a11y tree`, the MCP tree tools, `attach(page, { tree: "native" })`) that holds one of these lines needs re-recording. A named form (`<form aria-label="…">`) is unchanged.
- **Targets and queries:** a role query or act target written with `DescriptionList`, `Date` or `InputTime` now needs `list`, `html-input-date` or `html-input-time`. A `list` query now finds a `<dl>` in a native tree, and a date or time input now counts as an interactive control there, as it does in the DOM tree.
- **A focused generic keeps its line:** `treeSnapshot()` (both trees), `real-a11y tree` and the MCP tree now print the focused node even when it is a `generic`, so `[focused]` still shows where focus went. Before, a focused `<div tabindex="-1">` (or an unnamed `<form tabindex="-1">`, focused after a failed submit) was folded away with its marker. A snapshot taken while one of those holds focus gains a `generic [focused]` line; `markFocus: false` prints as before.
- **Chromium's other own tokens**, such as `DateTime` (its role for `datetime-local`, `month` and `week` inputs), take the specs' roles too, in this release's entry on the role tokens Chromium gives an element of its own.
- **`inspector`, `react`, `storybook-addon`:** they re-release the bundled engine; their output is unchanged, since they build the DOM tree only.
