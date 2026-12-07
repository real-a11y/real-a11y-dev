---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
---

`aria-labelledby`, `aria-describedby`, `aria-owns`, `aria-controls`, `aria-activedescendant` and `popovertarget` now resolve inside a DOM-produced tree of an element that isn't in the document, such as a fixture a test builds and snapshots without appending it, the way `<label for>` already does. Inside a detached `<div>`, `<span id="lbl">Size</span><input aria-labelledby="lbl">` was an unnamed `textbox` and is now `textbox "Size"`; `aria-describedby` now gives the description, a `<form aria-labelledby>` is now a `form` rather than `generic`, and an `aria-owns` owner now gives a tree item its level. (`<input list>` is unchanged: a detached input still finds no `<datalist>`, as in Chromium.) The fixture's own root counts as a target. The lookup also no longer reaches into the page: a detached control whose `aria-labelledby` matched an unrelated element in the document took that element's text, and now gets its own or none. Saved snapshots of detached trees churn exactly on those names, descriptions and roles. A sensitive field's value is still withheld wherever one of these references now reaches it. A name or description that reads an option a sensitive field's `aria-controls` names directly (not through a popup) now reads `[redacted]` in every DOM-produced tree, attached or not: it read the option's text before. The audit's `label-title-only` rule resolves `aria-labelledby` the same way, so a detached field labelled beside it is no longer flagged when its label and `title` match. Trees of attached elements, and Chromium's trees (the CLI's `tree` and `audit`, the MCP's tools), don't change. `cli` and `mcp` bundle the same core, but only ever walk attached pages, so their output doesn't change.
