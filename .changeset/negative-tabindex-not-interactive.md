---
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

An element that only `tabindex="-1"` makes focusable is now focusable, not interactive, in the DOM producer's tree. A page moves focus to such an element by script (an error alert, a status message, a section heading), and it isn't a control: it was getting a `click` action and `interaction.isInteractive: true`, so the inspector, the React panel and the Storybook addon showed it with an `interactive` badge and a Click button that did nothing. It now has `actions: []`, `isInteractive: false` and `isFocusable: true`, which is what Chromium exposes for it, and the a11y view still keeps it, including an unnamed `<div tabindex="-1">`, since an element that can hold focus needs a node of its own.

- A `tabindex` with no integer in it (`tabindex="abc"`, `tabindex=""`) is ignored as HTML ignores it, so it no longer gives a `click` either.
- Unchanged: a `tabindex="0"` custom control keeps its `click`, and so does an element with an `onclick` attribute, and a widget a click operates at any tabindex, by the role the tree shows: a roving `role="menuitem"` or `role="link"`, or a `<td>`, `<th>` or `<tr>` in a `role="grid"` table. A plain table's `<th tabindex="-1">` or `<tr tabindex="-1">` is a header or a row, not a control, so it gets no `click`. The tab sequence is unchanged.
- `testing`'s `dispatch(node)` with no action picks the node's primary action, so on such an element it now returns "Node has no dispatchable action" instead of clicking. A role-less `<div tabindex="-1">` whose click handler comes from `addEventListener` or a framework prop is the case to watch: pass the action, `dispatch(node, "click")`, which still clicks it.
- Saved trees that record `interaction` (a `dom`-view `ExtractionResult`, the snapshot report's records) change on those nodes only. Text snapshots don't print `interaction`, so they don't churn.
- The snapshot report's records keep a sensitive field's options from saying which one is the tab stop. Where the tree marks every option, as in a list box or a date grid, an option's record now leaves out its `click` as well as its focus (and is `isInteractive: false` unless another action remains), so the stop's `tabindex="0"` click can't single it out from its `tabindex="-1"` peers. This applies to every option there, a `role="option"` included.
- `cli` and `mcp` read the native tree, which has no `interaction` facet, so their output doesn't change; `cli`'s `tabs` reads the DOM producer's tab sequence, which never held these nodes. They bundle the changed code, hence the entry.
