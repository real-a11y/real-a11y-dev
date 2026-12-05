---
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

The DOM producer now records the ARIA properties Chromium never sends over CDP, so a jsdom test, a panel and an injected page bundle see what a screen reader announces. `a11y.properties` gains, on the roles ARIA 1.2 lists for each:

- `posinset` and `setsize` (`aria-posinset`, `aria-setsize`), authored integers only; a `setsize` of `-1` (unknown) is kept.
- `sort` (`ascending`, `descending` or `other`) on a column or row header. `none` and unknown tokens give nothing.
- `colindex`, `colcount`, `colspan`, `rowindex`, `rowcount` and `rowspan`, authored integers on the table and grid roles that support them.
- `placeholder` on a text field or number input: the HTML `placeholder` when it is not empty, else `aria-placeholder`.

```ts
// <div role="treeitem" aria-posinset="3" aria-setsize="5">
node.a11y.properties; // { posinset: "3", setsize: "5", level: "1" }
```

A non-integer value, or a key on a role that doesn't support it, gives no property. A live tree refreshes when one of these attributes changes in place. The native tree is unchanged: it has none of these keys. Tree text doesn't print them, so snapshots of tree text don't change, but `a11y.properties` and `diffTrees` output now include the new keys, so a saved properties dump or diff for a page that uses them will churn.
