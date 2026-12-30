# @real-a11y-dev/react

Native React integration for [Real A11y](https://real-a11y.dev) — hooks and a component for mounting the Semantic Navigator panel in React apps.

```sh
npm install -D @real-a11y-dev/react
```

The panel is a development tool. Gate the import itself on a development build flag, so it never ships to end users: a top-level `SemanticNavigator` import keeps the whole renderer in the production bundle, even inside an `if (DEV)`. See [Keep it out of production](https://real-a11y.dev/guide/getting-started#keep-it-out-of-production) for the Vite, Next.js and vanilla gating patterns.

## Quick start

```tsx
import { useRef } from "react";
import { SemanticNavigator } from "@real-a11y-dev/react";

function App() {
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={rootRef}>
      <YourApp />
      <SemanticNavigator root={rootRef} floating highlightOnHover />
    </div>
  );
}
```

`root` takes a ref, as here, or the element itself. A ref is read after every render, so a root behind a loading state attaches once it mounts. When the root can mount, or be replaced, without the component that holds the panel re-rendering, for example inside another component, pass the element from a callback ref kept in state: `const [root, setRoot] = useState<HTMLElement | null>(null)` and `<main ref={setRoot}>`. The hooks take either form too.

A modal dialog puts a floating panel in `document.body` out of reach, as it does the rest of the page: `showModal()` makes it inert, and a library that sets `aria-hidden` on `<body>`'s other children hides it from screen readers and Tab. Pass the open dialog as `container` (`container={open ? dialog : null}`) to portal the panel into it. See [Inspecting a modal dialog](https://real-a11y.dev/packages/react#inspecting-a-modal-dialog).

A dev overlay or a chat widget beside your app is not the page's. Name it in `exclude` (`exclude={["#dev-overlay"]}`): the panel leaves it out of the tree, says so over the tree, never widens the tree to the whole page for it, and reads nothing again when it changes. See [Leaving a dev overlay out](https://real-a11y.dev/packages/react#leaving-a-dev-overlay-out).

## What's in the box

- `<SemanticNavigator />` — drop-in tree panel (inline or floating mode, Shadow DOM isolated)
- `useSemanticTree(rootRef)` — subscribe to the live accessibility tree
- `useActiveModal(rootRef)` — detect open dialogs for `aria-live` announcements

## Docs

Full API reference, props tables, and integration recipes at **[real-a11y.dev/packages/react](https://real-a11y.dev/packages/react)**.

React 19 + Next.js? See the [Next.js recipe](https://real-a11y.dev/recipes/nextjs).

## License

MIT
