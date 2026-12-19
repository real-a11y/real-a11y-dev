---
"@real-a11y-dev/inspector": minor
"@real-a11y-dev/react": minor
"@real-a11y-dev/testing": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/storybook-addon": patch
---

`exclude` leaves part of the page out of the panel: a dev overlay, a chat widget, anything on the page that is not the page's. It is a list of CSS selectors, and every match goes from the tree with everything under it, in the DOM, A11Y and TAB views:

```ts
createInspector({ root, container, exclude: ["#dev-overlay", ".chat-widget"] });
```

```tsx
<SemanticNavigator root={rootRef} floating exclude={["#dev-overlay"]} />
```

- **The panel says what it left out**, over the tree, one line per selector: `Excluded: #dev-overlay (1 element)`. A selector that matches nothing reads `(0 elements)` and is no error, since an overlay is often not mounted yet; the count follows it when it mounts.
- **The tree is not widened for it.** A status region or a menu in an overlay beside the root widens the tree to the whole page. One the list names never does.
- **Its changes read nothing again.** An overlay that redraws itself costs the panel nothing. The overlay mounting or leaving is still followed, and so is a change that makes an element start or stop matching a selector.
- **What the page takes from it stays current.** A name is computed from what is on the page, left out or not: a button with `aria-labelledby` pointing into the overlay, a heading around a left-out badge. The panel follows changes inside such an element, and reads again only what takes its name from there.
- `getTree()` leaves out the same things, and its `source.exclude` records each selector with its count.
- Selectors are matched in the root's document: a match inside a shadow root or a frame is not found. A string that is not a selector throws `Invalid exclude: "##".` from `createInspector()`, as does a value that is not an array of strings. In React that is thrown when the panel mounts.
- A `<dialog>` the list names still makes the page behind it inert once it is opened with `showModal()`: the tree is empty while it is open.
- In React the list is compared by what it holds, so `exclude={["#dev-overlay"]}` written inline does not remount the panel; a list that changes does. `useSemanticTree` and `useActiveModal` take no `exclude`.

A panel made without `exclude` shows what it showed before.

A tree read with `exclude` in the DOM view no longer carries the text of what it left out in the preview of the element around it (`dom.descendantText`). That is `getTree()` here and `extract(root, "dom", { exclude })` in `testing`; no snapshot prints it.

The lines are the tree's own, so the snapshot report shows them too, over a recorded tree that was read with `exclude`, with the count of that run: the page `testing`'s reporter writes and `real-a11y show-report` serves. `mcp` and `storybook-addon` re-release the bundled `core`; nothing they print or show changes.
