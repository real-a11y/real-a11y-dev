---
"@real-a11y-dev/inspector": minor
"@real-a11y-dev/react": minor
"@real-a11y-dev/storybook-addon": patch
---

The view the user picks in the panel's toolbar (DOM, A11Y or TAB) is now the inspector's view, and a host can read it and hear of it.

- **inspector:** new `getViewMode()` on the instance, and a new `onViewModeChange(mode)` config callback, called when the user picks another view in the toolbar (not for `setViewMode()`, nor for a press of the view already showing). Fixes: `refresh()`, `setRoot()` and `unmount(); mount()` no longer put the panel back on the last view `setViewMode()` set; `getTree()` extracts for the view on screen, not the last one set; and `setViewMode(mode)` with the mode it set last now switches the panel back after the user moved it.
- **react:** new `onViewModeChange` prop on `<SemanticNavigator>`. A remount the other props cause (`theme`, `mount`, …) keeps the view the user picked; a new `mode` still switches to it.
- **storybook-addon:** bundles the panel's updated `TreeView`, which takes an optional `onViewModeChange` prop. The addon wires its own view switching and doesn't pass it, so nothing it shows changes.
