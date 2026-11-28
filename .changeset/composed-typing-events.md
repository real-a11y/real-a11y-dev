---
"@real-a11y-dev/testing": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

Typing now sends its `input` and `beforeinput` events composed, as a browser does, so a listener on the document hears typing into a field inside a shadow root. `change` stays uncomposed, as it is natively.

In `@real-a11y-dev/testing`, `dispatch(node, "type", …)` and `flow().type()` into a field inside an open shadow root now print a `type` line in a `recordTimeline(…, { interactions: true })` timeline without focus having been in that root first, and the step settles one debounce after the typing instead of waiting out `waitTimeout`. In `@real-a11y-dev/cli` and `@real-a11y-dev/mcp`, typing into a field inside a shadow root reaches the page's document-level `input` and `beforeinput` listeners, as a person's typing does. A document-level `beforeinput` listener that cancels the event now stops the text being written into a contenteditable inside a shadow root, as it would for a person's typing.
