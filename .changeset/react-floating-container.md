---
"@real-a11y-dev/react": minor
---

Add a `container` prop to `<SemanticNavigator floating>`, so the floating panel can be used while a modal dialog is open. The panel was always portaled into `document.body`, beside the app, and a modal puts everything there out of reach, as the specs require: `<dialog>.showModal()` makes the rest of the page inert (no click or focus reaches the panel), and a modal library that sets `aria-hidden="true"` on `<body>`'s other children hides it from screen readers and keeps Tab out of it, while a mouse can still click it. That is just when you want to inspect the dialog.

`container` takes an element or a ref, as `root` does, and portals the panel there instead. Pass the open dialog, and `null` when it closes:

```tsx
const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
const [open, setOpen] = useState(false);

<dialog ref={setDialog}>…</dialog>
<SemanticNavigator root={rootRef} floating container={open ? dialog : null} />
```

For a library's dialog, pass the element that carries `role="dialog"` and its focus trap, from a callback ref kept in state, not the portal around it. `null`, or a ref that holds nothing, keeps the panel in `document.body`, so nothing changes for anyone who doesn't pass it. Changing `container` moves the panel and remounts it: its position, size, selection and expansion start over. The panel's own chrome stays out of the tree when the container sits inside `root`, and its drags and clicks don't make the panel re-read the page. `className` and `style`, and now `container`, apply to one mode only: `container` is read in floating mode and ignored inline. The tree and every other surface are unchanged, so no saved snapshot churns.
