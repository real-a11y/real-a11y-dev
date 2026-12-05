---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
---

The live tree behind the `inspector`, `react` and `storybook-addon` panels now refreshes the names a control lends when a separate `<label for>` that names it is added or removed. `<h2>Upload <button id="c">File</button></h2>` showed `heading "Upload Resume"` after `<label for="c">Resume</label>` was removed from another container, until the next full extraction; it now reads `heading "Upload File"` straight away, as a fresh extraction does. The same holds for a file input and for every control that lends its name or value. Editing the text of an existing label already refreshed them. `cli`, `mcp` and `testing` bundle the same core but take no live tree, so their output doesn't change.
