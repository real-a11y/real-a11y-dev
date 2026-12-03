---
"@real-a11y-dev/inspector": minor
"@real-a11y-dev/react": minor
"@real-a11y-dev/storybook-addon": minor
"@real-a11y-dev/testing": minor
"@real-a11y-dev/cli": minor
---

The DOM producer now reports `aria-roledescription`, `aria-haspopup`, `aria-orientation`, `aria-autocomplete`, `aria-keyshortcuts` and tree levels in `a11y.properties`, as the native producer already did.

**Breaking change:** DOM tree text and snapshots gain tokens in the `{…}` block and `(level N)`. A `<button aria-roledescription="slide">` prints `button "x" {roledescription="slide"}`, `aria-haspopup="true"` prints `haspopup=menu`, a combobox prints `haspopup=listbox`, and a treeitem or a treegrid row prints `(level N)`, from its `aria-level` or, for a treeitem, its depth in `group`s. Implicit orientation (listbox, menu, tree and scrollbar vertical; menubar, tablist, toolbar, separator and slider horizontal) is reported too. Saved snapshots will churn: regenerate them. `toMatchA11yContract` now matches `haspopup` and `roledescription` against a DOM Element instead of throwing. `cli`'s `tabs` command, which reads the DOM, prints the new tokens.
