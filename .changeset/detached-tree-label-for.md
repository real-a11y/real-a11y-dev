---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
---

A `<label for>` now names its control in a DOM-produced tree of an element that isn't in the document, such as a fixture a test builds and snapshots without appending it. `<label for="size">Size</label><input id="size">` inside a detached `<div>` was an unnamed `textbox`, and is now `textbox "Size"`; the same goes for a button, select or any other labelable control. The lookup also no longer reaches into the page: a detached `<button id="size">` took its name from an unrelated `<label for="size">` in the document, and now keeps its own. Trees of attached elements, and Chromium's trees (the CLI's `tree` and `audit`, the MCP's tools), don't change. `cli` and `mcp` bundle the same core, but only ever walk attached pages, so their output doesn't change.
