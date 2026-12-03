---
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

An ARIA `role="combobox"` that cannot take focus (no `tabindex`, not editable, not an `<input>`) no longer reads its text as a value, and no longer lends that text to the name around it. `<h2>Sort by <div role="combobox">Date</div></h2>` is now `heading "Sort by"`, as Chromium and the native tree report it, instead of `heading "Sort by Date"`. Give the combobox `tabindex="0"` or `"-1"` and it reads "Date" again. A non-focusable `listbox` or `textbox` still lends its choice or text, and an `aria-labelledby` that points straight at the combobox still reads its text. DOM-producer trees, `tabs` output and saved snapshots of such markup will churn.
