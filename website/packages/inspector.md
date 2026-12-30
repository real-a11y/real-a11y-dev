---
title: "@real-a11y-dev/inspector — framework-agnostic a11y panel"
description: Drop-in accessibility tree panel for any web app. Shadow-DOM isolated, mounts into any container, supports inline and floating modes.
---

# @real-a11y-dev/inspector

> **TL;DR** — A drop-in, framework-agnostic tree-inspector panel. Call `createInspector({ root, container })` and you get an interactive A11y / DOM / TAB view rendered into any DOM node, CSS-isolated via Shadow DOM. Reach for this in **vanilla / non-React projects**, or when you want the panel without framework coupling.

Framework-agnostic interactive accessibility tree panel. Mounts into any container element, isolated via Shadow DOM by default.

## Install

```sh
npm install -D @real-a11y-dev/inspector
```

**Peer dependencies:** none (Preact is bundled).

::: tip Install as a dev dependency
`@real-a11y-dev/inspector` is a developer audit panel (~46 KB gzipped, Preact + tree view). Keep it in `devDependencies` and load it via a dynamic `import()` behind a build flag so it never ships to end users.

See [Keep it out of production](/guide/getting-started#keep-it-out-of-production) for the Vite / webpack / vanilla gating patterns.
:::

---

## Quick start

```ts
import { createInspector } from "@real-a11y-dev/inspector";

const inspector = createInspector({
  root: document.getElementById("app")!,
  container: document.getElementById("inspector-panel")!,
});

inspector.mount();
```

The panel renders inside a `ShadowRoot` attached to `#inspector-panel`. Your app's CSS cannot leak in; the panel's CSS cannot leak out. Toggle mode, switch view, or unmount programmatically at any time.

---

## `createInspector(config)`

Returns an `InspectorInstance`.

### Config

| Option | Type | Default | Description |
|---|---|---|---|
| `root` | `Element` | — | **Required.** The DOM subtree to observe and render. |
| `container` | `Element` | — | **Required.** The element that will host the panel. |
| `viewMode` | `"a11y" \| "dom" \| "tab"` | `"a11y"` | The view the panel starts on. After that the view is the user's pick in the toolbar or the last `setViewMode()`, whichever came later (see [`getViewMode()`](#getviewmode)). |
| `interactive` | `boolean` | `true` | Whether interactive actions (click, navigate, etc.) are dispatched. |
| `theme` | `"light" \| "dark" \| "auto"` | `"auto"` | Color theme. |
| `mount` | `"shadow" \| "light"` | `"shadow"` | `"shadow"` isolates styles via ShadowRoot. `"light"` renders directly into `container` (useful if you need to restyle). |
| `highlightOnHover` | `boolean` | `false` | Highlight the corresponding DOM element when hovering a tree node. |
| `scrollHostOnSelect` | `boolean` | `false` | Scroll the host DOM element into view when selecting a tree node. |
| `focusHostOnActivate` | `boolean` | `false` | Move focus to the host DOM element when activating a tree node action: `focus`, `increment` and `decrement` run only when this is `true`, and a `click` moves focus to its target first, as a real click does. When `false`, a `click` leaves focus on the panel. |
| `enablePicker` | `boolean` | `false` | Surface a DevTools-style "select an element in the page" picker (toolbar button + Ctrl/Cmd+Shift+C); off by default because it captures document-level clicks. A pick selects the picked element's row in the view that is showing. In the TAB view a pick inside a tab stop (an icon in a link) selects that tab stop, and a pick that is no tab stop leaves the selection alone; the panel says which in a status line. With a role filter on, a pick works the same way on its rows, and a pick with no row there clears the filter and selects the row in the tree. |
| `markChanges` | `boolean` | `true` | Mark what each update of the tree changed: new and changed rows keep a coloured edge, flash as they come and say what changed, a bar under the tree counts it and lists the rows removed, Alt+N and Alt+Shift+N go from change to change, and what a click, a key or an action of the user's changed is said to a screen reader. `false` marks nothing until the toolbar's checkpoint (⎌) is pressed, which marks everything since. |
| `defaultShowFullNames` | `boolean` | `false` | Start the tree with names in full, widening to fit the longest and scrolling sideways, instead of ending a long name in an ellipsis. Only where the panel starts: the user switches it from the toolbar's Settings (⚙), and their choice then holds for the life of the page, in every inspector on it: those open follow it at once, and it holds through `refresh()`, `setRoot()` and every later `createInspector()`. |
| `exclude` | `string[]` | — | CSS selectors for what is on the page but is not the page's: a dev overlay, a chat widget. Every match in the root's document is left out of the panel's tree with everything under it, in each view, and out of `getTree()`. An overlay the list names never widens the tree to the whole page, and a change inside one reads nothing again. The panel lists each selector over the tree with how many elements it matched (`Excluded: #dev-overlay (1 element)`); none is no error. A match inside a shadow root or a frame is not found. A string that is not a selector throws from `createInspector()`. See [Leaving part of the page out](#leaving-part-of-the-page-out). |
| `styleNonce` | `string` | — | CSP nonce applied to injected `<style>` elements. |
| `onNodeSelect` | `(node) => void` | — | Callback when a node is selected. |
| `onViewModeChange` | `(mode) => void` | — | Called when the user picks another view in the toolbar (DOM, A11Y or TAB), with that view. Not called for `setViewMode()`, nor for a press of the view already showing. Keep it to restore the user's view in a later `createInspector()`, as `viewMode`. |
| `onAction` | `(request, result) => void` | — | Callback when an action is dispatched, carrying the dispatcher's own result. Check `result.success`: a failed action reports `{ success: false, error }` (e.g. `"Element is disconnected from the document"`). Not called when nothing was dispatched — `interactive: false`, or a focus-moving action gated by `focusHostOnActivate`. |

::: tip Shadow DOM is the right default
With `mount: "shadow"`, the panel's styles live inside the ShadowRoot and cannot conflict with your app. Your app's CSS cannot accidentally override the panel's layout. Keep this default unless you have a specific reason to opt out.
:::

### What changed

The panel marks what each update of the tree changed, so opening a menu shows the button that went expanded and the menu that came, without hunting for them. What a click or a key of yours on the page brought, in the few seconds after it, stays marked together and is said to a screen reader ("3 new, 1 changed in the tree"); typing in a field isn't read out at every key, and what the page changes on its own is marked without being said. A modal that hides the rest of the page from the tree, or a menu or listbox opened the same way (as Radix's are), is marked as new, not as the page removed. The checkpoint button (⎌) pins the tree instead: everything that changes from then on stays marked until you press it again. Turn the automatic marks off with `markChanges: false`; the checkpoint still works.

