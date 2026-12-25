---
title: "@real-a11y-dev/react — SemanticNavigator + hooks"
description: Drop-in React component and useSemanticTree / useActiveModal hooks. Concurrent-mode safe, SSR-safe in floating mode, works with Next.js App Router.
---

# @real-a11y-dev/react

> **TL;DR** — `<SemanticNavigator />` component plus `useSemanticTree()` / `useActiveModal()` hooks. Built on `useSyncExternalStore` for concurrent-mode safety, SSR-safe in floating mode. Reach for this when your app is **React** — for anything else use [`@real-a11y-dev/inspector`](/packages/inspector).

Native React integration — hooks and a component. Built on `useSyncExternalStore` for React 18 concurrent-mode safety.

## Install

```sh
npm install -D @real-a11y-dev/react
```

**Peer dependencies:** `react ^18.0.0 || ^19.0.0`, `react-dom ^18.0.0 || ^19.0.0`

::: tip Install as a dev dependency
`@real-a11y-dev/react` bundles a tree extractor and a Preact-based renderer (~65 KB gzipped, with the inspector it renders through). It's a developer audit tool, not runtime infrastructure — keep it in `devDependencies` and gate `<SemanticNavigator />` on a build flag so it never ships to end users.

See [Keep it out of production](/guide/getting-started#keep-it-out-of-production) for the common Vite / Next.js / vanilla gating patterns.
:::

---

## `<SemanticNavigator />`

Drop-in tree panel component. Renders into a Shadow DOM by default.

```tsx
import { useRef } from "react";
import { SemanticNavigator } from "@real-a11y-dev/react";

function App() {
  const rootRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={rootRef}>
      <YourApp />
      <SemanticNavigator
        root={rootRef}
        mode="a11y"
      />
    </div>
  );
}
```

### Props

| Prop | Type | Default | Description |
|---|---|---|---|
| `root` | `Element \| RefObject<Element \| null> \| null` | — | **Required.** The DOM element to observe, or a ref holding it. A ref is read after every render of the navigator, so a root behind a loading state attaches once it mounts. If the root can mount, or be replaced, without the navigator re-rendering, for example inside another component, pass the element from a callback ref kept in state instead: `const [root, setRoot] = useState<HTMLElement \| null>(null)` and `<main ref={setRoot}>`. |
| `mode` | `"a11y" \| "dom" \| "tab"` | `"a11y"` | The view the panel starts on. A new value switches the panel to it; in between, the user's pick in the toolbar holds, through a remount the other props cause too. |
| `mount` | `"shadow" \| "light"` | `"shadow"` | Shadow DOM isolation mode. |
| `theme` | `"light" \| "dark" \| "auto"` | `"auto"` | Panel color theme: the tree and, with `floating`, the frame and title bar around it. `"auto"` follows `prefers-color-scheme`. |
| `interactive` | `boolean` | `true` | Enable interactive actions on tree nodes. |
| `highlightOnHover` | `boolean` | `false` | Highlight host element on tree node hover. |
| `scrollHostOnSelect` | `boolean` | `false` | Scroll host element into view on selection. |
| `focusHostOnActivate` | `boolean` | `false` | Focus host element on action activation; a `click` then moves focus to its target first, as a real click does. When `false`, a `click` leaves focus on the panel. |
| `enablePicker` | `boolean` | `false` | Surface a DevTools-style element picker (⦿ button + Ctrl/Cmd+Shift+C). A pick selects the picked element's row in the view that is showing. In the TAB view a pick inside a tab stop (an icon in a link) selects that tab stop, and a pick that is no tab stop leaves the selection alone; the panel says which in a status line. With a role filter on, a pick works the same way on its rows, and a pick with no row there clears the filter and selects the row in the tree. |
| `markChanges` | `boolean` | `true` | Mark what each update of the tree changed, and say what a click, a key or an action of the user's changed (see [the inspector's _What changed_](/packages/inspector#what-changed)). `false` marks nothing until the toolbar's checkpoint (⎌) is pressed. |
| `defaultShowFullNames` | `boolean` | `false` | Start the tree with names in full, widening to fit the longest and scrolling sideways, instead of ending a long name in an ellipsis. Only where the panel starts: the user switches it from the toolbar's Settings (⚙), and their choice holds for the life of the page, in every navigator on it, whatever remounts the component. |
| `exclude` | `string[]` | — | CSS selectors for what is on the page but is not the page's: a dev overlay, a chat widget. Every match in the root's document is left out of the panel's tree with everything under it, in each view. An overlay the list names never widens the tree to the whole page, and a change inside one reads nothing again. The panel lists each selector over the tree with how many elements it matched; none is no error. The list is compared by what it holds, so an array written inline is fine; a list that changes remounts the panel. See [Leaving a dev overlay out](#leaving-a-dev-overlay-out). |
| `styleNonce` | `string` | — | CSP nonce for injected styles (mount-only — not updated on later prop changes). |
| `onNodeSelect` | `(node: SemanticNode) => void` | — | Called when a tree node is selected. |
| `onViewModeChange` | `(mode: TreeViewMode) => void` | — | Called when the user picks another view in the toolbar (DOM, A11Y or TAB), with that view. Not called for a change of `mode`. Feed it back into `mode` to control the view. |
| `onAction` | `(request: ActionRequest, result: ActionResult) => void` | — | Called after an interactive action is dispatched, with the dispatcher's own result. Check `result.success`: a failed action reports `{ success: false, error }`. Not called when nothing was dispatched — `interactive: false`, or a focus-moving action gated by `focusHostOnActivate`. |
| `className` | `string` | — | Class name applied to the host `<div>` (inline mode only). |
| `style` | `CSSProperties` | — | Inline styles for the host `<div>` (inline mode only). |
| `floating` | `boolean` | `false` | Render as a fixed-position, movable, resizable, collapsible panel portaled into `document.body` (or `container`) instead of an inline div. See [Moving and resizing the floating panel](#moving-and-resizing-the-floating-panel). |
| `container` | `Element \| RefObject<Element \| null> \| null` | `document.body` | Floating mode only. Where the panel is portaled: an element, or a ref read as `root` is. `null`, or a ref holding nothing, means `document.body`. Pass an open modal dialog to keep the panel usable while it is open: see [Inspecting a modal dialog](#inspecting-a-modal-dialog). Changing it moves and remounts the panel. |
| `panelTitle` | `string` | `"Semantic Navigator"` | Title shown in the floating panel's title bar. It also names the panel's `complementary` landmark. |
| `panelWidth` | `number` | `380` | Initial floating panel width in px, its border included. Drawn no wider than the viewport less `panelGap` on each side, and no narrower than 260 unless the viewport is. |
| `panelHeight` | `number` | `420` | Initial floating panel height in px, its border included. Drawn no taller than the viewport less `panelGap` above and below. |
| `panelGap` | `number` | `16` | Gap between the floating panel and the viewport edges in px. The panel starts this far from the bottom-right corner, sized so the gap fits on both sides. Moving it can close the gap but never takes it off screen, and when the window shrinks the panel shrinks or slides to stay inside it, returning to its size and place when the window grows. |

The component creates its own internal `<div>` host and passes it to `createInspector`. Changing `root`, `container` (in floating mode), `mount`, `theme`, `interactive`, `highlightOnHover`, `scrollHostOnSelect`, `focusHostOnActivate`, `enablePicker`, or `markChanges` remounts the navigator (selection, expansion, and other in-panel UI state reset, but the view the user picked stays); changing `mode` uses the imperative `setViewMode()` API without remounting. `defaultShowFullNames` only sets how the panel starts, so changing it remounts nothing, and the user's Show full names choice, unlike the rest of the panel's state, survives any remount, the component's own included. `styleNonce` is applied when the stylesheet is first injected and is not updated on later prop changes (shadow mount reuses the host shadow root; light mount injects `#sn-styles` into `document.head` once). `onNodeSelect` / `onAction` / `onViewModeChange` always invoke the latest callback the parent passed (stable wrappers over refs — recreating the prop each render does not leave a stale closure).

### Moving and resizing the floating panel

Every way to move or resize the panel works with a mouse, touch or pen, and from the keyboard:

| To | Pointer | Keyboard |
| --- | --- | --- |
| Move it | Drag the title bar, or click **Move panel** to send it to the next corner of the viewport | Focus **Move panel**: arrows move it 10px, Shift+arrows 50px, Home puts it back in the bottom-right corner |
| Resize it | Drag its top or left edge or its top-left corner, or click **Resize panel** to step through the starting size, the largest that fits and a compact one | Focus **Resize panel**: arrows move the top-left corner 10px (left and up grow the panel), Shift+arrows 50px, Home restores the starting size |
| Collapse it | Click **Panel contents** | Tab to **Panel contents** and press Enter or Space. It reports its state with `aria-expanded` |

The panel never leaves the viewport, whichever way it moves. Its landmark is named by `panelTitle`, so a test can find it with `getByRole("complementary", { name: "Semantic Navigator" })`. Before react 0.1.0-beta.27 the landmark was always named `Semantic Navigator panel`, and the collapse button was named `Collapse panel` or `Expand panel`.

### Inspecting a modal dialog

A floating panel in `document.body` sits beside your app, so a modal dialog puts it out of reach, just as it does the rest of the page. That is the specs at work, and the panel shows you what assistive technology gets:

- **`<dialog>.showModal()`** makes everything outside the dialog [inert](https://html.spec.whatwg.org/multipage/interaction.html#modal-dialogs-and-inert-subtrees). The backdrop covers the panel, and no click or focus reaches it.
- **A modal library that sets `aria-hidden="true"` on `<body>`'s other children** and traps focus hides the panel from screen readers and keeps Tab out of it. A mouse can still click it, so the panel seems to work while keyboard and screen reader users can't reach it.

Pass the open dialog as `container`, and the panel is portaled into it, where neither applies. Hand it back with `null` when the dialog closes: a closed `<dialog>` renders nothing, the panel included.

```tsx
function OrdersPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const [open, setOpen] = useState(false);

  return (
    <div ref={rootRef}>
      <button onClick={() => { dialog?.showModal(); setOpen(true); }}>Delete order</button>
      <dialog ref={setDialog} onClose={() => setOpen(false)}>…</dialog>
      <SemanticNavigator root={rootRef} floating container={open ? dialog : null} />
    </div>
  );
}
```

For a library's dialog, pass the element that carries `role="dialog"` and the focus trap (the dialog's content), not the portal around it: a panel beside the content is still outside the trap, and a click on it counts as a click outside the dialog. That element mounts in the library's own portal, so pass it from a callback ref kept in state, as above. A ref object is read only when the navigator re-renders, and would miss it.

Moving the panel remounts it, so its position, size, selection and expansion start over. The panel's own chrome stays out of the tree when the dialog is inside `root`, and its drags and clicks don't re-read the page. Three things can still get in the way:

- **A containing block.** A `transform`, `filter`, `perspective`, `backdrop-filter`, `contain` or `will-change` on the dialog or an ancestor (a dialog's enter animation, say) makes that element the panel's containing block: the panel is placed, and clipped, within its box rather than the viewport.
- **Light dismiss by geometry.** The panel is a child of the dialog but drawn outside its box, so a handler that closes the dialog on a click outside `dialog.getBoundingClientRect()` closes it on every click in the panel. Have it skip events from inside the panel: `if (event.target.closest("[data-real-a11y-panel]")) return;`.
- **Escape.** The panel is inside the dialog now, so an Escape pressed in it, on a tree row or to close its Settings menu, also asks the dialog to close, and a modal `<dialog>` closes. (In the search field, an Escape that clears the text doesn't.) The panel doesn't cancel the key, so close its menus by clicking while a dialog holds it.

### Leaving a dev overlay out

A dev overlay or a chat widget mounted beside your app is on the page without being the page's. A status region or a menu in it also [widens the tree to the whole page](/guide/troubleshooting#my-snapshot-contains-the-whole-page-not-the-component-i-passed), since nothing in the markup tells it from your app's own portal. Name it in `exclude`:

```tsx
<SemanticNavigator
  root={rootRef}
  floating
  exclude={["#dev-overlay", ".chat-widget"]}
/>
```

Every match goes from the tree with everything under it, the tree is no longer widened for it, and its changes read nothing again. The panel says what it left out over the tree, `Excluded: #dev-overlay (1 element)`, and a selector that matches nothing yet reads `(0 elements)` until its overlay mounts. The inspector's [Leaving part of the page out](/packages/inspector#leaving-part-of-the-page-out) has the rest: where selectors are matched, and what a modal dialog in the list does.

The hooks take no `exclude`: `useSemanticTree` and `useActiveModal` read the root as it is.

::: tip Why `highlightOnHover` / `scrollHostOnSelect` / `focusHostOnActivate` default to false
`<SemanticNavigator />` renders into the same document as your app, so activating a tree row could steal focus from the panel or scroll the page underneath you. The panel itself stays fully interactive either way — row selection, cross-link chip navigation, keyboard movement — what's gated is the side effect on the *real* DOM element. `highlightOnHover` is the safe one to turn on: it only paints an outline over the page. Turn on the other two when the panel is your own inspection tool, and leave them off where end users see it.
:::

---

## `useSemanticTree(rootRef, options?)`

Subscribes to the semantic tree for a given DOM element. Re-renders whenever the DOM mutates and the debounce settles.

```tsx
import { useRef } from "react";
import { useSemanticTree } from "@real-a11y-dev/react";
import { findByRole } from "@real-a11y-dev/testing";

function FocusAnnouncer({ rootRef }) {
  const tree = useSemanticTree(rootRef, { mode: "a11y" });

  const dialog = tree ? findByRole(tree, "dialog") : null;

  return (
    <div aria-live="polite">
      {dialog ? `Dialog open: ${dialog.a11y.name}` : null}
    </div>
  );
}
```

**Returns:** `ExtractionResult | null` — `null` before the first extraction.

`rootRef` takes a ref or the element itself, as `<SemanticNavigator />`'s `root` does. A ref is read after every render of the component that calls the hook, so a root behind a loading state is observed once it mounts. If the root can mount, or be replaced, without that component re-rendering, pass the element from a callback ref kept in state.

**Options:**

| Option | Type | Default | Description |
|---|---|---|---|
| `mode` | `"a11y" \| "dom"` | `"a11y"` | Tree extraction mode. |
| `debounceMs` | `number` | `300` | Debounce delay for DOM mutation callbacks. |

### Concurrent-mode safety

`useSemanticTree` uses `useSyncExternalStore` internally. The subscription and snapshot functions satisfy React 18's requirements:

- Snapshot is stable when the tree hasn't changed.
- Subscription calls the listener synchronously on mutation flush.
- No tearing between render and paint.

---

## `useActiveModal(rootRef)`

Convenience hook — returns the active modal node (`dialog` or `alertdialog`) or `null`.

```tsx
import { useActiveModal } from "@real-a11y-dev/react";

function ModalGuard({ rootRef }) {
  const modal = useActiveModal(rootRef);

  if (!modal) return null;

  return (
    <div role="status">
      Modal open: {modal.a11y.name || "(no name — add aria-labelledby)"}
    </div>
  );
}
```

**Returns:** `SemanticNode | null`

### Announcing modal opens in an `aria-live` region

A static `role="status"` only announces the *current* state. To tell screen-reader users that a dialog *just opened*, wrap the output in a polite `aria-live` region so each change is announced:

```tsx
import { useActiveModal } from "@real-a11y-dev/react";

export function ModalAnnouncer({ rootRef }) {
  const modal = useActiveModal(rootRef);

  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only">
      {modal ? `Dialog open: ${modal.a11y.name || "unnamed dialog"}` : ""}
    </div>
  );
}
```

Drop this near the top of your layout alongside the `<SemanticNavigator />` host. Users of assistive tech get a courteous notification every time a dialog opens — useful when your app's own announcement logic is still under construction.

---

## Patterns

### Audit overlay in development

Gate the import itself so the inspector code is **tree-shaken from production bundles**. A top-level `SemanticNavigator` import prevents that, and so does a `lazy()` declared outside the gate: either way the reference survives even inside an `if (DEV)`, and the build emits the panel's chunk.

```tsx
// DevAuditOverlay.tsx
import { lazy, Suspense, useRef } from "react";

// Vite: `import.meta.env.DEV`. Webpack/Next: `process.env.NODE_ENV !== "production"`.
const SemanticNavigator = import.meta.env.DEV
  ? lazy(() =>
      import("@real-a11y-dev/react").then((m) => ({ default: m.SemanticNavigator }))
    )
  : null;

export function DevAuditOverlay({ children }) {
  const rootRef = useRef<HTMLDivElement>(null);

  if (!SemanticNavigator) return <>{children}</>;

  return (
    <div ref={rootRef} style={{ display: "grid", gridTemplateColumns: "1fr 380px" }}>
      <div>{children}</div>
      <Suspense fallback={null}>
        <SemanticNavigator
          root={rootRef}
          mode="a11y"
          highlightOnHover
          style={{ height: "100vh", overflow: "hidden", borderLeft: "1px solid #eee" }}
        />
      </Suspense>
    </div>
  );
}
```

Production builds: the `DEV` branch, and the `import()` inside it, are dead-code-eliminated, and `@real-a11y-dev/react` never enters the final bundle. Dev builds: the inspector loads on demand as its own chunk.

### Reacting to tree changes

```tsx
import { useRef, useEffect } from "react";
import { useSemanticTree } from "@real-a11y-dev/react";
import { findAllByRole } from "@real-a11y-dev/testing";

function A11yBadge({ rootRef }) {
  const tree = useSemanticTree(rootRef);

  const issues = tree
    ? findAllByRole(tree, "button").filter(
        (btn) => !btn.a11y.name
      )
    : [];

  if (issues.length === 0) return null;

  return (
    <div style={{ color: "red" }}>
      ⚠ {issues.length} unlabeled button(s)
    </div>
  );
}
```

---

## TypeScript

All hooks and components are fully typed, and the tree node types come from this package — it re-exports them, so there is nothing extra to install:

```ts
import type { ExtractionResult, SemanticNode } from "@real-a11y-dev/react";
```

::: tip Where the query helpers live
`findByRole` and `findAllByRole` are re-exported by [`@real-a11y-dev/testing`](/packages/testing#queries), which is where the tree-query vocabulary is published. The extraction engine that defines them is bundled rather than installed, so it has no import path of its own.
:::

---

## See it running

- **Vite + React 19** — [`examples/react-app/`](/examples/react-app): split-panel layout with a mode toggle, `useSemanticTree` driving a live "issues" badge, and `useActiveModal` with an `aria-live` announcer.
- **Next.js (App Router + React 19)** — the [Next.js recipe](/recipes/nextjs) covers the client-component and SSR-gating patterns specific to Next.

---

## Panel features

`<SemanticNavigator />` renders the same tree panel as the Chrome extension, with its search, role filters and [keyboard](/guide/chrome-extension#keyboard). The [props](#props) above configure it, and a different `root` scopes it. Focus sync, the scope breadcrumb and the live region log are the extension's alone.

→ [Using the panel](/guide/chrome-extension#using-the-panel)
