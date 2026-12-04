---
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

The DOM producer now reports `autocomplete=list` for an authored `role="combobox"` on a color or range `<input>` whose `list` resolves to a `<datalist>`, as Chromium does. Saved DOM snapshots of such an input gain `autocomplete=list`. `mcp` reads Chromium's native tree, so its own output does not change; it ships the updated engine.
