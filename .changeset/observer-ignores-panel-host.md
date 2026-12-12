---
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
---

The live tree no longer re-reads the page when one of this project's own panels changes. Extraction already leaves a panel's whole subtree out of the tree, but the DOM observer still counted its changes as the page's, so a panel inside the observed root (React's floating panel portaled into a modal dialog of the page with the new `container` prop, or an inspector `container` placed inside `root`) re-extracted the page on every drag frame, every press of Collapse and every keystroke in the panel's search field, for a tree that came out the same. Mutations inside an element marked as a panel host, and input events from its fields, are now ignored, as the highlight overlay's are. The tree itself is unchanged, so saved snapshots do not churn. `storybook-addon` and `testing` bundle the same observer and take both changes; no panel sits in the trees they read, so only the second can reach them.

A navigator started while a library's dialog is already open (portaled into `<body>`, outside `root`) also watches inside that dialog now: an element with `role="dialog"`, `role="alertdialog"` or `aria-modal="true"`, or a wrapper holding one. It used to show the dialog as it was at start and miss every change made inside it afterwards, until something else made it re-read. Moving React's floating panel into such a dialog with `container` restarts the navigator, so it hit this every time. Only dialogs are taken up at start: a live region or a status already in the page beside `root` is still heard only when it mounts or unmounts, as before. A native `<dialog>` keeps its own watch, which already covered one open at start.
