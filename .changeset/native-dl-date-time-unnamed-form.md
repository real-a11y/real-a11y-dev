---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

The native tree (Chromium's own, read over CDP) now prints a `<dl>` as `list`, a date input as `html-input-date` and a time input as `html-input-time`, the roles the DOM tree prints for them (HTML-AAM's mapping and computed roles), where it printed Chromium's own `DescriptionList`, `Date` and `InputTime`. It also leaves out a `<form>` with no accessible name, which HTML-AAM says is not exposed as a landmark, as the DOM tree does: its fields sit under the nearest ancestor. A named form is still `form "…"`.

This changes `real-a11y tree`, `list` and `audit` in `cli`, the `mcp` tree and act tools, and `@real-a11y-dev/testing/playwright` with `{ tree: "native" }`. Update a committed native snapshot, or an act target, written with `DescriptionList`, `Date`, `InputTime` or an unnamed `form`. A native date or time input now also counts as a form field for `list form` and the unlabeled-control check, as it already did in a DOM tree, and an unnamed form no longer counts as a landmark. A color, month, week or `datetime-local` input still prints Chromium's `ColorWell` or `DateTime`.

`inspector`, `react` and `storybook-addon` bundle the same engine but build only the DOM tree, so their output does not change.
