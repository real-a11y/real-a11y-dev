---
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/storybook-addon": patch
---

The element picker now works in the TAB view and in the role-filter list. Both lists keep their own selected row, so a pick there used to be acknowledged and then dropped: pick mode switched off as if it had worked, and the selection stayed on the first row.

- In the TAB view, picking a tab stop selects its row and scrolls to it. Picking an element inside a tab stop, such as an icon in a link, selects that tab stop, and a status line says so: `The picked img "Home" is inside tab stop 4, link "Home".` Picking anything else leaves the selection alone and says why: `The picked heading "Orders" is not a tab stop.`
- An option whose choice is withheld (the options of a sensitive field's popup, such as a `cc-exp-month` list box) gets one answer in the TAB view whichever option it is, chosen or not: the selection stays and the status line names no option. Selecting the chosen option's row would tell which one is chosen, which the TAB view's own row withholds.
- With a role filter on, picking one of the list's rows selects it, and picking an element inside one (an icon in a link, with the link filter on) selects that row and says so. Picking anything else clears the filter and selects the element's row in the tree.
- A search that hides the picked row is cleared, so the row can be selected. The list scrolls only itself to show the row, never the page, and a pick made in a list view opens the row's ancestors in the tree, so switching back to the A11Y view shows it.
- The status line is a polite live region (`role="status"`), rendered only when `enablePicker` is on. The A11Y and DOM tree views pick as before.
- `@real-a11y-dev/react`'s `SemanticNavigator` gets this through `@real-a11y-dev/inspector`. `@real-a11y-dev/storybook-addon` bundles the same panel but never turns the picker on, so nothing it shows changes; it bundles the changed code, hence the entry.
