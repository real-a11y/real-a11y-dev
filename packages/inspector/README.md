# @real-a11y-dev/inspector

Framework-agnostic interactive accessibility tree panel. Embed into any app with Shadow DOM isolation.

## Installation

```bash
npm install -D @real-a11y-dev/inspector
```

The panel is a development tool (~46 KB gzipped, Preact included). Keep it in `devDependencies`, and load it with a dynamic `import()` behind a development build flag, so it never ships to end users: a `createInspector()` reference left in shipped code keeps the whole renderer in the production bundle. See [Keep it out of production](https://real-a11y.dev/guide/getting-started#keep-it-out-of-production) for the Vite, webpack and vanilla gating patterns.

## Usage

```ts
import { createInspector } from "@real-a11y-dev/inspector";

const inspector = createInspector({
  root: document.getElementById("app"),        // Element to extract tree from
  container: document.getElementById("panel"),  // Where to render the tree
  viewMode: "a11y",    // "dom" | "a11y" | "tab"
  interactive: true,   // Enable click/navigate/focus actions
  theme: "auto",       // "light" | "dark" | "auto"
  onNodeSelect: (node) => {
    console.log("Selected:", node.a11y.role, node.a11y.name);
  },
  onAction: (request, result) => {
    console.log("Action:", request.action, result.success);
  },
});

// Mount the tree view
inspector.mount();

// Switch view mode, and read the one on screen (the user's pick, or the last set)
inspector.setViewMode("dom");
inspector.getViewMode(); // "dom"

// Clean up
inspector.destroy();
```

To keep a dev overlay or a chat widget out of the tree, name it in `exclude`. The panel says what it left out, never widens the tree for it, and reads nothing again when it changes:

```ts
const inspector = createInspector({
  root: document.getElementById("app"),
  container: document.getElementById("panel"),
  exclude: ["#dev-overlay", ".chat-widget"],
});
```

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `root` | `Element` | required | The DOM element to extract the tree from |
| `container` | `Element` | required | The element to render the tree view into |
| `viewMode` | `"dom" \| "a11y" \| "tab"` | `"a11y"` | The view the panel starts on. After that it is the user's pick in the toolbar or the last `setViewMode()`, whichever came later; `getViewMode()` reads it, and `refresh()`, `setRoot()`, `getTree()` and a later `mount()` follow it |
| `interactive` | `boolean` | `true` | Enable interactive actions (click, navigate, etc.) |
| `theme` | `"light" \| "dark" \| "auto"` | `"auto"` | Color theme |
| `mount` | `"shadow" \| "light"` | `"shadow"` | Shadow DOM isolation (recommended) or light DOM |
| `highlightOnHover` | `boolean` | `false` | Highlight DOM element on tree node hover |
| `scrollHostOnSelect` | `boolean` | `false` | Scroll element into view on select |
| `focusHostOnActivate` | `boolean` | `false` | Gate actions that move focus on the host (`focus`, `increment`, `decrement`). When `false`, those actions silently no-op so the panel doesn't pull focus off itself in same-document mounts, and a `click` clicks without moving focus. When `true`, a `click` moves focus to its target first, as a real click does. |
| `enablePicker` | `boolean` | `false` | Surface a DevTools-style "select an element in the page" picker (toolbar button + Ctrl/Cmd+Shift+C); off by default because it captures document-level clicks. A pick selects the picked element's row in the view that is showing. In the TAB view a pick inside a tab stop (an icon in a link) selects that tab stop, and a pick that is no tab stop leaves the selection alone; the panel says which in a status line. With a role filter on, a pick works the same way on its rows, and a pick with no row there clears the filter and selects the row in the tree. |
| `markChanges` | `boolean` | `true` | Mark what each update of the tree changed: new and changed rows keep a coloured edge, flash as they come and say what changed, a bar under the tree counts it and lists the rows removed, Alt+N and Alt+Shift+N go from change to change, and what a click, a key or an action of the user's changed is said to a screen reader. `false` marks nothing until the toolbar's checkpoint (⎌) is pressed, which marks everything since. |
| `defaultShowFullNames` | `boolean` | `false` | Start the tree with names in full, widening to fit the longest and scrolling sideways, instead of ending a long name in an ellipsis. Only where the panel starts: the user switches it from the toolbar's Settings (⚙), and their choice then holds for the life of the page, in every inspector on it: those open follow it at once, and it holds through `refresh()`, `setRoot()` and every later `createInspector()`. |
| `exclude` | `string[]` | — | CSS selectors for what is on the page but is not the page's: a dev overlay, a chat widget. Every match in the root's document is left out of the panel's tree with everything under it, in each view, and out of `getTree()`. An overlay the list names never widens the tree to the whole page, and a change inside one reads nothing again. The panel lists each selector over the tree with how many elements it matched (`Excluded: #dev-overlay (1 element)`); none is no error. A match inside a shadow root or a frame is not found. A string that is not a selector throws from `createInspector()`. See [Leaving part of the page out](https://real-a11y.dev/packages/inspector#leaving-part-of-the-page-out) |
| `styleNonce` | `string` | — | CSP nonce applied to the injected `<style>` element. |
| `onNodeSelect` | `(node) => void` | — | Callback when a node is selected |
| `onViewModeChange` | `(mode) => void` | — | Called when the user picks another view in the toolbar, with that view. Not called for `setViewMode()`, nor for a press of the view already showing |
| `onAction` | `(request, result) => void` | — | Callback when an action is dispatched, with the dispatcher's own result. Check `result.success` — a failed action reports `{ success: false, error }` (e.g. the element left the DOM). Not called when nothing was dispatched (`interactive: false`, or a focus-moving action gated by `focusHostOnActivate`). |

## License

MIT
