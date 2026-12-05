---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
---

A `<label>` now names a `<button>` in the DOM-produced tree, ahead of the button's content and `title`, as HTML-AAM specifies and Chromium does. `<label for="size">Size</label><button id="size" role="combobox">Medium</button>` was an unnamed combobox, and is now `combobox "Size"`; `<label for="t">Tone</label><button id="t">Warm</button>` is `button "Tone"`, not `button "Warm"`. A label with no `for` names only its first labelable descendant, so a button beside the field it names keeps its own content. This reaches `testing`'s DOM snapshots, the `inspector`, `react` and `storybook-addon` panels, the CLI's `tabs` and the MCP's `get_tab_order`. Trees read from Chromium (the CLI's `tree` and `audit`, the MCP's other tools) already named these buttons and do not change.