::: tip Why `highlightOnHover` / `scrollHostOnSelect` / `focusHostOnActivate` default to false
The inspector renders into the same document as your app, so activating a tree row could steal focus from the panel or scroll the page underneath you. The panel itself stays fully interactive either way — selection, chip navigation, keyboard movement — what's gated is the side effect on the *real* DOM element. `highlightOnHover` is the safe one to turn on: it only paints an outline over the page. Turn on the other two when the panel is your own inspection tool, and leave them off where end users see it.
:::

### Leaving part of the page out

A dev overlay, a chat widget, a mock-response switcher: on the page, but not the page's. Name them in `exclude`, a list of CSS selectors, and every match goes from the panel's tree with everything under it, in the DOM, A11Y and TAB views and in `getTree()`:

```ts
const inspector = createInspector({
  root: document.getElementById("app")!,
  container: panel,
  exclude: ["#dev-overlay", ".chat-widget"],
});
```

The panel says what it left out over the tree, one line per selector, in the words [the command](/packages/cli) prints over a tree:

```text
Excluded: #dev-overlay (1 element)
Excluded: .chat-widget (0 elements)
```

A selector that matches nothing is no error, since an overlay is often not mounted yet. The count follows it when it mounts.

Two more things follow from the list:

- **The tree is not widened for it.** A status region or a menu in an overlay beside your root [widens the tree to the whole page](/guide/troubleshooting#my-snapshot-contains-the-whole-page-not-the-component-i-passed). One the list names never does.
- **Its changes read nothing again.** An overlay that redraws itself twice a second costs the panel nothing. The overlay mounting or leaving is still followed, and so is a change that makes an element start or stop matching a selector.
- **What the page takes from it stays current.** A name is computed from what is on the page, left out or not: a button with `aria-labelledby` pointing into the overlay is named by the overlay's text, and a heading around a left-out badge reads the badge. The panel follows changes inside such an element, and reads again only what takes its name from there.

A row's text preview, the grey text a leaf shows in the DOM view, carries nothing of what is left out. Selectors are matched in the root's document, so a match inside a shadow root or a frame is not found. A string that is not a selector throws `Invalid exclude: "##".` from `createInspector()`, and a value that is not an array of strings throws too. The list is the inspector's for as long as it lives: create another inspector for another list.

A `<dialog>` the list names still makes the page behind it inert once it is opened with `showModal()`, left out or not. The tree is empty while it is open, with the `Excluded:` lines over it.

---

## Instance API

```ts
interface InspectorInstance {
  mount(): void;
  unmount(): void;
  destroy(): void;           // alias for unmount()
  setViewMode(mode: "a11y" | "dom" | "tab"): void;
  getViewMode(): "a11y" | "dom" | "tab";
  setRoot(root: Element): void;
  refresh(): void;
  getTree(): ExtractionResult;
}
```

### `mount()`

Attaches the panel to `container` and starts observing `root` for DOM mutations.

### `unmount()` / `destroy()`

Removes the panel from `container`, stops the observer, and cleans up all event listeners. Safe to call multiple times.

### `setViewMode(mode)`

Switches the panel to the `"a11y"`, `"dom"` or `"tab"` view without remounting, whatever view the user picked before.

### `getViewMode()`

Returns the view on screen: the one the user last picked in the toolbar, or the last one passed to `setViewMode()`, whichever came later. It is the instance's view, so `refresh()`, `setRoot()` and a later `mount()` keep it, and `getTree()` extracts for it. It isn't shared: another inspector on the page starts on its own `viewMode`.

```ts
const inspector = createInspector({
  root,
  container,
  viewMode: savedView ?? "a11y",
  onViewModeChange: (mode) => (savedView = mode),
});
```

### `setRoot(root)`

Swaps the observed root element. The observer is restarted on the new root; the panel re-renders immediately.

```ts
// Narrow the panel to just the open modal
inspector.setRoot(document.querySelector("[role='dialog']")!);
```

### `refresh()`

Forces an immediate re-extraction without waiting for the next DOM mutation. Useful in tests or after programmatic DOM changes. The panel keeps its selection, open rows and checkpoint, and marks what the re-extraction finds changed.

### `getTree()`

Extracts the tree of the view on screen again and returns it as an `ExtractionResult`: the DOM view's tree in DOM, the A11Y view's tree in A11Y and in TAB (the TAB view lists its tab stops beside that tree). It works without `mount()`.

```ts
const tree = inspector.getTree();
const submit = findByRole(tree, "button", { name: /submit/i });
```

---

## Shadow DOM explained

When `mount: "shadow"` (the default), the inspector:

1. Calls `container.attachShadow({ mode: "open" })`.
2. Injects a `<style>` element with the bundled panel CSS inside the shadow root.
3. Renders the tree panel into an inner `<div>` inside the shadow root.

Your application's CSS does not pierce the shadow boundary. The panel's CSS does not leak out. If you set `styleNonce`, the same nonce is applied to the injected style element for CSP compliance.

### Opting out

```ts
createInspector({
  root, container,
  mount: "light",  // renders directly into container, no shadow root
});
```

With `mount: "light"`, a `<style id="sn-styles">` element is injected into `document.head` instead.

---

## Interaction flags

All host-side effects are opt-in:

```ts
createInspector({
  root, container,
  highlightOnHover: true,      // draw a highlight ring on the host element
  scrollHostOnSelect: true,    // scrollIntoView when a tree node is selected
  focusHostOnActivate: true,   // focus the host element when its action fires
});
```

These are off by default so that using the panel during testing never disturbs the host app's own focus or scroll state.

---

## Example: dev-tools overlay

```ts
// Floating overlay in the bottom-right corner of the screen.
const panel = document.createElement("div");
panel.style.cssText = `
  position: fixed; bottom: 0; right: 0;
  width: 380px; height: 50vh;
  z-index: 9999; border: 1px solid #ccc;
  background: white; overflow: hidden;
`;
document.body.appendChild(panel);

const inspector = createInspector({
  root: document.body,
  container: panel,
  highlightOnHover: true,
});
inspector.mount();
```

A panel appended to `<body>` is out of reach while a modal dialog is open: `showModal()` makes everything outside the `<dialog>` inert, and a modal library that sets `aria-hidden="true"` on `<body>`'s other children hides the panel from screen readers and keeps Tab out of it, though a mouse can still click it. To inspect the dialog, append `panel` to the open dialog instead, and move it back to `<body>` when the dialog closes. Moving an element keeps its shadow root and the panel's state, so the inspector needs no remount.

---

## See it running

- **Vanilla / Vite** — [`examples/vanilla/`](/examples/vanilla): mode switcher, `setRoot()` to narrow the audit to an open dialog, `refresh()` after programmatic DOM changes.

---

## Panel features

The inspector renders the same tree panel as the Chrome extension, with its search, role filters, [keyboard](/guide/chrome-extension#keyboard) and [change marks](#what-changed), and scopes with [`setRoot()`](#setroot-root). Focus sync, the scope breadcrumb and the live region log are the extension's alone.

→ [Using the panel](/guide/chrome-extension#using-the-panel)
