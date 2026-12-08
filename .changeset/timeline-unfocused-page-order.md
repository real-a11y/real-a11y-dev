---
"@real-a11y-dev/testing": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

A timeline recorded with interactions prints a click after the focus its press moved, and typing as one line, on a page that has no focus of its own. Chromium sends no focus event to a page without system focus, such as a window behind another or a tab in the background, though focus moves all the same. The recorder found such a move only once the step was over. So `userEvent.type()` printed `click`, then `focus`, then `type`. And typing straight after a `focus()` call printed a `type` line, then the focus line, then a second `type` line. The recorder now also reads where focus is at each click, key and typed character, so both print the focus line first, with the typing as one line:

```
focus     textbox "Display name"
click     textbox "Display name"
type      textbox "Display name"
```

In `storybook-addon`, this is the Semantic Timeline panel of a Storybook whose window isn't the one in front, as when a play function reruns on a save in your editor. In `testing`, it is `recordTimeline` with `{ interactions: true }` in a browser-mode runner or through the Playwright adapter, on a page without focus. jsdom sends focus events either way, so a timeline recorded there reads as before. `cli` and `mcp` re-release the bundled recorder; they record no interactions, so their output is unchanged by this release.
