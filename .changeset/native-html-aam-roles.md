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
- **Still raw:** `DateTime` (Chromium's role for `datetime-local`, `month` and `week` inputs) and Chromium's other own tokens print as before.
- **`inspector`, `react`, `storybook-addon`:** they re-release the bundled engine; their output is unchanged, since they build the DOM tree only.
